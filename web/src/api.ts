// Thin typed client for the chatbot-api (/api) and ingestion read API (/ingest-api).
// In dev these are proxied by Vite; in prod by nginx.

const CHAT = '/api';
const INGEST = '/ingest-api';

export interface Conversation {
  id: string;
  title: string | null;
  status: 'active' | 'cancelled' | 'archived';
  provider: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

export interface ProviderInfo {
  id: string;
  available: boolean;
  models: string[];
}
export interface ProvidersResponse {
  default: string;
  providers: ProviderInfo[];
}

export interface InferenceMeta {
  requestId: string;
  provider: string;
  model: string;
  usage: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
  latencyMs: number;
  ttftMs?: number;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  created_at: string;
  meta?: InferenceMeta; // populated client-side from the stream's `done` event
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export const api = {
  providers: () => fetch(`${CHAT}/v1/providers`).then(json<ProvidersResponse>),

  listConversations: () =>
    fetch(`${CHAT}/v1/conversations`).then(json<{ conversations: Conversation[] }>),

  createConversation: () =>
    fetch(`${CHAT}/v1/conversations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(
      json<Conversation>,
    ),

  getConversation: (id: string) =>
    fetch(`${CHAT}/v1/conversations/${id}`).then(json<{ conversation: Conversation; messages: Message[] }>),

  sendMessage: (id: string, content: string, provider?: string) =>
    fetch(`${CHAT}/v1/conversations/${id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content, provider }),
    }).then(json),

  cancelConversation: (id: string) =>
    fetch(`${CHAT}/v1/conversations/${id}/cancel`, { method: 'POST' }).then(json),

  deleteConversation: (id: string) =>
    fetch(`${CHAT}/v1/conversations/${id}`, { method: 'DELETE' }).then(json),

  metrics: (windowMin: number) =>
    fetch(`${INGEST}/v1/metrics?window=${windowMin}`).then(json<MetricsResponse>),

  recentLogs: (limit = 50) =>
    fetch(`${INGEST}/v1/logs?limit=${limit}`).then(json<{ logs: LogRow[] }>),

  health: async (): Promise<{ chatbot: boolean; ingestion: boolean }> => {
    const ok = async (url: string) => {
      try {
        return (await fetch(url)).ok;
      } catch {
        return false;
      }
    };
    const [chatbot, ingestion] = await Promise.all([ok(`${CHAT}/healthz`), ok(`${INGEST}/healthz`)]);
    return { chatbot, ingestion };
  },
};

// --- streaming chat over fetch (EventSource only supports GET) -------------
export interface StreamHandlers {
  onMeta?: (m: { messageId: string; provider: string; model?: string }) => void;
  onDelta: (text: string) => void;
  onDone?: (m: { messageId: string; text: string; meta?: InferenceMeta }) => void;
  onCancelled?: (m: { text: string }) => void;
  onError?: (message: string) => void;
}

export function streamChat(
  id: string,
  content: string,
  opts: { provider?: string; model?: string },
  handlers: StreamHandlers,
): AbortController {
  const ctrl = new AbortController();

  (async () => {
    const res = await fetch(`${CHAT}/v1/conversations/${id}/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content, provider: opts.provider, model: opts.model }),
      signal: ctrl.signal,
    });
    if (!res.body) {
      handlers.onError?.('no response body');
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      // SSE events are separated by a blank line.
      let sep: number;
      while ((sep = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, sep);
        buf = buf.slice(sep + 2);
        const ev = parseEvent(raw);
        if (!ev) continue;
        dispatch(ev.event, ev.data, handlers);
      }
    }
  })().catch((err) => {
    if (ctrl.signal.aborted) return; // client-side cancel; UI already handled
    handlers.onError?.((err as Error).message);
  });

  return ctrl;
}

function parseEvent(raw: string): { event: string; data: string } | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}

function dispatch(event: string, data: string, h: StreamHandlers) {
  let payload: any;
  try {
    payload = JSON.parse(data);
  } catch {
    return;
  }
  switch (event) {
    case 'meta': h.onMeta?.(payload); break;
    case 'delta': h.onDelta(payload.text); break;
    case 'done': h.onDone?.(payload); break;
    case 'cancelled': h.onCancelled?.(payload); break;
    case 'error': h.onError?.(payload.message); break;
  }
}

// --- dashboard types ------------------------------------------------------
export interface MetricsResponse {
  summary: {
    windowMinutes: number;
    total: number;
    success: number;
    errors: number;
    cancelled: number;
    errorRate: number;
    throughputPerMin: number;
    latency: { p50: number | null; p95: number | null; p99: number | null; avg: number | null };
    avgTtftMs: number | null;
    totalTokens: number;
  };
  byProvider: Array<{ provider: string; model: string; calls: number; errors: number; avgMs: number | null; totalTokens: number }>;
  timeseries: Array<{ bucket: string; calls: number; errors: number; avgMs: number | null; p95Ms: number | null }>;
}

export interface LogRow {
  request_id: string;
  conversation_id: string | null;
  provider: string;
  model: string;
  stream: boolean;
  status: string;
  error_type: string | null;
  latency_ms: number | null;
  ttft_ms: number | null;
  total_tokens: number | null;
  input_preview: string | null;
  output_preview: string | null;
  received_at: string;
}
