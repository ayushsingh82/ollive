import http from 'node:http';
import { hostname } from 'node:os';
import Redis from 'ioredis';
import { insertLogs, waitForDb, type LogEvent } from './db.js';

const STREAM_KEY = 'inference_logs:stream';
const GROUP = 'ingest-workers';
const CONSUMER = `${hostname()}-${process.pid}`;
const BATCH = 100;
const BLOCK_MS = 2000;
const CLAIM_IDLE_MS = 30_000; // reclaim work from consumers that died mid-batch
const HEALTH_PORT = Number(process.env.CONSUMER_PORT ?? 8082);

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
});
redis.on('error', (err) => console.error('[consumer] redis error:', err.message));

const stats = { processed: 0, inserted: 0, deduped: 0, claimed: 0, bad: 0 };
let running = true;

// ioredis returns stream reads as nested arrays; these helpers parse them.
type Entry = [id: string, fields: string[]];

function parseEntries(entries: Entry[]): { ids: string[]; events: LogEvent[] } {
  const ids: string[] = [];
  const events: LogEvent[] = [];
  for (const [id, fields] of entries) {
    ids.push(id);
    const dataIdx = fields.indexOf('data');
    if (dataIdx === -1) {
      stats.bad++;
      continue;
    }
    try {
      events.push(JSON.parse(fields[dataIdx + 1]) as LogEvent);
    } catch {
      stats.bad++; // malformed entry — still acked below to avoid a poison pill
    }
  }
  return { ids, events };
}

async function handle(entries: Entry[]): Promise<void> {
  if (entries.length === 0) return;
  const { ids, events } = parseEntries(entries);
  if (events.length > 0) {
    const inserted = await insertLogs(events); // throws on DB failure -> no ack -> redelivered
    stats.inserted += inserted;
    stats.deduped += events.length - inserted;
    stats.processed += events.length;
  }
  if (ids.length > 0) await redis.xack(STREAM_KEY, GROUP, ...ids);
}

async function ensureGroup(): Promise<void> {
  try {
    // '0' => the group will also pick up any backlog already in the stream.
    await redis.xgroup('CREATE', STREAM_KEY, GROUP, '0', 'MKSTREAM');
    console.log(`[consumer] created group ${GROUP}`);
  } catch (err) {
    if (!(err as Error).message.includes('BUSYGROUP')) throw err;
  }
}

/** Reclaim pending entries left unacked by a crashed consumer. */
async function reclaim(): Promise<void> {
  try {
    const res = (await redis.xautoclaim(
      STREAM_KEY, GROUP, CONSUMER, CLAIM_IDLE_MS, '0-0', 'COUNT', BATCH,
    )) as [string, Entry[], string[]];
    const entries = res[1] ?? [];
    if (entries.length) {
      stats.claimed += entries.length;
      await handle(entries);
    }
  } catch (err) {
    console.error('[consumer] reclaim error:', (err as Error).message);
  }
}

async function loop(): Promise<void> {
  let i = 0;
  while (running) {
    if (++i % 10 === 0) await reclaim(); // periodic crash recovery
    try {
      const res = (await redis.xreadgroup(
        'GROUP', GROUP, CONSUMER, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', STREAM_KEY, '>',
      )) as [string, Entry[]][] | null;
      if (!res) continue; // timed out with no new messages
      for (const [, entries] of res) await handle(entries);
    } catch (err) {
      console.error('[consumer] loop error:', (err as Error).message);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

function startHealthServer(): http.Server {
  return http
    .createServer((req, res) => {
      if (req.url === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, consumer: CONSUMER, stats }));
      } else {
        res.writeHead(404).end();
      }
    })
    .listen(HEALTH_PORT, () => console.log(`[consumer] health on :${HEALTH_PORT}`));
}

async function main() {
  await waitForDb();
  await ensureGroup();
  const server = startHealthServer();
  console.log(`[consumer] ${CONSUMER} draining ${STREAM_KEY}…`);

  const shutdown = async () => {
    console.log('[consumer] shutting down…');
    running = false;
    server.close();
    await redis.quit().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  await loop();
}

main().catch((err) => {
  console.error('[consumer] fatal:', err);
  process.exit(1);
});
