import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
const app = await readFile(new URL('../../assets/js/app.js', import.meta.url), 'utf8');
const cloud = await readFile(new URL('../../assets/js/cloud-app.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../../assets/css/cloud-app.css', import.meta.url), 'utf8');

test('central PostgreSQL UI is the default and local IndexedDB is explicit demo-only', () => {
  assert.match(app, /get\('mode'\) !== 'local-demo'/);
  assert.match(app, /return CloudApp\.boot\(\)/);
  assert.match(app, /قاعدة البيانات المحلية/);
  assert.match(html, /assets\/js\/cloud-app\.js/);
});

test('service worker never caches financial API responses', async () => {
  const sw = await readFile(new URL('../../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /url\.pathname\.includes\('\/api\/'\)/);
  assert.match(sw, /fetch\(e\.request, \{ cache: 'no-store' \}\)/);
});

test('cloud UI uses same-origin cookie sessions and CSRF protection for mutations', () => {
  assert.match(cloud, /credentials: 'same-origin'/);
  assert.match(cloud, /X-CSRF-Token/);
  assert.match(cloud, /\/api\/v1\/auth\/login/);
  assert.match(cloud, /\/api\/v1\/auth\/me/);
  assert.match(cloud, /\/api\/v1\/auth\/logout/);
});

test('cloud UI scopes reads to the selected office and exposes only the narrow cash posting route', () => {
  assert.match(cloud, /X-Office-Id/);
  assert.match(cloud, /\/api\/v1\/vaults/);
  assert.match(cloud, /new URLSearchParams\(\{limit:'50',offset:'0'\}\)/);
  assert.match(cloud, /\/api\/v1\/transactions\/cash/);
  assert.match(cloud, /cloud-tx-detail/);
  assert.match(cloud, /transactionDetail\(button\.dataset\.id/);
  assert.match(cloud, /can\('transactions\.create'\)/);
});

test('cloud UI includes mandatory password change and responsive layout', () => {
  assert.match(cloud, /mustChangePassword/);
  assert.match(cloud, /\/api\/v1\/auth\/change-password/);
  assert.match(css, /@media\(max-width:600px\)/);
});

test('central UI exposes office-scoped customer, bank, rates, reports and closing read screens', () => {
  assert.match(cloud, /data-view="customers"/);
  assert.match(cloud, /\/api\/v1\/customers\?/);
  assert.match(cloud, /\/api\/v1\/customers\/\$\{encodeURIComponent\(id\)\}\/statement/);
  assert.match(cloud, /data-view="banks"/);
  assert.match(cloud, /\/api\/v1\/bank-accounts\/managed/);
  assert.match(cloud, /data-view="rates"/);
  assert.match(cloud, /\/api\/v1\/rates/);
  assert.match(cloud, /data-view="reports"/);
  assert.match(cloud, /\/api\/v1\/dashboard\/summary/);
  assert.match(cloud, /\/api\/v1\/reports\/account-balances/);
  assert.match(cloud, /data-view="closings"/);
  assert.match(cloud, /\/api\/v1\/cash-closings/);
  assert.match(cloud, /can\('customers\.read'\)/);
  assert.match(cloud, /can\('banks\.read'\)/);
  assert.match(cloud, /can\('rates\.read'\)/);
  assert.match(cloud, /can\('reports\.read'\)/);
  assert.match(cloud, /can\('cash_closing\.read'\)/);
});


test('central UI exposes permission-gated customer and bank creation forms', () => {
  assert.match(cloud, /cloud-customer-create/);
  assert.match(cloud, /\/api\/v1\/customers/);
  assert.match(cloud, /Idempotency-Key/);
  assert.match(cloud, /customers\.write/);
  assert.match(cloud, /cloud-bank-create/);
  assert.match(cloud, /\/api\/v1\/bank-accounts/);
  assert.match(cloud, /banks\.manage/);
});

test('central UI exposes append-only exchange-rate entry with idempotency', () => {
  assert.match(cloud, /cloud-rate-create/);
  assert.match(cloud, /\/api\/v1\/rates/);
  assert.match(cloud, /rates\.write/);
  assert.match(cloud, /effectiveAt:new Date/);
});

test('central UI exposes office user management with role selection and deactivation', () => {
  assert.match(cloud, /data-view="users"/);
  assert.match(cloud, /\/api\/v1\/users/);
  assert.match(cloud, /users\.read/);
  assert.match(cloud, /users\.manage/);
  assert.match(cloud, /temporaryPassword/);
  assert.match(cloud, /\/deactivate/);
});

test('central UI keeps user creation passwords temporary and requires first-login change', () => {
  assert.match(cloud, /سيُطلب من المستخدم تغيير كلمة المرور عند أول دخول/);
  assert.match(cloud, /mustChangePassword/);
});


test('central UI exposes permission-gated vault management and internal transfer workflows', () => {
  assert.match(cloud, /data-view="vault-management"/);
  assert.match(cloud, /\/api\/v1\/vaults\/managed/);
  assert.match(cloud, /cloud-vault-create/);
  assert.match(cloud, /\/api\/v1\/vaults\/\$\{encodeURIComponent\(b\.dataset\.id\)\}/);
  assert.match(cloud, /vaults\.manage/);
  assert.match(cloud, /data-view="transfers"/);
  assert.match(cloud, /\/api\/v1\/transfers\/vault/);
  assert.match(cloud, /\/api\/v1\/transfers\/bank/);
  assert.match(cloud, /banks\.transfer/);
  assert.match(cloud, /vaults\.transfer/);
  assert.match(cloud, /Idempotency-Key/);
});
