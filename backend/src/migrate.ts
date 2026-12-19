import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(here, '../migrations');
const client = await pool.connect();

try {
  await client.query('SELECT pg_advisory_lock($1)', [728194031]);
  const files = (await readdir(migrationsDir)).filter((name) => /^\d+_[a-z0-9_-]+\.sql$/i.test(name)).sort();
  for (const file of files) {
    const sql = await readFile(path.join(migrationsDir, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const ledgerExists = await client.query<{ table_name: string | null }>(
      "SELECT to_regclass('public.schema_migrations')::text AS table_name"
    );
    const existing = ledgerExists.rows[0]?.table_name
      ? await client.query<{ checksum_sha256: string }>(
          'SELECT checksum_sha256 FROM schema_migrations WHERE version = $1', [file]
        )
      : { rows: [] as { checksum_sha256: string }[] };
    if (existing.rows[0]) {
      if (existing.rows[0].checksum_sha256 !== checksum) throw new Error(`Migration checksum changed: ${file}`);
      console.info(`skip ${file}`);
      continue;
    }
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations(version, checksum_sha256) VALUES ($1, $2)', [file, checksum]
      );
      await client.query('COMMIT');
      console.info(`applied ${file}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
} finally {
  await client.query('SELECT pg_advisory_unlock($1)', [728194031]).catch(() => undefined);
  client.release();
  await pool.end();
}
