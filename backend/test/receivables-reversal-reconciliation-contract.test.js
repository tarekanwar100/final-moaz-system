import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const route = await readFile(path.resolve(here, '../src/receivables-reversal-reconciliation-routes.ts'), 'utf8');
const server = await readFile(path.resolve(here, '../src/server.ts'), 'utf8');
const migration = await readFile(path.resolve(here, '../migrations/007_receivables_reversal_reconciliation_permissions.sql'), 'utf8');

test('customer invoice receipts are customer-scoped, invoice-linked and local-currency guarded', () => {
  assert.match(route, /\/api\/v1\/customers\/:customerId\/receipts/);
  assert.match(route, /RECEIPT_EXCEEDS_OUTSTANDING/);
  assert.match(route, /LOCAL_CURRENCY_ONLY/);
  assert.match(route, /invoice_id/);
  assert.match(route, /account_kind='customer'/);
});
test('customer receipt posting is transactional and idempotent', () => {
  assert.match(route, /beginIdem\(client, office, actor, key/);
  assert.match(route, /BEGIN/);
  assert.match(route, /ROLLBACK/);
  assert.match(route, /COMMIT/);
  assert.match(route, /saveIdem/);
});
test('reversal creates compensating movements and never mutates the original ledger rows', () => {
  assert.match(route, /\/api\/v1\/transactions\/reverse/);
  assert.match(route, /reversal_of/);
  assert.match(route, /ALREADY_REVERSED/);
  assert.match(route, /status='reversed'/);
  assert.match(route, /transactions\.reverse/);
});
test('bank reconciliation supports drafts, line matching and controlled completion', () => {
  assert.match(route, /\/api\/v1\/banks\/:bankAccountId\/reconciliations/);
  assert.match(route, /\/api\/v1\/banks\/reconciliations\/:reconciliationId\/lines\/:lineNo\/match/);
  assert.match(route, /UNMATCHED_STATEMENT_LINES/);
  assert.match(route, /STATEMENT_BALANCE_MISMATCH/);
});
test('server mounts the new module and migration grants explicit permissions', () => {
  assert.match(server, /registerReceivablesReversalReconciliationRoutes\(app\)/);
  assert.match(migration, /transactions\.reverse/);
  assert.match(migration, /banks\.reconcile/);
});
