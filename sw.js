/* sw.js — offline app shell cache. Works only when the app is served over http(s)
   (file:// cannot register a service worker; the app still runs fully offline from disk). */
// Revision suffix -r2: the central first-time setup screen (cloud-app.js, cloud-app.css) changed; older caches are dropped on activation.
const CACHE = 'maadh-central-v46-r2';
const ASSETS = [
  './',
  './assets/css/base.css',
  './assets/css/components.css',
  './assets/css/ds.css',
  './assets/css/print.css',
  './assets/css/cloud-app.css',
  './assets/fonts/Cairo.ttf',
  './assets/img/icon-192.png',
  './assets/img/icon-512.png',
  './assets/img/icon-maskable-512.png',
  './assets/js/app.js',
  './assets/js/cloud-app.js',
  './assets/js/db.js',
  './assets/js/install.js',
  './assets/js/seed.js',
  './assets/js/store.js',
  './assets/js/sync.js',
  './assets/js/update.js',
  './assets/js/util.js',
  './assets/js/version.js',
  './assets/js/views-accxfer.js',
  './assets/js/views-backup.js',
  './assets/js/views-banks.js',
  './assets/js/views-btransfer.js',
  './assets/js/views-cash.js',
  './assets/js/views-core.js',
  './assets/js/views-customer.js',
  './assets/js/views-docs.js',
  './assets/js/views-exchange.js',
  './assets/js/views-invoice.js',
  './assets/js/views-offices.js',
  './assets/js/views-rates.js',
  './assets/js/views-reports.js',
  './assets/js/views-settings.js',
  './assets/js/views-swap.js',
  './assets/js/views-tx.js',
  './assets/js/views-users.js',
  './assets/js/views-vaults.js',
  './index.html',
  './manifest.webmanifest',
  './shared/posting-engine.js',
  './version.json'
];

self.addEventListener('message', (e) => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Financial API responses must always come from the central server.
  // Never serve cached balances, statements, or transaction lists.
  if (url.pathname.includes('/api/')) { e.respondWith(fetch(e.request, { cache: 'no-store' })); return; }
  // The version manifest must also be read from the network.
  if (e.request.url.indexOf('version.json') >= 0) { e.respondWith(fetch(e.request, { cache: 'no-store' })); return; }
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
