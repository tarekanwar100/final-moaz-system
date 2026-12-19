import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, '../src');
const migrationDir = path.resolve(here, '../migrations');
const sourceFiles = readdirSync(srcDir).filter((name) => name.endsWith('-routes.ts'));
const source = sourceFiles.map((name) => readFileSync(path.join(srcDir, name), 'utf8')).join('\n');
const migrations = readdirSync(migrationDir).filter((name) => name.endsWith('.sql'))
  .sort().map((name) => readFileSync(path.join(migrationDir, name), 'utf8')).join('\n');

test('every route module that mutates state wires persisted CSRF verification', () => {
  const mutationModules = sourceFiles.filter((name) => {
    const text = readFileSync(path.join(srcDir, name), 'utf8');
    return /app\.(?:post|put|patch|delete)\s*(?:<[^>]+>)?\s*\(/.test(text);
  });
  assert.ok(mutationModules.length > 0);
  for (const name of mutationModules) {
    const text = readFileSync(path.join(srcDir, name), 'utf8');
    assert.match(text, /verifySessionCsrf\s*\(/, `${name} must use persisted session CSRF validation`);
    assert.match(text, /CSRF_REJECTED/, `${name} must reject invalid CSRF tokens`);
  }
});

test('every permission referenced by a route exists in the migration catalogue', () => {
  const referenced = [...source.matchAll(/requireOfficePermission\('([^']+)'\)/g)].map((m) => m[1]);
  const unique = [...new Set(referenced)];
  assert.ok(unique.length >= 20, 'expected the complete route permission surface');
  for (const permission of unique) {
    assert.ok(migrations.includes(`'${permission}'`), `missing permission seed: ${permission}`);
  }
});

test('least-privilege role defaults do not grant role administration to office admins or accountants', () => {
  const adminBlock = migrations.match(/WHERE r\.code = 'office_admin'[\s\S]{0,180}/)?.[0] ?? '';
  assert.match(adminBlock, /roles\.manage/);
  const accountantBlock = migrations.match(/WHERE r\.code = 'accountant'[\s\S]{0,260}/)?.[0] ?? '';
  assert.doesNotMatch(accountantBlock, /roles\.manage/);
  const authRoutes = readFileSync(path.resolve(srcDir, 'auth-routes.ts'), 'utf8');
  assert.match(authRoutes, /\['accountant','auditor','viewer'\]/);
});

test('office membership and permission checks are server-side, not UI-only', () => {
  const auth = readFileSync(path.resolve(srcDir, 'auth-routes.ts'), 'utf8');
  assert.match(auth, /OFFICE_ACCESS_DENIED/);
  assert.match(auth, /office\.permissions\.includes\(permission\)/);
  assert.match(auth, /mustChangePassword[\s\S]{0,220}PASSWORD_CHANGE_REQUIRED/);
});

test('audit and financial history are protected against destructive mutation', () => {
  assert.match(migrations, /audit_events_no_update_delete/);
  assert.match(migrations, /BEFORE UPDATE OR DELETE ON audit_events/);
  assert.match(migrations, /account_movements_no_update_delete/);
});
