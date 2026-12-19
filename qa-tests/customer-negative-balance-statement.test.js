'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

/* Loads the real browser scripts the customer statement uses, in the same order index.html loads them. */
function loadStatementRuntime() {
  const noop = () => {};
  const element = () => ({ style: {}, dataset: {}, addEventListener: noop, appendChild: noop, setAttribute: noop, querySelector: () => null, querySelectorAll: () => [] });
  const document = {
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    createElement: element, body: element(), documentElement: element(), addEventListener: noop,
  };
  const context = {
    navigator: { onLine: true }, location: { hash: '' }, document,
    console, Date, Math, Set, Map, Object, Array, Number, String, Promise, JSON, RegExp, Error, Intl,
    setTimeout: noop, clearTimeout: noop,
  };
  context.window = context;
  vm.createContext(context);
  ['util.js', 'store.js', 'views-core.js', 'views-docs.js', 'views-cash.js', 'views-customer.js'].forEach((file) => {
    const path = require.resolve('../assets/js/' + file);
    vm.runInContext(fs.readFileSync(path, 'utf8'), context, { filename: path });
  });
  return context;
}

/* Money is stored as integer minor units. TND has 2 decimals in the seed: 263,283.00 TND = 26328300. */
const RECEIPTS = [10000000, 10000000, 6328300];   // 100,000.00 + 100,000.00 + 63,283.00 = 263,283.00 TND
const PAYMENTS = [30000000, 12702500];            // 300,000.00 + 127,025.00 = 427,025.00 TND
const NET = RECEIPTS.reduce((a, b) => a + b, 0) - PAYMENTS.reduce((a, b) => a + b, 0);

function seedNegativeBalanceCustomer(Store) {
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1', office_name: 'مكتب اختبار', print_size: 'a4' };
  Store.d.currencies = [
    { code: 'TND', name_ar: 'دينار تونسي', symbol: 'د.ت', decimals: 2, is_local: true, sort: 0 },
    { code: 'USD', name_ar: 'دولار أمريكي', symbol: '$', decimals: 2, is_local: false, sort: 1 },
  ];
  Store.d.customers = [{ id: 'c1', name: 'عميل اختبار الرصيد السالب', id_number: '', phone: '', accounts: ['TND'] }];
  Store.d.offices = [{ id: 'o1', name: 'مكتب اختبار' }];
  Store.d.invoices = [];
  Store.d.tx = [];
  Store.d.ledger = [];
  let n = 0;
  const day = (i) => '2026-12-' + String(10 + i).padStart(2, '0');
  RECEIPTS.forEach((amount, i) => {
    n += 1;
    const date = day(i);
    Store.d.ledger.push({ id: 'r' + n, customer_id: 'c1', customer_name: 'عميل اختبار الرصيد السالب', currency: 'TND', decimals: 2, delta_minor: amount, date, doc_kind: 'receipt', doc_id: 'rc' + n, doc_no: 'R-' + n, doc_label: 'إيصال قبض', note: 'قبض', created_at: date + 'T09:00:00Z', override: false, deleted: false });
    Store.d.tx.push({ id: 'rc' + n, type: 'receipt', customer_id: 'c1', customer_name: 'عميل اختبار الرصيد السالب', currency: 'TND', amount_minor: amount, lyd_minor: amount, business_date: date, doc_no: 'R-' + n, doc_label: 'إيصال قبض', settle_currency: 'TND', settlement: 'cash', deleted: false, office_id: 'o1' });
  });
  PAYMENTS.forEach((amount, i) => {
    n += 1;
    const date = day(RECEIPTS.length + i);
    Store.d.ledger.push({ id: 'p' + n, customer_id: 'c1', customer_name: 'عميل اختبار الرصيد السالب', currency: 'TND', decimals: 2, delta_minor: -amount, date, doc_kind: 'payment', doc_id: 'pm' + n, doc_no: 'P-' + n, doc_label: 'إيصال صرف', note: 'صرف', created_at: date + 'T09:00:00Z', override: false, deleted: false });
    Store.d.tx.push({ id: 'pm' + n, type: 'payment', customer_id: 'c1', customer_name: 'عميل اختبار الرصيد السالب', currency: 'TND', amount_minor: amount, lyd_minor: amount, business_date: date, doc_no: 'P-' + n, doc_label: 'إيصال صرف', settle_currency: 'TND', settlement: 'cash', deleted: false, office_id: 'o1' });
  });
}

function renderStatement(context) {
  return context.Views.customerStatement({ params: ['c1'], query: { from: '2026-12-01', to: '2026-12-31', ccy: 'TND' } });
}

test('customer statement fixture uses integer minor units that net to -163,742.00 TND', () => {
  assert.ok(RECEIPTS.concat(PAYMENTS).every((v) => Number.isInteger(v)));
  assert.equal(RECEIPTS.reduce((a, b) => a + b, 0), 26328300);
  assert.equal(PAYMENTS.reduce((a, b) => a + b, 0), 42702500);
  assert.equal(NET, -16374200);
});

test('negative customer balance is reported as owed to the office and the statement shows it as a negative closing balance', () => {
  const context = loadStatementRuntime();
  const { Store } = context;
  seedNegativeBalanceCustomer(Store);

  const accounts = Store.customerAccounts('c1', '2026-12-31');
  const tndRow = accounts.rows.find((r) => r.currency === 'TND');
  assert.equal(tndRow.balance, -16374200);
  assert.equal(Number.isInteger(tndRow.balance), true);

  const owed = Store.receivables('2026-12-31').find((r) => r.customer_id === 'c1' && r.currency === 'TND');
  assert.ok(owed, 'a negative customer balance must appear in receivables');
  assert.equal(owed.owed_minor, 16374200);

  const html = renderStatement(context);
  assert.match(html, /إجمالي القبض \(دفعه العميل للمكتب\)<\/td><td class="num">263,283\.00<\/td>/);
  assert.match(html, /إجمالي الصرف \(استلمه العميل من المكتب\)<\/td><td class="num">427,025\.00<\/td>/);
  assert.match(html, /صافي الحركة \(القبض − الصرف\)<\/td><td class="num" style="color:#ab2f26;font-weight:700">-163,742\.00<\/td>/);
  assert.match(html, /رصيد نهاية الفترة<\/td><td class="num" style="color:#ab2f26;font-weight:700">-163,742\.00<\/td>/);
  assert.match(html, /على العميل للمكتب/);
  assert.doesNotMatch(html, /عند المكتب للعميل<\/td>/);
  assert.match(html, /صافي الحركة -163,742\.00 = رصيد نهاية الفترة -163,742\.00 — مطابق\./);
  assert.doesNotMatch(html, /data-recon-fail="1"/);
  assert.doesNotMatch(html, /لا يُطبع هذا الكشف/);
});
