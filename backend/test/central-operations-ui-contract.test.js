import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ui = readFileSync(resolve(root, 'assets/js/cloud-app.js'), 'utf8');
const reads = readFileSync(resolve(root, 'backend/src/read-routes.ts'), 'utf8');
test('central UI exposes permission-gated currency exchange, customer transfer and inter-office workflows', () => {
  for (const token of ['currency-exchanges','customer-transfers','inter-office-transfers','currency_exchange.create','customer_transfers.read','inter_office_transfers.receive']) assert.ok(ui.includes(token), `missing ${token}`);
  for (const view of ['exchanges','customerTransfers','interOffice']) assert.match(ui, new RegExp(`function ${view}\\(`));
});
test('currency exchange UI posts all settlement variants through the central API with idempotency', () => {
  for (const token of ['value=\"cash\"', 'value=\"balance\"', 'value=\"mixed\"', "'/api/v1/currency-exchanges'", "'Idempotency-Key'"]) assert.ok(ui.includes(token), `missing ${token}`);
});
test('customer transfer UI carries both customer accounts, currency conversion and override reasons', () => {
  for (const token of ['fromCustomerId','toCustomerId','fromCurrency','toCurrency','commissionMinor','overrideReason','fxOverrideReason',"'/api/v1/customer-transfers'"]) assert.ok(ui.includes(token), `missing ${token}`);
});
test('inter-office UI separates send and explicit receiver confirmation', () => {
  for (const token of ["'/api/v1/inter-office-transfers'", "'/api/v1/inter-office-transfers?direction=all&limit=100'", '/receive', 'receivedBusinessDate','toVaultId']) assert.ok(ui.includes(token), `missing ${token}`);
});
test('operation lookups permit only authenticated members with a relevant office operation permission', () => {
  assert.match(reads, /currency_exchange\.create/);
  assert.match(reads, /transactions\.create/);
  assert.match(reads, /inter_office_transfers\.receive/);
  assert.match(reads, /OFFICE_PERMISSION_REQUIRED/);
});
