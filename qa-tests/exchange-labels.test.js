const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('exchange direction labels are customer-perspective and mapped to existing directions', () => {
  const form = read('assets/js/views-exchange.js');
  const docs = read('assets/js/views-docs.js');
  const store = read('assets/js/store.js');
  assert.match(form, /dir === 'sell' \? 'العميل يشتري عملة من المكتب' : 'العميل يبيع عملة للمكتب'/);
  assert.match(form, /d === 'sell' \? 'العميل يشتري عملة من المكتب' : 'العميل يبيع عملة للمكتب'/);
  assert.match(form, /ex\.dir === 'buy' \? 'العميل يبيع عملة للمكتب' : 'العميل يشتري عملة من المكتب'/);
  assert.match(docs, /t\.exchange_dir === 'buy' \? 'العميل يبيع عملة للمكتب' : 'العميل يشتري عملة من المكتب'/);
  assert.match(store, /dir === 'sell' \? 'العميل يشتري عملة من المكتب' : 'العميل يبيع عملة للمكتب'/);
});

test('exchange direction presentation does not alter accounting direction or settlement logic', () => {
  const store = read('assets/js/store.js');
  assert.match(store, /const dir = input\.direction === 'buy' \? 'buy' : 'sell'/);
  assert.match(store, /type: paySettlement === 'cash' \? 'receipt' : 'payment'/);
  assert.match(store, /type: takeSettlement === 'cash' \? 'payment' : 'receipt'/);
});

test('build and service worker cache are advanced together', () => {
  const current = read('assets/js/version.js').match(/version:\s*'([^']+)'/)?.[1];
  assert.ok(current, 'app release version exists');
  assert.equal(JSON.parse(read('version.json')).version, current);
  assert.match(read('sw.js'), new RegExp('maadh-central-v' + current));
});
