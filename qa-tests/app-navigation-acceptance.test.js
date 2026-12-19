'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'assets/js/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const files = fs.readdirSync(path.join(root, 'assets/js')).filter((f) => f.startsWith('views-') && f.endsWith('.js'));
const viewNames = new Set();
for (const file of files) {
  const src = fs.readFileSync(path.join(root, 'assets/js', file), 'utf8');
  for (const m of src.matchAll(/Views\.([A-Za-z0-9_]+)\s*=/g)) viewNames.add(m[1]);
}
const routeTable = app.slice(app.indexOf('const ROUTES = ['), app.indexOf('];', app.indexOf('const ROUTES = [')));
const routeViews = [...routeTable.matchAll(/view: '([A-Za-z0-9_]+)'/g)].map((m) => m[1]);

test('every registered route resolves to an implemented view', () => {
  assert.ok(routeViews.length >= 30, 'route inventory unexpectedly small');
  for (const name of routeViews) assert.ok(viewNames.has(name), `missing view implementation: ${name}`);
});

test('every implemented view is reachable from the route table', () => {
  for (const name of viewNames) assert.ok(routeViews.includes(name), `unrouted view: ${name}`);
});

test('unknown routes fail to a not-found view rather than silently opening dashboard', () => {
  assert.match(app, /return \{ view: 'notFound', params: \[\] \};/);
  assert.doesNotMatch(app, /return \{ view: 'dashboard', params: \[\] \};/);
  assert.match(app, /الصفحة غير موجودة/);
});

test('malformed percent-encoding in query strings is handled without throwing', () => {
  assert.match(app, /const safeDecode = \(value\) => \{ try \{ return decodeURIComponent\(value\); \} catch/);
});

test('all local script and stylesheet references in the app shell exist', () => {
  const refs = [...html.matchAll(/(?:src|href)="([^"#?]+)"/g)].map((m) => m[1]);
  const missing = refs.filter((ref) => !/^(?:https?:|data:|mailto:)/.test(ref) && !fs.existsSync(path.join(root, ref)));
  assert.deepEqual(missing, []);
});

test('the navigation shell exposes the core daily workflow destinations', () => {
  for (const route of ['#/dashboard', '#/vaults', '#/docs', '#/cash', '#/customers', '#/banks', '#/rates', '#/reports', '#/backup', '#/settings']) {
    assert.ok(app.includes(route), `missing primary navigation destination: ${route}`);
  }
});

test('build markers are aligned at the current release version', () => {
  const version = fs.readFileSync(path.join(root, 'assets/js/version.js'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const json = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  const current = version.match(/version:\s*'([^']+)'/)?.[1];
  assert.ok(current, 'app version marker exists');
  assert.match(sw, new RegExp("const CACHE = 'maadh-central-v" + current + "(-r\\d+)?';"));
  assert.equal(json.version, current);
});
