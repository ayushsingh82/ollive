import type {
  NormalizedRequest,
  ProviderAdapter,
  StreamChunk,
  TokenUsage,
  ChatMessage,
} from '../types.js';
import { parseSSE } from './sse.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface GeminiContent {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

interface GeminiUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  usageMetadata?: GeminiUsage;
}

/** Map our role-tagged messages to Gemini's contents + systemInstruction. */
function toGeminiBody(req: NormalizedRequest) {
  const systemParts: string[] = [];
  const contents: GeminiContent[] = [];

  for (const m of req.messages) {
    if (m.role === 'system') {
      systemParts.push(m.content);
    } else {
      contents.push({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      });
    }
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: req.temperature,
      maxOutputTokens: req.maxTokens,
    },
  };
  if (systemParts.length) {
    body.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
  }
  return body;
}

function mapUsage(u?: GeminiUsage): TokenUsage {
  return {
    promptTokens: u?.promptTokenCount,
    completionTokens: u?.candidatesTokenCount,
    totalTokens: u?.totalTokenCount,
  };
}

export function createGeminiAdapter(apiKey: string, defaultModel: string): ProviderAdapter {
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');

  return {
    name: 'gemini',
    defaultModel,

    async complete(req: NormalizedRequest) {
      const res = await fetch(
        `${BASE}/models/${req.model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(toGeminiBody(req)),
          signal: req.signal,
        },
      );
      if (!res.ok) {
        throw new Error(`gemini ${res.status}: ${await safeText(res)}`);
      }
      const data = (await res.json()) as GeminiResponse;
      const text =
        data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      return { text, usage: mapUsage(data.usageMetadata) };
    },

    async *stream(req: NormalizedRequest): AsyncGenerator<StreamChunk> {
      const res = await fetch(
        `${BASE}/models/${req.model}:streamGenerateContent?alt=sse&key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(toGeminiBody(req)),
          signal: req.signal,
        },
      );
      if (!res.ok || !res.body) {
        throw new Error(`gemini ${res.status}: ${await safeText(res)}`);
      }

      for await (const payload of parseSSE(res.body)) {
        if (!payload) continue;
        let chunk: GeminiResponse;
        try {
          chunk = JSON.parse(payload) as GeminiResponse;
        } catch {
          continue;
        }
        const delta =
          chunk.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        const out: StreamChunk = {};
        if (delta) out.delta = delta;
        if (chunk.usageMetadata) out.usage = mapUsage(chunk.usageMetadata);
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

// Helper kept here so the SDK index can build messages without importing types twice.
export type { ChatMessage };
