import type { InferenceLogEvent } from './types.js';

export interface LogShipperOptions {
  ingestionUrl: string;
  /** Flush when this many events are buffered. */
  maxBatch?: number;
  /** Flush at least this often (ms), for near-real-time delivery. */
  flushIntervalMs?: number;
  /** Retry attempts per batch before dropping. */
  maxRetries?: number;
}

/**
 * Fire-and-forget log shipper.
 *
 * Design goals:
 *  - NEVER block or fail the user-facing LLM call. ship() just enqueues.
 *  - Near-real-time: flush on a short interval OR when the batch fills up.
 *  - Resilient: retry with backoff, then drop (and warn) rather than grow
 *    unboundedly. Logging is best-effort telemetry, not a transaction.
 */
export class LogShipper {
  private buffer: InferenceLogEvent[] = [];
  private timer: NodeJS.Timeout | null = null;
  private readonly url: string;
  private readonly maxBatch: number;
  private readonly flushIntervalMs: number;
  private readonly maxRetries: number;

  constructor(opts: LogShipperOptions) {
    this.url = opts.ingestionUrl.replace(/\/$/, '');
    this.maxBatch = opts.maxBatch ?? 20;
    this.flushIntervalMs = opts.flushIntervalMs ?? 1000;
    this.maxRetries = opts.maxRetries ?? 3;
  }

  ship(event: InferenceLogEvent): void {
    this.buffer.push(event);
    if (this.buffer.length >= this.maxBatch) {
      void this.flush();
    } else {
      this.ensureTimer();
    }
  }

  private ensureTimer(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.flushIntervalMs);
    // don't keep the process alive just for a pending flush
    this.timer.unref?.();
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0) return;
    const batch = this.buffer.splice(0, this.buffer.length);
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await fetch(`${this.url}/v1/logs/batch`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ events: batch }),
        });
        if (res.ok) return;
        // 4xx = malformed/our bug; retrying won't help, so drop.
        if (res.status >= 400 && res.status < 500) {
          console.warn(`[log-shipper] dropping ${batch.length} events: HTTP ${res.status}`);
          return;
        }
        throw new Error(`HTTP ${res.status}`);
      } catch (err) {
        if (attempt === this.maxRetries) {
          console.warn(
            `[log-shipper] dropping ${batch.length} events after ${attempt + 1} attempts:`,
            (err as Error).message,
          );
          return;
        }
        await sleep(200 * 2 ** attempt); // 200ms, 400ms, 800ms…
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
