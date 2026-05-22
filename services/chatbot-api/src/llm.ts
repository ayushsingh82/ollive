import { createLLMClient } from '@llm/sdk';
import { config } from './config.js';

// Single shared SDK client. Only providers with an API key configured are
// registered; the others simply won't appear in availableProviders().
export const llm = createLLMClient({
  defaultProvider: config.defaultProvider,
  ingestionUrl: config.ingestionUrl,
  gemini: config.gemini.apiKey ? config.gemini : undefined,
  deepseek: config.deepseek.apiKey ? config.deepseek : undefined,
  redactPII: config.redactPII,
  previewMaxChars: config.previewMaxChars,
});

if (llm.availableProviders().length === 0) {
  console.warn(
    '[chatbot-api] WARNING: no provider API keys configured. ' +
      'Set GEMINI_API_KEY or DEEPSEEK_API_KEY in .env',
  );
} else {
  console.log(`[chatbot-api] providers available: ${llm.availableProviders().join(', ')}`);
}
