import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const migration = await readFile(path.resolve(here, '../migrations/001_core_foundation.sql'), 'utf8');
const currencies = await readFile(path.resolve(here, '../migrations/002_reference_currencies.sql'), 'utf8');

test('schema uses integer minor units and scoped financial records', () => {
  assert.match(migration, /opening_balance_minor bigint/);
  assert.match(migration, /amount_minor bigint NOT NULL CHECK \(amount_minor <> 0\)/);
  assert.match(migration, /office_id uuid NOT NULL REFERENCES offices\(id\)/);
  assert.match(migration, /UNIQUE \(office_id, idempotency_key\)/);
});

test('posted financial documents support reversal, not destructive correction', () => {
  assert.match(migration, /status IN \('draft','posted','cancelled','reversed'\)/);
  assert.match(migration, /source_document_id uuid REFERENCES financial_documents\(id\)/);
  assert.match(migration, /reversal_of uuid REFERENCES account_movements\(id\)/);
});

test('schema separates account movements by account kind and currency', () => {
  assert.match(migration, /account_kind text NOT NULL CHECK \(account_kind IN \('vault','bank','customer'\)\)/);
  assert.match(migration, /currency_code char\(3\) NOT NULL REFERENCES currencies\(code\)/);
});

test('initial currency catalog matches confirmed local and foreign currency scope', () => {
  assert.match(currencies, /\('TND', 'دينار تونسي'/);
  assert.match(currencies, /\('USD', 'دولار أمريكي'/);
});
