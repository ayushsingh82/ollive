import type { NormalizedRequest, ProviderAdapter, StreamChunk, TokenUsage } from '../types.js';

// A zero-dependency provider that returns a canned, simulated response.
// Lets the whole system be demoed (streaming, cancellation, token usage,
// dashboards) without any external API key or quota.

function buildReply(req: NormalizedRequest): string {
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  return (
    `(mock) You said: "${lastUser.slice(0, 140)}". ` +
    `This is a simulated streaming response from the built-in mock provider, ` +
    `so you can exercise the chat UI, cancellation, and the full inference-logging ` +
    `pipeline end to end without calling a real model.`
  );
}

const estimateTokens = (text: string): number => Math.max(1, Math.round(text.length / 4));

export function createMockAdapter(model = 'mock-echo'): ProviderAdapter {
  return {
    name: 'mock',
    defaultModel: model,

    async complete(req) {
      const text = buildReply(req);
      await delay(150 + Math.random() * 300, req.signal); // simulate latency
      return { text, usage: usageFor(req, text) };
    },

    async *stream(req): AsyncGenerator<StreamChunk> {
      const text = buildReply(req);
      const tokens = text.split(/(\s+)/); // keep whitespace so output reassembles cleanly
      await delay(120, req.signal); // simulate time-to-first-token
      for (const tok of tokens) {
        throwIfAborted(req.signal);
        await delay(25 + Math.random() * 45, req.signal);
        if (tok) yield { delta: tok };
      }
      yield { usage: usageFor(req, text) };
    },
  };
}

function usageFor(req: NormalizedRequest, text: string): TokenUsage {
  const promptTokens = estimateTokens(req.messages.map((m) => m.content).join(' '));
  const completionTokens = estimateTokens(text);
  return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
}

function abortError(): Error {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(abortError());
      },
      { once: true },
    );
  });
}
