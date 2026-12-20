import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// First-time setup contract checks. Source-level checks run without any database. The spawned API tests use
// the real entry point with a closed database port, so they prove the 503 paths and the closed financial gate.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const routes = await readFile(path.join(backendRoot, 'src/auth-routes.ts'), 'utf8');
const config = await readFile(path.join(backendRoot, 'src/config.ts'), 'utf8');
const gate = await readFile(path.join(backendRoot, 'src/financial-write-gate.js'), 'utf8');
const migration014 = await readFile(path.join(backendRoot, 'migrations/014_office_setup_profile.sql'), 'utf8');

const SECRET = randomBytes(24).toString('hex');

test('setup status answers only setupRequired, is never cached, and reports 503 before any state read', () => {
  const statusRoute = routes.slice(routes.indexOf("'/api/v1/setup/status'"), routes.indexOf("'/api/v1/setup/bootstrap'"));
  assert.match(statusRoute, /Cache-Control', 'no-store'/);
  assert.match(statusRoute, /max: 60, timeWindow: '1 minute'/);
  assert.match(statusRoute, /SCHEMA_NOT_READY/);
  assert.match(statusRoute, /SETUP_STATUS_UNAVAILABLE/);
  assert.match(statusRoute, /return \{ setupRequired: !rows\.hasUsers && !rows\.hasOffices \};/);
  assert.ok(statusRoute.indexOf('setupSchemaReady(pool)') < statusRoute.indexOf('setupRequired:'),
    'the schema check must run before setupRequired is computed');
});

test('bootstrap input is a strict schema with the required vault and optional office profile fields', () => {
  assert.match(routes, /const bootstrapSchema = z\.object\(\{/);
  assert.match(routes, /\}\)\.strict\(\);/);
  for (const field of ['officeCode', 'officeName', 'officePhone', 'commercialRegistration', 'officeAddress',
    'baseCurrencyCode', 'adminName', 'adminUsername', 'adminPassword', 'initialVaultName', 'initialVaultOpeningBalance']) {
    assert.match(routes, new RegExp(`\\b${field}:`), `missing field ${field}`);
  }
  assert.match(routes, /initialVaultName: z\.string\(\)\.trim\(\)\.min\(2\)\.max\(100\)/);
});

test('bootstrap state is re-read under the advisory lock inside one transaction, and failures roll back', () => {
  const bootstrap = routes.slice(routes.indexOf("'/api/v1/setup/bootstrap'"), routes.indexOf("'/api/v1/auth/login'"));
  const order = ["BEGIN", 'pg_advisory_xact_lock', 'setupRowsPresent(client)', 'INSERT INTO offices', 'INSERT INTO vaults', "'COMMIT'"]
    .map((token) => bootstrap.indexOf(token));
  for (const index of order) assert.ok(index >= 0, 'every step of the transaction must be present');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'transaction steps must run in order');
  assert.match(bootstrap, /ROLLBACK/);
  assert.match(bootstrap, /SETUP_INCONSISTENT/);
  assert.match(bootstrap, /BOOTSTRAP_ALREADY_USED/);
  assert.match(bootstrap, /CURRENCY_UNAVAILABLE/);
  assert.match(bootstrap, /SETUP_UNAVAILABLE/);
  assert.match(bootstrap, /BOOTSTRAP_FAILED/);
  assert.match(bootstrap, /isTransientDbError\(error\)/);
});

test('opening balance follows the vault model: stored on the vault, never as a ledger movement', () => {
  assert.match(routes, /opening_balance_minor\) \s*VALUES|opening_balance_minor\)\n?\s*VALUES/);
  assert.doesNotMatch(routes, /INSERT INTO account_movements/);
  assert.match(routes, /'vault\.created'/);
  assert.match(routes, /openingBalanceReason: openingMinor === '0' \? null : 'initial setup'/);
});

test('no bypass switch exists for the financial write gate and the gate exemption is path-only', () => {
  assert.doesNotMatch(config, /BYPASS/i);
  assert.doesNotMatch(gate, /SETUP_[A-Z_]*BYPASS/i);
  const exempt = gate.slice(gate.indexOf('NON_FINANCIAL_MUTATION_PATHS = ['), gate.indexOf('];', gate.indexOf('NON_FINANCIAL_MUTATION_PATHS = [')));
  assert.match(exempt, /\^\\\/api\\\/v1\\\/setup\\\/bootstrap\$/);
  assert.doesNotMatch(exempt, /setup\\\/status/);
});

test('bootstrap secret and password values are never written to logs or responses', () => {
  const logCalls = routes.match(/(?:request|app)\.log\.[a-z]+\([^;]*\)/g) ?? [];
  assert.ok(logCalls.length > 0);
  for (const call of logCalls) {
    assert.doesNotMatch(call, /BOOTSTRAP_SECRET|supplied|adminPassword|passwordHash|x-bootstrap-secret/);
  }
});

test('migration 014 is additive: nullable columns with checks and no destructive statements', () => {
  assert.match(migration014, /ADD COLUMN phone text/);
  assert.match(migration014, /ADD COLUMN commercial_registration text/);
  assert.match(migration014, /ADD COLUMN address text/);
  assert.doesNotMatch(migration014, /\bNOT NULL\b/i);
  assert.doesNotMatch(migration014, /\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i);
  assert.doesNotMatch(migration014, /timezone/i, 'existing office timezones must not change');
});

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// The database host is a closed port: every database-backed step fails fast and no data is reachable.
function spawnClosedDbApi(port, extra = {}) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: backendRoot,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(port),
      LOG_LEVEL: 'silent',
      DATABASE_URL: 'postgresql://unused_user:unused_password@127.0.0.1:9/unused_db',
      BOOTSTRAP_SECRET: SECRET,
      ...extra
    },
    stdio: ['ignore', 'ignore', 'ignore']
  });
  return child;
}

async function waitForPort(port, child) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('API process exited before listening');
    const ok = await new Promise((resolve) => {
      const socket = net.connect({ host: '127.0.0.1', port }, () => { socket.end(); resolve(true); });
      socket.on('error', () => resolve(false));
    });
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('API did not start listening in time');
}

async function withClosedDbApi(fn, extra) {
  const port = await freePort();
  const child = spawnClosedDbApi(port, extra);
  try {
    await waitForPort(port, child);
    return await fn(port);
  } finally {
    if (child.exitCode === null) {
      await new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); });
    }
  }
}

function send(port, method, urlPath, headers, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, path: urlPath, method, agent: false,
      headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...headers } : headers
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { if (text.length < 8000) text += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

const validBody = {
  officeCode: 'HQ-TEST', officeName: 'Head Office', baseCurrencyCode: 'TND', adminName: 'Test Owner',
  adminUsername: 'owner.test', adminPassword: 'correct-horse-battery', initialVaultName: 'Main Cash', initialVaultOpeningBalance: '0'
};

test('closed database: status is 503 and never claims setup is required', async () => {
  await withClosedDbApi(async (port) => {
    const res = await send(port, 'GET', '/api/v1/setup/status', {});
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, 'SETUP_STATUS_UNAVAILABLE');
    assert.equal(res.json.setupRequired, undefined);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.doesNotMatch(res.text, /ECONNREFUSED|127\.0\.0\.1:9|unused_password/);
  });
});

test('closed database: bootstrap with the right secret answers 503 and creates nothing', async () => {
  await withClosedDbApi(async (port) => {
    const res = await send(port, 'POST', '/api/v1/setup/bootstrap', { 'x-bootstrap-secret': SECRET }, validBody);
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, 'SETUP_UNAVAILABLE');
    assert.doesNotMatch(res.text, /unused_password|ECONNREFUSED/);
  });
});

test('closed database: ordinary ledger writes stay behind the closed financial gate', async () => {
  await withClosedDbApi(async (port) => {
    const res = await send(port, 'POST', '/api/v1/vaults', { 'x-office-id': '00000000-0000-4000-8000-000000000001' }, { code: 'X1', name: 'Vault', currencyCode: 'TND' });
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, 'FINANCIAL_WRITES_DISABLED');
  });
});

test('invalid bootstrap input is rejected before any database work', async () => {
  await withClosedDbApi(async (port) => {
    const unknownField = await send(port, 'POST', '/api/v1/setup/bootstrap', { 'x-bootstrap-secret': SECRET }, { ...validBody, role: 'owner' });
    assert.equal(unknownField.status, 400);
    assert.equal(unknownField.json.error.code, 'INVALID_BOOTSTRAP_DATA');
    const missingVault = await send(port, 'POST', '/api/v1/setup/bootstrap', { 'x-bootstrap-secret': SECRET }, { ...validBody, initialVaultName: undefined });
    assert.equal(missingVault.status, 400);
  });
});

test('CI runs the first-time setup PostgreSQL tests after the migrations and the general integration suite', async () => {
  const workflow = await readFile(path.join(backendRoot, '../.github/workflows/postgres-integration.yml'), 'utf8');
  const general = workflow.indexOf('npm run test:postgres');
  const setup = workflow.indexOf('npm run test:setup');
  assert.ok(general >= 0 && setup > general, 'setup tests must run after the general PostgreSQL suite');
  assert.ok(workflow.indexOf('npm run migrate') < setup, 'setup tests must run after migrations');
});
