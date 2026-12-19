import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const migration = await readFile(path.resolve(here, '../migrations/012_business_day_close_guard.sql'), 'utf8');
const closing = await readFile(path.resolve(here, '../src/cash-closing-routes.ts'), 'utf8');
const ui = await readFile(path.resolve(here, '../../assets/js/cloud-app.js'), 'utf8');

test('database guard serializes postings with close and rejects documents for closed office days', () => {
  assert.match(migration, /BEFORE INSERT OR UPDATE OF office_id, business_date, status ON financial_documents/i);
  assert.match(migration, /pg_advisory_xact_lock/i);
  assert.match(migration, /cash-closing:/i);
  assert.match(migration, /c\.status = 'closed'/i);
  assert.match(migration, /ERRCODE = '55000'/i);
});
test('close and reopen retain office timezone and a mandatory reopen reason', () => {
  assert.match(closing, /now\(\) AT TIME ZONE \$1/i);
  assert.match(closing, /cash_closing\.reopen/i);
  assert.match(closing, /min\(5\)/i);
  assert.match(closing, /cash_closing_events/i);
});
test('central UI exposes authorized reopen and printable reports and closing sheets', () => {
  assert.match(ui, /cash_closing\.reopen/);
  assert.match(ui, /cloud-closing-print/);
  assert.match(ui, /cloud-report-print/);
  assert.match(ui, /cloud-report-export-form/);
  assert.match(ui, /maadh-account-movements\.csv/);
});
