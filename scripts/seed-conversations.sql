-- Demo seed: 8 sample conversations across different providers/models, each with
-- a realistic Q&A turn and a matching inference log. Clearly tagged as sample data
-- (metadata.seed = true, request_id 'seedconv-…'). Run with:
--   cat scripts/seed-conversations.sql | docker compose exec -T postgres psql -U llm -d llm_logs

WITH seed AS MATERIALIZED (
  SELECT gen_random_uuid() AS cid, provider, model, q, a, mins_ago
  FROM (VALUES
    ('gemini',    'gemini-2.0-flash',      'How do I optimize a slow SQL query?',
       'Start with EXPLAIN ANALYZE to see the plan. Common wins: add an index on the columns in your WHERE/JOIN, avoid SELECT *, and make sure statistics are fresh with ANALYZE. If it scans millions of rows, a composite or partial index usually helps most.', 612),
    ('gemini',    'gemini-2.5-flash',      'Explain vector embeddings simply.',
       'An embedding turns text into a list of numbers (a vector) so that similar meanings sit close together in space. You can then compare two pieces of text by measuring the distance between their vectors — that powers search, clustering, and recommendations.', 523),
    ('deepseek',  'deepseek-chat',         'Give me a quick weeknight pasta recipe.',
       'Boil salted water and cook spaghetti ~9 min. Meanwhile gently sizzle garlic in olive oil, add a tin of cherry tomatoes, simmer 8 min, season. Toss pasta in the sauce with a splash of pasta water, finish with basil and parmesan.', 466),
    ('deepseek',  'deepseek-reasoner',     'What is the time complexity of quicksort?',
       'Average case is O(n log n). Worst case is O(n^2) when pivots are consistently poor (e.g. already-sorted input with a naive pivot). Using a randomized or median-of-three pivot keeps it O(n log n) in practice. Space is O(log n) for the recursion.', 401),
    ('openai',    'gpt-4.1',               'Write a unit test for an add(a, b) function.',
       'Here is a Jest example:

test("adds two numbers", () => {
  expect(add(2, 3)).toBe(5);
  expect(add(-1, 1)).toBe(0);
});

Add edge cases for large numbers and non-integer inputs as needed.', 322),
    ('anthropic', 'claude-sonnet-4',       'Draft a polite follow-up email.',
       'Subject: Following up

Hi [Name],

I wanted to gently follow up on my note from last week regarding [topic]. No rush at all — I know things get busy. If it would help, I am happy to hop on a quick call. Thanks for your time!

Best,
[You]', 244),
    ('gemini',    'gemini-2.0-flash-lite', 'Give me a regex for email validation.',
       'A pragmatic pattern: ^[\w.+-]+@[\w-]+\.[\w.-]+$ . It is not RFC-perfect (full email validation is famously hard), but it catches the vast majority of real-world addresses without false negatives.', 158),
    ('deepseek',  'deepseek-chat',         'Explain TCP vs UDP briefly.',
       'TCP is connection-oriented: it sets up a handshake, guarantees ordered, reliable delivery, and retransmits lost packets — great for web pages and APIs. UDP is connectionless and fire-and-forget: lower latency, no guarantees — great for video calls, games, and DNS.', 92)
  ) AS t(provider, model, q, a, mins_ago)
),
ins_conv AS (
  INSERT INTO conversations (id, title, status, provider, model, created_at, updated_at)
  SELECT cid, left(q, 60), 'active', provider, model,
         now() - make_interval(mins => mins_ago),
         now() - make_interval(mins => mins_ago) + interval '4 seconds'
  FROM seed
),
ins_user AS (
  INSERT INTO messages (id, conversation_id, role, content, created_at)
  SELECT gen_random_uuid(), cid, 'user', q, now() - make_interval(mins => mins_ago)
  FROM seed
),
ins_asst AS (
  INSERT INTO messages (id, conversation_id, role, content, token_count, created_at)
  SELECT gen_random_uuid(), cid, 'assistant', a, (120 + floor(random() * 200))::int,
         now() - make_interval(mins => mins_ago) + interval '3 seconds'
  FROM seed
  RETURNING id, conversation_id
)
INSERT INTO inference_logs
  (request_id, conversation_id, message_id, provider, model, stream, status,
   latency_ms, ttft_ms, prompt_tokens, completion_tokens, total_tokens,
   input_preview, output_preview, request_ts, response_ts, received_at, metadata)
SELECT
  'seedconv-' || gen_random_uuid(), s.cid, a.id, s.provider, s.model, true, 'success',
  (450 + floor(random() * 1600))::int,
  (80 + floor(random() * 260))::int,
  (40 + floor(random() * 120))::int,
  (120 + floor(random() * 260))::int,
  (200 + floor(random() * 360))::int,
  s.q, left(s.a, 90),
  now() - make_interval(mins => s.mins_ago),
  now() - make_interval(mins => s.mins_ago) + interval '2 seconds',
  now() - make_interval(mins => s.mins_ago),
  jsonb_build_object('seed', true)
FROM ins_asst a JOIN seed s ON s.cid = a.conversation_id;
