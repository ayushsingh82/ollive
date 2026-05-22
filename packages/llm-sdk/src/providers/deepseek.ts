import type {
  NormalizedRequest,
  ProviderAdapter,
  StreamChunk,
  TokenUsage,
} from '../types.js';
import { parseSSE } from './sse.js';

// DeepSeek exposes an OpenAI-compatible API, so this adapter doubles as a
// template for any OpenAI-compatible endpoint (just change BASE + key).
const BASE = 'https://api.deepseek.com';

interface OpenAIUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

interface OpenAICompletion {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: OpenAIUsage;
}

interface OpenAIStreamChunk {
  choices?: Array<{ delta?: { content?: string } }>;
  usage?: OpenAIUsage;
}

function mapUsage(u?: OpenAIUsage): TokenUsage {
  return {
    promptTokens: u?.prompt_tokens,
    completionTokens: u?.completion_tokens,
    totalTokens: u?.total_tokens,
  };
}

export function createDeepSeekAdapter(apiKey: string, defaultModel: string): ProviderAdapter {
  if (!apiKey) throw new Error('DEEPSEEK_API_KEY is not set');

  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${apiKey}`,
  };

  return {
    name: 'deepseek',
    defaultModel,

    async complete(req: NormalizedRequest) {
      const res = await fetch(`${BASE}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: req.model,
          messages: req.messages,
          temperature: req.temperature,
          max_tokens: req.maxTokens,
          stream: false,
        }),
        signal: req.signal,
      });
      if (!res.ok) throw new Error(`deepseek ${res.status}: ${await safeText(res)}`);
      const data = (await res.json()) as OpenAICompletion;
      return {
        text: data.choices?.[0]?.message?.content ?? '',
        usage: mapUsage(data.usage),
      };
    },

    async *stream(req: NormalizedRequest): AsyncGenerator<StreamChunk> {
      const res = await fetch(`${BASE}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: req.model,
          messages: req.messages,
          temperature: req.temperature,
          max_tokens: req.maxTokens,
          stream: true,
          stream_options: { include_usage: true },
        }),
        signal: req.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`deepseek ${res.status}: ${await safeText(res)}`);
      }

      for await (const payload of parseSSE(res.body)) {
        if (!payload || payload === '[DONE]') continue;
        let chunk: OpenAIStreamChunk;
        try {
          chunk = JSON.parse(payload) as OpenAIStreamChunk;
        } catch {
          continue;
        }
        const delta = chunk.choices?.[0]?.delta?.content ?? '';
        const out: StreamChunk = {};
        if (delta) out.delta = delta;
        if (chunk.usage) out.usage = mapUsage(chunk.usage);
        if (out.delta || out.usage) yield out;
      }
    },
  };
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return '<no body>';
  }
}
