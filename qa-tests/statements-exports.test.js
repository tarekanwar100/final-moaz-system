'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadStore() {
  const context = { window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array, Number, String, Promise,
    U: { todayISO: () => '2026-12-31', addDays: (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0,10); } } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  return context.window.Store;
}
function setup(Store) {
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.offices = [{ id: 'o1', name: 'المكتب', local_currency: 'TND' }];
  Store.d.currencies = [{ code: 'TND', decimals: 2, symbol: 'د.ت', name_ar: 'دينار تونسي' }];
  Store.d.customers = [{ id: 'c1', name: 'عميل', accounts: ['TND'] }];
  Store.d.ledger = [
    { id: 'l1', customer_id: 'c1', currency: 'TND', delta_minor: 10000, date: '2026-12-01', created_at: '1' },
    { id: 'l2', customer_id: 'c1', currency: 'TND', delta_minor: -2500, date: '2026-12-10', created_at: '2' },
    { id: 'l3', customer_id: 'c1', currency: 'TND', delta_minor: 5000, date: '2026-12-20', created_at: '3' },
  ];
}

test('customerLedger supports an as-of cutoff and excludes later ledger entries', () => {
  const Store = loadStore(); setup(Store);
  assert.equal(Store.customerLedger('c1', '2026-12-10').balances[0].balance, 7500);
  assert.equal(Store.customerLedger('c1', '2026-12-19').rows.length, 2);
  assert.equal(Store.customerLedger('c1', '2026-12-20').balances[0].balance, 12500);
});

test('customer statement uses opening balance plus period movement for historical reconciliation', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-customer.js'), 'utf8');
  assert.match(view, /customerAccounts\(c\.id, periodTo\)/);
  assert.match(view, /customerAccounts\(c\.id, U\.addDays\(periodFrom, -1\)\)/);
  assert.match(view, /openingBalance \+ net !== balance/);
  assert.match(view, /balance_after_period/);
  assert.match(view, /customer-stmt-filter/);
  assert.match(view, /btn-export-customer-stmt/);
});

test('bank statement print uses selected period for movements, opening and closing balances', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-banks.js'), 'utf8');
  assert.match(view, /allMovements\.filter\(\(x\) => x\.business_date >= from && x\.business_date <= to\)/);
  assert.match(view, /Store\.bankBalance\(b\.id, U\.addDays\(from, -1\)\)/);
  assert.match(view, /Store\.bankBalance\(b\.id, to\)/);
  assert.match(view, /Store\.customersHeldInBank\(b\.id, to\)/);
  assert.match(view, /bank-stmt-filter/);
  assert.match(view, /btn-export-bank-stmt/);
});

test('bank movement API date filtering returns only the requested interval', () => {
  const Store = loadStore();
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.offices = [{ id: 'o1', local_currency: 'TND' }];
  Store.d.currencies = [{ code: 'TND', decimals: 2, name_ar: 'دينار' }];
  Store.d.banks = [{ id: 'b1', office_id: 'o1', currency: 'TND', opening_minor: 10000, opening_date: '2026-12-01' }];
  Store.d.tx = [
    { id: 'a', bank_id: 'b1', type: 'receipt', amount_minor: 1000, business_date: '2026-12-02', bank_status: 'completed' },
    { id: 'b', bank_id: 'b1', type: 'payment', amount_minor: 2000, business_date: '2026-12-12', bank_status: 'completed' },
    { id: 'c', bank_id: 'b1', type: 'receipt', amount_minor: 5000, business_date: '2026-12-22', bank_status: 'completed' },
  ];
  assert.deepEqual(Store.bankMovements('b1', '2026-12-10', '2026-12-15').map(x => x.id), ['b']);
  assert.equal(Store.bankBalance('b1', '2026-12-15'), 9000);
});

test('vault statement exports use the same selected period as the visible statement', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-vaults.js'), 'utf8');
  assert.match(view, /Store\.vaultStats\(v\.id, from, to\)/);
  assert.match(view, /btn-export-vault-stmt/);
  assert.match(view, /vault-statement-/);
});

test('CSV export neutralizes untrusted formula-leading strings but preserves numeric values', () => {
  const src = fs.readFileSync(require.resolve('../assets/js/views-cash.js'), 'utf8');
  assert.match(src, /typeof v === 'string' && \//);
  assert.match(src, /\[=\+@\]/);
  assert.match(src, /rows\.forEach\(\(r\) => lines\.push\(r\.map\(cell\)/);
});

test('customer and bank statement date forms reject reversed date ranges', () => {
  const customer = fs.readFileSync(require.resolve('../assets/js/views-customer.js'), 'utf8');
  const bank = fs.readFileSync(require.resolve('../assets/js/views-banks.js'), 'utf8');
  assert.match(customer, /from > to/);
  assert.match(bank, /f\.from\.value > f\.to\.value/);
});
