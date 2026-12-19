'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadStore() {
  const context = {
    window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array,
    Number, String, Promise,
    U: { todayISO: () => '2026-12-31', addDays: (d, n) => d, fmtShortDate: (d) => d },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  return context.window.Store;
}

function setupLocal(Store) {
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.offices = [{ id: 'o1', name: 'المكتب الأول', local_currency: 'TND' }];
  Store.d.currencies = [{ code: 'TND', decimals: 2, symbol: 'د.ت', name_ar: 'دينار تونسي' }];
  Store.d.rates = [];
}

test('customerAccounts supports an as-of date without changing current balance behavior', () => {
  const Store = loadStore(); setupLocal(Store);
  Store.d.customers = [{ id: 'c1', name: 'عميل' }];
  Store.d.ledger = [
    { customer_id: 'c1', currency: 'TND', delta_minor: 1000, date: '2026-12-01', created_at: '1' },
    { customer_id: 'c1', currency: 'TND', delta_minor: -300, date: '2026-12-10', created_at: '2' },
    { customer_id: 'c1', currency: 'TND', delta_minor: 9000, date: '2026-12-20', created_at: '3' },
  ];
  assert.equal(Store.customerAccounts('c1').rows[0].balance, 9700);
  assert.equal(Store.customerAccounts('c1', '2026-12-10').rows[0].balance, 700);
});

test('office summary computes end-of-period cash, bank, and customer liabilities cumulatively as of date', () => {
  const Store = loadStore(); setupLocal(Store);
  Store.d.raw = {
    vaults: [{ id: 'v1', office_id: 'o1', currency: 'TND', opening_minor: 100, opening_date: '2026-12-01' }],
    tx: [
      { id: 't1', office_id: 'o1', vault_id: 'v1', type: 'receipt', amount_minor: 50, lyd_minor: 50, business_date: '2026-12-05' },
      { id: 't2', office_id: 'o1', vault_id: 'v1', type: 'receipt', amount_minor: 900, lyd_minor: 900, business_date: '2026-12-20' },
      { id: 'bt1', office_id: 'o1', bank_id: 'b1', type: 'receipt', amount_minor: 30, bank_status: 'completed', business_date: '2026-12-05' },
      { id: 'bt2', office_id: 'o1', bank_id: 'b1', type: 'receipt', amount_minor: 500, bank_status: 'completed', business_date: '2026-12-20' },
    ],
    invoices: [{ id: 'i1', office_id: 'o1', settlement: 'cash', vault_id: 'v1', total_lyd_minor: 20, business_date: '2026-12-09' }],
    ledger: [
      { office_id: 'o1', customer_id: 'c1', customer_name: 'عميل', currency: 'TND', delta_minor: 40, date: '2026-11-20' },
      { office_id: 'o1', customer_id: 'c1', customer_name: 'عميل', currency: 'TND', delta_minor: -10, date: '2026-12-05' },
      { office_id: 'o1', customer_id: 'c1', customer_name: 'عميل', currency: 'TND', delta_minor: 100, date: '2026-12-20' },
    ],
    transfers: [],
    banks: [{ id: 'b1', office_id: 'o1', currency: 'TND', opening_minor: 200 }],
    bankTransfers: [
      { id: 'btr1', business_date: '2026-12-11', from_kind: 'bank', from_id: 'b1', to_kind: 'cash', to_id: 'v1', amount_minor: 4 },
      { id: 'btr2', business_date: '2026-12-11', from_kind: 'cash', from_id: 'v1', to_kind: 'bank', to_id: 'b1', amount_minor: 11 },
      { id: 'btr3', business_date: '2026-12-25', from_kind: 'bank', from_id: 'b1', to_kind: 'cash', to_id: 'v1', amount_minor: 800 },
    ],
    officeTransfers: [
      { id: 'ot1', office_id: 'o1', kind: 'cash', from_vault_id: 'v1', from_status: 'sent', business_date: '2026-12-08', amount_minor: 7 },
      { id: 'ot2', office_id: 'o1', kind: 'cash', to_vault_id: 'v1', to_status: 'received', business_date: '2026-12-03', received_business_date: '2026-12-12', amount_minor: 3 },
    ],
    customers: [{ id: 'c1', office_id: 'o1' }],
  };
  const row = Store.officeSummary('2026-12-01', '2026-12-15')[0];
  assert.equal(row.cash, 159); // 100 + 50 + 4 - 11 - 7 + 3 + 20
  assert.equal(row.banks, 237); // 200 + 30 - 4 + 11
  assert.equal(row.held, 30); // cumulative customer ledger: 40 - 10
  assert.equal(row.owed, 0);
  assert.equal(row.office_money, 129);
  assert.equal(row.receipts, 70); // cash transaction plus cash invoice in selected period
});

test('trial balance view requests customer balances as of the report end date', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-reports.js'), 'utf8');
  assert.match(view, /Store\.customerAccounts\(c\.id, range\.to\)/);
});

test('office summary includes transfer collections and date-bounds bank/cash snapshot logic', () => {
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  function officeSummary(from, to) {');
  const end = store.indexOf('\n  function bankBalanceRaw(', start);
  const body = store.slice(start, end);
  assert.match(body, /raw\.bankTransfers/);
  assert.match(body, /raw\.officeTransfers/);
  assert.match(body, /received_business_date/);
  assert.match(body, /e\.date > date/);
  assert.doesNotMatch(body, /if \(from && e\.date < from\) return;/);
  assert.match(store.slice(end, store.indexOf('\n  \/\* ---------------- helpers', end)), /asOf && t\.business_date > asOf/);
});

test('vault customer-hold report is calculated from ledger location as of the requested date', () => {
  const Store = loadStore(); setupLocal(Store);
  Store.d.ledger = [
    { customer_id: 'c1', currency: 'TND', delta_minor: 100, date: '2026-12-01', hold_vault_id: 'v1', created_at: '1' },
    { customer_id: 'c1', currency: 'TND', delta_minor: -40, date: '2026-12-10', hold_vault_id: 'v1', created_at: '2' },
    { customer_id: 'c1', currency: 'TND', delta_minor: 0, date: '2026-12-20', hold_vault_id: 'v2', created_at: '3' },
  ];
  assert.equal(Store.customersHeldInVault('v1', '2026-12-05'), 100);
  assert.equal(Store.customersHeldInVault('v1', '2026-12-15'), 60);
  assert.equal(Store.customersHeldInVault('v2', '2026-12-15'), 0);
});

test('invoice status supports historical settlement cut-off', () => {
  const Store = loadStore(); setupLocal(Store);
  Store.d.invoices = [{ id: 'inv1', total_lyd_minor: 100, settlement: 'credit' }];
  Store.d.tx = [
    { id: 's1', invoice_id: 'inv1', amount_minor: 40, bank_status: 'completed', business_date: '2026-12-10' },
    { id: 's2', invoice_id: 'inv1', amount_minor: 50, bank_status: 'completed', business_date: '2026-12-20' },
  ];
  assert.equal(Store.invoiceStatus(Store.d.invoices[0], '2026-12-10').paid, 40);
  assert.equal(Store.invoiceStatus(Store.d.invoices[0], '2026-12-10').due, 60);
  assert.equal(Store.invoiceStatus(Store.d.invoices[0]).paid, 90);
});

test('receivables and open invoice report are cut off at period end', () => {
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const view = fs.readFileSync(require.resolve('../assets/js/views-reports.js'), 'utf8');
  assert.match(store, /owed_lyd: lydEquivalent\(-r\.net_minor, r\.currency, asOf\)/);
  assert.match(view, /i\.business_date <= range\.to && Store\.isOperational\(i\)/);
  assert.match(view, /Store\.invoiceStatus\(i, range\.to\)/);
});

test('main vault report carries the independent ledger-balance reconciliation result', () => {
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  assert.match(store, /reconcile_ok:\s*!!\(s\.reconcile\s*&&\s*s\.reconcile\.ok\)/);
  assert.match(store, /reconcile_truth:\s*s\.reconcile\s*\?\s*s\.reconcile\.truth/);
  assert.match(store, /reconcile_diff:\s*s\.reconcile\s*\?\s*s\.reconcile\.diff/);
});

test('balance and all-vault report screens visibly warn when a vault closing balance does not reconcile', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-reports.js'), 'utf8');
  assert.match(view, /const integrityIssues = rep\.rows\.filter\(\(r\) => !r\.reconcile_ok\)/);
  assert.match(view, /تنبيه مطابقة الأرصدة/);
  assert.match(view, /const integrityIssues = stats\.filter\(\(s\) => !s\.reconcile\.ok\)/);
  assert.match(view, /تنبيه مطابقة الخزائن/);
});
