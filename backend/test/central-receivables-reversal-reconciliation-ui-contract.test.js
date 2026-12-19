import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const ui = await readFile(path.resolve(here, '../../assets/js/cloud-app.js'), 'utf8');

test('central UI exposes customer invoice collection only with transaction creation permission', () => {
  assert.match(ui, /data-view="receivables"/);
  assert.match(ui, /can\('transactions\.create'\)/);
  assert.match(ui, /\/api\/v1\/customers\/\$\{encodeURIComponent\(currentCustomer\)\}\/receipts/);
  assert.match(ui, /invoiceId:form\.elements\.invoiceId\.value/);
  assert.match(ui, /amountMinor:amountToMinor/);
});

test('central UI exposes document reversal only with explicit reversal permission', () => {
  assert.match(ui, /data-view="reversals"/);
  assert.match(ui, /can\('transactions\.reverse'\)/);
  assert.match(ui, /\/api\/v1\/transactions\/reverse/);
  assert.match(ui, /reason:form\.elements\.reason\.value\.trim\(\)/);
  assert.match(ui, /Idempotency-Key/);
});

test('central UI exposes bank reconciliation only with bank reconciliation permission', () => {
  assert.match(ui, /data-view="reconciliation"/);
  assert.match(ui, /can\('banks\.reconcile'\)/);
  assert.match(ui, /\/api\/v1\/banks\/\$\{encodeURIComponent\(form\.elements\.bankAccountId\.value\)\}\/reconciliations/);
  assert.match(ui, /\/api\/v1\/banks\/reconciliations\/\$\{encodeURIComponent\(created\.reconciliation\.id\)\}\/complete/);
  assert.match(ui, /transactionDocumentId/);
});
