'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
function helperContext() {
  const start = source.indexOf('  function snapshotBelongs(');
  const end = source.indexOf('\n  function bankBalanceFromRows', start);
  assert.ok(start >= 0 && end > start);
  const operationalStart = source.indexOf('  function isOperational(');
  const operationalEnd = source.indexOf('\n  function ', operationalStart + 5);
  const operational = source.slice(operationalStart, operationalEnd);
  const ctx = { Array, String, Number, Math, Error, num: (v) => Number(v) || 0 };
  vm.createContext(ctx);
  vm.runInContext(source.slice(start, end) + '\n' + operational +
    '\nthis.asOf = vaultBalanceFromRowsAsOf; this.current = vaultBalanceFromRows;', ctx);
  return ctx;
}
function rowsFixture() {
  return {
    vaults: [{ id: 'v1', office_id: 'o1', currency: 'TND', opening_minor: 1000, opening_date: '2026-12-01' }],
    transactions: [
      { id: 'good-tx', office_id: 'o1', vault_id: 'v1', type: 'receipt', amount_minor: 200, business_date: '2026-12-05' },
      { id: 'cancel-tx', office_id: 'o1', vault_id: 'v1', type: 'receipt', amount_minor: 900, business_date: '2026-12-05', cancelled_at: 'x' },
      { id: 'reverse-original', office_id: 'o1', vault_id: 'v1', type: 'receipt', amount_minor: 800, business_date: '2026-12-05', doc_removed_at: 'x' },
      { id: 'reverse-tx', office_id: 'o1', vault_id: 'v1', type: 'payment', amount_minor: 800, business_date: '2026-12-05', is_reversal: true },
      { id: 'removed-tx', office_id: 'o1', vault_id: 'v1', type: 'receipt', amount_minor: 700, business_date: '2026-12-05', doc_removed_at: 'x' },
    ],
    bank_transfers: [
      { id: 'good-bt', office_id: 'o1', from_kind: 'cash', from_id: 'v1', amount_minor: 50, business_date: '2026-12-06' },
      { id: 'cancel-bt', office_id: 'o1', to_kind: 'cash', to_id: 'v1', amount_minor: 500, business_date: '2026-12-06', cancelled_at: 'x' },
    ],
    transfers: [
      { id: 'good-tr', office_id: 'o1', to_vault: 'v1', received_minor: 30, business_date: '2026-12-07' },
      { id: 'removed-tr', office_id: 'o1', from_vault: 'v1', amount_minor: 600, business_date: '2026-12-07', doc_removed_at: 'x' },
    ],
    office_transfers: [
      { id: 'good-ot', from_office_id: 'o2', to_office_id: 'o1', kind: 'cash', to_vault_id: 'v1', to_status: 'received', amount_minor: 20, business_date: '2026-12-01', received_business_date: '2026-12-08' },
      { id: 'cancel-ot', from_office_id: 'o1', to_office_id: 'o2', kind: 'cash', from_vault_id: 'v1', from_status: 'sent', amount_minor: 400, business_date: '2026-12-08', cancelled_at: 'x' },
    ],
    invoices: [
      { id: 'good-inv', office_id: 'o1', settlement: 'cash', vault_id: 'v1', total_lyd_minor: 10, business_date: '2026-12-09' },
      { id: 'cancel-inv', office_id: 'o1', settlement: 'cash', vault_id: 'v1', total_lyd_minor: 100, business_date: '2026-12-09', cancelled_at: 'x' },
    ],
  };
}

test('transaction-snapshot vault balances ignore cancelled, reversal, and removed financial records', () => {
  const h = helperContext();
  const rows = rowsFixture();
  assert.equal(h.current(rows, 'v1', 'o1'), 1210);
  assert.equal(h.asOf(rows, 'v1', 'o1', '2026-12-09'), 1210);
  assert.equal(h.asOf(rows, 'v1', 'o1', '2026-12-07'), 1180);
});

test('live vault balance ignores the same non-operational records as the movement statement', () => {
  const context = {
    window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array, Number, String, Promise,
    U: { todayISO: () => '2026-12-31', addDays: (d) => d, fmtShortDate: (d) => d },
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const Store = context.window.Store;
  const rows = rowsFixture();
  Store.d.vaults = rows.vaults;
  Store.d.tx = rows.transactions;
  Store.d.bankTransfers = rows.bank_transfers;
  Store.d.transfers = rows.transfers;
  Store.d.officeTransfersAll = rows.office_transfers;
  Store.d.invoices = rows.invoices;
  assert.equal(Store.vaultBalance('v1', '2026-12-09'), 1210);
  const stats = Store.vaultStats('v1', '2026-12-02', '2026-12-09');
  assert.equal(stats.closing, 1210);
  assert.equal(stats.reconcile.ok, true);
  assert.equal(stats.reconcile.diff, 0);
});
