'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadStore() {
  const context = {
    window: {}, navigator: { onLine: true }, console, Date, Math, Set, Map, Object, Array,
    Number, String, Promise,
    U: { todayISO: () => '2026-12-31', addDays: (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + Number(n || 0)); return x.toISOString().slice(0, 10); }, fmtShortDate: (d) => d },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  return context.window.Store;
}
function setup(Store) {
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.offices = [{ id: 'o1', name: 'المكتب', local_currency: 'TND' }];
  Store.d.currencies = [
    { code: 'TND', decimals: 2, symbol: 'د.ت', name_ar: 'دينار تونسي' },
    { code: 'USD', decimals: 2, symbol: '$', name_ar: 'دولار', market_rate: 3 },
  ];
  Store.d.rates = [{ code: 'USD', date: '2026-12-10', market: 3 }];
  Store.d.vaults = [{ id: 'v1', office_id: 'o1', currency: 'TND', opening_minor: 10000, opening_date: '2026-12-01', name: 'الخزنة' }];
  Store.d.banks = [{ id: 'b1', office_id: 'o1', currency: 'TND', opening_minor: 5000, name: 'البنك' }];
  Store.d.customers = [{ id: 'c1', office_id: 'o1', name: 'عميل' }];
  Store.d.tx = []; Store.d.invoices = []; Store.d.ledger = [];
  Store.d.transfers = []; Store.d.bankTransfers = []; Store.d.officeTransfersAll = [];
  Store.d.accTransfers = []; Store.d.swaps = [];
}

test('1) cash vault snapshot, movements and closing report reconcile and ignore non-operational rows', () => {
  const Store = loadStore(); setup(Store);
  Store.d.tx = [
    { id: 'r', office_id: 'o1', vault_id: 'v1', currency: 'TND', type: 'receipt', amount_minor: 2000, business_date: '2026-12-05' },
    { id: 'p', office_id: 'o1', vault_id: 'v1', currency: 'TND', type: 'payment', amount_minor: 500, business_date: '2026-12-08' },
    { id: 'cancel', office_id: 'o1', vault_id: 'v1', currency: 'TND', type: 'receipt', amount_minor: 9000, business_date: '2026-12-08', cancelled_at: 'x' },
    { id: 'future', office_id: 'o1', vault_id: 'v1', currency: 'TND', type: 'receipt', amount_minor: 7000, business_date: '2026-12-20' },
  ];
  Store.d.invoices = [{ id: 'ic', office_id: 'o1', settlement: 'cash', vault_id: 'v1', total_lyd_minor: 300, business_date: '2026-12-09' }];
  assert.equal(Store.vaultBalance('v1', '2026-12-10'), 11800);
  assert.equal(Store.vaultStats('v1', '2026-12-01', '2026-12-10').closing, 11800);
  assert.equal(Store.vaultStats('v1', '2026-12-01', '2026-12-10').reconcile.diff, 0);
});

test('2) customer funds, office money and receivables stay separate and currency-specific', () => {
  const Store = loadStore(); setup(Store);
  Store.d.rates = [{ code: 'USD', date: '2026-12-01', buy: 3.0, sell: 3.2, market: 3.1, source: 'manual' }];
  Store.d.ledger = [
    { office_id: 'o1', customer_id: 'c1', currency: 'TND', delta_minor: 2500, date: '2026-12-03' },
    { office_id: 'o1', customer_id: 'c1', currency: 'USD', delta_minor: -1000, date: '2026-12-04' },
    { office_id: 'o1', customer_id: 'c1', currency: 'TND', delta_minor: 4000, date: '2026-12-20' },
  ];
  const money = Store.officeMoney('2026-12-10');
  assert.equal(money.customers, 2500);
  assert.equal(money.owed, 3200);
  assert.equal(money.cash, 10000);
  assert.equal(money.office, 7500);
  assert.equal(Store.customerBalance('c1', 'TND'), 6500);
  assert.equal(Store.customerBalance('c1', 'USD'), -1000);
});

test('3) bank balance includes only completed dated movements and does not mix with cash vault', () => {
  const Store = loadStore(); setup(Store);
  Store.d.tx = [
    { id: 'done', office_id: 'o1', bank_id: 'b1', currency: 'TND', type: 'receipt', amount_minor: 1200, business_date: '2026-12-05', bank_status: 'completed' },
    { id: 'pending', office_id: 'o1', bank_id: 'b1', currency: 'TND', type: 'receipt', amount_minor: 800, business_date: '2026-12-06', bank_status: 'pending' },
    { id: 'future', office_id: 'o1', bank_id: 'b1', currency: 'TND', type: 'payment', amount_minor: 600, business_date: '2026-12-20', bank_status: 'completed' },
  ];
  assert.equal(Store.bankBalance('b1', '2026-12-10'), 6200);
  assert.equal(Store.vaultBalance('v1', '2026-12-10'), 10000);
});

test('4) profit report filters date and operational status and counts commissions once', () => {
  const Store = loadStore(); setup(Store);
  Store.d.tx = [
    { id: 'live', currency: 'USD', business_date: '2026-12-10', amount_minor: 10000, rate: 3, type: 'receipt', commission_minor: 100 },
    { id: 'cancelled', currency: 'USD', business_date: '2026-12-10', amount_minor: 10000, rate: 3, type: 'receipt', commission_minor: 900, cancelled_at: 'x' },
    { id: 'future', currency: 'USD', business_date: '2026-12-20', amount_minor: 10000, rate: 3, type: 'receipt', commission_minor: 800 },
  ];
  Store.d.invoices = [
    { id: 'invoice-live', settlement: 'credit', business_date: '2026-12-10', total_lyd_minor: 1000, commission_minor: 50 },
    { id: 'invoice-cancel', settlement: 'cash', business_date: '2026-12-10', total_lyd_minor: 1000, commission_minor: 500, cancelled_at: 'x' },
  ];
  const report = Store.profitReport({ from: '2026-12-01', to: '2026-12-15' });
  assert.equal(report.rows.length, 2);
  assert.equal(report.totals.commission, 150);
  assert.equal(report.totals.profit, 150);
});

test('5) daily cash totals include cash invoices and operational transactions, but exclude credit and cancelled documents', () => {
  const Store = loadStore(); setup(Store);
  Store.d.tx = [
    { id: 'r', type: 'receipt', lyd_minor: 1000, business_date: '2026-12-10' },
    { id: 'p', type: 'payment', lyd_minor: 300, business_date: '2026-12-10' },
    { id: 'void', type: 'receipt', lyd_minor: 9000, business_date: '2026-12-10', cancelled_at: 'x' },
  ];
  Store.d.invoices = [
    { id: 'cash', settlement: 'cash', total_lyd_minor: 500, business_date: '2026-12-10' },
    { id: 'credit', settlement: 'credit', total_lyd_minor: 700, business_date: '2026-12-10' },
    { id: 'void-invoice', settlement: 'cash', total_lyd_minor: 8000, business_date: '2026-12-10', cancelled_at: 'x' },
  ];
  assert.deepEqual(JSON.parse(JSON.stringify(Store.dayTotals('2026-12-10'))), {
    receipts: 1500, payments: 300, net: 1200, count: 3, rCount: 2, pCount: 1,
  });
});
