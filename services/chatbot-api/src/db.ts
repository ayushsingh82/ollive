import pg from 'pg';
import type { ChatMessage, Role } from '@llm/sdk';

const { Pool } = pg;

export const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });

export interface Conversation {
  id: string;
  title: string | null;
  status: 'active' | 'cancelled' | 'archived';
  provider: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  seq: string;
  role: Role;
  content: string;
  token_count: number | null;
  created_at: string;
}

export async function waitForDb(retries = 30): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error('database not reachable');
}

export async function createConversation(title?: string): Promise<Conversation> {
  const { rows } = await pool.query(
    `INSERT INTO conversations (title) VALUES ($1) RETURNING *`,
    [title ?? null],
  );
  return rows[0];
}

/** List conversations for the sidebar, with a message count + last activity. */
export async function listConversations(): Promise<Array<Conversation & { message_count: number }>> {
  const { rows } = await pool.query(
    `
    SELECT c.*, count(m.id)::int AS message_count
    FROM conversations c
    LEFT JOIN messages m ON m.conversation_id = c.id
    GROUP BY c.id
    ORDER BY c.updated_at DESC
    `,
  );
  return rows;
}

export async function getConversation(id: string): Promise<Conversation | null> {
  const { rows } = await pool.query(`SELECT * FROM conversations WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function getMessages(conversationId: string): Promise<Message[]> {
  const { rows } = await pool.query(
    `SELECT * FROM messages WHERE conversation_id = $1 ORDER BY seq ASC`,
    [conversationId],
  );
  return rows;
}

/** Last N messages, returned in chronological order, as SDK ChatMessages. */
export async function getContext(conversationId: string, limit: number): Promise<ChatMessage[]> {
  const { rows } = await pool.query(
    `
    SELECT role, content FROM (
      SELECT role, content, seq FROM messages
      WHERE conversation_id = $1
      ORDER BY seq DESC
      LIMIT $2
    ) t ORDER BY seq ASC
    `,
    [conversationId, limit],
  );
  return rows as ChatMessage[];
}

export async function addMessage(
  conversationId: string,
  role: Role,
  content: string,
  opts: { id?: string; tokenCount?: number } = {},
): Promise<Message> {
  const { rows } = await pool.query(
    `
    INSERT INTO messages (id, conversation_id, role, content, token_count)
    VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5)
    RETURNING *
    `,
    [opts.id ?? null, conversationId, role, content, opts.tokenCount ?? null],
  );
  await pool.query(`UPDATE conversations SET updated_at = now() WHERE id = $1`, [conversationId]);
  return rows[0];
}

export async function setStatus(id: string, status: Conversation['status']): Promise<void> {
  await pool.query(
    `UPDATE conversations SET status = $2, updated_at = now() WHERE id = $1`,
    [id, status],
  );
}

export async function setConversationMeta(
  id: string,
  provider: string,
  model: string,
  title?: string,
): Promise<void> {
  await pool.query(
    `
    UPDATE conversations
    SET provider = $2,
        model = $3,
        title = COALESCE(title, $4),
        updated_at = now()
    WHERE id = $1
    `,
    [id, provider, model, title ?? null],
  );
}

export async function deleteConversation(id: string): Promise<void> {
  await pool.query(`DELETE FROM conversations WHERE id = $1`, [id]);
}
