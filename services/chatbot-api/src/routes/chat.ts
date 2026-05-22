import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { ChatMessage, CompletionSummary, Provider } from '@llm/sdk';
import * as db from '../db.js';
import { llm } from '../llm.js';
import { config } from '../config.js';
import { register, release } from '../inflight.js';

export const chatRouter = Router();

interface ChatBody {
  content?: string;
  provider?: Provider;
  model?: string;
}

/** Build the prompt: system instruction + recent context window. */
async function buildMessages(conversationId: string): Promise<ChatMessage[]> {
  const context = await db.getContext(conversationId, config.contextWindow);
  return [{ role: 'system', content: config.systemPrompt }, ...context];
}

function titleFrom(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > 60 ? t.slice(0, 60) + '…' : t;
}

// --- Non-streaming: POST /v1/conversations/:id/messages -------------------
chatRouter.post('/:id/messages', async (req, res, next) => {
  const conversationId = req.params.id;
  try {
    const body = req.body as ChatBody;
    const content = body.content?.trim();
    if (!content) return res.status(400).json({ error: 'content is required' });

    const conversation = await db.getConversation(conversationId);
    if (!conversation) return res.status(404).json({ error: 'conversation not found' });

    const userMsg = await db.addMessage(conversationId, 'user', content);
    await db.setStatus(conversationId, 'active'); // resuming a cancelled convo re-activates it

    const messages = await buildMessages(conversationId);
    const assistantId = randomUUID();
    const ctrl = register(conversationId);

    try {
      const result = await llm.chat({
        messages,
        provider: body.provider,
        model: body.model,
        sessionId: conversationId,
        messageId: assistantId,
        signal: ctrl.signal,
      });
      const assistantMsg = await db.addMessage(conversationId, 'assistant', result.text, {
        id: assistantId,
        tokenCount: result.usage.completionTokens,
      });
      await db.setConversationMeta(
        conversationId,
        result.provider,
        result.model,
        conversation.title ? undefined : titleFrom(content),
      );
      res.json({ userMessage: userMsg, assistantMessage: assistantMsg, usage: result.usage, latencyMs: result.latencyMs });
    } finally {
      release(conversationId, ctrl);
    }
  } catch (err) {
    next(err);
  }
});

// --- Streaming: POST /v1/conversations/:id/stream (SSE) -------------------
chatRouter.post('/:id/stream', async (req, res) => {
  const conversationId = req.params.id;
  const body = req.body as ChatBody;
  const content = body.content?.trim();

  // SSE setup
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  const send = (event: string, data: unknown) =>
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  if (!content) {
    send('error', { message: 'content is required' });
    return res.end();
  }

  const conversation = await db.getConversation(conversationId);
  if (!conversation) {
    send('error', { message: 'conversation not found' });
    return res.end();
  }

  await db.addMessage(conversationId, 'user', content);
  await db.setStatus(conversationId, 'active');

  const messages = await buildMessages(conversationId);
  const assistantId = randomUUID();
  const ctrl = register(conversationId);

  // If the client disconnects, abort the upstream LLM call.
  req.on('close', () => ctrl.abort());

  const provider = body.provider ?? config.defaultProvider;
  const model = body.model;
  send('meta', { messageId: assistantId, conversationId, provider, model });

  let acc = '';
  let summary: CompletionSummary | undefined;
  try {
    for await (const delta of llm.chatStream({
      messages,
      provider: body.provider,
      model,
      sessionId: conversationId,
      messageId: assistantId,
      signal: ctrl.signal,
      onComplete: (s) => {
        summary = s;
      },
    })) {
      acc += delta;
      send('delta', { text: delta });
    }
    // persist the assistant turn
    const assistantMsg = await db.addMessage(conversationId, 'assistant', acc, {
      id: assistantId,
      tokenCount: summary?.usage.completionTokens,
    });
    await db.setConversationMeta(
      conversationId,
      summary?.provider ?? provider,
      summary?.model ?? model ?? '',
      conversation.title ? undefined : titleFrom(content),
    );
    send('done', { messageId: assistantMsg.id, text: acc, meta: summary });
  } catch (err) {
    const e = err as Error;
    const cancelled = e?.name === 'AbortError' || ctrl.signal.aborted;
    // keep whatever partial text we streamed so resume shows it
    if (acc) await db.addMessage(conversationId, 'assistant', acc, { id: assistantId });
    if (cancelled) {
      await db.setStatus(conversationId, 'cancelled');
      send('cancelled', { text: acc });
    } else {
      send('error', { message: e?.message ?? 'generation failed' });
    }
  } finally {
    release(conversationId, ctrl);
    res.end();
  }
});
