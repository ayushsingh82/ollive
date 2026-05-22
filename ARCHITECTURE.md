# Architecture Notes

## 1. Ingestion flow

```
chatbot-api ──┐
              │  ① wrap call            ② capture metadata        ③ enqueue (non-blocking)
   @llm/sdk ──┴──▶ provider adapter ──▶ build InferenceLogEvent ──▶ LogShipper buffer
                                                                          │
                                                            ④ flush batch │ (every ~1s or 20 events)
                                                                          ▼
                                                              POST /v1/logs/batch
                                                                          │
                                                       ┌──────────────────┘
                                                       ▼
            ingestion (producer): ⑤ zod validate ──▶ ⑥ XADD to Redis stream ──▶ ⑦ 202 Accepted
                                                                          │
                                                          Redis Stream    ▼   (durable, replayable)
                                                       ┌─────────────────────┐
                                                       │ inference_logs:stream│
                                                       └──────────┬──────────┘
                                                       ⑧ XREADGROUP (consumer group, BLOCK)
                                                                  ▼
            consumer (worker): ⑨ batch ──▶ bulk INSERT ... ON CONFLICT (request_id) DO NOTHING
                                                                  ▼
                                            ⑩ XACK   ───▶   Postgres: inference_logs
```

1. The app calls `llm.chat()` / `llm.chatStream()` on the SDK instead of the raw
   provider client.
2. The SDK times the call (total latency + time-to-first-token for streams),
   reads token usage from the provider response, records status/errors, and
   builds an `InferenceLogEvent`. Input/output previews are **PII-redacted and
   truncated** here, before anything leaves the process.
3. `ship(event)` only appends to an in-memory buffer and returns — the
   user-facing call is never blocked or failed by logging.
4. A `LogShipper` flushes the buffer to ingestion on a short interval **or** when
   it fills (whichever comes first) → near real time, with batching for
   efficiency. Failed flushes retry with exponential backoff, then drop.
5. The ingestion **producer** validates each event against a strict zod schema.
   Unknown fields are dropped (forward-compatible); malformed events get `400`.
6. Valid events are `XADD`ed to a **Redis stream** (`MAXLEN ~` capped) — a
   durable, ordered, replayable event bus.
7. The producer returns **`202`** once Redis has the events; the HTTP request
   never waits for the DB write.
8. The **consumer** service reads the stream with `XREADGROUP` over a consumer
   group (`ingest-workers`), so work load-balances across consumer replicas and
   each event is delivered at-least-once.
9. The consumer bulk-inserts each batch with one multi-row INSERT, then `XACK`s.
   `ON CONFLICT (request_id) DO NOTHING` makes redelivery idempotent. Unacked
   entries from a crashed consumer are reclaimed via `XAUTOCLAIM`.

The chat messages themselves take a separate, synchronous path: `chatbot-api`
writes `messages`/`conversations` directly (that data is part of the product,
not telemetry, so it *should* be transactional).

## 2. Logging strategy

- **Wrapper, not a side-channel.** Logging lives in the SDK that owns the call,
  so it sees real latency, the actual provider response, token usage, and errors
  — no guessing or re-instrumentation at the HTTP layer.
- **Fire-and-forget, best-effort.** Telemetry must never add latency to or break
  a user request. Enqueue + return; batch + retry + drop on the way out.
- **Near real time via batching.** Short flush interval keeps the dashboard
  fresh; batching keeps write amplification low.
- **Idempotent end-to-end.** A client-generated `request_id` flows from the SDK
  to a `UNIQUE` column, so retries de-duplicate naturally.
- **Privacy first.** Only redacted, length-capped previews are persisted; full
  prompts/responses are never stored in the analytics table.
- **Schema-validated boundary.** Ingestion trusts nothing; zod is the contract
  between SDK and pipeline, and `metadata JSONB` absorbs additive change.

## 3. Scaling considerations

- **Stateless services.** `chatbot-api`, `ingestion`, and `consumer` hold no
  per-request state on disk; all scale horizontally. The consumer group lets you
  add consumer replicas to increase write throughput with no code change. (The
  only in-memory state is the cancel registry — see failure handling.)
- **Write path.** A durable event bus (Redis Streams) already decouples receipt
  from persistence, and the consumer batches multi-row inserts. Next steps, in
  order of volume: (a) more consumer replicas; (b) split `inference_logs` onto
  its own database/replica; (c) move to a columnar/time-series store (ClickHouse
  / Timescale) for analytics; (d) graduate Redis Streams → Kafka for higher
  retention/throughput.
- **Read path / dashboard.** Queries are time-windowed and indexed. At scale,
  precompute rollups (per-minute/hour aggregates) so the dashboard reads small
  summary tables instead of scanning raw logs; add retention/partitioning
  (e.g. monthly partitions on `received_at`) to keep the hot set small.
- **Streaming.** SSE is a long-lived connection; nginx is configured with
  `proxy_buffering off`. Behind a load balancer, ensure idle timeouts exceed
  expected generation time and sticky routing isn't required (it isn't, except
  for cancel — below).

## 4. Failure-handling assumptions

- **Provider errors / timeouts** → surfaced to the user (chat) **and** recorded
  as `status='error'` with `error_type`/`error_message` in `inference_logs`, so
  failures are observable on the dashboard, not silent.
- **Ingestion (producer) down / slow** → the SDK shipper retries with backoff
  then drops; chat is unaffected. Only the SDK's small in-flight buffer is at
  risk during a producer outage (best-effort telemetry).
- **Consumer crash** → events stay durably in the Redis stream; a restarted or
  replica consumer picks them up via the consumer group, and `XAUTOCLAIM`
  reclaims entries that were delivered but never acked. No loss.
- **DB write failure** → the consumer does **not** `XACK`, so the batch stays
  pending and is redelivered/reclaimed until it succeeds. Idempotent inserts
  make redelivery safe.
- **Redis down** → the producer's `XADD` fails, so it returns 5xx and the SDK
  shipper retries with backoff. (Single Redis here; production would run Redis
  with replication/AOF or a managed cluster.)
- **Poison pill** (un-parseable stream entry) → acked and counted as `bad`
  rather than blocking the group.
- **Client disconnect mid-stream** → `chatbot-api` detects `req.close`, aborts
  the upstream LLM call (stops token spend), and logs the call as `cancelled`.
- **Explicit cancel** → UI aborts the fetch *and* calls
  `POST /conversations/:id/cancel`, which aborts the in-flight generation and
  sets the conversation `cancelled`. Any partial output is persisted so the
  conversation can still be resumed. **Assumption:** cancel reaches the instance
  running the stream — true for single-instance; multi-instance requires a
  shared signal (Redis pub/sub), noted in the code.
- **Startup ordering** → services wait for Postgres/Redis health before serving;
  Compose `depends_on: condition: service_healthy` (and k8s readiness probes)
  enforce boot order.
- **Graceful shutdown** → on SIGTERM the chatbot-api flushes the SDK log shipper
  and the consumer stops its loop and closes Redis cleanly, minimising in-flight loss.
```
