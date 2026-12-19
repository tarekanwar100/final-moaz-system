import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const route = fs.readFileSync(path.join(root, 'src/vault-transfer-routes.ts'), 'utf8');
const server = fs.readFileSync(path.join(root, 'src/server.ts'), 'utf8');

test('vault transfer route requires authenticated vault-transfer permission and CSRF', () => {
  assert.match(route, /requireSession,\s*requireOfficePermission\('vaults\.transfer'\)/);
  assert.match(route, /verifyCsrf\(request, reply\)/);
});

test('vault transfer accepts only distinct same-currency vaults and positive safe integer amounts', () => {
  assert.match(route, /fromVaultId: z\.string\(\)\.uuid\(\)/);
  assert.match(route, /toVaultId: z\.string\(\)\.uuid\(\)/);
  assert.match(route, /amountMinor: z\.number\(\)\.int\(\)\.positive\(\)\.safe\(\)/);
  assert.match(route, /from\.currency_code\.trim\(\) !== input\.currencyCode \|\| to\.currency_code\.trim\(\) !== input\.currencyCode/);
});

test('vault transfer serializes both vaults, checks balance and posts paired immutable movements atomically', () => {
  assert.match(route, /ORDER BY v\.id FOR UPDATE OF v/);
  assert.match(route, /fromBefore < amount/);
  assert.match(route, /BEGIN/);
  assert.match(route, /COMMIT/);
  assert.match(route, /ROLLBACK/);
  assert.match(route, /vault_transfer_out/);
  assert.match(route, /vault_transfer_in/);
});

test('vault transfer route is registered by the API server', () => {
  assert.match(server, /registerVaultTransferRoutes/);
});
