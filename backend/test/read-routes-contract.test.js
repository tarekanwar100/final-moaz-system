import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const route = await readFile(path.resolve(here, '../src/read-routes.ts'), 'utf8');
const server = await readFile(path.resolve(here, '../src/server.ts'), 'utf8');

test('vault balance read endpoint is session and office permission protected', () => {
  assert.match(route, /\/api\/v1\/vaults/);
  assert.match(route, /requireSession, requireOfficePermission\('vaults\.read'\)/);
  assert.match(route, /v\.office_id=\$1/);
  assert.match(route, /account_kind='vault'/);
});

test('transaction list is office-scoped, permission-gated and paginated', () => {
  assert.match(route, /\/api\/v1\/transactions/);
  assert.match(route, /requireOfficePermission\('transactions\.read'\)/);
  assert.match(route, /LIMIT \$5 OFFSET \$6/);
  assert.match(route, /INVALID_FILTER/);
});

test('transaction detail never looks up a document outside the active office', () => {
  assert.match(route, /\/api\/v1\/transactions\/:documentId/);
  assert.match(route, /WHERE d\.office_id=\$1 AND d\.id=\$2/);
  assert.match(route, /WHERE office_id=\$1 AND document_id=\$2/);
});

test('read routes are registered without claiming production approval', () => {
  assert.match(server, /registerReadRoutes\(app\)/);
  assert.match(server, /productionApproval: config\.PRODUCTION_APPROVAL/);
});


test('transaction list filters use the actual cash document type values', () => {
  assert.match(route, /type: z\.enum\(\['cash_receipt', 'cash_payment', 'invoice', 'vault_transfer', 'bank_transfer'\]\)/);
  assert.match(route, /d\.document_type=\$4/);
});


test('read-only document list includes invoice and transfer summaries without adding write routes', () => {
  assert.match(route, /LEFT JOIN invoice_details i/);
  assert.match(route, /LEFT JOIN vault_transfer_details vt/);
  assert.match(route, /LEFT JOIN bank_transfer_details bt/);
  assert.match(route, /invoice_total_minor/);
  assert.match(route, /transfer_amount_minor/);
  assert.doesNotMatch(server, /registerInvoiceWriteRoutes|registerTransferWriteRoutes/);
});

test('document detail returns invoice lines and transfer metadata within the active office', () => {
  assert.match(route, /FROM invoice_lines WHERE office_id=\$1 AND invoice_id=\$2/);
  assert.match(route, /invoice_settlement_method/);
  assert.match(route, /vault_transfer_from_amount/);
  assert.match(route, /bank_transfer_reference/);
  assert.match(route, /invoice_vault_allocations/);
  assert.match(route, /invoiceVaultAllocations/);
});

test('cloud transaction browser UI exposes invoice and transfer read-only filters and detail sections', async () => {
  const ui = await readFile(path.resolve(here, '../../assets/js/cloud-app.js'), 'utf8');
  for (const kind of ['invoice', 'vault_transfer', 'bank_transfer']) assert.match(ui, new RegExp(`value="${kind}"`));
  assert.match(ui, /تفاصيل الفاتورة/);
  assert.match(ui, /تفاصيل التحويل بين الخزائن/);
  assert.match(ui, /تفاصيل التحويل المصرفي/);
});
