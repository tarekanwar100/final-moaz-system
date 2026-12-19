import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const migration = await readFile(path.resolve(here, '../migrations/004_auth_permissions.sql'), 'utf8');
const auth = await readFile(path.resolve(here, '../src/auth-security.ts'), 'utf8');

test('auth migration adds absolute and idle session expiry plus CSRF hash', () => {
  assert.match(migration, /idle_expires_at timestamptz/);
  assert.match(migration, /csrf_token_hash bytea/);
  assert.match(migration, /auth_sessions_idle_before_absolute/);
});

test('password storage uses salted scrypt and timing-safe verification', () => {
  assert.match(auth, /scrypt\$/);
  assert.match(auth, /randomBytes\(16\)/);
  assert.match(auth, /timingSafeEqual/);
  assert.match(auth, /N: 32_768/);
});

test('session cookie is HttpOnly and SameSite Strict; CSRF token is separate', () => {
  assert.match(auth, /HttpOnly; SameSite=Strict/);
  assert.match(auth, /maadh_csrf=/);
  assert.match(auth, /csrfMatches/);
});

test('permission catalogue is explicit and does not seed default users', () => {
  assert.match(migration, /INSERT INTO permissions/);
  assert.match(migration, /INSERT INTO roles/);
  assert.doesNotMatch(migration, /INSERT INTO app_users/i);
});

test('audit events reject update and delete', () => {
  assert.match(migration, /BEFORE UPDATE OR DELETE ON audit_events/);
  assert.match(migration, /audit_events is append-only/);
});
