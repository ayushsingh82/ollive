import pg from 'pg';

const { Pool } = pg;

// Ingestion only *reads* Postgres now (dashboard metrics). Writes happen in the
// consumer service, fed by the Redis stream.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
});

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
