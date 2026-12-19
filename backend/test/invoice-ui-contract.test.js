import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../..');
const ui = fs.readFileSync(path.join(root, 'assets/js/cloud-app.js'), 'utf8');
const reads = fs.readFileSync(path.join(root, 'backend/src/read-routes.ts'), 'utf8');

test('invoice UI is permission-gated and submits to the invoice posting API', () => {
  assert.match(ui, /can\('invoices\.create'\)/);
  assert.match(ui, /async function invoice\(\)/);
  assert.match(ui, /api\('\/api\/v1\/invoices'/);
  assert.match(ui, /Idempotency-Key/);
});

test('invoice UI exposes cash, bank and customer-credit settlement choices', () => {
  assert.match(ui, /value="cash"/);
  assert.match(ui, /value="bank"/);
  assert.match(ui, /value="credit"/);
  assert.match(ui, /invoice-vault-wrap/);
  assert.match(ui, /invoice-bank-wrap/);
  assert.match(ui, /invoice-customer-wrap/);
});

test('invoice lookup API is office-scoped and permission protected', () => {
  assert.match(reads, /\/api\/v1\/invoice-lookups/);
  assert.match(reads, /requireSession/);
  assert.match(reads, /invoices\.create/);
  assert.match(reads, /currency_exchange\.create/);
  assert.match(reads, /transactions\.create/);
  assert.match(reads, /OFFICE_PERMISSION_REQUIRED/);
  assert.match(reads, /WHERE office_id=\$1 AND is_active=true/);
  assert.match(reads, /FROM currencies WHERE is_active=true/);
});

test('invoice commission permits zero while line amounts remain positive', () => {
  assert.match(ui, /amountToMinor\(form\.elements\.commission\.value\|\|'0\.000','TND',true\)/);
  assert.match(ui, /amountMinor:amountToMinor\(form\.elements\.amount\.value,currencyCode\)/);
});

test('invoice UI supports multiple currency lines within the API limit', () => {
  assert.match(ui, /cloud-add-invoice-line/);
  assert.match(ui, /querySelectorAll\('\.cloud-invoice-line'\)/);
  assert.match(ui, /lineRows\.length>30/);
  assert.match(ui, /lines:lineRows/);
});

test('credit invoice UI lets the accountant manually allocate each line across matching-currency vaults', () => {
  assert.match(ui, /invoice-allocation-wrap/);
  assert.match(ui, /invoice-add-allocation/);
  assert.match(ui, /vaultAllocations/);
  assert.match(ui, /allocVault/);
  assert.match(ui, /allocAmount/);
});
