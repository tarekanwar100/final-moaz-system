'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadStore() {
  const context = {
    window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array,
    Number, String, Promise,
    U: { todayISO: () => '2026-12-31', addDays: (d, n) => {
      const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
    }, fmtShortDate: (d) => d },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  return context.window.Store;
}
function setup(Store) {
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.offices = [{ id: 'o1', name: 'المكتب الأول', local_currency: 'TND' }];
  Store.d.currencies = [{ code: 'TND', decimals: 2, symbol: 'د.ت', name_ar: 'دينار تونسي' }];
  Store.d.banks = [{ id: 'b1', office_id: 'o1', currency: 'TND', opening_minor: 1000, opening_date: '2026-12-01' }];
  Store.d.tx = [];
  Store.d.invoices = [];
  Store.d.bankTransfers = [];
}

test('bank statement movements include incoming and outgoing bank transfers as signed movements', () => {
  const Store = loadStore(); setup(Store);
  Store.d.bankTransfers = [
    { id: 'in1', business_date: '2026-12-03', created_at: '1', from_kind: 'cash', from_id: 'v1', from_name: 'الخزنة', to_kind: 'bank', to_id: 'b1', amount_minor: 250, currency: 'TND', doc_no: 'BT-1' },
    { id: 'out1', business_date: '2026-12-04', created_at: '2', from_kind: 'bank', from_id: 'b1', from_name: 'البنك', to_kind: 'cash', to_id: 'v1', to_name: 'الخزنة', amount_minor: 80, currency: 'TND', doc_no: 'BT-2' },
  ];
  const rows = Store.bankMovements('b1');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].type, 'receipt');
  assert.equal(rows[1].type, 'payment');
  assert.equal(rows[0].movement_kind, 'bank_transfer');
  assert.equal(Store.bankBalance('b1'), 1170);
});

test('bank balance and statement movements exclude cancelled/removed operations and pending bank receipts', () => {
  const Store = loadStore(); setup(Store);
  Store.d.tx = [
    { id: 'ok', bank_id: 'b1', type: 'receipt', amount_minor: 100, business_date: '2026-12-02', bank_status: 'completed' },
    { id: 'pending', bank_id: 'b1', type: 'receipt', amount_minor: 500, business_date: '2026-12-02', bank_status: 'pending' },
    { id: 'cancel', bank_id: 'b1', type: 'receipt', amount_minor: 700, business_date: '2026-12-02', cancelled_at: 'x' },
    { id: 'removed', bank_id: 'b1', type: 'receipt', amount_minor: 900, business_date: '2026-12-02', doc_removed_at: 'x' },
  ];
  const rows = Store.bankMovements('b1');
  assert.deepEqual(rows.map(x => x.id), ['ok', 'pending']);
  assert.equal(Store.bankBalance('b1'), 1100);
});

test('bank opening date is respected in historical balance snapshots', () => {
  const Store = loadStore(); setup(Store);
  Store.d.banks[0].opening_date = '2026-12-10';
  assert.equal(Store.bankBalance('b1', '2026-12-09'), 0);
  assert.equal(Store.bankBalance('b1', '2026-12-10'), 1000);
});

test('bank statement and reconciliation UI label transfer legs and avoid broken document routes', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-banks.js'), 'utf8');
  assert.match(view, /movement_kind === 'bank_transfer'/);
  assert.match(view, /تحويل وارد/);
  assert.match(view, /تحويل صادر/);
  assert.match(view, /V\.docNo\(t\.doc_label \|\| 'نقل بين الحسابات'/);
  assert.match(view, /Store\.bankBalance\(b\.id, to\)/);
});

test('reconciliation save validates date range and requires bank.reconcile permission', () => {
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  async function saveReconciliation(input) {');
  const end = store.indexOf('\n  function reconciliationsFor(', start);
  const body = store.slice(start, end);
  assert.match(body, /requirePerm\('bank\.reconcile'/);
  assert.match(body, /from > to/);
  assert.match(body, /signed_by/);
});

test('reconciliation writes its fresh as-of system balance, record, outbox, and audit in one transaction', () => {
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  async function saveReconciliation(input) {');
  const end = store.indexOf('\n  function reconciliationsFor(', start);
  const body = store.slice(start, end);
  assert.match(body, /DB\.runAtomic\(\['banks', 'transactions', 'invoices', 'bank_transfers', 'reconciliations', 'outbox', 'audit'\]/);
  assert.match(body, /bankBalanceFromRows\(snapshot, b\.id, officeId, to\)/);
  assert.match(body, /h\.store\('reconciliations'\)\.put\(rec\)/);
  assert.match(body, /entity: 'reconciliations'/);
  assert.match(body, /action: 'reconcile\.save'/);
  assert.match(body, /recRows\.find\(\(r\) => !r\.deleted && r\.bank_id === b\.id && r\.office_id === officeId && r\.from === from && r\.to === to\)/);
});

test('bank balance snapshot helper applies as-of cutoff, opening date, and operational filters', () => {
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  function bankBalanceFromRows(');
  const end = store.indexOf('\n  function customerBalanceFromRows(', start);
  const body = store.slice(start, end);
  assert.match(body, /b\.opening_date && asOf && b\.opening_date > asOf/);
  assert.match(body, /t\.business_date > asOf/);
  assert.match(body, /i\.business_date > asOf/);
  assert.match(body, /x\.business_date > asOf/);
  assert.match(body, /!isOperational\(t\)/);
  assert.match(body, /!isOperational\(i\)/);
  assert.match(body, /!isOperational\(x\)/);
});

test('bank statement period roll-forward equals independent cleared bank balance with pending items visible but excluded', () => {
  const Store = loadStore(); setup(Store);
  Store.d.tx = [
    { id: 'before', bank_id: 'b1', type: 'receipt', amount_minor: 50, business_date: '2026-12-03', bank_status: 'completed' },
    { id: 'in', bank_id: 'b1', type: 'receipt', amount_minor: 300, business_date: '2026-12-06', bank_status: 'completed' },
    { id: 'out', bank_id: 'b1', type: 'payment', amount_minor: 100, business_date: '2026-12-07', bank_status: 'completed' },
    { id: 'pending-period', bank_id: 'b1', type: 'receipt', amount_minor: 500, business_date: '2026-12-08', bank_status: 'pending' },
    { id: 'future', bank_id: 'b1', type: 'receipt', amount_minor: 900, business_date: '2026-12-12', bank_status: 'completed' },
  ];
  Store.d.invoices = [
    { id: 'bank-invoice', bank_id: 'b1', settlement: 'bank', total_lyd_minor: 200, business_date: '2026-12-09', doc_no: 'INV-1' },
  ];
  Store.d.bankTransfers = [
    { id: 'bank-in', business_date: '2026-12-09', created_at: 'a', from_kind: 'cash', from_id: 'v1', to_kind: 'bank', to_id: 'b1', amount_minor: 70, currency: 'TND' },
    { id: 'bank-out', business_date: '2026-12-10', created_at: 'b', from_kind: 'bank', from_id: 'b1', to_kind: 'cash', to_id: 'v1', amount_minor: 40, currency: 'TND' },
  ];
  const from = '2026-12-05', to = '2026-12-10';
  const opening = Store.bankBalance('b1', '2026-12-04');
  const rows = Store.bankMovements('b1', from, to);
  let running = opening;
  for (const movement of rows) {
    if (Store.bankStatusOf(movement) !== 'completed') continue;
    running += movement.type === 'receipt' ? movement.amount_minor : -movement.amount_minor;
  }
  assert.equal(opening, 1050);
  assert.ok(rows.some((x) => x.id === 'pending-period'), 'pending movement remains visible');
  assert.equal(running, 1480);
  assert.equal(Store.bankBalance('b1', to), running);
});
