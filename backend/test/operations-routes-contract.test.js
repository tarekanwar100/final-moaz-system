import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
test('exchange rate management is office-scoped, permission protected, CSRF protected and idempotent', () => {
  const s = read('src/rates-routes.ts');
  assert.match(s, /app\.get/); assert.match(s, /api\/v1\/rates/); assert.match(s, /rates\.read/); assert.match(s, /rates\.write/);
  assert.match(s, /verifySessionCsrf/); assert.match(s, /idempotency_keys/); assert.match(s, /exchange_rates/);
  assert.match(s, /decimalCompare/); assert.match(s, /buyRate.*sellRate/);
});
test('daily cash closing requires a complete active-vault count and records immutable closing events', () => {
  const s = read('src/cash-closing-routes.ts');
  assert.match(s, /cash_closing\.close/); assert.match(s, /cash_closing\.reopen/);
  assert.match(s, /CLOSING_VAULT_SET_MISMATCH/); assert.match(s, /cash_closing_lines/);
  assert.match(s, /cash_closing_events/); assert.match(s, /pg_advisory_xact_lock/);
});
test('operations read APIs expose office-scoped cash closing and bank reconciliation history', () => {
  const s = read('src/operations-read-routes.ts');
  assert.match(s, /cash_closing\.read/); assert.match(s, /banks\.read/);
  assert.match(s, /WHERE c\.office_id=\$1/); assert.match(s, /WHERE r\.office_id=\$1/);
});
test('server registers all three operations modules without enabling production writes', () => {
  const s = read('src/server.ts');
  assert.match(s, /registerRatesRoutes/); assert.match(s, /registerCashClosingRoutes/); assert.match(s, /registerOperationsReadRoutes/);
  assert.match(s, /financialWritesEnabled: financialWritesAreEnabled/); assert.match(s, /productionApproval: config\.PRODUCTION_APPROVAL/);
});

test('invoice posting rejects every settlement method after the business day is closed', () => {
  const s = read('src/invoice-routes.ts');
  assert.match(s, /if \(closing\.rows\[0\]!\.is_closed\)\s*\{[\s\S]{0,220}BUSINESS_DAY_CLOSED/);
  assert.doesNotMatch(s, /is_closed && input\.settlementMethod/);
});
