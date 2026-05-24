import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { waitForDb } from './db.js';
import { llm } from './llm.js';
import { conversationsRouter } from './routes/conversations.js';
import { chatRouter } from './routes/chat.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/healthz', (_req, res) => res.json({ ok: true }));

// What the UI uses to populate the provider/model picker. Returns the full
// catalog with an `available` flag (a provider is available only if its API key
// is configured) so the UI can show unavailable ones as "API key required".
const PROVIDER_CATALOG: Array<{ id: string; models: string[] }> = [
  { id: 'gemini', models: ['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.0-flash-lite'] },
  { id: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { id: 'mock', models: ['mock-echo'] },
];

app.get('/v1/providers', (_req, res) => {
  const available = new Set(llm.availableProviders());
  res.json({
    default: config.defaultProvider,
    providers: PROVIDER_CATALOG.map((p) => ({
      id: p.id,
      available: available.has(p.id as never),
      models: p.models,
    })),
  });
});

// Both routers share the /v1/conversations base; their paths don't overlap.
app.use('/v1/conversations', conversationsRouter);
app.use('/v1/conversations', chatRouter);

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[chatbot-api] error:', err.message);
  res.status(500).json({ error: 'internal error', message: err.message });
});

async function main() {
  await waitForDb();
  const server = app.listen(config.port, () =>
    console.log(`[chatbot-api] listening on :${config.port}`),
  );

  const shutdown = async () => {
    console.log('[chatbot-api] shutting down, flushing logs…');
    server.close();
    await llm.flush();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('[chatbot-api] fatal:', err);
  process.exit(1);
});
