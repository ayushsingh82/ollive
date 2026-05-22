import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { inferenceLogSchema, batchSchema } from './schema.js';
import { publish, streamInfo } from './stream.js';
import { waitForDb } from './db.js';
import { getSummary, getByProvider, getTimeseries, getRecentLogs } from './metrics.js';

const PORT = Number(process.env.INGESTION_PORT ?? 8081);
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// --- health ---------------------------------------------------------------
app.get('/healthz', async (_req, res) => {
  res.json({ ok: true, stream: await streamInfo() });
});

// --- ingestion (producer) -------------------------------------------------
// Validate, publish to the Redis stream, return 202. Persistence is handled
// asynchronously by the consumer service.
app.post('/v1/logs', async (req, res, next) => {
  try {
    const parsed = inferenceLogSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid log', details: parsed.error.flatten() });
    }
    await publish([parsed.data]);
    res.status(202).json({ accepted: 1 });
  } catch (err) {
    next(err);
  }
});

app.post('/v1/logs/batch', async (req, res, next) => {
  try {
    const parsed = batchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid batch', details: parsed.error.flatten() });
    }
    await publish(parsed.data.events);
    res.status(202).json({ accepted: parsed.data.events.length });
  } catch (err) {
    next(err);
  }
});

// --- dashboard read API ---------------------------------------------------
const windowQ = z.coerce.number().int().min(1).max(10080).default(60);

app.get('/v1/metrics', async (req, res, next) => {
  try {
    const windowMin = windowQ.parse(req.query.window);
    const [summary, byProvider, timeseries] = await Promise.all([
      getSummary(windowMin),
      getByProvider(windowMin),
      getTimeseries(windowMin),
    ]);
    res.json({ summary, byProvider, timeseries });
  } catch (err) {
    next(err);
  }
});

app.get('/v1/logs', async (req, res, next) => {
  try {
    const limit = z.coerce.number().int().min(1).max(500).default(50).parse(req.query.limit);
    res.json({ logs: await getRecentLogs(limit) });
  } catch (err) {
    next(err);
  }
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[ingestion] error:', err.message);
  res.status(500).json({ error: 'internal error' });
});

async function main() {
  await waitForDb();
  app.listen(PORT, () => console.log(`[ingestion] producer listening on :${PORT}`));
}

main().catch((err) => {
  console.error('[ingestion] fatal:', err);
  process.exit(1);
});
