import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./postgres.integration.js', import.meta.url), 'utf8');

test('PostgreSQL integration fixture creates office before reading its timezone', () => {
  const officeInsert = source.indexOf('INSERT INTO offices(id, code, name, local_currency_code, timezone)');
  const timezoneRead = source.indexOf("SELECT timezone FROM offices WHERE id=$1");
  assert.notEqual(officeInsert, -1);
  assert.notEqual(timezoneRead, -1);
  assert.ok(officeInsert < timezoneRead, 'office row must exist before timezone lookup');
});

test('PostgreSQL integration suite covers advisory-lock contention across sessions', () => {
  assert.match(source, /pg_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/);
  assert.match(source, /pg_try_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/);
  assert.match(source, /assert\.equal\(result\.rows\[0\]\.acquired, false\)/);
});

test('PostgreSQL integration suite covers idempotency uniqueness and atomic statement rollback', () => {
  assert.match(source, /idempotency keys are unique per office and actor/);
  assert.match(source, /failed multi-row ledger write can be rolled back without partial movements/);
  assert.match(source, /error\.code === '23505'/);
  assert.match(source, /error\.code === '23514'/);
});
