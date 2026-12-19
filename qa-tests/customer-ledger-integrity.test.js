'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadStore() {
  const context = {
    window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array,
    Number, String, Promise,
    U: { todayISO: () => '2026-12-31', addDays: (d) => d, fmtShortDate: (d) => d },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  return context.window.Store;
}

test('customer ledger keeps currencies separate and computes a correct running balance per currency', () => {
  const Store = loadStore();
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.currencies = [
    { code: 'TND', decimals: 2, name_ar: 'دينار تونسي' },
    { code: 'USD', decimals: 2, name_ar: 'دولار أمريكي' },
  ];
  Store.d.ledger = [
    { id: 'l1', customer_id: 'c1', currency: 'USD', delta_minor: 10000, date: '2026-12-10', created_at: '2026-12-10T09:00:00Z' },
    { id: 'l2', customer_id: 'c1', currency: 'TND', delta_minor: -5000, date: '2026-12-10', created_at: '2026-12-10T09:01:00Z' },
    { id: 'l3', customer_id: 'c1', currency: 'USD', delta_minor: -2500, date: '2026-12-11', created_at: '2026-12-11T09:00:00Z' },
    { id: 'l4', customer_id: 'c1', currency: 'USD', delta_minor: 90000, date: '2026-12-12', created_at: '2026-12-12T09:00:00Z' },
    { id: 'other', customer_id: 'c2', currency: 'USD', delta_minor: 70000, date: '2026-12-10', created_at: '2026-12-10T08:00:00Z' },
  ];
  const statement = Store.customerLedger('c1', '2026-12-11');
  assert.deepEqual(Array.from(statement.balances, (x) => [x.currency, x.balance]).sort(), [['TND', -5000], ['USD', 7500]]);
  assert.equal(statement.rows.length, 3);
  assert.equal(statement.rows.some((x) => x.id === 'l4' || x.id === 'other'), false);
  const usdRows = statement.rows.filter((x) => x.currency === 'USD');
  assert.deepEqual(Array.from(usdRows, (x) => [x.id, x.balance_after]), [['l3', 7500], ['l1', 10000]]);
});

test('customer ledger reversal pair nets to zero without deleting the audit trail', () => {
  const Store = loadStore();
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.currencies = [{ code: 'TND', decimals: 2, name_ar: 'دينار تونسي' }];
  Store.d.ledger = [
    { id: 'original', customer_id: 'c1', currency: 'TND', delta_minor: 12500, date: '2026-12-10', created_at: '2026-12-10T09:00:00Z', doc_no: '2026-0001' },
    { id: 'reversal', customer_id: 'c1', currency: 'TND', delta_minor: -12500, date: '2026-12-10', created_at: '2026-12-10T09:05:00Z', doc_no: '2026-0001-R' },
  ];
  const statement = Store.customerLedger('c1');
  assert.equal(statement.rows.length, 2);
  assert.equal(statement.balances[0].balance, 0);
  assert.equal(Store.customerBalance('c1', 'TND'), 0);
});
