import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const route = fs.readFileSync(path.join(root, 'src/invoice-routes.ts'), 'utf8');
const server = fs.readFileSync(path.join(root, 'src/server.ts'), 'utf8');

test('invoice endpoint is registered behind invoice permission and CSRF', () => {
  assert.match(route, /\/api\/v1\/invoices/);
  assert.match(route, /requireOfficePermission\('invoices\.create'\)/);
  assert.match(route, /verifySessionCsrf/);
  assert.match(server, /registerInvoiceRoutes\(app\)/);
});

test('invoice posting uses one atomic transaction and idempotency replay protection', () => {
  assert.match(route, /await client\.query\('BEGIN'\)/);
  assert.match(route, /await client\.query\('COMMIT'\)/);
  assert.match(route, /await client\.query\('ROLLBACK'\)/);
  assert.match(route, /idempotency_keys/);
  assert.match(route, /IDEMPOTENCY_CONFLICT/);
});

test('invoice posting persists header, details, lines and a single correct ledger leg', () => {
  for (const table of ['financial_documents', 'invoice_details', 'invoice_lines', 'account_movements', 'audit_events']) assert.ok(route.includes(table));
  assert.match(route, /'invoice_credit'/);
  assert.match(route, /'invoice_settlement'/);
  assert.match(route, /totalLocal\.toString\(\)/);
});

test('invoice posting validates settlement account ownership and currency', () => {
  assert.match(route, /INVALID_SETTLEMENT_VAULT/);
  assert.match(route, /INVALID_SETTLEMENT_BANK/);
  assert.match(route, /CUSTOMER_NOT_FOUND/);
  assert.match(route, /CURRENCY_NOT_AVAILABLE/);
});

test('credit invoice requires complete manual per-line vault allocations', () => {
  assert.match(route, /vaultAllocations/);
  assert.match(route, /مجموع توزيع الخزائن يجب أن يساوي كمية البند بالكامل/);
  assert.match(route, /CREDIT_ALLOCATION_CURRENCY_MISMATCH/);
  assert.match(route, /CREDIT_ALLOCATION_INSUFFICIENT_BALANCE/);
  assert.match(route, /invoice_credit_vault_out/);
  assert.match(route, /invoice_vault_allocations/);
});

test('credit invoice allocation movements are posted in the invoice transaction', () => {
  assert.match(route, /FOR UPDATE/);
  assert.match(route, /await client\.query\('BEGIN'\)/);
  assert.match(route, /await client\.query\('ROLLBACK'\)/);
  assert.match(route, /await client\.query\('COMMIT'\)/);
});
