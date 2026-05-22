import { pool } from './db.js';

// Read-side queries powering the dashboard. All are scoped to a time window
// (minutes) and lean on the indexes declared in db/init.sql.

export async function getSummary(windowMin: number) {
  const { rows } = await pool.query(
    `
    SELECT
      count(*)                                                   AS total,
      count(*) FILTER (WHERE status = 'success')                 AS success,
      count(*) FILTER (WHERE status = 'error')                   AS errors,
      count(*) FILTER (WHERE status = 'cancelled')               AS cancelled,
      percentile_cont(0.5)  WITHIN GROUP (ORDER BY latency_ms)   AS p50_ms,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)   AS p95_ms,
      percentile_cont(0.99) WITHIN GROUP (ORDER BY latency_ms)   AS p99_ms,
      avg(latency_ms)                                            AS avg_ms,
      avg(ttft_ms) FILTER (WHERE ttft_ms IS NOT NULL)            AS avg_ttft_ms,
      coalesce(sum(total_tokens), 0)                             AS total_tokens
    FROM inference_logs
    WHERE received_at > now() - make_interval(mins => $1)
    `,
    [windowMin],
  );
  const r = rows[0];
  const total = Number(r.total);
  return {
    windowMinutes: windowMin,
    total,
    success: Number(r.success),
    errors: Number(r.errors),
    cancelled: Number(r.cancelled),
    errorRate: total ? Number(r.errors) / total : 0,
    throughputPerMin: total / windowMin,
    latency: {
      p50: numOrNull(r.p50_ms),
      p95: numOrNull(r.p95_ms),
      p99: numOrNull(r.p99_ms),
      avg: numOrNull(r.avg_ms),
    },
    avgTtftMs: numOrNull(r.avg_ttft_ms),
    totalTokens: Number(r.total_tokens),
  };
}

export async function getByProvider(windowMin: number) {
  const { rows } = await pool.query(
    `
    SELECT provider, model,
           count(*)                                          AS calls,
           count(*) FILTER (WHERE status = 'error')          AS errors,
           round(avg(latency_ms))                            AS avg_ms,
           coalesce(sum(total_tokens), 0)                    AS total_tokens
    FROM inference_logs
    WHERE received_at > now() - make_interval(mins => $1)
    GROUP BY provider, model
    ORDER BY calls DESC
    `,
    [windowMin],
  );
  return rows.map((r) => ({
    provider: r.provider,
    model: r.model,
    calls: Number(r.calls),
    errors: Number(r.errors),
    avgMs: numOrNull(r.avg_ms),
    totalTokens: Number(r.total_tokens),
  }));
}

/** Per-minute buckets for the latency / throughput / error charts. */
export async function getTimeseries(windowMin: number) {
  const { rows } = await pool.query(
    `
    SELECT date_trunc('minute', received_at)                  AS bucket,
           count(*)                                           AS calls,
           count(*) FILTER (WHERE status = 'error')           AS errors,
           round(avg(latency_ms))                             AS avg_ms,
           round(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)) AS p95_ms
    FROM inference_logs
    WHERE received_at > now() - make_interval(mins => $1)
    GROUP BY bucket
    ORDER BY bucket
    `,
    [windowMin],
  );
  return rows.map((r) => ({
    bucket: r.bucket,
    calls: Number(r.calls),
    errors: Number(r.errors),
    avgMs: numOrNull(r.avg_ms),
    p95Ms: numOrNull(r.p95_ms),
  }));
}

export async function getRecentLogs(limit: number) {
  const { rows } = await pool.query(
    `
    SELECT request_id, conversation_id, provider, model, stream, status,
           error_type, latency_ms, ttft_ms, total_tokens,
           input_preview, output_preview, received_at
    FROM inference_logs
    ORDER BY received_at DESC
    LIMIT $1
    `,
    [limit],
  );
  return rows;
}

function numOrNull(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}
