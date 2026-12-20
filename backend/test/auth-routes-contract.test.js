import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const routes = readFileSync(new URL('../src/auth-routes.ts', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');

test('login uses a rate-limited route and verifies stored password hashes', () => {
  assert.match(routes, /rateLimit:\s*\{\s*max:\s*30,\s*timeWindow:\s*'15 minutes'/);
  assert.match(routes, /verifyPassword\(password, user\.password_hash\)/);
  assert.match(routes, /failed_login_count \+ 1 >= 8/);
});

test('session tokens are hashed at rest and bounded by idle and absolute expiry', () => {
  assert.match(routes, /sha256\(token\)/);
  assert.match(routes, /idle_expires_at/);
  assert.match(routes, /ABSOLUTE_SESSION_SECONDS/);
  assert.match(routes, /IDLE_SESSION_SECONDS/);
});

test('mutating authentication endpoints require origin and persisted CSRF validation', () => {
  assert.match(routes, /assertSameOrigin\(request, reply\)/);
  assert.match(routes, /verifySessionCsrf\(/);
  assert.match(routes, /csrf_token_hash = \$2/);
});

test('logout revokes session and clears both cookies', () => {
  assert.match(routes, /SET revoked_at = now\(\) WHERE id = \$1/);
  assert.match(routes, /clearAuthCookies\(secureCookies\)/);
});

test('password change rotates other sessions and writes an audit event', () => {
  assert.match(routes, /must_change_password = false/);
  assert.match(routes, /id <> \$2/);
  assert.match(routes, /auth\.password_changed/);
});

test('server registers authentication routes and trusts only the configured proxy hop count', () => {
  assert.match(server, /registerAuthRoutes\(app\)/);
  assert.match(server, /trustProxy: config\.TRUST_PROXY_HOPS > 0 \? /);
  assert.doesNotMatch(server, /trustProxy: true/);
});

test('office-scoped authorization requires an explicit office context and checks membership', () => {
  assert.match(routes, /requireOfficePermission\(permission: string\)/);
  assert.match(routes, /x-office-id/);
  assert.match(routes, /OFFICE_ACCESS_DENIED/);
  assert.match(routes, /office\.permissions\.includes\(permission\)/);
});

test('first administrator bootstrap is secret-gated, one-time, and creates a TND-default office in Tripoli time', () => {
  assert.match(routes, /BOOTSTRAP_SECRET/);
  assert.match(routes, /pg_advisory_xact_lock/);
  assert.match(routes, /BOOTSTRAP_ALREADY_USED/);
  // Base currency is now an input that defaults to TND; it is bound as a parameter, not hard-coded.
  assert.match(routes, /baseCurrencyCode: z\.string\(\)\.trim\(\)\.regex\(\/\^\[A-Z\]\{3\}\$\/\)\.optional\(\)\.default\('TND'\)/);
  assert.match(routes, /VALUES \(\$1, \$2, \$3, 'Africa\/Tripoli', \$4, \$5, \$6\)/);
  assert.match(routes, /must_change_password\)\s*VALUES \(\$1, \$2, \$3, true\)/);
});

test('office user administration is scoped, CSRF protected, and restricts assignable roles', () => {
  assert.match(routes, /\/api\/v1\/users/);
  assert.match(routes, /requireOfficePermission\('users\.manage'\)/);
  assert.match(routes, /\['accountant','auditor','viewer'\]/);
  assert.match(routes, /CANNOT_DEACTIVATE_SELF/);
  assert.match(routes, /UPDATE auth_sessions SET revoked_at = now\(\) WHERE user_id = \$1/);
});

test('password change rotates the current session token and csrf secret', () => {
  assert.match(routes, /rotatedToken = newOpaqueToken\(\)/);
  assert.match(routes, /token_hash = \$2, csrf_token_hash = \$3/);
  assert.match(routes, /sessionCookie\(rotatedToken/);
});

test('removing a user from one office preserves memberships in other offices', () => {
  assert.match(routes, /DELETE FROM user_office_roles WHERE user_id = \$1 AND office_id = \$2/);
  assert.match(routes, /SELECT EXISTS\(SELECT 1 FROM user_office_roles WHERE user_id = \$1\)/);
  assert.match(routes, /if \(!remaining\.rows\[0\]\?\.has_memberships\)/);
});

test('login enforces same-origin requests and performs dummy scrypt work for unavailable accounts', () => {
  assert.match(routes, /const DUMMY_PASSWORD_HASH = hashPassword\(newOpaqueToken\(\)\)/);
  assert.match(routes, /await verifyPassword\(password, await DUMMY_PASSWORD_HASH\)/);
  const loginRoute = routes.slice(routes.indexOf("'/api/v1/auth/login'"), routes.indexOf("'/api/v1/auth/me'"));
  assert.match(loginRoute, /assertSameOrigin\(request, reply\)/);
});

test('bootstrap rolls back if the required office administrator role is absent', () => {
  assert.match(routes, /RETURNING role_id/);
  assert.match(routes, /if \(adminRole\.rowCount !== 1\) throw new Error/);
});
