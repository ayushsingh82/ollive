import { Router } from 'express';
import * as db from '../db.js';
import { cancel } from '../inflight.js';

export const conversationsRouter = Router();

// Create a new conversation.
conversationsRouter.post('/', async (req, res, next) => {
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    res.status(201).json(await db.createConversation(title));
  } catch (err) {
    next(err);
  }
});

// List conversations (sidebar).
conversationsRouter.get('/', async (_req, res, next) => {
  try {
    res.json({ conversations: await db.listConversations() });
  } catch (err) {
    next(err);
  }
});

// Get a single conversation + its messages (resume).
conversationsRouter.get('/:id', async (req, res, next) => {
  try {
    const conversation = await db.getConversation(req.params.id);
    if (!conversation) return res.status(404).json({ error: 'not found' });
    const messages = await db.getMessages(req.params.id);
    res.json({ conversation, messages });
  } catch (err) {
    next(err);
  }
});

// Cancel: abort any in-flight generation and mark the conversation cancelled.
conversationsRouter.post('/:id/cancel', async (req, res, next) => {
  try {
    const aborted = cancel(req.params.id);
    await db.setStatus(req.params.id, 'cancelled');
    res.json({ ok: true, abortedInFlight: aborted });
  } catch (err) {
    next(err);
  }
});

// Delete a conversation (cascades to messages).
conversationsRouter.delete('/:id', async (req, res, next) => {
  try {
    cancel(req.params.id);
    await db.deleteConversation(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
