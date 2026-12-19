import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const migration = await readFile(path.resolve(here, '../migrations/005_append_only_financial_ledger.sql'), 'utf8');

test('financial account movements cannot be updated or deleted', () => {
  assert.match(migration, /CREATE TRIGGER account_movements_no_update_delete[\s\S]*?BEFORE UPDATE OR DELETE ON account_movements/);
});

test('cash closing and bank transfer event histories are append-only', () => {
  assert.match(migration, /BEFORE UPDATE OR DELETE ON cash_closing_events/);
  assert.match(migration, /BEFORE UPDATE OR DELETE ON bank_transfer_events/);
});

test('audit actor foreign key is restrictive to preserve immutable attribution', () => {
  assert.match(migration, /FOREIGN KEY \(actor_user_id\) REFERENCES app_users\(id\) ON DELETE RESTRICT/);
});

test('ledger correction policy requires compensating records rather than mutation', () => {
  assert.match(migration, /record a compensating event instead/);
});
