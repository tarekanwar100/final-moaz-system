'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Engine = require('../shared/posting-engine.js');

function loadStore() {
  const context = {
    window: {}, navigator: { onLine: true }, console, Date, Math, Set, Map, Object, Array,
    Number, String, Promise,
    U: { todayISO: () => '2026-12-31', addDays: (d) => d, fmtShortDate: (d) => d },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  const Store = context.window.Store;
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.offices = [{ id: 'o1', name: 'المكتب', local_currency: 'TND' }];
  Store.d.currencies = [{ code: 'TND', decimals: 2, symbol: 'د.ت' }, { code: 'USD', decimals: 2, symbol: '$' }];
  Store.d.rates = [];
  Store.d.vaults = [{ id: 'v1', office_id: 'o1', currency: 'TND', opening_minor: 10000, opening_date: '2026-12-01', name: 'الخزنة' }];
  Store.d.banks = [{ id: 'b1', office_id: 'o1', currency: 'TND', opening_minor: 5000, name: 'المصرف' }];
  Store.d.tx = []; Store.d.invoices = []; Store.d.ledger = [];
  Store.d.bankTransfers = []; Store.d.transfers = []; Store.d.officeTransfersAll = [];
  return Store;
}
const engineCtx = {
  local: 'TND', office_id: 'o1', currencies: [{ code: 'TND', decimals: 2 }, { code: 'USD', decimals: 2 }],
  vaults: [{ id: 'v1', currency: 'TND', name: 'الخزنة' }],
  banks: [{ id: 'b1', currency: 'TND', name: 'المصرف' }],
  customers: [{ id: 'c1', name: 'عميل' }],
};
function meta(id, seq) { return { id, docNo: 'INV-' + seq, seq, stamp: '2026-12-15T10:00:00Z', ledgerId: 'L-' + id, device_id: 'd1' }; }
function invoice(settlement, id, seq, extra = {}) {
  return Engine.createInvoice({ date: '2026-12-15', settlement, vault_id: 'v1', bank_id: 'b1', customer_id: 'c1', customer_name: 'عميل',
    lines: [{ currency: 'USD', amount_minor: 1000, rate: 3 }], commission_minor: 100, ...extra }, engineCtx, meta(id, seq));
}

test('1) cash invoice increases only its selected cash vault, respects as-of date, and appears once in daily totals', () => {
  const Store = loadStore();
  Store.d.invoices = [
    { id: 'cash-now', settlement: 'cash', vault_id: 'v1', total_lyd_minor: 3100, commission_minor: 100, business_date: '2026-12-15' },
    { id: 'cash-future', settlement: 'cash', vault_id: 'v1', total_lyd_minor: 9000, commission_minor: 0, business_date: '2026-12-20' },
  ];
  assert.equal(Store.vaultBalance('v1', '2026-12-15'), 13100);
  assert.equal(Store.vaultBalance('v1'), 22100);
  assert.equal(Store.dayTotals('2026-12-15').receipts, 3100);
  const writes = invoice('cash', 'cash-engine', 1);
  assert.equal(writes.filter(w => w.store === 'ledger').length, 0, 'cash sale must not create a credit ledger entry');
});

test('2) credit invoice creates one receivable ledger entry and does not move cash or bank', () => {
  const Store = loadStore();
  const writes = invoice('credit', 'credit-engine', 2);
  const inv = writes.find(w => w.store === 'invoices').record;
  const ledger = writes.find(w => w.store === 'ledger').record;
  assert.equal(inv.total_lyd_minor, 3100);
  assert.equal(ledger.delta_minor, -3100);
  assert.equal(writes.filter(w => w.store === 'ledger').length, 1);
  Store.d.invoices = [inv]; Store.d.ledger = [ledger];
  assert.equal(Store.vaultBalance('v1'), 10000);
  assert.equal(Store.bankBalance('b1'), 5000);
  assert.equal(Store.receivables()[0].owed_minor, 3100);
});

test('3) partial, pending, completed and full collections produce correct due/available states', () => {
  const Store = loadStore();
  const inv = { id: 'credit-1', settlement: 'credit', total_lyd_minor: 10000, business_date: '2026-12-10' };
  Store.d.invoices = [inv];
  Store.d.tx = [
    { id: 'paid-1', invoice_id: inv.id, type: 'receipt', amount_minor: 3000, bank_status: 'completed', business_date: '2026-12-11' },
    { id: 'pending-1', invoice_id: inv.id, type: 'receipt', amount_minor: 2000, bank_status: 'pending', business_date: '2026-12-12' },
  ];
  let status = Store.invoiceStatus(inv);
  assert.equal(status.paid, 3000);
  assert.equal(status.pending, 2000);
  assert.equal(status.due, 7000);
  assert.equal(status.available, 5000, 'pending remittance reserves capacity without counting as paid');
  assert.equal(status.state, 'collecting');
  Store.d.tx.push({ id: 'paid-2', invoice_id: inv.id, type: 'receipt', amount_minor: 5000, bank_status: 'completed', business_date: '2026-12-13' });
  status = Store.invoiceStatus(inv);
  assert.equal(status.paid, 8000);
  assert.equal(status.due, 2000);
  assert.equal(status.state, 'collecting', 'an outstanding pending remittance keeps the invoice in collection state');
  Store.d.tx.find(t => t.id === 'pending-1').bank_status = 'returned';
  Store.d.tx.push({ id: 'paid-3', invoice_id: inv.id, type: 'receipt', amount_minor: 2000, bank_status: 'completed', business_date: '2026-12-14' });
  status = Store.invoiceStatus(inv);
  assert.equal(status.paid, 10000);
  assert.equal(status.due, 0);
  assert.equal(status.state, 'paid');
});

test('4) bank invoice credits bank only; pending bank collection is excluded from bank balance until completed', () => {
  const Store = loadStore();
  const writes = invoice('bank', 'bank-engine', 4);
  const inv = writes.find(w => w.store === 'invoices').record;
  assert.equal(inv.bank_id, 'b1');
  assert.equal(writes.some(w => w.store === 'ledger'), false);
  Store.d.invoices = [inv];
  Store.d.tx = [
    { id: 'bank-pending', bank_id: 'b1', type: 'receipt', amount_minor: 2000, bank_status: 'pending', business_date: '2026-12-15' },
    { id: 'bank-completed', bank_id: 'b1', type: 'receipt', amount_minor: 500, bank_status: 'completed', business_date: '2026-12-15' },
  ];
  assert.equal(Store.bankBalance('b1'), 8600, 'opening 5000 + invoice 3100 + completed receipt 500');
  assert.equal(Store.bankBalance('b1', '2026-12-14'), 5000);
  assert.equal(Store.vaultBalance('v1'), 10000);
});

test('5) cancelled invoices are excluded from vault, bank, day totals and profit report', () => {
  const Store = loadStore();
  Store.d.invoices = [
    { id: 'live-cash', settlement: 'cash', vault_id: 'v1', total_lyd_minor: 3100, commission_minor: 100, business_date: '2026-12-15' },
    { id: 'cancel-cash', settlement: 'cash', vault_id: 'v1', total_lyd_minor: 7000, commission_minor: 500, business_date: '2026-12-15', cancelled_at: '2026-12-16T09:00:00Z' },
    { id: 'cancel-bank', settlement: 'bank', bank_id: 'b1', total_lyd_minor: 4000, commission_minor: 300, business_date: '2026-12-15', cancelled_at: '2026-12-16T09:00:00Z' },
  ];
  assert.equal(Store.vaultBalance('v1'), 13100);
  assert.equal(Store.bankBalance('b1'), 5000);
  assert.equal(Store.dayTotals('2026-12-15').receipts, 3100);
  const profit = Store.profitReport({ from: '2026-12-15', to: '2026-12-15' });
  assert.equal(profit.rows.filter(r => r.type === 'invoice').length, 1);
  assert.equal(profit.totals.commission, 100);
});
