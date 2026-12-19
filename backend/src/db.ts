import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;
export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  ssl: config.DATABASE_SSL ? { rejectUnauthorized: true } : undefined,
  max: 8,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  application_name: 'maadh-exchange-api'
});

// An idle client is dropped when the server goes away (for example a PostgreSQL restart). Without a listener Node
// treats the pool 'error' event as fatal and the API process exits. The pool discards the broken client itself,
// so only log the error code here (never the connection string).
pool.on('error', (error: Error & { code?: string }) => {
  console.error(JSON.stringify({ level: 'error', msg: 'database pool client error', code: error.code ?? null }));
});

export async function checkDatabase(): Promise<void> {
  await pool.query('SELECT 1');
}
