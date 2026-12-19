'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
const view = fs.readFileSync(require.resolve('../assets/js/views-cash.js'), 'utf8');

function blockBetween(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `could not locate ${start}`);
  return source.slice(a, b);
}

test('closed cash-count records lock cash movements on the same day and earlier dates only', () => {
  const guard = blockBetween(store, 'function assertCashDayOpen(', '\n  /* رصيد الخزنة كما كان');
  assert.match(guard, /c\.closed && !c\.deleted/);
  assert.match(guard, /c\.date[\s\S]*businessDate/);
  assert.match(guard, /ids\.indexOf\(c\.vault_id\)/);
  assert.match(guard, /أعد فتح الجرد أولاً/);
});

test('cash receipt/payment creation checks closed-day locks from the same transaction snapshot', () => {
  const body = blockBetween(store, 'async function addTransaction(input)', '\n  async function addExchange(input)');
  assert.match(body, /'cashcounts'/);
  assert.match(body, /assertCashDayOpen\(rows, officeId, date, affectedCashVaults\)/);
});

test('cash exchange and cash invoice posting are blocked after their vault day is closed', () => {
  const exchange = blockBetween(store, 'async function addExchange(input)', '\n  /* رجلَي مستند التبديل */');
  const invoice = blockBetween(store, 'async function addInvoice(input)', '\n  async function settleInvoice(input)');
  assert.match(exchange, /'cashcounts'/);
  assert.match(exchange, /assertCashDayOpen\(rows, officeId, date, \[payVault\.id, takeVault\.id\]\)/);
  assert.match(invoice, /'cashcounts'/);
  assert.match(invoice, /assertCashDayOpen\(rows, officeId, date, \[vaultRec\.id\]\)/);
});

test('vault-to-vault and cash/bank transfers check both cash vault sides inside write transactions', () => {
  const transfer = blockBetween(store, 'async function addTransfer(input)', '\n  /* ---------------- الفواتير');
  const bankTransfer = blockBetween(store, 'async function addBankTransfer(input)', '\n  async function addOfficeTransfer(input)');
  assert.match(transfer, /'cashcounts'/);
  assert.match(transfer, /assertCashDayOpen\(rows, off, date, \[from\.id, to\.id\]\)/);
  assert.match(bankTransfer, /'cashcounts'/);
  assert.match(bankTransfer, /assertCashDayOpen\(rows, officeId, date, affectedCashVaults\)/);
});

test('inter-office sending and receiving respect the affected office vault close', () => {
  const send = blockBetween(store, 'async function addOfficeTransfer(input)', '\n  async function receiveOfficeTransfer');
  const receive = blockBetween(store, 'async function receiveOfficeTransfer', '\n  async function returnOfficeTransfer');
  assert.match(send, /assertCashDayOpen\(rows, me, date, \[fromVault\.id\]\)/);
  assert.match(receive, /'cashcounts'/);
  assert.match(receive, /assertCashDayOpen\(\{ cashcounts: cashCountRows, vaults: vaultRows \}/);
  assert.match(receive, /received_business_date: receivedDate/);
});

test('daily close is one IndexedDB transaction and snapshots each vault balance at the selected date', () => {
  const close = blockBetween(store, 'async function saveCashCounts(inputs)', '\n  async function saveCashCount');
  assert.match(close, /DB\.runAtomic/);
  assert.match(close, /'cashcounts', 'vaults', 'transactions'/);
  assert.match(close, /vaultBalanceFromRowsAsOf\(rows, v\.id, officeId, date\)/);
  assert.match(close, /لا يمكن اعتماد الإغلاق قبل إدخال الجرد لكل الخزائن/);
  assert.match(close, /h\.store\('outbox'\)\.put/);
  assert.match(close, /h\.store\('audit'\)\.put/);
});

test('reopening a cash close requires permission and records audit plus outbox atomically', () => {
  const reopen = blockBetween(store, 'async function reopenCashCount(id)', '\n  function cashCountsForDate');
  assert.match(reopen, /requirePerm\('cash\.count'/);
  assert.match(reopen, /DB\.runAtomic/);
  assert.match(reopen, /h\.store\('outbox'\)\.put/);
  assert.match(reopen, /h\.store\('audit'\)\.put/);
});

test('vault opening balance and currency cannot be changed across a closed cash-count history', () => {
  const vault = blockBetween(store, 'async function upsertVault(input)', '\n  async function upsertCustomer');
  assert.match(vault, /DB\.runAtomic/);
  assert.match(vault, /'cashcounts'/);
  assert.match(vault, /لا يمكن تغيير عملة الخزنة أو رصيدها الافتتاحي/);
});

test('cash-count screen submits all open vault counts in one batch, not one write per row', () => {
  const mount = blockBetween(view, 'Views.cash.mount = function (ctx)', '\n};');
  assert.match(mount, /Store\.saveCashCounts\(items\)/);
  assert.doesNotMatch(mount, /for \(const inp of inputs\)[\s\S]*Store\.saveCashCount/);
});

test('received inter-office cash is dated by actual receipt in vault balances and statements', () => {
  assert.match(store, /const receiptDate = x\.received_business_date \|\| x\.business_date/);
  assert.match(store, /const receiptDate = x\.received_business_date \|\| x\.business_date[\s\S]*receiptDate <= asOf/);
  assert.match(store, /date: receiptDate, created_at: x\.received_at \|\| x\.created_at/);
});


test('cash-day guard runtime behavior isolates vaults and blocks dates through the closed day', () => {
  const belongs = blockBetween(store, 'function snapshotBelongs(', '\n  /* أي محضر جرد مغلق');
  const guard = blockBetween(store, 'function assertCashDayOpen(', '\n  /* رصيد الخزنة كما كان');
  const context = { Array, String, Error };
  vm.runInNewContext(belongs + '\n' + guard + '\nthis.guard = assertCashDayOpen;', context);
  const rows = { cashcounts: [
    { id: 'cc-1', office_id: 'o-1', vault_id: 'v-1', date: '2026-12-10', closed: true, deleted: false },
  ] };
  assert.throws(() => context.guard(rows, 'o-1', '2026-12-09', ['v-1']), /يوم مقفل/);
  assert.throws(() => context.guard(rows, 'o-1', '2026-12-10', ['v-1']), /يوم مقفل/);
  assert.doesNotThrow(() => context.guard(rows, 'o-1', '2026-12-11', ['v-1']));
  assert.doesNotThrow(() => context.guard(rows, 'o-1', '2026-12-09', ['v-2']));
  assert.doesNotThrow(() => context.guard(rows, 'o-2', '2026-12-09', ['v-1']));
});

test('as-of vault snapshot excludes future activity and recognizes actual inter-office receipt date', () => {
  const belongs = blockBetween(store, 'function snapshotBelongs(', '\n  /* أي محضر جرد مغلق');
  const balance = blockBetween(store, 'function vaultBalanceFromRowsAsOf(', '\n  function bankBalanceFromRows');
  const context = { Array, String, Error, num: (v) => Number(v) || 0 };
  vm.runInNewContext(belongs + '\n' + balance + '\nthis.balance = vaultBalanceFromRowsAsOf;', context);
  const rows = {
    vaults: [{ id: 'v-1', office_id: 'o-1', opening_minor: 100, opening_date: '2026-12-01', deleted: false }],
    transactions: [
      { id: 't-1', office_id: 'o-1', vault_id: 'v-1', type: 'receipt', amount_minor: 20, business_date: '2026-12-05' },
      { id: 't-2', office_id: 'o-1', vault_id: 'v-1', type: 'payment', amount_minor: 5, business_date: '2026-12-12' },
    ],
    bank_transfers: [], transfers: [], invoices: [],
    office_transfers: [
      { id: 'ot-1', from_office_id: 'o-2', to_office_id: 'o-1', to_vault_id: 'v-1', kind: 'cash', to_status: 'received', amount_minor: 30, business_date: '2026-12-08', received_business_date: '2026-12-11' },
    ],
  };
  assert.equal(context.balance(rows, 'v-1', 'o-1', '2026-12-10'), 120);
  assert.equal(context.balance(rows, 'v-1', 'o-1', '2026-12-11'), 150);
  assert.equal(context.balance(rows, 'v-1', 'o-1', '2026-12-12'), 145);
});
