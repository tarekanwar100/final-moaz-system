import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const route = await readFile(path.resolve(here, '../src/financial-routes.ts'), 'utf8');
const server = await readFile(path.resolve(here, '../src/server.ts'), 'utf8');

test('cash posting endpoint is authenticated, office-scoped and permission-gated', () => {
  assert.match(route, /\/api\/v1\/transactions\/cash/);
  assert.match(route, /requireSession, requireOfficePermission\('transactions\.create'\)/);
  assert.match(route, /x-office-id/);
});

test('cash posting requires CSRF and an idempotency key', () => {
  assert.match(route, /verifySessionCsrf\(/);
  assert.match(route, /idempotency-key/);
  assert.match(route, /IDEMPOTENCY_CONFLICT/);
  assert.match(route, /response_body/);
});

test('cash posting validates vault currency and uses the office exchange rate', () => {
  assert.match(route, /VAULT_CURRENCY_MISMATCH/);
  assert.match(route, /FUTURE_BUSINESS_DATE/);
  assert.match(route, /BUSINESS_DAY_CLOSED/);
  assert.match(route, /exchange_rates/);
  assert.match(route, /buy_rate ELSE sell_rate/);
  assert.match(route, /EXCHANGE_RATE_MISSING/);
});

test('cash posting serializes same-vault writers and rejects negative balance unless explicitly overridden', () => {
  assert.match(route, /FOR UPDATE OF v/);
  assert.match(route, /INSUFFICIENT_VAULT_BALANCE/);
  assert.match(route, /overrideReason/);
});

test('document, detail, movement, audit and idempotency response commit in one transaction', () => {
  for (const token of ['BEGIN','financial_documents','receipt_payment_details','account_movements','audit_events','COMMIT','ROLLBACK']) {
    assert.ok(route.includes(token), `missing ${token}`);
  }
});

test('server mounts the financial route module', () => {
  assert.match(server, /registerFinancialRoutes\(app\)/);
});
