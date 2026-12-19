'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../shared/posting-engine.js');

const ctx = {
  local: 'TND',
  currencies: [{ code: 'TND', decimals: 2 }, { code: 'USD', decimals: 2 }],
  vaults: [{ id: 'v-tnd', currency: 'TND', name: 'TND' }, { id: 'v-usd', currency: 'USD', name: 'USD' }],
  banks: [], customers: [{ id: 'c-1', name: 'عميل الاختبار' }], office_id: 'office-1', device_id: 'device-1',
};
const meta = (id, docNo) => ({
  id, docNo, seq: Number(docNo.split('-').pop()), stamp: '2026-12-15T00:00:00.000Z',
  ledgerId: 'ledger-' + id, ledgerIds: ['ledger-a-' + id, 'ledger-b-' + id, 'ledger-c-' + id],
  reversalId: 'reversal-' + id, device_id: 'device-1',
});

function exchangeLegs(settlement) {
  const common = { date: '2026-12-15', customer_id: 'c-1', customer_name: 'عميل الاختبار', note: 'اختبار بيع عملة' };
  const pay = E.createTransaction(Object.assign({}, common, {
    type: settlement === 'cash' ? 'receipt' : 'payment', vault_id: 'v-tnd', source_kind: 'cash',
    amount_minor: 100000, rate: 1, settlement, settle_currency: 'TND', no_customer_ledger: settlement === 'cash',
  }), ctx, meta('pay', '2026-0001'));
  const take = E.createTransaction(Object.assign({}, common, {
    type: settlement === 'cash' ? 'payment' : 'receipt', vault_id: 'v-usd', source_kind: 'cash',
    amount_minor: 2500, rate: 4, settlement, settle_currency: 'USD', no_customer_ledger: settlement === 'cash',
  }), ctx, meta('take', '2026-0001'));
  return pay.concat(take);
}

test('cash exchange posts two transaction legs with one document number and no customer ledger', () => {
  const writes = exchangeLegs('cash');
  const tx = writes.filter((x) => x.store === 'transactions');
  const ledger = writes.filter((x) => x.store === 'ledger');
  assert.equal(tx.length, 2);
  assert.deepEqual(tx.map((x) => x.record.doc_no), ['2026-0001', '2026-0001']);
  assert.deepEqual(tx.map((x) => x.record.type), ['receipt', 'payment']);
  assert.equal(ledger.length, 0);
});

test('account exchange posts both customer ledger legs atomically as one document number', () => {
  const writes = exchangeLegs('balance');
  const tx = writes.filter((x) => x.store === 'transactions');
  const ledger = writes.filter((x) => x.store === 'ledger');
  assert.equal(tx.length, 2);
  assert.equal(ledger.length, 2);
  assert.ok(tx.every((x) => x.record.doc_no === '2026-0001'));
  assert.deepEqual(ledger.map((x) => x.record.delta_minor), [-100000, 2500]);
  assert.ok(ledger.every((x) => x.record.doc_id === tx.find((t) => t.record.id === x.record.doc_id)?.record.id));
});


test('mixed exchange receives paid currency into cash vault and credits received currency to customer account', () => {
  const common = { date: '2026-12-16', customer_id: 'c-1', customer_name: 'عميل الاختبار', note: 'اختبار تسوية مختلطة' };
  const pay = E.createTransaction(Object.assign({}, common, {
    type: 'receipt', vault_id: 'v-tnd', source_kind: 'cash', amount_minor: 100000,
    rate: 1, settlement: 'cash', settle_currency: 'TND', no_customer_ledger: true,
  }), ctx, meta('mixed-pay', '2026-0002'));
  const take = E.createTransaction(Object.assign({}, common, {
    type: 'receipt', vault_id: 'v-usd', source_kind: 'cash', amount_minor: 25000,
    rate: 4, settlement: 'balance', settle_currency: 'USD', no_customer_ledger: false,
  }), ctx, meta('mixed-take', '2026-0002'));
  const payTx = pay.find((x) => x.store === 'transactions').record;
  const takeTx = take.find((x) => x.store === 'transactions').record;
  const takeLedger = take.find((x) => x.store === 'ledger').record;
  assert.equal(payTx.type, 'receipt');
  assert.equal(payTx.settlement, 'cash');
  assert.equal(payTx.ledger_posted, false);
  assert.equal(takeTx.settlement, 'balance');
  assert.equal(takeTx.ledger_posted, true);
  assert.equal(takeLedger.currency, 'USD');
  assert.equal(takeLedger.delta_minor, 25000);
  assert.equal(takeTx.vault_id, 'v-usd'); // provenance only; balance settlement does not move vault cash
  const payReversal = E.createReversal('receipt', payTx, [], ctx, {
    stamp: '2026-12-16T00:01:00.000Z', reason: 'عكس مختلط', reversalId: 'rev-mixed-pay', ledgerIds: [], device_id: 'device-1',
  }).find((x) => x.store === 'transactions').record;
  const takeReversal = E.createReversal('receipt', takeTx, [takeLedger], ctx, {
    stamp: '2026-12-16T00:01:00.000Z', reason: 'عكس مختلط', reversalId: 'rev-mixed-take', ledgerIds: ['rev-mixed-ledger'], device_id: 'device-1',
  });
  assert.equal(payReversal.settlement, 'cash');
  assert.equal(takeReversal.find((x) => x.store === 'transactions').record.settlement, 'balance');
  assert.equal(takeReversal.find((x) => x.store === 'ledger').record.delta_minor, -25000);
});

test('reversing account exchange legs exactly negates customer ledger movements', () => {
  const writes = exchangeLegs('balance');
  const tx = writes.filter((x) => x.store === 'transactions').map((x) => x.record);
  const ledger = writes.filter((x) => x.store === 'ledger').map((x) => x.record);
  const reversals = [];
  tx.forEach((leg) => {
    const legRows = ledger.filter((x) => x.doc_id === leg.id);
    reversals.push(...E.createReversal(leg.type, leg, legRows, ctx, {
      stamp: '2026-12-15T00:01:00.000Z', reason: 'اختبار عكس', reversalId: 'rev-' + leg.id,
      ledgerIds: legRows.map((x, i) => 'rev-ledger-' + leg.id + '-' + i), device_id: 'device-1',
    }));
  });
  const reversedLedger = reversals.filter((x) => x.store === 'ledger').map((x) => x.record.delta_minor);
  assert.deepEqual(reversedLedger, [100000, -2500]);
});

test('database layer exposes same-transaction validation and a shared office write lock', () => {
  const fs = require('node:fs');
  const db = fs.readFileSync(require.resolve('../assets/js/db.js'), 'utf8');
  assert.match(db, /readStores/);
  assert.match(db, /opts\.validate\(rows \|\| \{\}\)/);
  assert.match(db, /\['sequences', 'offices'\]/);
  assert.match(db, /new Set\(\['offices', 'settings'\]\.concat\(stores\)\)/);
});

test('store exchange workflow no longer calls the two-step addTransaction path', () => {
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  async function addExchange(input) {');
  const end = store.indexOf('\n  /* رجلَي مستند التبديل */', start);
  assert.ok(start >= 0 && end > start);
  const body = store.slice(start, end);
  assert.equal((body.match(/DB\.createNumbered\(/g) || []).length, 1);
  assert.doesNotMatch(body, /await addTransaction\(/);
  assert.match(body, /exchange_side/);
  assert.match(body, /settlement === 'mixed' \? 'cash' : settlement/);
  assert.match(body, /settlement === 'mixed' \? 'balance' : settlement/);
  assert.match(body, /exchange_id/);
  assert.match(body, /seqId: activeOfficeId\(\) \+ ':receipt:' \+ year/);
  assert.match(body, /fixedNo: input\.postAs/);
  assert.match(body, /'transactions', 'ledger', 'outbox'/);
});

test('all money-out creation paths now validate from transaction snapshots', () => {
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  for (const fn of ['addTransaction', 'addExchange', 'addTransfer', 'addCurrencySwap', 'addCustomerTransfer', 'addBankTransfer', 'addOfficeTransfer']) {
    assert.ok(store.includes('async function ' + fn + '('), 'missing ' + fn);
  }
  assert.match(store, /validate: \(rows\) => \{[\s\S]*vaultBalanceFromRows\(rows, v\.id/);
  assert.match(store, /validate: \(rows\) => \{[\s\S]*customerBalanceFromRows\(rows, cust\.id/);
  assert.match(store, /validate: \(rows\) => \{[\s\S]*officePositionFromRows\(rows, c\.code/);
  assert.match(store, /async function setBankStatus[\s\S]*DB\.runAtomic\(\['transactions', 'ledger', 'outbox', 'audit'\]/);
});

test('invoice settlement availability reserves pending bank receipts', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const context = { window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array, Number, String, Promise };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  const Store = context.window.Store;
  Store.d.settings = { local_currency: 'TND', active_office_id: 'office-1' };
  Store.d.offices = [{ id: 'office-1', local_currency: 'TND' }];
  Store.d.currencies = [{ code: 'TND', decimals: 2 }];
  const invoice = { id: 'inv-1', total_lyd_minor: 100000, settlement: 'credit' };
  Store.d.invoices = [invoice];
  Store.d.tx = [
    { id: 'paid', invoice_id: 'inv-1', amount_minor: 30000, bank_status: 'completed' },
    { id: 'pending', invoice_id: 'inv-1', amount_minor: 20000, bank_status: 'pending' },
    { id: 'returned', invoice_id: 'inv-1', amount_minor: 50000, bank_status: 'returned' },
  ];
  const status = Store.invoiceStatus(invoice);
  assert.equal(status.paid, 30000);
  assert.equal(status.pending, 20000);
  assert.equal(status.due, 70000);
  assert.equal(status.available, 50000);
});

test('seed setup sets the local currency but never creates automatic foreign exchange rates', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const writes = { currencies: [], rates: [] };
  let uid = 0;
  const Store = {
    d: { currencies: [
      { id: 'tnd', code: 'TND', is_local: true, market_rate: 1 },
      { id: 'usd', code: 'USD', is_local: false, market_rate: 3.1 },
    ], rates: [] },
    deviceId: 'device-test',
    async reload() {},
    async saveSettings() {},
  };
  const DB = {
    async put(store, row) { writes[store].push(row); Store.d[store].push(row); },
    async putMany(store, rows) {
      writes[store].push(...rows);
      for (const row of rows) {
        const list = Store.d[store]; const i = list.findIndex((x) => x.id === row.id);
        if (i >= 0) list[i] = row; else list.push(row);
      }
    },
  };
  const U = { uid: () => 'u' + (++uid), todayISO: () => '2026-12-15', nowIso: () => '2026-12-15T00:00:00.000Z' };
  const context = { window: {}, Store, DB, U, Number, Math, Date, Object, Array };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/seed.js'), 'utf8'), context);
  await context.window.Seed.ensureCurrencies('USD');
  await context.window.Seed.seedRates('USD');
  const tnd = Store.d.currencies.find((x) => x.code === 'TND');
  const usd = Store.d.currencies.find((x) => x.code === 'USD');
  assert.equal(tnd.is_local, false);
  assert.equal(usd.is_local, true);
  assert.equal(usd.market_rate, 1);
  assert.equal(Store.d.rates.length, 0, 'all foreign rates must be entered manually');
  assert.equal(tnd.market_rate, null);
});

test('office document counter counts each exchange once and includes all financial document types', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const context = { window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array, Number, String, Promise };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  const Store = context.window.Store;
  Store.d.raw = {
    tx: [
      { id: 'tx1', office_id: 'o1' },
      { id: 'ex1a', exchange_id: 'ex1', office_id: 'o1' },
      { id: 'ex1b', exchange_id: 'ex1', office_id: 'o1' },
      { id: 'rev', is_reversal: true, office_id: 'o1' },
      { id: 'other', office_id: 'o2' },
    ],
    invoices: [{ id: 'i1', office_id: 'o1' }],
    transfers: [{ id: 't1', office_id: 'o1' }],
    accTransfers: [{ id: 'a1', office_id: 'o1' }],
    bankTransfers: [{ id: 'b1', office_id: 'o1' }],
    swaps: [{ id: 's1', office_id: 'o1' }],
    officeTransfers: [{ id: 'ot1', from_office_id: 'o1', to_office_id: 'o2' }],
  };
  Store.d.tx = Store.d.raw.tx;
  Store.d.invoices = Store.d.raw.invoices;
  Store.d.transfers = Store.d.raw.transfers;
  Store.d.accTransfers = Store.d.raw.accTransfers;
  Store.d.bankTransfers = Store.d.raw.bankTransfers;
  Store.d.swaps = Store.d.raw.swaps;
  Store.d.officeTransfersAll = Store.d.raw.officeTransfers;
  assert.equal(Store.officeDocCount('o1'), 8);
});

test('local-currency formatting uses the selected currency precision (3 and 0 decimals)', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const context = { window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array, Number, String, Promise };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/util.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  const Store = context.window.Store;
  const U = context.window.U;
  Store.d.currencies = [
    { code: 'KWD', decimals: 3, name_ar: 'دينار كويتي', symbol: 'د.ك' },
    { code: 'IQD', decimals: 0, name_ar: 'دينار عراقي', symbol: 'د.ع' },
  ];
  Store.d.offices = [{ id: 'office-1', local_currency: 'KWD' }];
  Store.d.settings = { active_office_id: 'office-1', local_currency: 'TND' };
  assert.equal(U.fmtMoney(12345, Store.decimalsOf(Store.localCode())), '12.345');
  assert.equal(U.parseAmount('12.345', Store.decimalsOf(Store.localCode())), 12345);
  Store.d.offices[0].local_currency = 'IQD';
  assert.equal(U.fmtMoney(12345, Store.decimalsOf(Store.localCode())), '12,345');
  assert.equal(U.parseAmount('12,345', Store.decimalsOf(Store.localCode())), 12345);
});

test('view modules do not hard-code two decimals for local-currency amounts or inputs', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.resolve(__dirname, '../assets/js');
  function calls(source, name) {
    const out = [];
    let at = 0;
    while ((at = source.indexOf(name + '(', at)) >= 0) {
      let i = at + name.length + 1, depth = 1, quote = null, escaped = false;
      for (; i < source.length && depth; i++) {
        const c = source[i];
        if (quote) {
          if (escaped) escaped = false;
          else if (c === '\\') escaped = true;
          else if (c === quote) quote = null;
        } else if (c === "'" || c === '"' || c === '`') quote = c;
        else if (c === '(') depth++;
        else if (c === ')') depth--;
      }
      const body = source.slice(at + name.length + 1, i - 1);
      let d = 0, q = null, esc = false, split = -1;
      for (let j = 0; j < body.length; j++) {
        const c = body[j];
        if (q) {
          if (esc) esc = false;
          else if (c === '\\') esc = true;
          else if (c === q) q = null;
        } else if (c === "'" || c === '"' || c === '`') q = c;
        else if (c === '(' || c === '[' || c === '{') d++;
        else if (c === ')' || c === ']' || c === '}') d--;
        else if (c === ',' && d === 0) { split = j; break; }
      }
      out.push(split < 0 ? [body] : [body.slice(0, split), body.slice(split + 1)]);
      at = i;
    }
    return out;
  }
  for (const file of fs.readdirSync(dir).filter((x) => /^views.*\.js$/.test(x))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const args of calls(source, 'U.fmtMoney')) {
      assert.notEqual((args[1] || '').trim(), '2', file + ' hard-codes display precision');
    }
    for (const args of calls(source, 'U.parseAmount')) {
      assert.notEqual((args[1] || '').trim(), '2', file + ' hard-codes input precision');
    }
  }
  const docs = fs.readFileSync(path.join(dir, 'views-docs.js'), 'utf8');
  assert.match(docs, /Store\.decimalsOf\(code \|\| Store\.localCode\(\)\)/);
  assert.match(docs, /amt\('ed-line-' \+ i, l\.currency\)/);
  assert.match(docs, /amt\('ed-pay', val\('ed-payccy'\)\)/);
  assert.match(docs, /amt\('ed-received', val\('ed-toccy'\)\)/);
  assert.match(docs, /isBank \? \(Store\.bank\(srcSel\.slice\(5\)\)/);
});

test('edit actions enforce the same role permission as creating each document type', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const context = {
    window: {}, navigator: { onLine: true }, sessionStorage: { setItem() {}, removeItem() {} },
    console, Date, Math, Set, Object, Array, Number, String, Promise,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  const Store = context.window.Store;
  Store.d.users = [
    { id: 'owner', role: 'owner', name: 'Owner' },
    { id: 'manager', role: 'manager', name: 'Manager' },
    { id: 'keeper', role: 'keeper', name: 'Keeper' },
    { id: 'observer', role: 'observer', name: 'Observer' },
  ];
  Store.setCurrentUser('observer');
  assert.equal(Store.canEditDocument('receipt'), false);
  await assert.rejects(Store.editDocument('receipt', 'missing', {}, {}), /لا تملك صلاحية/);
  await assert.rejects(Store.editDocument('btransfer', 'missing', {}, {}), /لا تملك صلاحية/);
  Store.setCurrentUser('keeper');
  assert.equal(Store.canEditDocument('receipt'), true);
  assert.equal(Store.canEditDocument('invoice'), true);
  assert.equal(Store.canEditDocument('transfer'), true);
  Store.setCurrentUser('manager');
  assert.equal(Store.canEditDocument('accxfer'), true);
  Store.setCurrentUser('owner');
  assert.equal(Store.canEditDocument('swap'), true);
  assert.equal(Store.canEditDocument('officetransfer'), false);
});

test('delete and edit negative-balance checks use fresh balance snapshots inside the write transaction', () => {
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  assert.match(store, /const BALANCE_SNAPSHOT_STORES = \[[\s\S]*?'vaults'[\s\S]*?'banks'[\s\S]*?'customers'[\s\S]*?'transactions'[\s\S]*?'ledger'[\s\S]*?'bank_transfers'[\s\S]*?'transfers'[\s\S]*?'office_transfers'[\s\S]*?'invoices'/);
  assert.match(store, /async function loadBalanceSnapshot\(h\)[\s\S]*?h\.store\(name\)\.getAll\(\)/);
  assert.match(store, /function negativesAfter\(writes, snapshot, officeId\)/);
  assert.equal((store.match(/const snapshot = await loadBalanceSnapshot\(h\);/g) || []).length, 2);
  assert.equal((store.match(/negativesAfter\(writes, snapshot, activeOfficeId\(\)\)/g) || []).length, 2);
  assert.doesNotMatch(store, /negativesAfter\(writes\);/);
});

test('document edit stages a durable recovery journal in the same reversal transaction', () => {
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  async function editDocument(kind, id, input, opts) {');
  const end = store.indexOf('\n  /* وصف القيم القادمة من النموذج', start);
  assert.ok(start >= 0 && end > start);
  const body = store.slice(start, end);
  assert.match(body, /h\.store\('meta'\)\.put\(\{\s*id: pendingId, kind: 'doc_edit_pending'/);
  assert.match(body, /before_input: beforeInput/);
  assert.match(body, /h\.store\('outbox'\)\.put\(/);
  assert.match(body, /edit_token: rev\.editToken/);
  assert.match(body, /action: 'doc\.edit\.recovery_restore'/);
  assert.match(body, /DB\.del\('meta', rev\.pendingId\)/);
  assert.match(body, /catch \(_\) \{ \/\* ستُنظَّف عند الدخول التالي \*\/ \}/);
});

test('pending document edits are recovered idempotently using the audit token', () => {
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  async function recoverPendingDocumentEdits() {');
  const end = store.indexOf('\n  /* وصف القيم القادمة من النموذج', start);
  assert.ok(start >= 0 && end > start);
  const body = store.slice(start, end);
  assert.match(body, /kind === 'doc_edit_pending'/);
  assert.match(body, /a\.edit_token === item\.token/);
  assert.match(body, /committed\.action === 'doc\.edit\.recovery_restore'/);
  assert.match(body, /await postCorrected\(item\.doc_kind, item\.before_input/);
  assert.match(body, /await DB\.del\('meta', item\.guard_key\)/);
  assert.match(body, /await DB\.del\('meta', item\.id\)/);
});

test('application completes pending edit recovery only after a valid session or successful login', () => {
  const fs = require('node:fs');
  const app = fs.readFileSync(require.resolve('../assets/js/app.js'), 'utf8');
  assert.match(app, /await Store\.verifyLogin\([\s\S]*?Store\.setCurrentUser\(u\.id\);\s*await Store\.recoverPendingDocumentEdits\(\);\s*unlocked = true;/);
  assert.match(app, /if \(ses && Date\.now\(\) - ses < limit && Store\.currentUser\(\)\)[\s\S]*?await Store\.recoverPendingDocumentEdits\(\);[\s\S]*?enterApp\(\)/);
});

test('financial deletion writes reversal, hidden source rows, guard, and audit in one transaction', () => {
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  async function deleteDocument(kind, id, reason, opts) {');
  const end = store.indexOf('\n  /* ---- تعديل مستند', start);
  assert.ok(start >= 0 && end > start);
  const body = store.slice(start, end);
  assert.match(body, /DB\.runAtomic\(stores, async \(h\) =>/);
  assert.match(body, /hidden\.forEach\(\(w\) => \{/);
  assert.match(body, /h\.store\('meta'\)\.put\(/);
  assert.match(body, /h\.store\('audit'\)\.put\(audit\)/);
  assert.match(body, /doc_removed_at: stamp/);
  assert.match(body, /h\.store\('outbox'\)\.put\(/);
  assert.doesNotMatch(body, /await enqueue\(meta0\.store, id\)/);
  const reversalStart = store.indexOf('  async function buildReversal(kind, id, why, h, stamp) {');
  const reversalEnd = store.indexOf('\n  /* ---- حذف مستند', reversalStart);
  const reversal = store.slice(reversalStart, reversalEnd);
  assert.match(reversal, /invoice_id === id/);
  assert.match(reversal, /cashcounts/);
  assert.match(reversal, /c\.date >= row\.business_date/);
});

test('recovery finalizes a previously committed edit without posting a duplicate', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const pending = { id: 'edit-pending:token-1', kind: 'doc_edit_pending', token: 'token-1', office_id: 'office-1', guard_key: 'cancel:transactions:old-1' };
  const removed = [];
  const rows = {
    meta: [pending], audit: [{ id: 'audit-1', edit_token: 'token-1', action: 'doc.edit', office_id: 'office-1' }],
    settings: [{ id: 'app', active_office_id: 'office-1', local_currency: 'TND' }],
    offices: [{ id: 'office-1', local_currency: 'TND' }],
  };
  const DB = {
    async getAll(name) { return rows[name] || []; },
    async del(name, id) { removed.push([name, id]); rows[name] = (rows[name] || []).filter((x) => x.id !== id); },
  };
  const context = {
    window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array, Number, String, Promise,
    DB, U: { uid: () => 'unused', todayISO: () => '2026-12-15', fmtMoney: String },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  const Store = context.window.Store;
  Store.d.settings = rows.settings[0];
  Store.d.offices = rows.offices;
  const result = await Store.recoverPendingDocumentEdits();
  assert.equal(result.recovered, 0);
  assert.equal(result.finalized, 1);
  assert.deepEqual(removed, [['meta', 'edit-pending:token-1']]);
  assert.equal(rows.meta.some((x) => x.id === 'cancel:transactions:old-1'), false);
});

test('unrecovered edit journals block further protected writes until recovery completes', () => {
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  assert.match(store, /let pendingEditBlocked = false/);
  assert.match(store, /function requirePerm\(perm, what\) \{\s*if \(pendingEditBlocked && !recoveryInProgress\) throw/);
  assert.match(store, /function requireOwner\(what\) \{\s*if \(pendingEditBlocked && !recoveryInProgress\) throw/);
  assert.match(store, /pendingEditBlocked = true/);
  assert.match(store, /pendingEditBlocked = false/);
});

test('edit does not restore the old document if the corrected posting committed but a later step failed', () => {
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = store.indexOf('  async function editDocument(kind, id, input, opts) {');
  const end = store.indexOf('\n  async function recoverPendingDocumentEdits()', start);
  const body = store.slice(start, end);
  assert.match(body, /committedAudit = \(await DB\.getAll\('audit'\)\)\.find\(\(a\) => a\.edit_token === rev\.editToken && a\.action === 'doc\.edit'\)/);
  assert.ok(body.indexOf('if (committedAudit)') < body.indexOf('let restored = false'));
  assert.match(body, /findPostedEditId\(kind, rev\.doc_no\)/);
});
