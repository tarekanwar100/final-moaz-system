'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const storeSource = fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8');

function loadStore() {
  const context = {
    window: {}, navigator: { onLine: true },
    sessionStorage: { setItem() {}, removeItem() {}, getItem() { return null; } },
    console, Date, Math, Set, Map, Object, Array, Number, String, Promise, Error,
    U: { uid: (() => { let n = 0; return () => 'test-' + (++n); })(), todayISO: () => '2026-12-15' },
  };
  vm.createContext(context);
  vm.runInContext(storeSource, context);
  return context.window.Store;
}

function blockBetween(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `missing source block: ${start}`);
  return source.slice(a, b);
}

test('role permissions fail closed for inactive or missing sessions while preserving truly legacy databases', () => {
  const Store = loadStore();
  Store.d.users = [];
  Store.setCurrentUser(null);
  assert.equal(Store.can('backup.write'), true, 'legacy database with no users retains first-run compatibility');

  Store.d.users = [
    { id: 'owner', role: 'owner', active: true },
    { id: 'manager', role: 'manager', active: true },
    { id: 'keeper', role: 'keeper', active: true },
    { id: 'off', role: 'owner', active: false },
  ];
  Store.setCurrentUser('owner');
  assert.equal(Store.can('backup.write'), true);
  assert.equal(Store.can('users.manage'), true);
  Store.setCurrentUser('manager');
  assert.equal(Store.can('backup.write'), true);
  assert.equal(Store.can('users.manage'), false);
  assert.equal(Store.can('bank.reconcile'), true);
  Store.setCurrentUser('keeper');
  assert.equal(Store.can('money.write'), true);
  assert.equal(Store.can('reports.view'), true);
  assert.equal(Store.can('backup.write'), false);
  assert.equal(Store.can('bank.reconcile'), false);
  Store.setCurrentUser('off');
  assert.equal(Store.can('money.write'), false, 'inactive owner session must not inherit owner privileges');
  assert.equal(Store.canCancel(), false, 'inactive owner session must not retain owner-only deletion');
  Store.setCurrentUser('missing');
  assert.equal(Store.can('money.write'), false, 'invalid session must not become unrestricted');
  assert.equal(Store.canCancel(), false, 'invalid session must not retain owner-only deletion');
});

test('permission enforcement blocks backup export and manual snapshots for keeper role', async () => {
  const Store = loadStore();
  Store.d.users = [{ id: 'k', role: 'keeper', active: true }];
  Store.setCurrentUser('k');
  await assert.rejects(Store.exportBackup(true), /لا تملك صلاحية/);
  await assert.rejects(Store.snapshot('manual'), /لا تملك صلاحية/);
});

test('backup screen hides export and restore controls when backup.write is denied', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-backup.js'), 'utf8');
  assert.match(view, /if \(!Store\.can\('backup\.write'\)\)/);
  assert.match(view, /لا تملك صلاحية النسخ الاحتياطي/);
  assert.ok(view.indexOf("if (!Store.can('backup.write'))") < view.indexOf("const s = Store.settings()"));
});

test('legacy office migration repairs unscoped records even if office already exists and is idempotent', async () => {
  const fn = blockBetween(storeSource, '  async function ensureOffices() {', '\n  async function upsertOffice(input) {');
  const context = {
    DB: null, d: { offices: [], settings: null }, deviceId: 'device', LOCAL_FALLBACK: 'TND',
    live: (r) => !!r && !r.deleted, defaultSettings: () => ({ id: 'app', office_name: 'Office', local_currency: 'TND' }),
    U: { uid: () => 'new-office' }, now: () => '2026-12-15T00:00:00.000Z',
  };
  const data = {
    offices: [{ id: 'office-1', name: 'Main', deleted: false }],
    settings: [{ id: 'app', active_office_id: 'office-1', office_name: 'Main' }],
    vaults: [{ id: 'v1', name: 'Cash' }], banks: [], customers: [{ id: 'c1' }], transactions: [], invoices: [],
    transfers: [], cashcounts: [], ledger: [], reconciliations: [], acc_transfers: [], swaps: [], bank_transfers: [],
    sequences: [{ id: 'receipt:2026', value: 8 }, { id: 'office-1:receipt:2026', value: 11 }],
  };
  const deleted = [];
  const clone = (x) => JSON.parse(JSON.stringify(x));
  context.DB = {
    async runAtomic(names, work) {
      const h = {
        req: async (req) => clone(req.result),
        store(name) {
          return {
            getAll: () => ({ result: clone(data[name] || []) }),
            put: (row) => { const a = data[name] || (data[name] = []); const i = a.findIndex((x) => x.id === row.id); if (i >= 0) a[i] = clone(row); else a.push(clone(row)); },
            delete: (id) => { data[name] = (data[name] || []).filter((x) => x.id !== id); deleted.push(name + ':' + id); },
          };
        },
      };
      return work(h);
    },
  };
  vm.createContext(context);
  vm.runInContext(fn + '\nthis.ensureOffices = ensureOffices;', context);
  const first = await context.ensureOffices();
  assert.equal(first.repairedRows, 2);
  assert.equal(data.vaults[0].office_id, 'office-1');
  assert.equal(data.customers[0].office_id, 'office-1');
  assert.equal(data.sequences.find((x) => x.id === 'office-1:receipt:2026').value, 11);
  assert.ok(!data.sequences.some((x) => x.id === 'receipt:2026'));
  const second = await context.ensureOffices();
  assert.equal(second.repairedRows, 0);
  assert.equal(second.migratedSequences, 0);
  assert.equal(data.offices.length, 1);
});

test('office migration creates a default office for pre-office databases and scopes old sequences', async () => {
  const fn = blockBetween(storeSource, '  async function ensureOffices() {', '\n  async function upsertOffice(input) {');
  const data = { offices: [], settings: [{ id: 'app', office_name: 'Old Office', local_currency: 'TND' }], sequences: [{ id: 'payment:2025', value: 4 }] };
  const context = {
    DB: { async runAtomic(_names, work) { return work({ req: async (r) => JSON.parse(JSON.stringify(r.result)), store(name) { return {
      getAll: () => ({ result: JSON.parse(JSON.stringify(data[name] || [])) }),
      put: (r) => { const a = data[name] || (data[name] = []); const i = a.findIndex((x) => x.id === r.id); if (i >= 0) a[i] = r; else a.push(r); },
      delete: (id) => { data[name] = (data[name] || []).filter((x) => x.id !== id); },
    }; } }); } },
    d: {}, deviceId: 'd', LOCAL_FALLBACK: 'TND', live: (r) => !!r && !r.deleted,
    defaultSettings: () => ({ id: 'app' }), U: { uid: () => 'created-office' }, now: () => '2026-12-15',
  };
  vm.createContext(context);
  vm.runInContext(fn + '\nthis.ensureOffices = ensureOffices;', context);
  const out = await context.ensureOffices();
  assert.equal(out.offices[0].id, 'created-office');
  assert.equal(data.settings[0].active_office_id, 'created-office');
  assert.equal(data.sequences[0].id, 'created-office:payment:2025');
});

test('print stylesheet defines A4/A5 pages, RTL output, repeated headers and unbroken movement rows', () => {
  const css = fs.readFileSync(require.resolve('../assets/css/print.css'), 'utf8');
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  assert.match(html, /assets\/css\/print\.css" media="print"/);
  assert.match(css, /@page a5sheet\s*\{\s*size:\s*A5 portrait/);
  assert.match(css, /@page a4sheet\s*\{\s*size:\s*A4 portrait/);
  assert.match(css, /direction:\s*rtl/);
  assert.match(css, /\.sheet thead\s*\{\s*display:\s*table-header-group/);
  assert.match(css, /\.sheet tr\s*\{[^}]*break-inside:\s*avoid/);
  assert.match(css, /\.sheet\.a5\s*\{\s*page:\s*a5sheet/);
});

test('app, service worker and update manifest advertise the same current build', () => {
  const version = fs.readFileSync(require.resolve('../assets/js/version.js'), 'utf8');
  const sw = fs.readFileSync(require.resolve('../sw.js'), 'utf8');
  const manifest = fs.readFileSync(require.resolve('../version.json'), 'utf8');
  const current = version.match(/version:\s*'([^']+)'/)?.[1];
  assert.ok(current, 'app release version exists');
  assert.match(sw, new RegExp('maadh-central-v' + current));
  assert.equal(JSON.parse(manifest).version, current);
});
