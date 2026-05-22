import Redis from 'ioredis';
import type { ValidatedLog } from './schema.js';

// Redis Streams is our durable event bus. Ingestion is the *producer*: it
// validates and XADDs each event, then returns 202. The consumer service reads
// the stream via a consumer group and writes to Postgres. This decouples
// receipt from persistence and survives a consumer (or DB) outage — events sit
// durably in the stream until acked.

export const STREAM_KEY = 'inference_logs:stream';
// Approx cap so the stream can't grow unbounded if the consumer falls behind.
const MAXLEN = 1_000_000;

export const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
  lazyConnect: false,
});

redis.on('error', (err) => console.error('[ingestion] redis error:', err.message));

/** Publish a batch of events to the stream. Resolves once Redis has them. */
export async function publish(events: ValidatedLog[]): Promise<void> {
  const pipeline = redis.pipeline();
  for (const e of events) {
    pipeline.xadd(STREAM_KEY, 'MAXLEN', '~', MAXLEN, '*', 'data', JSON.stringify(e));
  }
  await pipeline.exec();
}

export async function streamInfo(): Promise<{ length: number }> {
  try {
    const length = (await redis.xlen(STREAM_KEY)) ?? 0;
    return { length };
  } catch {
    return { length: -1 };
  }
}
