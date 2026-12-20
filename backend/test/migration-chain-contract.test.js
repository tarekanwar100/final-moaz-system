import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(here, '../migrations');
const read = (name) => readFile(path.join(migrationsDir, name), 'utf8');

test('PostgreSQL migration chain is complete, ordered, and uniquely versioned', async () => {
  const files = (await readdir(migrationsDir)).filter((name) => /^\d+_[a-z0-9_-]+\.sql$/i.test(name)).sort();
  assert.deepEqual(files, [
    '001_core_foundation.sql',
    '002_reference_currencies.sql',
    '003_financial_document_details.sql',
    '004_auth_permissions.sql',
    '005_append_only_financial_ledger.sql',
    '006_invoice_vault_allocations.sql',
    '007_receivables_reversal_reconciliation_permissions.sql',
    '008_customer_transfers.sql',
    '009_exchange_and_interoffice_workflows.sql',
    '010_exchange_settlement_modes.sql',
    '011_office_asset_management.sql',
    '012_business_day_close_guard.sql',
    '013_tripoli_office_timezone_default.sql',
    '014_tnd_two_decimal_places.sql'
  ]);
  assert.equal(new Set(files.map((name) => name.slice(0, 3))).size, files.length);
});

test('foundation creates migration ledger before subsequent migrations are applied', async () => {
  const sql = await read('001_core_foundation.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS schema_migrations/i);
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS citext/i);
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS pgcrypto/i);
  assert.match(sql, /CREATE TABLE account_movements/i);
});

test('currency seed preserves TND local, USD foreign, and LYD inactive compatibility', async () => {
  const sql = await read('002_reference_currencies.sql');
  assert.match(sql, /\('TND'.*true/is);
  assert.match(sql, /\('USD'.*true/is);
  assert.match(sql, /\('LYD'.*false/is);
});

test('financial detail migration includes the office workflows required by the demo', async () => {
  const sql = await read('003_financial_document_details.sql');
  for (const table of [
    'invoice_details', 'invoice_lines', 'receipt_payment_details', 'vault_transfer_details',
    'cash_closings', 'cash_closing_lines', 'cash_closing_events', 'inter_office_transfers',
    'bank_transfer_details', 'bank_transfer_events', 'bank_reconciliations', 'bank_reconciliation_lines'
  ]) assert.match(sql, new RegExp(`CREATE TABLE ${table}\\b`, 'i'));
});

test('auth migration seeds roles and permissions without creating any default login', async () => {
  const sql = await read('004_auth_permissions.sql');
  assert.match(sql, /INSERT INTO permissions/i);
  assert.match(sql, /INSERT INTO roles/i);
  assert.doesNotMatch(sql, /INSERT INTO app_users/i);
  assert.match(sql, /audit_events_no_update_delete/i);
});

test('append-only migration protects financial movement and workflow history', async () => {
  const sql = await read('005_append_only_financial_ledger.sql');
  for (const trigger of [
    'account_movements_no_update_delete', 'cash_closing_events_no_update_delete',
    'bank_transfer_events_no_update_delete'
  ]) assert.match(sql, new RegExp(`CREATE TRIGGER ${trigger}\\b`, 'i'));
  assert.match(sql, /ON DELETE RESTRICT/i);
});

test('migration runner serializes execution and checks immutable SHA-256 checksums', async () => {
  const runner = await readFile(path.resolve(here, '../src/migrate.ts'), 'utf8');
  assert.match(runner, /pg_advisory_lock/i);
  assert.match(runner, /createHash\('sha256'\)/i);
  assert.match(runner, /Migration checksum changed/i);
  assert.match(runner, /BEGIN/i);
  assert.match(runner, /COMMIT/i);
  assert.match(runner, /ROLLBACK/i);
});

test('reconciliation prevents matching one bank document more than once', async () => {
  const sql = await read('007_receivables_reversal_reconciliation_permissions.sql');
  assert.match(sql, /bank_reconciliation_document_once_idx/i);
  assert.match(sql, /WHERE transaction_document_id IS NOT NULL/i);
});


test('exchange settlement migration supports cash, customer balance and mixed legs with valid vault nullability', async () => {
  const sql = await read('010_exchange_settlement_modes.sql');
  assert.match(sql, /ALTER COLUMN pay_vault_id DROP NOT NULL/i);
  assert.match(sql, /ALTER COLUMN take_vault_id DROP NOT NULL/i);
  assert.match(sql, /settlement IN \('cash','balance','mixed'\)/i);
  assert.match(sql, /currency_exchange_settlement_accounts_check/i);
  assert.match(sql, /inter_office_return_transfer_fk/i);
});


test('new offices default to the owner-approved Tripoli timezone without rewriting existing offices', async () => {
  const sql = await read('013_tripoli_office_timezone_default.sql');
  assert.match(sql, /ALTER TABLE offices\s+ALTER COLUMN timezone SET DEFAULT 'Africa\/Tripoli'/i);
  assert.doesNotMatch(sql, /UPDATE offices\b/i);
});


test('TND precision migration is forward-only and refuses existing office or financial records', async () => {
  const sql = await read('014_tnd_two_decimal_places.sql');
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM offices\)/i);
  assert.match(sql, /OR EXISTS \(SELECT 1 FROM app_users\)/i);
  assert.match(sql, /OR EXISTS \(SELECT 1 FROM vaults\)/i);
  assert.match(sql, /SET minor_unit = 2 WHERE code = 'TND'/i);
  assert.doesNotMatch(sql, /UPDATE (offices|app_users|vaults)\b/i);
});
