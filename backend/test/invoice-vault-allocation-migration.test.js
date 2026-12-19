import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const migration = fs.readFileSync(path.join(root, 'migrations/006_invoice_vault_allocations.sql'), 'utf8');

test('manual invoice vault allocations are office-scoped and tied to invoice lines and vaults', () => {
  assert.match(migration, /CREATE TABLE invoice_vault_allocations/);
  assert.match(migration, /FOREIGN KEY \(office_id, invoice_id, line_no\)/);
  assert.match(migration, /REFERENCES invoice_lines/);
  assert.match(migration, /FOREIGN KEY \(office_id, vault_id\)/);
  assert.match(migration, /REFERENCES vaults/);
  assert.match(migration, /CHECK \(amount_minor > 0\)/);
});
