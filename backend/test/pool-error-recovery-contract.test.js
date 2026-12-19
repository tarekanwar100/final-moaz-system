import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Regression test: a PostgreSQL restart drops idle pool clients. Without a pool 'error' listener the API process crashed
// with "Unhandled 'error' event" and never came back. The listener must exist, must not log the connection string, and
// must not exit the process.
const here = path.dirname(fileURLToPath(import.meta.url));
const db = readFileSync(path.join(here, '../src/db.ts'), 'utf8');

test('database pool registers an error listener so dropped idle clients do not crash the API', () => {
  assert.match(db, /pool\.on\('error',\s*\(/);
});

test('database pool error listener does not exit the process or log the connection string', () => {
  const block = db.slice(db.indexOf("pool.on('error'"), db.indexOf("pool.on('error'") + 400);
  assert.doesNotMatch(block, /process\.exit/);
  assert.doesNotMatch(block, /DATABASE_URL|connectionString|config\./);
});
