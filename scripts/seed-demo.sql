-- Demo seed: realistic sample inference telemetry across multiple providers/models.
-- Rows are clearly tagged (request_id 'seed-…', metadata.seed=true) so they can be
-- distinguished from real traffic. Spread over the last hour so the time-series
-- charts look populated. Run with:
--   cat scripts/seed-demo.sql | docker compose exec -T postgres psql -U llm -d llm_logs

WITH base AS (
  -- random() is evaluated per row here, so each row picks an independent model.
  SELECT
    n,
    (1 + floor(random() * 7))::int AS pick,
    (random() < 0.62) AS is_stream,
    CASE WHEN random() < 0.05  THEN 'error'
         WHEN random() < 0.025 THEN 'cancelled'
         ELSE 'success' END AS status,
    (180 + floor(random() * 420))::int AS ptok,
    -- spread over the last ~6h, biased toward recent activity (organic-looking)
    now() - (power(random(), 1.6) * interval '6 hours') AS ts
  FROM generate_series(1, 180) n
),
mapped AS (
  SELECT b.*, m.provider, m.model, m.lat_base, m.lat_jit, m.ctok
  FROM base b
  JOIN (VALUES
    (1, 'gemini',    'gemini-2.0-flash',      550, 500, 1.0),
    (2, 'gemini',    'gemini-2.5-flash',      950, 700, 1.3),
    (3, 'gemini',    'gemini-2.0-flash-lite', 380, 280, 0.8),
    (4, 'deepseek',  'deepseek-chat',        1100, 800, 1.4),
    (5, 'deepseek',  'deepseek-reasoner',    3200,2200, 2.2),
    (6, 'openai',    'gpt-4.1',              1500, 900, 1.2),
    (7, 'anthropic', 'claude-sonnet-4',      1350, 850, 1.2)
  ) AS m(idx, provider, model, lat_base, lat_jit, ctok) ON m.idx = b.pick
),
calc AS (
  SELECT *,
    (lat_base + floor(random() * lat_jit))::int AS latency,
    CASE WHEN status = 'success' THEN floor(ptok * ctok * (0.4 + random() * 0.9))::int END AS ctokens
  FROM mapped
)
INSERT INTO inference_logs
  (request_id, provider, model, stream, status, error_type, error_message,
   latency_ms, ttft_ms, prompt_tokens, completion_tokens, total_tokens,
   input_preview, output_preview, request_ts, response_ts, received_at, metadata)
SELECT
  'seed-' || gen_random_uuid(),
  provider, model, is_stream, status,
  CASE WHEN status = 'error' THEN (ARRAY['RateLimitError','TimeoutError','UpstreamError'])[1+floor(random()*3)] END,
  CASE WHEN status = 'error' THEN 'simulated provider error' END,
  latency,
  CASE WHEN is_stream AND status = 'success' THEN (80 + floor(random() * 350))::int END,
  CASE WHEN status = 'success' THEN ptok END,
  ctokens,
  CASE WHEN status = 'success' THEN ptok + ctokens END,
  (ARRAY[
    'How do I optimize a slow SQL query?',
    'Summarize this article in three bullets.',
    'Write a unit test for the auth module.',
    'Explain vector embeddings simply.',
    'Draft a polite follow-up email.',
    'What is the time complexity of quicksort?',
    'Refactor this function to be pure.',
    'Give me a regex for email validation.'
  ])[1 + floor(random() * 8)],
  CASE WHEN status = 'success' THEN 'Here is a concise, helpful answer to your question…' END,
  ts,
  CASE WHEN status = 'success' THEN ts + (random() * interval '2.5 seconds') END,
  ts,
  jsonb_build_object('seed', true, 'temperature', round((0.2 + random() * 0.8)::numeric, 2))
FROM calc;
