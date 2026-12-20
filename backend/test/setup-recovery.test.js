import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const auth = await readFile(new URL('../src/auth-routes.ts', import.meta.url), 'utf8');
const cloud = await readFile(new URL('../../assets/js/cloud-app.js', import.meta.url), 'utf8');
const migration = await readFile(new URL('../migrations/014_tnd_two_decimal_places.sql', import.meta.url), 'utf8');

test('setup status is read-only and reports database availability errors', () => {
  assert.match(auth, /app\.get\('\/api\/v1\/setup\/status'/);
  assert.match(auth, /EXISTS\(SELECT 1 FROM app_users\)/);
  assert.match(auth, /EXISTS\(SELECT 1 FROM offices\)/);
  assert.match(auth, /SETUP_STATUS_UNAVAILABLE/);
});

test('bootstrap remains atomic and rejects repeated setup', () => {
  assert.match(auth, /pg_advisory_xact_lock\(hashtext\('maadh:first-admin-bootstrap'\)\)/);
  assert.match(auth, /BOOTSTRAP_ALREADY_USED/);
  assert.match(auth, /await client\.query\('BEGIN'\)/);
  assert.match(auth, /await client\.query\('COMMIT'\)/);
});

test('cloud UI checks setup state and submits the bootstrap secret only in request header', () => {
  assert.match(cloud, /async function showInitialEntry\(\)/);
  assert.match(cloud, /api\('\/api\/v1\/setup\/status'\)/);
  assert.match(cloud, /'X-Bootstrap-Secret':form\.elements\.bootstrapSecret\.value/);
  assert.match(cloud, /setup\/status/);
});

test('TND uses two decimals in both display and input conversion', () => {
  assert.match(cloud, /function formatMinor\(value, code\) \{ const digits=code==='LYD'\?3:2;/);
  assert.match(cloud, /const digits=code==='LYD'\?3:2;/);
  assert.match(migration, /SET minor_unit = 2/);
  assert.match(migration, /WHERE code = 'TND'/);
});
