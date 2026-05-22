import type { Provider } from '@llm/sdk';

export const config = {
  port: Number(process.env.CHATBOT_PORT ?? 8080),
  ingestionUrl: process.env.INGESTION_URL ?? 'http://localhost:8081',
  defaultProvider: (process.env.DEFAULT_PROVIDER ?? 'gemini') as Provider,
  gemini: {
    apiKey: process.env.GEMINI_API_KEY ?? '',
    model: process.env.GEMINI_MODEL ?? 'gemini-2.0-flash',
  },
  deepseek: {
    apiKey: process.env.DEEPSEEK_API_KEY ?? '',
    model: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
  },
  redactPII: (process.env.REDACT_PII ?? 'true') !== 'false',
  contextWindow: Number(process.env.CONTEXT_WINDOW ?? 10),
  previewMaxChars: Number(process.env.PREVIEW_MAX_CHARS ?? 500),
  systemPrompt:
    'You are a concise, helpful assistant. Keep answers focused and to the point.',
};
