import { z } from 'zod';

// Validation contract for incoming inference logs. The SDK is the only
// expected producer, but we validate strictly anyway — ingestion must never
// trust its input. Unknown fields are dropped (not an error) so the SDK can
// evolve ahead of the pipeline.

export const inferenceLogSchema = z.object({
  requestId: z.string().min(1).max(128),
  conversationId: z.string().uuid().optional(),
  messageId: z.string().uuid().optional(),
  provider: z.string().min(1).max(64),
  model: z.string().min(1).max(128),
  stream: z.boolean().default(false),
  status: z.enum(['success', 'error', 'cancelled']),
  errorType: z.string().max(128).optional(),
  errorMessage: z.string().max(2000).optional(),
  latencyMs: z.number().int().nonnegative().optional(),
  ttftMs: z.number().int().nonnegative().optional(),
  promptTokens: z.number().int().nonnegative().optional(),
  completionTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  inputPreview: z.string().max(4000).optional(),
  outputPreview: z.string().max(4000).optional(),
  requestTs: z.string().datetime(),
  responseTs: z.string().datetime().optional(),
  metadata: z.record(z.unknown()).default({}),
});

export type ValidatedLog = z.infer<typeof inferenceLogSchema>;

export const batchSchema = z.object({
  events: z.array(inferenceLogSchema).min(1).max(500),
});
