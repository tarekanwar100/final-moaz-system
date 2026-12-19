import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
const config = readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8');
const auth = readFileSync(new URL('../src/auth-routes.ts', import.meta.url), 'utf8');

test('server installs a fail-closed financial write gate before route registration', () => {
  assert.match(server, /financialWritesAreEnabled\(config\.FINANCIAL_WRITES_ENABLED, config\.PRODUCTION_APPROVAL\)/);
  assert.match(server, /isFinancialWriteRequest\(request\.method, request\.url\)/);
  assert.match(server, /FINANCIAL_WRITES_DISABLED/);
  assert.ok(server.indexOf("app.addHook('preHandler'") < server.indexOf('await registerAuthRoutes(app)'));
});

test('both independent financial release switches default to false', () => {
  assert.match(config, /FINANCIAL_WRITES_ENABLED: z\.enum\(\['true', 'false'\]\)\.default\('false'\)/);
  assert.match(config, /PRODUCTION_APPROVAL: z\.enum\(\['true', 'false'\]\)\.default\('false'\)/);
});

test('all state-changing requests with a foreign Origin are rejected', () => {
  assert.match(server, /app\.addHook\('onRequest'/);
  assert.match(server, /ORIGIN_REJECTED/);
  assert.match(server, /origin === `\$\{expectedOriginScheme\}:\/\/\$\{host\}`/);
});

test('login rate limit accommodates a small office while account lockout remains active', () => {
  assert.match(auth, /rateLimit: \{ max: 30, timeWindow: '15 minutes' \}/);
  assert.match(auth, /failed_login_count \+ 1 >= 8/);
});
