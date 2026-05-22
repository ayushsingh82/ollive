# LLM Inference Logging & Ingestion System

A lightweight, end-to-end system for an LLM chatbot that captures inference
metadata on every model call, ships it to an ingestion pipeline in near real
time, and stores it for analytics + a live operations dashboard.

```
┌──────────┐  chat (SSE)  ┌──────────────┐   uses    ┌──────────┐
│  React   │ ───────────▶ │  chatbot-api │ ────────▶ │ @llm/sdk │  (Gemini /
│  web UI  │ ◀─────────── │  (Express)   │           │ wrapper  │   DeepSeek /
└────┬─────┘              └──────┬───────┘           └────┬─────┘   Mock)
     │ dashboard                 │ messages               │ inference logs
     │ (read API)                ▼                        ▼ (HTTP, batched)
     │                     ┌───────────┐           ┌─────────────┐
     │                     │ Postgres  │           │  ingestion  │  validate (zod)
     │                     │           │           │ (producer)  │  → XADD
     └────────────────────│───────────│──┐        └──────┬──────┘
                           └───────────┘  │               │ Redis Stream
                                 ▲         │               ▼  (durable event bus)
                                 │         │        ┌─────────────┐
                                 │ bulk    │        │   Redis     │
                                 │ insert  │        └──────┬──────┘
                           ┌─────┴──────┐  │ read          │ consumer group
                           │  consumer  │ ◀┘ (metrics)     │ (XREADGROUP)
                           │ (worker)   │ ◀───────────────-┘
                           └────────────┘
```

## What it does

- **Chatbot** — multi-turn chat with a short rolling context window, streaming
  responses, and a UI to **list / resume / cancel** conversations.
- **`@llm/sdk`** — a thin wrapper around the model APIs that captures
  `model, provider, latency, time-to-first-token, token usage, timestamps,
  status/errors, session id, input/output previews` and ships them to the
  ingestion endpoint **without ever blocking the user-facing call**.
- **Ingestion** — validates payloads (zod), buffers them through an in-process
  queue, and bulk-inserts into Postgres. Exposes a read API for the dashboard.
- **Dashboard** — live **latency (p50/p95/p99), throughput, error rate, TTFT,
  token usage**, per-provider breakdown, and a recent-logs table.

## Bonus features included

| Bonus | Status |
| --- | --- |
| Multi-provider support (Gemini + DeepSeek + Mock) | ✅ pluggable adapter interface |
| Streaming responses | ✅ SSE end-to-end |
| Latency / throughput / error dashboards | ✅ |
| Docker Compose one-command setup | ✅ |
| Event-based architecture | ✅ Redis Streams + consumer group (durable, replayable, idempotent) |
| PII redaction | ✅ applied in the SDK before logs leave the process |
| Deploy on self-hosted Kubernetes | ✅ kustomize manifests + one-shot `kind` deploy script |
| Cancel / list / resume conversations | ✅ |

Every bonus item is implemented and was verified end-to-end (Docker Compose **and**
on a local Kubernetes cluster).

---

## Setup

### Prerequisites
- Docker + Docker Compose (the one-command path), **or** Node ≥ 20 + pnpm 9 for
  local dev.
- At least one provider API key:
  - **Gemini** (free): https://aistudio.google.com/apikey
  - **DeepSeek** (OpenAI-compatible, needs a small balance): https://platform.deepseek.com

### Run with Docker (recommended)

```bash
cp .env.example .env
#  → edit .env and set GEMINI_API_KEY (and/or DEEPSEEK_API_KEY)

docker compose up --build
```

Then open **http://localhost:8088**.

> **No API key handy?** The system ships with a built-in **`mock`** provider that
> returns simulated streaming responses — set `DEFAULT_PROVIDER=mock` in `.env`
> (or just pick *mock* in the UI's provider dropdown) to exercise the entire
> chat + streaming + cancellation + logging + dashboard flow with **zero
> credentials**. Switch to `gemini`/`deepseek` once you have a key with quota.

| Service | URL |
| --- | --- |
| Web UI | http://localhost:8088 |
| chatbot-api | http://localhost:8080 |
| ingestion | http://localhost:8081 |
| Postgres | localhost:5432 (`llm` / `llm`) |

### Run locally (without Docker)

```bash
pnpm install

# start Postgres however you like, then point DATABASE_URL at it, e.g.
docker run -d --name pg -p 5432:5432 \
  -e POSTGRES_USER=llm -e POSTGRES_PASSWORD=llm -e POSTGRES_DB=llm_logs \
  -v "$PWD/db/init.sql:/docker-entrypoint-initdb.d/init.sql" postgres:16-alpine

export DATABASE_URL=postgres://llm:llm@localhost:5432/llm_logs
export INGESTION_URL=http://localhost:8081
export GEMINI_API_KEY=...   # your key

pnpm dev   # runs chatbot-api, ingestion, and the web dev server together
```

The Vite dev server runs on http://localhost:5173 and proxies API calls.

> Note: local `pnpm dev` needs Postgres **and** Redis running. Quick Redis:
> `docker run -d --name redis -p 6379:6379 redis:7-alpine`. You'll also need to
> run the consumer (`pnpm --filter @llm/consumer dev`) for logs to reach the DB.

### Deploy to self-hosted Kubernetes (kind)

One command builds the images, loads them into a local [kind](https://kind.sigs.k8s.io)
cluster, and applies the manifests:

```bash
./k8s/deploy-kind.sh

# then expose the UI:
kubectl -n llm-logging port-forward svc/web 8088:80
open http://localhost:8088
```

Manifests live in [`k8s/`](./k8s) (kustomize). To use real providers in-cluster,
put the keys in the `app-secrets` generator in `k8s/kustomization.yaml`. Tear
down with `kind delete cluster --name llm-logging`. See [`k8s/README.md`](./k8s/README.md).

---

## Architecture overview

Five deployable units + a shared SDK package, in a pnpm monorepo:

| Path | Role |
| --- | --- |
| `packages/llm-sdk` | Provider abstraction (Gemini/DeepSeek/Mock), metadata capture, PII redaction, async log shipper |
| `services/chatbot-api` | Conversations/messages, SSE streaming, context window, cancel |
| `services/ingestion` | **Producer**: validate (zod) → publish to Redis stream; dashboard read API |
| `services/consumer` | **Consumer**: drains the Redis stream via a consumer group → bulk-inserts Postgres |
| `web` | React UI (chat + dashboard), served by nginx in prod |
| `db/init.sql` | Schema, auto-applied on first Postgres start |
| `k8s/` | Kustomize manifests + `deploy-kind.sh` for a self-hosted cluster |

The **logging path is fully decoupled from the request path**: the SDK enqueues
a log and returns immediately; a background shipper batches them to ingestion;
ingestion validates and `XADD`s to a **Redis stream**, ACKing with `202`; a
separate **consumer** service drains the stream and writes to Postgres. A logging,
ingestion, or consumer outage therefore degrades telemetry, never the chat
experience — and events sit durably in the stream until a consumer processes them.

See **[ARCHITECTURE.md](./ARCHITECTURE.md)** for the ingestion flow, logging
strategy, scaling, and failure-handling assumptions.

---

## Database schema & design decisions

Three tables (full DDL in [`db/init.sql`](./db/init.sql)):

**`conversations`** — one row per chat session. Carries `status`
(`active | cancelled | archived`) which directly powers the list/cancel/resume
UI, plus the last `provider`/`model` used.

**`messages`** — the chat turns. `seq BIGSERIAL` gives a cheap, stable ordering
that is immune to identical `created_at` timestamps. `ON DELETE CASCADE` from
`conversations` keeps cleanup simple.

**`inference_logs`** — one row per LLM API call. Deliberately **wide and
denormalised** because it is an append-heavy, read-by-time analytics table.

Key decisions and the tradeoffs behind them:

- **`request_id` is `UNIQUE` + `ON CONFLICT DO NOTHING`** → idempotent ingestion.
  Safe to retry a batch after a network blip without creating duplicates.
- **No foreign keys from `inference_logs` to `conversations`/`messages`** —
  only *soft* references (`conversation_id`, `message_id`). A telemetry write
  must never fail because a referenced row hasn't committed yet (or was
  deleted). Analytics tables shouldn't hold the hot path hostage to referential
  integrity. The app pre-allocates `message_id` so the link is still present.
- **Only redacted, truncated previews are stored** (`input_preview`,
  `output_preview`) — never full prompts/responses. Caps row size and limits
  PII exposure in the analytics store.
- **`metadata JSONB`** — an extensibility escape hatch (temperature, max tokens,
  future fields) so the SDK can evolve without a migration for every new field.
- **Indexes** on `received_at DESC`, `(provider, model)`, `status`, and
  `conversation_id` — matching the dashboard's actual query patterns.

---

## Tradeoffs made

- **Redis Streams as the event bus** (not Kafka/SQS). Durable, replayable, has
  consumer groups for at-least-once delivery + horizontal consumers, and is
  trivial to run. Kafka would be the choice at much higher throughput/retention;
  Redis Streams hits the sweet spot of "real event bus" without the operational
  weight. The producer/consumer split means a consumer or DB outage never blocks
  ingestion — events wait in the stream.
- **One Postgres for both OLTP (chat) and "OLAP-ish" (logs).** Simple and
  plenty for this scale. At volume you'd split logs into their own store
  (Postgres replica / ClickHouse / Timescale).
- **TypeScript run directly via `tsx`** (no build step) — fewer moving parts for
  a take-home; for production you'd compile to JS and ship a slim runtime image.
- **Cancel state is in-memory per instance.** Correct for single-instance; multi
  instance needs Redis pub/sub to route a cancel to the instance holding the
  stream (noted in code).
- **Regex PII redaction.** Catches the common cases (email/card/SSN/phone/IP);
  a production system would use a dedicated detector behind the same interface.

## What I'd improve with more time

- Durable, replayable event bus (Redis Streams / Kafka) + a dead-letter queue.
- Split `inference_logs` into a columnar/time-series store; add retention &
  rollups (hourly/daily aggregates) so the dashboard never scans raw rows.
- Kubernetes manifests/Helm + HPA (services are already stateless & 12-factor).
- AuthN/AuthZ, per-user conversations, and rate limiting.
- Cost tracking (price-per-token table joined onto usage) and alerting on
  error-rate / latency SLO breaches.
- Tests: SDK unit tests, ingestion contract tests, an e2e smoke test in CI.
- Token-aware context window (trim by token budget, not message count) and
  summarisation of older turns.
```
