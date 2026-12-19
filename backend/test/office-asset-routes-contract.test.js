import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('office asset routes are registered and protect mutations with session, permission and CSRF', () => {
  const s = read('src/office-asset-routes.ts');
  for (const route of ['/api/v1/vaults/managed','/api/v1/vaults','/api/v1/vaults/:id/deactivate','/api/v1/bank-accounts/managed','/api/v1/bank-accounts','/api/v1/bank-accounts/:id/deactivate','/api/v1/office/settings','/api/v1/office/currencies']) assert.ok(s.includes(route), `missing ${route}`);
  assert.match(s, /requireOfficePermission\('vaults\.manage'\)/);
  assert.match(s, /requireOfficePermission\('banks\.manage'\)/);
  assert.match(s, /verifySessionCsrf/);
  assert.match(s, /WHERE office_id=\$1/);
});

test('vaults and bank accounts cannot be deactivated with non-zero balances', () => {
  const s = read('src/office-asset-routes.ts');
  assert.match(s, /VAULT_BALANCE_NOT_ZERO/);
  assert.match(s, /BANK_BALANCE_NOT_ZERO/);
  assert.match(s, /BigInt\(bal\.rows\[0\]\.balance\)!==0n/);
});

test('bank opening balances are included in internal transfer balance calculations', () => {
  const s = read('src/bank-transfer-routes.ts');
  assert.match(s, /v\.opening_balance_minor \+ COALESCE\(sum\(m\.amount_minor\),0\)/);
});

test('office asset migration adds bank opening balances and least-privilege management permissions', () => {
  const s = read('migrations/011_office_asset_management.sql');
  assert.match(s, /ADD COLUMN opening_balance_minor bigint NOT NULL DEFAULT 0/i);
  assert.match(s, /vaults\.manage/);
  assert.match(s, /banks\.manage/);
});
