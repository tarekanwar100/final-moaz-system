import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const cloud = await readFile(new URL('../../assets/js/cloud-app.js', import.meta.url), 'utf8');
const route = await readFile(new URL('../src/financial-routes.ts', import.meta.url), 'utf8');
const read = await readFile(new URL('../src/read-routes.ts', import.meta.url), 'utf8');
const css = await readFile(new URL('../../assets/css/cloud-app.css', import.meta.url), 'utf8');

test('cash UI is permission-gated and posts only to the authenticated cash endpoint', () => {
  assert.match(cloud, /can\('transactions\.create'\)/);
  assert.match(cloud, /\/api\/v1\/transactions\/cash/);
  assert.match(cloud, /Idempotency-Key/);
  assert.match(cloud, /X-CSRF-Token/);
  assert.match(route, /requireSession, requireOfficePermission\('transactions\.create'\)/);
});

test('cash UI converts decimal input to integer minor units without floating point', () => {
  assert.match(cloud, /amountToMinor/);
  assert.match(cloud, /BigInt\(whole\)/);
  assert.match(cloud, /Number\.MAX_SAFE_INTEGER/);
  assert.match(cloud, /new RegExp\('\^/);
});

test('cash UI supports receipt/payment, office vault selection, date and override reason', () => {
  for (const token of ['value="receipt"','value="payment"','name="vaultId"','name="businessDate"','name="overrideNegative"','name="overrideReason"']) {
    assert.ok(cloud.includes(token), `missing ${token}`);
  }
  assert.match(read, /localCurrencyCode/);
});

test('cash UI presents a success document reference and responsive form styles', () => {
  assert.match(cloud, /result\.document\.documentNo/);
  assert.match(cloud, /result\.vault\.balanceAfterMinor/);
  assert.match(css, /cloud-success/);
  assert.match(css, /cloud-form select/);
});
