'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadStore() {
  const context = {
    window: {}, navigator: { onLine: true }, sessionStorage: { setItem() {}, removeItem() {}, getItem() { return 'u'; } }, console, Date, Math, Set, Map, Object, Array, Number, String, Promise,
    U: { uid: (() => { let n = 0; return () => 'id-' + (++n); })(), todayISO: () => '2026-12-15' },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  return context.window.Store;
}

const validData = () => ({
  settings: [{ id: 'app', office_name: 'مكتب الاختبار' }],
  currencies: [{ id: 'TND', code: 'TND' }],
  users: [{ id: 'u1', name: 'مدير', role: 'owner' }],
});

test('backup contains every durable financial store and excludes ephemeral queues/snapshots', () => {
  const Store = loadStore();
  const source = {
    settings: [{ id: 'app', office_name: 'مكتب', pin_hash: 'secret', pin_salt: 'salt' }],
    users: [{ id: 'u1', pin_hash: 'user-secret', pin_salt: 'user-salt', pass_hash: 'pass', pass_salt: 'salt' }],
    bank_transfers: [{ id: 'bt1' }], swaps: [{ id: 'sw1' }], audit: [{ id: 'a1' }], sequences: [{ id: 'seq', value: 9 }],
    outbox: [{ id: 'pending' }], snapshots: [{ id: 'snap' }],
  };
  const backup = Store.buildBackup(source, true);
  assert.deepEqual(Array.from(Object.keys(backup.data)).sort(), [
    'settings','offices','users','currencies','vaults','customers','rates','banks','transactions','invoices','transfers',
    'acc_transfers','office_transfers','ledger','cashcounts','reconciliations','bank_transfers','swaps','audit','sequences',
  ].sort());
  assert.equal(backup.data.settings[0].pin_hash, '');
  assert.equal(backup.data.users[0].pin_hash, undefined);
  assert.equal(backup.data.users[0].pass_hash, undefined);
  assert.equal(backup.data.bank_transfers[0].id, 'bt1');
  assert.equal(backup.data.swaps[0].id, 'sw1');
  assert.equal(backup.data.audit[0].id, 'a1');
  assert.equal(backup.data.sequences[0].value, 9);
  assert.equal(backup.data.outbox, undefined);
  assert.equal(backup.data.snapshots, undefined);
});

test('backup without sequence option deliberately omits sequence values', () => {
  const Store = loadStore();
  const backup = Store.buildBackup({ settings: [{ id: 'app' }], sequences: [{ id: 's', value: 4 }] }, false);
  assert.deepEqual(Array.from(backup.data.sequences), []);
  assert.equal(backup.counts.sequences, 0);
});

test('backup validation rejects missing settings, malformed stores, malformed rows and duplicate ids', () => {
  const Store = loadStore();
  assert.equal(Store.validateBackupData(validData()), true);
  assert.throws(() => Store.validateBackupData({ currencies: [] }), /إعدادات المكتب/);
  assert.throws(() => Store.validateBackupData({ settings: [{ id: 'app' }], currencies: {} }), /ليست قائمة/);
  assert.throws(() => Store.validateBackupData({ settings: [{ id: 'app' }], vaults: [{ name: 'بدون رقم' }] }), /سجل غير صالح/);
  assert.throws(() => Store.validateBackupData({ settings: [{ id: 'app' }], vaults: [{ id: 'v' }, { id: 'v' }] }), /مكرر/);
});

test('restore/import validates payload and permission before touching storage', async () => {
  const Store = loadStore();
  Store.d.settings = { id: 'app', local_currency: 'TND' };
  Store.d.users = [{ id: 'u', role: 'owner' }];
  Store.setCurrentUser('u');
  await assert.rejects(Store.importBackup({ app: 'nakhil-exchange', schema: 99, data: validData() }, 'replace'), /غير مدعوم/);
  await assert.rejects(Store.importBackup({ app: 'nakhil-exchange', schema: 1, data: { settings: [{ id: 'app' }], vaults: {} } }, 'replace'), /ليست قائمة/);
  Store.d.users[0].role = 'keeper';
  await assert.rejects(Store.importBackup({ app: 'nakhil-exchange', schema: 1, data: validData() }, 'replace'), /لا تملك صلاحية/);
});

test('import snapshots before one atomic read-modify-write transaction and audits the import', () => {
  const src = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const body = src.slice(src.indexOf('  async function importData(data, mode) {'), src.indexOf('\n  async function importBackup', src.indexOf('  async function importData(data, mode) {')));
  assert.ok(body.indexOf("await snapshot('pre-import')") >= 0);
  assert.ok(body.indexOf("await snapshot('pre-import')") < body.indexOf('DB.runAtomic('));
  assert.match(body, /const txStores = Array\.from\(new Set\(stores\.concat\(\['sequences', 'outbox', 'audit', 'settings'\]\)\)\)/);
  assert.match(body, /h\.store\('outbox'\)\.clear\(\)/);
  assert.match(body, /h\.store\('audit'\)\.put\(/);
  assert.match(body, /pin_hash: settingsNow\.pin_hash/);
  assert.match(body, /Math\.max\(oldValue, Number\(row\.value\)/);
});

test('internal restore parses and validates the snapshot before using the shared atomic importer', () => {
  const src = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  const start = src.indexOf('  async function restoreSnapshot(id) {');
  const end = src.indexOf('\n  const BACKUP_STORES', start);
  const body = src.slice(start, end);
  assert.match(body, /JSON\.parse\(row\.payload\)/);
  assert.match(body, /await importData\(data, 'replace'\)/);
  assert.doesNotMatch(body, /DB\.clear\(/);
});

test('snapshot captures a consistent database export and writes snapshot plus setting atomically', () => {
  const db = fs.readFileSync(require.resolve('../assets/js/db.js'), 'utf8');
  const store = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');
  assert.match(db, /db\.transaction\(STORES, 'readonly'\)/);
  assert.match(db, /async function exportAll\(\)/);
  assert.match(store, /const data = await DB\.exportAll\(\)/);
  assert.match(store, /DB\.runAtomic\(\['snapshots', 'settings'\]/);
});

test('backup screen makes the counter-preserving archive the primary export', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-backup.js'), 'utf8');
  assert.match(view, /const payload = await Store\.exportBackup\(true\)/);
  assert.match(view, /تنزيل نسخة كاملة/);
  assert.match(view, /exportBackup\(false\)/);
  assert.match(view, /بدون العدادات/);
  assert.match(view, /لا تستخدمها على جهاز جديد/);
});

test('database version-change lifecycle closes stale connections and reports blocked upgrades', () => {
  const db = fs.readFileSync(require.resolve('../assets/js/db.js'), 'utf8');
  assert.match(db, /const VERSION = 12/);
  assert.match(db, /db\.onversionchange = \(\) => \{ db\.close\(\); db = null; \}/);
  assert.match(db, /req\.onblocked = \(\) => fail\(/);
  assert.match(db, /opening = null/);
  const version = fs.readFileSync(require.resolve('../assets/js/version.js'), 'utf8');
  const sw = fs.readFileSync(require.resolve('../sw.js'), 'utf8');
  const current = version.match(/version:\s*'([^']+)'/)?.[1];
  assert.ok(current, 'app version marker exists');
  assert.match(sw, new RegExp('maadh-central-v' + current));
});

test('database export reads all stores in one readonly transaction instead of serial independent reads', () => {
  const db = fs.readFileSync(require.resolve('../assets/js/db.js'), 'utf8');
  const start = db.indexOf('  async function exportAll() {');
  const end = db.indexOf('\n  async function storageEstimate()', start);
  const body = db.slice(start, end);
  assert.match(body, /db\.transaction\(STORES, 'readonly'\)/);
  assert.doesNotMatch(body, /await getAll\(s\)/);
});
