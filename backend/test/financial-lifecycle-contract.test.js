import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = async (name) => readFile(path.resolve(here, `../src/${name}`), 'utf8');

const postingModules = [
  ['financial-routes.ts', '/api/v1/transactions/cash'],
  ['invoice-routes.ts', '/api/v1/invoices'],
  ['customer-transfer-routes.ts', '/api/v1/customer-transfers'],
  ['exchange-interoffice-routes.ts', '/api/v1'],
  ['vault-transfer-routes.ts', '/api/v1/transfers/vault'],
  ['bank-transfer-routes.ts', '/api/v1/transfers/bank'],
  ['receivables-reversal-reconciliation-routes.ts', '/api/v1']
];

test('financial posting modules use explicit transactions and release pooled clients', async () => {
  for (const [file] of postingModules) {
    const text = await source(file);
    assert.match(text, /await client\.query\(['"]BEGIN['"]\)/, `${file}: BEGIN`);
    assert.match(text, /await client\.query\(['"]COMMIT['"]\)/, `${file}: COMMIT`);
    assert.match(text, /await client\.query\(['"]ROLLBACK['"]\)/, `${file}: ROLLBACK`);
    assert.match(text, /client\.release\(\)/, `${file}: release`);
  }
});

test('financial document posting remains behind the database business-day guard', async () => {
  const migration = await readFile(path.resolve(here, '../migrations/012_business_day_close_guard.sql'), 'utf8');
  const closing = await source('cash-closing-routes.ts');
  assert.match(migration, /BEFORE INSERT OR UPDATE OF office_id, business_date, status ON financial_documents/i);
  assert.match(migration, /pg_advisory_xact_lock\([\s\S]*cash-closing:/i);
  assert.match(closing, /pg_advisory_xact_lock\(hashtextextended\(\$1,0\)\)/i);
  assert.match(closing, /`cash-closing:\$\{office\}:\$\{input\.businessDate\}`/);
});

test('reversal route writes compensating movements and does not mutate source ledger rows', async () => {
  const reversal = await source('receivables-reversal-reconciliation-routes.ts');
  assert.match(reversal, /movement_kind,\s*effective_at,\s*created_by,\s*reversal_of/);
  assert.match(reversal, /'reversal'/);
  assert.match(reversal, /reversal_of/);
  assert.doesNotMatch(reversal, /UPDATE\s+account_movements|DELETE\s+FROM\s+account_movements/i);
});
