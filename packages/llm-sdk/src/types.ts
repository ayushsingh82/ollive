// Shared types for the LLM SDK wrapper.

export type Provider = 'gemini' | 'deepseek' | 'mock';

export type Role = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: Role;
  content: string;
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

/** What a caller passes to client.chat() / client.chatStream(). */
export interface ChatRequest {
  messages: ChatMessage[];
  provider?: Provider;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** Conversation/session id — copied onto the inference log. */
  sessionId?: string;
  /** Pre-allocated assistant message id, so the log can link to the row. */
  messageId?: string;
  /** Caller can cancel an in-flight call (used by the chatbot cancel feature). */
  signal?: AbortSignal;
  /** Free-form extra fields merged into the log's `metadata` JSONB. */
  metadata?: Record<string, unknown>;
  /** Called once on success with timing/usage — lets the caller surface it in the UI. */
  onComplete?: (summary: CompletionSummary) => void;
}

export interface CompletionSummary {
  requestId: string;
  provider: Provider;
  model: string;
  usage: TokenUsage;
  latencyMs: number;
  ttftMs?: number;
}

/** Provider-agnostic request after defaults are applied. */
export interface NormalizedRequest {
  model: string;
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
}

export interface StreamChunk {
  /** Incremental text delta. */
  delta?: string;
  /** Usage is usually only known on the final chunk. */
  usage?: TokenUsage;
}

/** Each provider implements this minimal surface. */
export interface ProviderAdapter {
  readonly name: Provider;
  readonly defaultModel: string;
  complete(req: NormalizedRequest): Promise<{ text: string; usage: TokenUsage }>;
  stream(req: NormalizedRequest): AsyncGenerator<StreamChunk, void, unknown>;
}

export interface ChatResult {
  text: string;
  provider: Provider;
  model: string;
  usage: TokenUsage;
  latencyMs: number;
  ttftMs?: number;
  requestId: string;
}

/** The payload shape sent to the ingestion endpoint. */
export interface InferenceLogEvent {
  requestId: string;
  conversationId?: string;
  messageId?: string;
  provider: Provider;
  model: string;
  stream: boolean;
  status: 'success' | 'error' | 'cancelled';
  errorType?: string;
  errorMessage?: string;
  latencyMs?: number;
  ttftMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  inputPreview?: string;
  outputPreview?: string;
  requestTs: string; // ISO
  responseTs?: string; // ISO
  metadata?: Record<string, unknown>;
}
