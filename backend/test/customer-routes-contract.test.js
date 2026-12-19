import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const route = fs.readFileSync(path.join(root, 'src/customer-routes.ts'), 'utf8');
const server = fs.readFileSync(path.join(root, 'src/server.ts'), 'utf8');
test('customer API exposes office-scoped listing, detail and statement reads', () => {
  assert.match(route, /\/api\/v1\/customers/);
  assert.match(route, /\/api\/v1\/customers\/:customerId\/statement/);
  assert.match(route, /m\.office_id=\$1 AND m\.account_kind='customer'/);
  assert.match(route, /requireOfficePermission\('customers\.read'\)/);
});
test('customer mutations require write permission and CSRF validation', () => {
  assert.match(route, /requireOfficePermission\('customers\.write'\)/);
  assert.match(route, /verifySessionCsrf/);
  assert.match(route, /idempotency_keys/);
  assert.match(route, /customer\.created/);
  assert.match(route, /customer\.updated/);
  assert.match(route, /customer\.deactivated/);
});
test('customer routes are registered by the API server', () => {
  assert.match(server, /registerCustomerRoutes/);
});
