import { randomUUID } from 'node:crypto';
import type {
  ChatRequest,
  ChatResult,
  InferenceLogEvent,
  NormalizedRequest,
  Provider,
  ProviderAdapter,
  TokenUsage,
} from './types.js';
import { createGeminiAdapter } from './providers/gemini.js';
import { createDeepSeekAdapter } from './providers/deepseek.js';
import { createMockAdapter } from './providers/mock.js';
import { LogShipper } from './log-shipper.js';
import { toPreview } from './redact.js';

export * from './types.js';
export { redactPII } from './redact.js';

export interface LLMClientConfig {
  defaultProvider: Provider;
  /** Where inference logs are shipped. If omitted, logging is disabled. */
  ingestionUrl?: string;
  gemini?: { apiKey: string; model?: string };
  deepseek?: { apiKey: string; model?: string };
  /** Register the built-in mock provider (no API key needed). Default true. */
  enableMock?: boolean;
  /** Redact PII from stored previews. Default true. */
  redactPII?: boolean;
  /** Max chars kept for input/output previews. Default 500. */
  previewMaxChars?: number;
  defaults?: { temperature?: number; maxTokens?: number };
}

const DEFAULT_TEMPERATURE = 0.7;
const DEFAULT_MAX_TOKENS = 1024;

export class LLMClient {
  private adapters = new Map<Provider, ProviderAdapter>();
  private shipper: LogShipper | null;
  private readonly cfg: LLMClientConfig;

  constructor(cfg: LLMClientConfig) {
    this.cfg = cfg;
    if (cfg.gemini?.apiKey) {
      this.adapters.set(
        'gemini',
        createGeminiAdapter(cfg.gemini.apiKey, cfg.gemini.model ?? 'gemini-2.0-flash'),
      );
    }
    if (cfg.deepseek?.apiKey) {
      this.adapters.set(
        'deepseek',
        createDeepSeekAdapter(cfg.deepseek.apiKey, cfg.deepseek.model ?? 'deepseek-chat'),
      );
    }
    if (cfg.enableMock !== false) {
      this.adapters.set('mock', createMockAdapter());
    }
    this.shipper = cfg.ingestionUrl ? new LogShipper({ ingestionUrl: cfg.ingestionUrl }) : null;
  }

  /** Which providers actually have credentials configured. */
  availableProviders(): Provider[] {
    return [...this.adapters.keys()];
  }

  private resolve(req: ChatRequest): { adapter: ProviderAdapter; normalized: NormalizedRequest } {
    const providerName = req.provider ?? this.cfg.defaultProvider;
    const adapter = this.adapters.get(providerName);
    if (!adapter) {
      throw new Error(
        `Provider "${providerName}" is not configured. Available: ${this.availableProviders().join(', ') || 'none'}`,
      );
    }
    const normalized: NormalizedRequest = {
      model: req.model ?? adapter.defaultModel,
      messages: req.messages,
      temperature: req.temperature ?? this.cfg.defaults?.temperature ?? DEFAULT_TEMPERATURE,
      maxTokens: req.maxTokens ?? this.cfg.defaults?.maxTokens ?? DEFAULT_MAX_TOKENS,
      signal: req.signal,
    };
    return { adapter, normalized };
  }

  /** Non-streaming completion. */
  async chat(req: ChatRequest): Promise<ChatResult> {
    const { adapter, normalized } = this.resolve(req);
    const requestId = randomUUID();
    const requestTs = new Date();
    const start = performance.now();

    try {
      const { text, usage } = await adapter.complete(normalized);
      const latencyMs = Math.round(performance.now() - start);
      this.log(buildEvent({
        requestId, req, adapter, normalized, status: 'success', usage,
        latencyMs, requestTs, inputText: lastUser(req), outputText: text,
        redact: this.cfg.redactPII !== false,
        previewMaxChars: this.cfg.previewMaxChars ?? 500,
      }));
      req.onComplete?.({ requestId, provider: adapter.name, model: normalized.model, usage, latencyMs });
      return { text, provider: adapter.name, model: normalized.model, usage, latencyMs, requestId };
    } catch (err) {
      this.logError(err, { requestId, req, adapter, normalized, requestTs, start });
      throw err;
    }
  }

  /**
   * Streaming completion. Yields text deltas; ships a single log when the
   * stream finishes (or errors / is cancelled).
   */
  async *chatStream(req: ChatRequest): AsyncGenerator<string, void, unknown> {
    const { adapter, normalized } = this.resolve(req);
    const requestId = randomUUID();
    const requestTs = new Date();
    const start = performance.now();

    let acc = '';
    let usage: TokenUsage = {};
    let ttftMs: number | undefined;

    try {
      for await (const chunk of adapter.stream(normalized)) {
        if (chunk.delta) {
          if (ttftMs === undefined) ttftMs = Math.round(performance.now() - start);
          acc += chunk.delta;
          yield chunk.delta;
        }
        if (chunk.usage) usage = chunk.usage;
      }
      const latencyMs = Math.round(performance.now() - start);
      this.log(buildEvent({
        requestId, req, adapter, normalized, status: 'success', usage,
        latencyMs, ttftMs, requestTs, inputText: lastUser(req), outputText: acc,
        redact: this.cfg.redactPII !== false,
        previewMaxChars: this.cfg.previewMaxChars ?? 500,
        stream: true,
      }));
      req.onComplete?.({ requestId, provider: adapter.name, model: normalized.model, usage, latencyMs, ttftMs });
    } catch (err) {
      this.logError(err, { requestId, req, adapter, normalized, requestTs, start, ttftMs, partial: acc, stream: true });
      throw err;
    }
  }

  /** Flush any buffered logs (call on graceful shutdown). */
  async flush(): Promise<void> {
    await this.shipper?.flush();
  }

  private log(event: InferenceLogEvent): void {
    this.shipper?.ship(event);
  }

  private logError(
    err: unknown,
    ctx: {
      requestId: string;
      req: ChatRequest;
      adapter: ProviderAdapter;
      normalized: NormalizedRequest;
      requestTs: Date;
      start: number;
      ttftMs?: number;
      partial?: string;
      stream?: boolean;
    },
  ): void {
    const e = err as Error;
    const cancelled = e?.name === 'AbortError' || ctx.req.signal?.aborted;
    this.log(buildEvent({
      requestId: ctx.requestId,
      req: ctx.req,
      adapter: ctx.adapter,
      normalized: ctx.normalized,
      status: cancelled ? 'cancelled' : 'error',
      usage: {},
      latencyMs: Math.round(performance.now() - ctx.start),
      ttftMs: ctx.ttftMs,
      requestTs: ctx.requestTs,
      inputText: lastUser(ctx.req),
      outputText: ctx.partial ?? '',
      errorType: cancelled ? 'cancelled' : e?.name ?? 'Error',
      errorMessage: e?.message,
      redact: this.cfg.redactPII !== false,
      previewMaxChars: this.cfg.previewMaxChars ?? 500,
      stream: ctx.stream ?? false,
    }));
  }
}

export function createLLMClient(cfg: LLMClientConfig): LLMClient {
  return new LLMClient(cfg);
}

// ---- helpers ---------------------------------------------------------------

function lastUser(req: ChatRequest): string {
  for (let i = req.messages.length - 1; i >= 0; i--) {
    if (req.messages[i].role === 'user') return req.messages[i].content;
  }
  return req.messages.at(-1)?.content ?? '';
}

function buildEvent(args: {
  requestId: string;
  req: ChatRequest;
  adapter: ProviderAdapter;
  normalized: NormalizedRequest;
  status: 'success' | 'error' | 'cancelled';
  usage: TokenUsage;
  latencyMs: number;
  ttftMs?: number;
  requestTs: Date;
  inputText: string;
  outputText: string;
  errorType?: string;
  errorMessage?: string;
  redact: boolean;
  previewMaxChars: number;
  stream?: boolean;
}): InferenceLogEvent {
  const previewOpts = { maxChars: args.previewMaxChars, redact: args.redact };
  return {
    requestId: args.requestId,
    conversationId: args.req.sessionId,
    messageId: args.req.messageId,
    provider: args.adapter.name,
    model: args.normalized.model,
    stream: args.stream ?? false,
    status: args.status,
    errorType: args.errorType,
    errorMessage: args.errorMessage ? args.errorMessage.slice(0, 500) : undefined,
    latencyMs: args.latencyMs,
    ttftMs: args.ttftMs,
    promptTokens: args.usage.promptTokens,
    completionTokens: args.usage.completionTokens,
    totalTokens: args.usage.totalTokens,
    inputPreview: toPreview(args.inputText, previewOpts),
    outputPreview: args.outputText ? toPreview(args.outputText, previewOpts) : undefined,
    requestTs: args.requestTs.toISOString(),
    responseTs: new Date().toISOString(),
    metadata: {
      temperature: args.normalized.temperature,
      maxTokens: args.normalized.maxTokens,
      ...args.req.metadata,
    },
  };
}
