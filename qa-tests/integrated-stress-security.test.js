'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const E = require('../shared/posting-engine.js');
const storeSource = fs.readFileSync(path.join(root, 'assets/js/store.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'assets/js/app.js'), 'utf8');

function loadStoreWithSession(session) {
  const context = {
    window: {}, navigator: { onLine: true },
    sessionStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(session, k) ? session[k] : null; },
      setItem(k, v) { session[k] = String(v); },
      removeItem(k) { delete session[k]; },
    },
    console, Date, Math, Set, Map, Object, Array, Number, String, Promise, Error,
    U: { uid: (() => { let n = 0; return () => 'sec-' + (++n); })(), todayISO: () => '2026-12-15' },
  };
  vm.createContext(context);
  vm.runInContext(storeSource, context);
  return context.window.Store;
}

const ctx = {
  local: 'TND',
  currencies: [{ code: 'TND', decimals: 2 }, { code: 'USD', decimals: 2 }],
  vaults: [{ id: 'v-tnd', currency: 'TND' }, { id: 'v-usd', currency: 'USD' }],
  banks: [{ id: 'b-tnd', currency: 'TND' }],
  customers: [{ id: 'c1', name: 'A' }, { id: 'c2', name: 'B' }],
  office_id: 'office-1', device_id: 'device-1',
  market_rates: { TND: 1, USD: 3.1 },
  office_positions: { USD: 100000 },
  balances: { 'c1|USD': 100000, 'c1|TND': 500000, 'c2|USD': 0 },
};
function meta(id, seq) {
  return { id, docNo: '2026-' + String(seq).padStart(4, '0'), seq, stamp: '2026-12-15T08:00:00.000Z',
    ledgerId: 'l-' + id, ledgerIds: ['la-' + id, 'lb-' + id, 'lc-' + id], reversalId: 'r-' + id, device_id: 'device-1' };
}

test('integrated business-day scenario produces consistent cash, customer ledger, invoice and reversal legs', () => {
  const receipt = E.createTransaction({ type: 'receipt', date: '2026-12-15', vault_id: 'v-tnd', source_kind: 'cash',
    amount_minor: 100000, rate: 1, settlement: 'cash', settle_currency: 'TND', customer_name: 'عميل يومي' }, ctx, meta('receipt-1', 1));
  const payment = E.createTransaction({ type: 'payment', date: '2026-12-15', vault_id: 'v-tnd', source_kind: 'cash',
    amount_minor: 25000, rate: 1, settlement: 'cash', settle_currency: 'TND' }, ctx, meta('payment-1', 2));
  const invoice = E.createInvoice({ date: '2026-12-15', settlement: 'credit', customer_id: 'c1', customer_name: 'A',
    lines: [{ currency: 'USD', amount_minor: 1000, rate: 3.1 }], commission_minor: 100 }, ctx, meta('invoice-1', 3));
  const transfer = E.createTransfer({ date: '2026-12-15', from_vault: 'v-usd', to_vault: 'v-tnd', amount_minor: 1000, rate: 3.1, to_rate: 1 }, ctx, meta('vault-transfer-1', 4));

  const receiptTx = receipt.find((x) => x.store === 'transactions').record;
  const paymentTx = payment.find((x) => x.store === 'transactions').record;
  const cashNet = receiptTx.type === 'receipt' ? receiptTx.net_lyd_minor : -receiptTx.net_lyd_minor;
  const paymentNet = paymentTx.type === 'receipt' ? paymentTx.net_lyd_minor : -paymentTx.net_lyd_minor;
  assert.equal(cashNet + paymentNet, 75000, 'cash receipts less cash payments reconcile to expected net');

  const invoiceRow = invoice.find((x) => x.store === 'invoices').record;
  const invoiceLedger = invoice.find((x) => x.store === 'ledger').record;
  assert.equal(invoiceRow.total_lyd_minor, 3200);
  assert.equal(invoiceLedger.delta_minor, -3200, 'credit invoice creates customer receivable exactly once');
  assert.equal(invoiceLedger.currency, 'TND');

  const transferRow = transfer[0].record;
  assert.equal(transferRow.amount_minor, 1000);
  assert.equal(transferRow.received_minor, 3100);
  assert.equal(transferRow.lyd_out_minor, 3100);
  assert.equal(transferRow.lyd_in_minor, 3100);

  const reversal = E.createReversal('receipt', receiptTx, [], ctx, { stamp: '2026-12-15T09:00:00.000Z', reason: 'اختبار عكس', reversalId: 'rev-receipt-1', device_id: 'device-1' });
  const reversalTx = reversal.find((x) => x.store === 'transactions').record;
  assert.equal(reversalTx.type, 'payment');
  assert.equal(reversalTx.net_lyd_minor, -receiptTx.net_lyd_minor, 'reversal exactly negates source amount');
});

test('posting engine sustains 10,000 sequential financial document builds with unique identifiers', () => {
  const ids = new Set();
  let receipts = 0;
  let payments = 0;
  const started = Date.now();
  for (let i = 1; i <= 10000; i++) {
    const isReceipt = i % 2 === 0;
    const writes = E.createTransaction({ type: isReceipt ? 'receipt' : 'payment', date: '2026-12-15',
      vault_id: 'v-tnd', source_kind: 'cash', amount_minor: 100 + (i % 997), rate: 1,
      settlement: 'cash', settle_currency: 'TND', note: 'stress-' + i }, ctx, meta('stress-' + i, i));
    const row = writes.find((x) => x.store === 'transactions').record;
    assert.ok(!ids.has(row.id));
    ids.add(row.id);
    if (row.type === 'receipt') receipts += row.net_lyd_minor;
    else payments += row.net_lyd_minor;
  }
  const elapsed = Date.now() - started;
  assert.equal(ids.size, 10000);
  assert.ok(receipts > 0 && payments > 0);
  assert.ok(elapsed < 15000, `10k posting-engine builds took ${elapsed}ms (15s test ceiling)`);
});

test('concurrent document creation is serialized by shared IndexedDB readwrite transaction and sequence store', () => {
  const db = fs.readFileSync(path.join(root, 'assets/js/db.js'), 'utf8');
  const store = storeSource;
  assert.match(db, /db\.transaction\(names, 'readwrite'\)/);
  assert.match(db, /const names = Array\.from\(new Set\(\['sequences', 'offices'\]\.concat\(opts\.stores \|\| \[\], readNames\)\)\)/);
  assert.match(db, /seqStore\.put\(\{ id: opts\.seqId, value: next/);
  assert.match(db, /opts\.validate\(rows \|\| \{\}\)/);
  assert.match(store, /DB\.createNumbered\(/);
  assert.match(db, /t\.onabort = \(\) => reject\(failed \|\| t\.error/);
});

test('missing, stale, or inactive user identity never falls back to the first active owner', () => {
  const session = {};
  const Store = loadStoreWithSession(session);
  Store.d.users = [
    { id: 'owner', role: 'owner', active: true },
    { id: 'keeper', role: 'keeper', active: true },
    { id: 'inactive', role: 'owner', active: false },
  ];
  assert.equal(Store.restoreCurrentUser(), null);
  assert.equal(Store.can('backup.write'), false);
  session['nakhil.user'] = 'inactive';
  assert.equal(Store.restoreCurrentUser(), null);
  assert.equal(Store.can('users.manage'), false);
  session['nakhil.user'] = 'keeper';
  assert.equal(Store.restoreCurrentUser(), 'keeper');
  assert.equal(Store.can('backup.write'), false);
});

test('password and PIN hashing fail closed without WebCrypto rather than use weak fallback hashes', () => {
  const storeStart = storeSource.indexOf('  function requireWebCrypto() {');
  const storeEnd = storeSource.indexOf('\n  async function upsertUser(input)', storeStart);
  assert.ok(storeStart >= 0 && storeEnd > storeStart);
  const storeCrypto = storeSource.slice(storeStart, storeEnd);
  const storeContext = { window: {}, TextEncoder, Uint8Array, Array, Error, Promise };
  vm.createContext(storeContext);
  vm.runInContext(storeCrypto + '\nthis.hashSecret = hashSecret; this.newSaltHex = newSaltHex;', storeContext);
  assert.throws(() => storeContext.newSaltHex(), /HTTPS أو localhost/);
  assert.rejects(storeContext.hashSecret('secret', 'salt'), /HTTPS أو localhost/);

  const appStart = appSource.indexOf('  function requireWebCrypto() {');
  const appEnd = appSource.indexOf('\n  function navHtml()', appStart);
  assert.ok(appStart >= 0 && appEnd > appStart);
  const appCrypto = appSource.slice(appStart, appEnd);
  const appContext = { window: {}, TextEncoder, Uint8Array, Array, Error, Promise, enc: new TextEncoder(), hex: (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('') };
  vm.createContext(appContext);
  vm.runInContext(appCrypto + '\nthis.hashPin = hashPin; this.newSalt = newSalt;', appContext);
  assert.throws(() => appContext.newSalt(), /HTTPS أو localhost/);
  assert.rejects(appContext.hashPin('1234', 'salt'), /HTTPS أو localhost/);
  assert.doesNotMatch(storeCrypto + appCrypto, /Math\.random|very small fallback|still salted, not secure-grade/);
});

test('app boot rejects a fresh timestamp without a valid restored user identity', () => {
  assert.match(appSource, /ses && Date\.now\(\) - ses < limit && Store\.currentUser\(\)/);
  assert.match(appSource, /sessionStorage\.removeItem\('nakhil\.session'\);\s*Store\.setCurrentUser\(null\);\s*loginScreen\(\)/);
});

test('Apache deployment adds baseline security headers without weakening application policy', () => {
  const ht = fs.readFileSync(path.join(root, '.htaccess'), 'utf8');
  assert.match(ht, /X-Content-Type-Options "nosniff"/);
  assert.match(ht, /X-Frame-Options "DENY"/);
  assert.match(ht, /Referrer-Policy "strict-origin-when-cross-origin"/);
  assert.match(ht, /Permissions-Policy "camera=\(\), microphone=\(\), geolocation=\(\)"/);
});

test('all release version markers agree on the current build', () => {
  const version = fs.readFileSync(path.join(root, 'assets/js/version.js'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  const current = version.match(/version:\s*'([^']+)'/)?.[1];
  assert.ok(current, 'app release version exists');
  assert.match(sw, new RegExp('maadh-central-v' + current));
  assert.equal(manifest.version, current);
});
