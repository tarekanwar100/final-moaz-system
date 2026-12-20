import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAdminUrl,
  generateTestDatabaseName,
  isGeneratedTestDatabaseName,
  testUrlFor
} from './helpers/financial-runtime-guard.js';

// Pure guard logic only: no database is opened by these tests.
const LOCAL = 'postgres://maadh_admin:not-a-real-secret@127.0.0.1:55442/postgres';

test('admin URL guard accepts a localhost or 127.0.0.1 maintenance database', () => {
  assert.equal(checkAdminUrl(LOCAL).ok, true);
  assert.equal(checkAdminUrl('postgresql://maadh_admin:x@localhost:5432/postgres').ok, true);
});

test('admin URL guard refuses a missing or blank value with a reason that names only the variable', () => {
  for (const raw of [undefined, '', '   ']) {
    const result = checkAdminUrl(raw);
    assert.equal(result.ok, false);
    assert.match(result.reason, /FINANCIAL_RUNTIME_TEST_ADMIN_URL is not set/);
  }
});

test('admin URL guard refuses remote, IPv6, wildcard and look-alike hosts', () => {
  const hosts = [
    'ep-cool-cloud-123456.us-east-2.aws.neon.tech',
    'dpg-abc123.oregon-postgres.render.com',
    '10.0.0.5',
    '0.0.0.0',
    '[::1]',
    'localhost.evil.example',
    'db.example.com'
  ];
  for (const host of hosts) {
    const result = checkAdminUrl(`postgres://maadh_admin:x@${host}:5432/postgres`);
    assert.equal(result.ok, false, `host ${host} must be refused`);
    assert.doesNotMatch(result.reason, /maadh_admin|:x@/, 'reason must not echo the URL');
  }
});

test('admin URL guard refuses other schemes, query parameters that can override the host, and missing users', () => {
  assert.equal(checkAdminUrl('mysql://maadh_admin:x@127.0.0.1:3306/postgres').ok, false);
  assert.equal(checkAdminUrl('postgres://maadh_admin:x@127.0.0.1:5432/postgres?host=db.example.com').ok, false);
  assert.equal(checkAdminUrl('postgres://maadh_admin:x@127.0.0.1:5432/postgres?sslmode=require').ok, false);
  assert.equal(checkAdminUrl('postgres://127.0.0.1:5432/postgres').ok, false);
  assert.equal(checkAdminUrl('postgres://maadh_admin:x@127.0.0.1:5432/postgres#frag').ok, false);
});

test('admin URL guard refuses production-style or malformed database names and whitespace', () => {
  assert.equal(checkAdminUrl('postgres://maadh_admin:x@127.0.0.1:5432/maadh_production').ok, false);
  assert.equal(checkAdminUrl('postgres://maadh_admin:x@127.0.0.1:5432/staging').ok, false);
  assert.equal(checkAdminUrl('postgres://maadh_admin:x@127.0.0.1:5432/Post-gres').ok, false);
  assert.equal(checkAdminUrl(` ${LOCAL}`).ok, false);
  assert.equal(checkAdminUrl('not a url at all').ok, false);
});

test('generated throwaway names always end in _test and match the guarded pattern', () => {
  const seen = new Set();
  for (let i = 0; i < 50; i += 1) {
    const name = generateTestDatabaseName();
    assert.match(name, /_test$/);
    assert.equal(isGeneratedTestDatabaseName(name), true);
    seen.add(name);
  }
  assert.equal(seen.size, 50, 'names must not repeat across runs');
  assert.equal(isGeneratedTestDatabaseName('maadh_prod'), false);
  assert.equal(isGeneratedTestDatabaseName('maadh_fin_123_test'), false);
  assert.equal(isGeneratedTestDatabaseName('maadh_fin_0123456789ab_test; DROP'), false);
});

test('test URL keeps the checked host and credentials and only swaps the database name', () => {
  const admin = checkAdminUrl(LOCAL).adminUrl;
  const name = generateTestDatabaseName();
  const built = testUrlFor(admin, name);
  assert.equal(built.ok, true);
  const url = new URL(built.testUrl);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '55442');
  assert.equal(url.pathname, `/${name}`);
  assert.equal(url.username, 'maadh_admin');
});

test('test URL refuses a database name outside the guarded pattern and the admin database itself', () => {
  const admin = checkAdminUrl(LOCAL).adminUrl;
  assert.equal(testUrlFor(admin, 'postgres').ok, false);
  assert.equal(testUrlFor(admin, 'maadh_prod_test_copy').ok, false);
  assert.equal(testUrlFor(admin, 'maadh_fin_0123456789ab_test').ok, true);
});
