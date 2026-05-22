import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });

// Shape of an event as it arrives off the stream (already validated by ingestion).
export interface LogEvent {
  requestId: string;
  conversationId?: string;
  messageId?: string;
  provider: string;
  model: string;
  stream?: boolean;
  status: 'success' | 'error' | 'cancelled';
  errorType?: string;
  errorMessage?: string;
  latencyMs?: number;
  ttftMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  inputPreview?: string;
  outputPreview?: string;
  requestTs: string;
  responseTs?: string;
  metadata?: Record<string, unknown>;
}

export async function waitForDb(retries = 30): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error('database not reachable');
}

/**
 * Bulk-insert a batch in one multi-row INSERT. ON CONFLICT (request_id) makes
 * the consumer idempotent — safe under at-least-once redelivery.
 * Returns rows actually inserted (excludes deduped).
 */
export async function insertLogs(logs: LogEvent[]): Promise<number> {
  if (logs.length === 0) return 0;

  const cols = [
    'request_id', 'conversation_id', 'message_id', 'provider', 'model', 'stream',
    'status', 'error_type', 'error_message', 'latency_ms', 'ttft_ms',
    'prompt_tokens', 'completion_tokens', 'total_tokens',
    'input_preview', 'output_preview', 'request_ts', 'response_ts', 'metadata',
  ];

  const values: unknown[] = [];
  const rows: string[] = [];

  logs.forEach((l, i) => {
    const base = i * cols.length;
    rows.push(`(${cols.map((_, j) => `$${base + j + 1}`).join(', ')})`);
    values.push(
      l.requestId,
      l.conversationId ?? null,
      l.messageId ?? null,
      l.provider,
      l.model,
      l.stream ?? false,
      l.status,
      l.errorType ?? null,
      l.errorMessage ?? null,
      l.latencyMs ?? null,
      l.ttftMs ?? null,
      l.promptTokens ?? null,
      l.completionTokens ?? null,
      l.totalTokens ?? null,
      l.inputPreview ?? null,
      l.outputPreview ?? null,
      l.requestTs,
      l.responseTs ?? null,
      JSON.stringify(l.metadata ?? {}),
    );
  });

  const sql = `
    INSERT INTO inference_logs (${cols.join(', ')})
    VALUES ${rows.join(', ')}
    ON CONFLICT (request_id) DO NOTHING
  `;
  const res = await pool.query(sql, values);
  return res.rowCount ?? 0;
}
