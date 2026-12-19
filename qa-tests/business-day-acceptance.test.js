'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const E = require('../shared/posting-engine.js');
const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');

function blockBetween(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `missing source block: ${start}`);
  return source.slice(a, b);
}
const helpers = (() => {
  const belongs = blockBetween(store, 'function snapshotBelongs(', '\n  /* أي محضر جرد مغلق');
  const guard = blockBetween(store, 'function assertCashDayOpen(', '\n  /* رصيد الخزنة كما كان');
  const vault = blockBetween(store, 'function vaultBalanceFromRowsAsOf(', '\n  function bankBalanceFromRows');
  const bank = blockBetween(store, 'function bankBalanceFromRows(', '\n  function customerBalanceFromRows');
  const operational = blockBetween(store, 'function isOperational(', '\n  function ');
  const ctx = { Array, String, Number, Math, Error, Map, Set, num: (v) => Number(v) || 0 };
  vm.runInNewContext(belongs + '\n' + guard + '\n' + vault + '\n' + operational + '\n' + bank +
    '\nthis.guard=assertCashDayOpen; this.vaultBalance=vaultBalanceFromRowsAsOf; this.bankBalance=bankBalanceFromRows;', ctx);
  return ctx;
})();

const context = {
  local: 'TND',
  currencies: [{ code: 'TND', decimals: 2 }, { code: 'USD', decimals: 2 }],
  vaults: [{ id: 'v-tnd', currency: 'TND' }, { id: 'v-usd', currency: 'USD' }],
  banks: [{ id: 'b-tnd', currency: 'TND' }],
  customers: [{ id: 'c1', name: 'عميل أول' }, { id: 'c2', name: 'عميل ثان' }],
  office_id: 'office-1', device_id: 'device-1',
  market_rates: { TND: 1, USD: 3.1 }, office_positions: { USD: 100000 },
  balances: { 'c1|USD': 100000, 'c1|TND': 500000, 'c2|USD': 0 },
};
function meta(id, seq) {
  return { id, docNo: '2026-' + String(seq).padStart(4, '0'), seq,
    stamp: '2026-12-15T08:00:00.000Z', ledgerId: 'l-' + id,
    ledgerIds: ['la-' + id, 'lb-' + id, 'lc-' + id], reversalId: 'r-' + id, device_id: 'device-1' };
}
function row(writes, storeName) { const x = writes.find((w) => w.store === storeName); return x && x.record; }
function emptyRows() {
  return {
    vaults: [
      { id: 'v-tnd', currency: 'TND', opening_minor: 1000000, opening_date: '2026-12-01', office_id: 'office-1', deleted: false },
      { id: 'v-usd', currency: 'USD', opening_minor: 100000, opening_date: '2026-12-01', office_id: 'office-1', deleted: false },
    ],
    transactions: [], invoices: [], transfers: [], bank_transfers: [], office_transfers: [], cashcounts: [],
  };
}

test('full TND office-day scenario reconciles opening + receipts - payments + cash invoice + FX transfer', () => {
  const rows = emptyRows();
  const receipt = E.createTransaction({ type: 'receipt', date: '2026-12-15', vault_id: 'v-tnd', source_kind: 'cash', amount_minor: 200000, rate: 1, settlement: 'cash', settle_currency: 'TND' }, context, meta('day-receipt', 1));
  const payment = E.createTransaction({ type: 'payment', date: '2026-12-15', vault_id: 'v-tnd', source_kind: 'cash', amount_minor: 50000, rate: 1, settlement: 'cash', settle_currency: 'TND' }, context, meta('day-payment', 2));
  const invoice = E.createInvoice({ date: '2026-12-15', settlement: 'cash', vault_id: 'v-tnd', lines: [{ currency: 'USD', amount_minor: 1000, rate: 3.1 }], commission_minor: 100 }, context, meta('day-invoice', 3));
  const transfer = E.createTransfer({ date: '2026-12-15', from_vault: 'v-usd', to_vault: 'v-tnd', amount_minor: 1000, rate: 3.1, to_rate: 1 }, context, meta('day-transfer', 4));
  rows.transactions.push(row(receipt, 'transactions'), row(payment, 'transactions'));
  rows.invoices.push(row(invoice, 'invoices'));
  rows.transfers.push(row(transfer, 'transfers'));
  assert.equal(row(invoice, 'invoices').total_lyd_minor, 3200);
  assert.equal(helpers.vaultBalance(rows, 'v-tnd', 'office-1', '2026-12-15'), 1156300);
  assert.equal(helpers.vaultBalance(rows, 'v-usd', 'office-1', '2026-12-15'), 99000);
  assert.equal(helpers.vaultBalance(rows, 'v-tnd', 'office-1', '2026-12-14'), 1000000);
});

test('reversing a cash receipt neutralizes its original vault impact exactly once', () => {
  const rows = emptyRows();
  const originalWrites = E.createTransaction({ type: 'receipt', date: '2026-12-15', vault_id: 'v-tnd', source_kind: 'cash', amount_minor: 25000, rate: 1, settlement: 'cash', settle_currency: 'TND' }, context, meta('rev-original', 1));
  const original = row(originalWrites, 'transactions');
  const reversalWrites = E.createReversal('receipt', original, [], context, { stamp: '2026-12-15T09:00:00.000Z', reason: 'اختبار يوم العمل', reversalId: 'rev-row', device_id: 'device-1' });
  /* Store.deleteDocument soft-removes the original in the same atomic commit as the reversal row. */
  original.doc_removed_at = '2026-12-15T09:00:00.000Z';
  rows.transactions.push(original, row(reversalWrites, 'transactions'));
  assert.equal(helpers.vaultBalance(rows, 'v-tnd', 'office-1', '2026-12-15'), 1000000);
  assert.equal(row(reversalWrites, 'transactions').type, 'payment');
});

test('credit invoice affects customer ledger but does not increase cash vault balance', () => {
  const writes = E.createInvoice({ date: '2026-12-15', settlement: 'credit', customer_id: 'c1', customer_name: 'عميل أول', lines: [{ currency: 'USD', amount_minor: 1000, rate: 3.1 }], commission_minor: 100 }, context, meta('credit-invoice', 1));
  assert.equal(row(writes, 'invoices').total_lyd_minor, 3200);
  assert.equal(row(writes, 'ledger').delta_minor, -3200);
  const rows = emptyRows(); rows.invoices.push(row(writes, 'invoices'));
  assert.equal(helpers.vaultBalance(rows, 'v-tnd', 'office-1', '2026-12-15'), 1000000);
});

test('pending bank receipt is not treated as cleared bank balance before completion', () => {
  const writes = E.createTransaction({ type: 'receipt', date: '2026-12-15', source_kind: 'bank', bank_id: 'b-tnd', amount_minor: 50000, rate: 1, bank_status: 'pending', settlement: 'cash', settle_currency: 'TND' }, context, meta('pending-bank', 1));
  const tx = row(writes, 'transactions');
  const rows = { banks: [{ id: 'b-tnd', currency: 'TND', opening_minor: 200000, opening_date: '2026-12-01', office_id: 'office-1', deleted: false }], transactions: [tx], invoices: [], bank_transfers: [] };
  assert.equal(helpers.bankBalance(rows, 'b-tnd', 'office-1', '2026-12-15'), 200000);
});

test('cash close guard blocks same-day and backdated writes but allows the next business day', () => {
  const rows = { cashcounts: [{ id: 'cc-1', date: '2026-12-15', vault_id: 'v-tnd', office_id: 'office-1', closed: true, deleted: false }], vaults: [{ id: 'v-tnd', name: 'الخزنة الرئيسية' }] };
  assert.throws(() => helpers.guard(rows, 'office-1', '2026-12-15', ['v-tnd']), /يوم مقفل/);
  assert.throws(() => helpers.guard(rows, 'office-1', '2026-12-14', ['v-tnd']), /يوم مقفل/);
  assert.doesNotThrow(() => helpers.guard(rows, 'office-1', '2026-12-16', ['v-tnd']));
});

test('inter-office cash receipt enters receiving vault only on its actual receipt date', () => {
  const rows = emptyRows();
  rows.office_transfers.push({ id: 'ot-1', kind: 'cash', from_office_id: 'office-2', to_office_id: 'office-1', to_vault_id: 'v-tnd', to_status: 'received', amount_minor: 45000, business_date: '2026-12-14', received_business_date: '2026-12-16' });
  assert.equal(helpers.vaultBalance(rows, 'v-tnd', 'office-1', '2026-12-15'), 1000000);
  assert.equal(helpers.vaultBalance(rows, 'v-tnd', 'office-1', '2026-12-16'), 1045000);
});

test('customer-to-customer transfer balances both customer legs and records commission once', () => {
  const writes = E.createCustomerTransfer({ date: '2026-12-15', from_customer_id: 'c1', to_customer_id: 'c2', from_currency: 'USD', to_currency: 'TND', amount_minor: 1000, rate: 3.1, commission_minor: 100 }, context, meta('customer-transfer', 1));
  const legs = writes.filter((x) => x.store === 'ledger').map((x) => x.record);
  assert.equal(legs.length, 3);
  assert.equal(legs.filter((x) => x.doc_kind === 'accxfer').length, 3);
  assert.equal(legs.reduce((sum, x) => sum + (x.currency === 'TND' ? x.delta_minor : 0), 0), 3000);
  assert.equal(legs.filter((x) => x.note === 'عمولة حوالة بين حسابين').length, 1);
  assert.equal(legs.find((x) => x.note === 'عمولة حوالة بين حسابين').delta_minor, -100);
});

test('future-dated transaction is excluded from prior-day close snapshot', () => {
  const rows = emptyRows();
  rows.transactions.push({ id: 'future', office_id: 'office-1', vault_id: 'v-tnd', type: 'receipt', amount_minor: 99000, business_date: '2026-12-16', deleted: false });
  assert.equal(helpers.vaultBalance(rows, 'v-tnd', 'office-1', '2026-12-15'), 1000000);
  assert.equal(helpers.vaultBalance(rows, 'v-tnd', 'office-1', '2026-12-16'), 1099000);
});
