import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Real PostgreSQL checks for first-time setup. Every check resets the public schema of a throwaway database,
// re-applies the migrations from source, and starts a fresh API process (the bootstrap rate limit is per process).
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) {
  console.error('TEST_DATABASE_URL is required for the setup bootstrap integration tests; DATABASE_URL is intentionally not accepted.');
  process.exit(2);
}
const databaseName = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, ''));
if (!/test|scratch/.test(databaseName)) {
  console.error('refusing: these tests reset the public schema, so the database name must contain test or scratch');
  process.exit(2);
}

const SECRET = randomBytes(24).toString('hex');
const PASSWORD = 'correct-horse-battery';
const EMPTY = { offices: 0, users: 0, roles: 0, vaults: 0, movements: 0, audit: 0 };
const AUTH = { 'x-bootstrap-secret': SECRET };
const checks = [];
const check = async (name, fn) => {
  await fn();
  checks.push(name);
  console.log(`PASS ${name}`);
};

function validBody(overrides = {}) {
  return {
    officeCode: 'HQ-TEST',
    officeName: 'Head Office',
    officePhone: '+218 21 123 4567',
    commercialRegistration: 'CR-2026-001',
    officeAddress: 'Tripoli, Al-Fatih Street 12',
    baseCurrencyCode: 'TND',
    adminName: 'Test Owner',
    adminUsername: 'owner.test',
    adminPassword: PASSWORD,
    initialVaultName: 'Main Cash',
    initialVaultOpeningBalance: '1250.500',
    ...overrides
  };
}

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

function waitForPort(port, child) {
  return (async () => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('API process exited before listening');
      const open = await new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port }, () => { socket.end(); resolve(true); });
        socket.on('error', () => resolve(false));
      });
      if (open) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('API did not start listening in time');
  })();
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill('SIGTERM');
  });
}

function runNode(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: backendRoot,
      env: { PATH: process.env.PATH, NODE_ENV: 'development', DATABASE_SSL: 'false', ...env },
      stdio: ['ignore', 'ignore', 'ignore']
    });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code));
  });
}

async function withDb(fn) {
  const db = new pg.Client({ connectionString, application_name: 'maadh-setup-bootstrap-integration' });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

async function resetDatabase() {
  await withDb(async (db) => {
    await db.query('DROP SCHEMA IF EXISTS public CASCADE');
    await db.query('CREATE SCHEMA public');
  });
  const code = await runNode(['--import', 'tsx', 'src/migrate.ts'], { DATABASE_URL: connectionString });
  assert.equal(code, 0, 'migrations must apply cleanly to the fresh throwaway database');
}

async function startApi() {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: backendRoot,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(port),
      LOG_LEVEL: 'silent',
      DATABASE_URL: connectionString,
      DATABASE_SSL: 'false',
      BOOTSTRAP_SECRET: SECRET
    },
    stdio: ['ignore', 'ignore', 'ignore']
  });
  await waitForPort(port, child);
  return { port, child };
}

async function withApi(fn) {
  const api = await startApi();
  try {
    return await fn(api.port);
  } finally {
    await stopChild(api.child);
  }
}

function request(port, { method = 'GET', path: urlPath, headers = {}, body }) {
  return new Promise((resolve) => {
    const payload = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body));
    const allHeaders = { host: `127.0.0.1:${port}`, ...headers };
    if (payload !== undefined) {
      allHeaders['content-type'] = 'application/json';
      allHeaders['content-length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: allHeaders, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { if (text.length < 16000) text += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    // A server that refuses an oversized body may reset the socket before the upload finishes.
    req.on('error', (error) => resolve({ status: null, error: error.code ?? 'REQUEST_ERROR', headers: {}, text: '', json: null }));
    req.end(payload);
  });
}

const bootstrap = (port, body, headers = AUTH) => request(port, { method: 'POST', path: '/api/v1/setup/bootstrap', headers, body });

async function snapshot(db) {
  const count = async (sql) => (await db.query(sql)).rows[0].n;
  return {
    offices: await count('SELECT count(*)::int AS n FROM offices'),
    users: await count('SELECT count(*)::int AS n FROM app_users'),
    roles: await count('SELECT count(*)::int AS n FROM user_office_roles'),
    vaults: await count('SELECT count(*)::int AS n FROM vaults'),
    movements: await count('SELECT count(*)::int AS n FROM account_movements'),
    audit: await count('SELECT count(*)::int AS n FROM audit_events')
  };
}

async function expectCounts(expected) {
  await withDb(async (db) => assert.deepEqual(await snapshot(db), expected));
}

await check('fresh database reports setup required and the status answer is never cached', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    const res = await request(port, { path: '/api/v1/setup/status' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { setupRequired: true });
    assert.equal(res.headers['cache-control'], 'no-store');
  });
});

await check('bootstrap success creates office, owner, office admin role, vault, opening balance and audit rows', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    const res = await bootstrap(port, validBody());
    assert.equal(res.status, 201);
    assert.equal(res.json.ok, true);
    assert.doesNotMatch(res.text, new RegExp(SECRET));
    assert.doesNotMatch(res.text, new RegExp(PASSWORD));
  });
  await withDb(async (db) => {
    const offices = (await db.query('SELECT id, code, local_currency_code, timezone, phone, commercial_registration, address, is_active FROM offices')).rows;
    assert.equal(offices.length, 1);
    assert.equal(offices[0].code, 'HQ-TEST');
    assert.equal(offices[0].local_currency_code, 'TND');
    assert.equal(offices[0].timezone, 'Africa/Tripoli');
    assert.equal(offices[0].phone, '+218 21 123 4567');
    assert.equal(offices[0].commercial_registration, 'CR-2026-001');
    assert.equal(offices[0].address, 'Tripoli, Al-Fatih Street 12');
    assert.equal(offices[0].is_active, true);

    const users = (await db.query('SELECT id, username, must_change_password, password_hash FROM app_users')).rows;
    assert.equal(users.length, 1);
    assert.equal(users[0].username, 'owner.test');
    assert.equal(users[0].must_change_password, true);
    assert.notEqual(users[0].password_hash, PASSWORD);
    assert.doesNotMatch(users[0].password_hash, new RegExp(PASSWORD));

    const roles = (await db.query(
      'SELECT r.code FROM user_office_roles uor JOIN roles r ON r.id = uor.role_id WHERE uor.user_id = $1 AND uor.office_id = $2',
      [users[0].id, offices[0].id]
    )).rows;
    assert.deepEqual(roles.map((row) => row.code), ['office_admin']);

    const vaults = (await db.query(
      'SELECT office_id, code, name, currency_code, opening_balance_minor::text AS opening FROM vaults'
    )).rows;
    assert.deepEqual(vaults, [{ office_id: offices[0].id, code: 'MAIN', name: 'Main Cash', currency_code: 'TND', opening: '1250500' }]);

    const movements = await snapshot(db);
    assert.equal(movements.movements, 0, 'the opening balance is stored on the vault, not as a ledger movement');

    const audit = (await db.query('SELECT action, entity_type, actor_user_id, after_data FROM audit_events ORDER BY id')).rows;
    assert.deepEqual(audit.map((row) => row.action), ['vault.created', 'system.bootstrap_completed']);
    assert.equal(audit[0].actor_user_id, users[0].id);
    assert.equal(audit[0].entity_type, 'vault');
    assert.equal(audit[0].after_data.opening_balance_minor, '1250500');
    assert.equal(audit[0].after_data.code, 'MAIN');
    assert.equal(audit[0].after_data.openingBalanceReason, 'initial setup');
    assert.equal(audit[1].after_data.initialVaultCode, 'MAIN');
    assert.equal(audit[1].after_data.openingBalanceMinor, '1250500');
    assert.equal(audit[1].after_data.baseCurrencyCode, 'TND');
  });
});

await check('after setup the status flips to not required and a repeat bootstrap is refused', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    assert.equal((await bootstrap(port, validBody())).status, 201);
    const status = await request(port, { path: '/api/v1/setup/status' });
    assert.deepEqual(status.json, { setupRequired: false });
    const repeat = await bootstrap(port, validBody({ officeCode: 'SECOND', adminUsername: 'second.owner' }));
    assert.equal(repeat.status, 409);
    assert.equal(repeat.json.error.code, 'BOOTSTRAP_ALREADY_USED');
  });
  await expectCounts({ ...EMPTY, offices: 1, users: 1, roles: 1, vaults: 1, audit: 2 });
});

await check('after setup the financial write gate stays closed for ledger routes', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    assert.equal((await bootstrap(port, validBody())).status, 201);
    const officeId = (await withDb((db) => db.query('SELECT id FROM offices'))).rows[0].id;
    const res = await request(port, {
      method: 'POST',
      path: '/api/v1/vaults',
      headers: { 'x-office-id': officeId },
      body: { code: 'EXTRA', name: 'Extra Vault', currencyCode: 'TND' }
    });
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, 'FINANCIAL_WRITES_DISABLED');
  });
  await expectCounts({ ...EMPTY, offices: 1, users: 1, roles: 1, vaults: 1, audit: 2 });
});

await check('an injected failure inside the transaction rolls back every row and a retry then succeeds', async () => {
  await resetDatabase();
  await withDb((db) => db.query(`
    CREATE FUNCTION setup_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'setup integration injected failure'; END $$;
    CREATE TRIGGER setup_test_fail_trg BEFORE INSERT ON audit_events
      FOR EACH ROW WHEN (NEW.action = 'system.bootstrap_completed') EXECUTE FUNCTION setup_test_fail();
  `));
  await withApi(async (port) => {
    const failed = await bootstrap(port, validBody());
    assert.equal(failed.status, 409);
    assert.equal(failed.json.error.code, 'BOOTSTRAP_FAILED');
    assert.doesNotMatch(failed.text, /injected|setup_test_fail/);
  });
  await expectCounts(EMPTY);

  await withDb((db) => db.query('DROP TRIGGER setup_test_fail_trg ON audit_events; DROP FUNCTION setup_test_fail();'));
  await withApi(async (port) => {
    assert.equal((await bootstrap(port, validBody())).status, 201);
  });
  await expectCounts({ ...EMPTY, offices: 1, users: 1, roles: 1, vaults: 1, audit: 2 });
});

await check('a transient database error (SQLSTATE 08006) inside the transaction answers 503 and commits nothing', async () => {
  await resetDatabase();
  await withDb((db) => db.query(`
    CREATE FUNCTION setup_test_transient() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'setup integration transient failure' USING ERRCODE = '08006'; END $$;
    CREATE TRIGGER setup_test_transient_trg BEFORE INSERT ON vaults
      FOR EACH ROW EXECUTE FUNCTION setup_test_transient();
  `));
  await withApi(async (port) => {
    const failed = await bootstrap(port, validBody());
    assert.equal(failed.status, 503);
    assert.equal(failed.json.error.code, 'SETUP_UNAVAILABLE');
    assert.doesNotMatch(failed.text, /injected|setup_test_transient|08006/);
  });
  await expectCounts(EMPTY);
  await withDb((db) => db.query('DROP TRIGGER setup_test_transient_trg ON vaults; DROP FUNCTION setup_test_transient();'));
  await withApi(async (port) => {
    assert.equal((await bootstrap(port, validBody())).status, 201);
  });
  await expectCounts({ ...EMPTY, offices: 1, users: 1, roles: 1, vaults: 1, audit: 2 });
});

await check('an injected failure at the vault insert rolls back the office, owner and role rows, and a retry succeeds', async () => {
  await resetDatabase();
  await withDb((db) => db.query(`
    CREATE FUNCTION setup_test_fail_vault() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'setup integration injected vault failure'; END $$;
    CREATE TRIGGER setup_test_fail_vault_trg BEFORE INSERT ON vaults
      FOR EACH ROW EXECUTE FUNCTION setup_test_fail_vault();
  `));
  await withApi(async (port) => {
    const failed = await bootstrap(port, validBody());
    assert.equal(failed.status, 409);
    assert.equal(failed.json.error.code, 'BOOTSTRAP_FAILED');
    assert.doesNotMatch(failed.text, /injected|setup_test_fail/);
  });
  await expectCounts(EMPTY);

  await withDb((db) => db.query('DROP TRIGGER setup_test_fail_vault_trg ON vaults; DROP FUNCTION setup_test_fail_vault();'));
  await withApi(async (port) => {
    assert.equal((await bootstrap(port, validBody())).status, 201);
  });
  await expectCounts({ ...EMPTY, offices: 1, users: 1, roles: 1, vaults: 1, audit: 2 });
});

await check('three simultaneous bootstrap requests produce exactly one success and no partial rows', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    const results = await Promise.all([
      bootstrap(port, validBody({ officeCode: 'RACE-A', adminUsername: 'race.a' })),
      bootstrap(port, validBody({ officeCode: 'RACE-B', adminUsername: 'race.b' })),
      bootstrap(port, validBody({ officeCode: 'RACE-C', adminUsername: 'race.c' }))
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
    const losers = results.filter((r) => r.status === 409).map((r) => r.json.error.code);
    assert.deepEqual(losers, ['BOOTSTRAP_ALREADY_USED', 'BOOTSTRAP_ALREADY_USED']);
  });
  await expectCounts({ ...EMPTY, offices: 1, users: 1, roles: 1, vaults: 1, audit: 2 });
});

await check('an owner row without an office is refused as inconsistent and nothing is changed', async () => {
  await resetDatabase();
  await withDb((db) => db.query(`INSERT INTO app_users(username, display_name, password_hash) VALUES ('orphan.user', 'Orphan User', 'not-a-login')`));
  await withApi(async (port) => {
    const res = await bootstrap(port, validBody());
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'SETUP_INCONSISTENT');
    // Current rule: setupRequired is false whenever either table has a row. Phase B must decide how to surface this state.
    const status = await request(port, { path: '/api/v1/setup/status' });
    assert.deepEqual(status.json, { setupRequired: false });
  });
  await expectCounts({ ...EMPTY, users: 1 });
});

await check('an office row without an owner is refused as inconsistent and nothing is changed', async () => {
  await resetDatabase();
  await withDb((db) => db.query(`INSERT INTO offices(code, name, local_currency_code) VALUES ('ORPHAN', 'Orphan Office', 'TND')`));
  await withApi(async (port) => {
    const res = await bootstrap(port, validBody());
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'SETUP_INCONSISTENT');
    // Partial state is never reported as setup-required: the boot flow must not offer a form that cannot succeed.
    const status = await request(port, { path: '/api/v1/setup/status' });
    assert.deepEqual(status.json, { setupRequired: false });
  });
  await expectCounts({ ...EMPTY, offices: 1 });
});

await check('a database missing the setup profile columns answers 503 and creates nothing', async () => {
  await resetDatabase();
  await withDb((db) => db.query('ALTER TABLE offices DROP COLUMN address'));
  await withApi(async (port) => {
    const status = await request(port, { path: '/api/v1/setup/status' });
    assert.equal(status.status, 503);
    assert.equal(status.json.error.code, 'SCHEMA_NOT_READY');
    assert.equal(status.json.setupRequired, undefined);
    const res = await bootstrap(port, validBody());
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, 'SCHEMA_NOT_READY');
  });
  await expectCounts(EMPTY);
});

await check('an inactive base currency (LYD) is refused with no rows created', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    const res = await bootstrap(port, validBody({ baseCurrencyCode: 'LYD' }));
    assert.equal(res.status, 422);
    assert.equal(res.json.error.code, 'CURRENCY_UNAVAILABLE');
  });
  await expectCounts(EMPTY);
});

await check('forged or unknown fields and malformed opening balances are refused, one fresh process per request', async () => {
  await resetDatabase();
  const cases = [
    ['unknown role field', { ...validBody(), role: 'owner' }],
    ['forged office id', { ...validBody(), office_id: '00000000-0000-4000-8000-000000000001' }],
    ['forged owner flag', { ...validBody(), is_owner: true, permissions: ['*'] }],
    ['too many decimals (TND)', validBody({ initialVaultOpeningBalance: '1.2345' })],
    ['too many decimals (USD)', validBody({ baseCurrencyCode: 'USD', initialVaultOpeningBalance: '1.005' })],
    ['negative balance', validBody({ initialVaultOpeningBalance: '-1' })],
    ['NaN balance', validBody({ initialVaultOpeningBalance: 'NaN' })],
    ['exponent balance', validBody({ initialVaultOpeningBalance: '1e5' })],
    ['Infinity balance', validBody({ initialVaultOpeningBalance: 'Infinity' })],
    ['balance over the amount limit', validBody({ initialVaultOpeningBalance: '1234567890123' })],
    ['non-string balance', validBody({ initialVaultOpeningBalance: 100 })],
    ['lowercase currency', validBody({ baseCurrencyCode: 'tnd' })],
    ['missing vault name', validBody({ initialVaultName: undefined })],
    ['array body', []]
  ];
  for (const [label, body] of cases) {
    await withApi(async (port) => {
      const res = await bootstrap(port, body);
      assert.equal(res.status, 400, `${label} must be refused with 400, got ${res.status}`);
      assert.equal(res.json.error.code, 'INVALID_BOOTSTRAP_DATA', label);
    });
  }
  await expectCounts(EMPTY);
});

await check('a valid zero opening balance, and a trailing-zero balance, are accepted', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    assert.equal((await bootstrap(port, validBody({ initialVaultOpeningBalance: '0' }))).status, 201);
  });
  await withDb(async (db) => {
    assert.deepEqual((await db.query('SELECT opening_balance_minor::text AS opening FROM vaults')).rows, [{ opening: '0' }]);
    const audit = (await db.query("SELECT after_data FROM audit_events WHERE action = 'vault.created'")).rows[0];
    assert.equal(audit.after_data.openingBalanceReason, null);
  });
  await resetDatabase();
  await withApi(async (port) => {
    assert.equal((await bootstrap(port, validBody({ baseCurrencyCode: 'USD', initialVaultOpeningBalance: '5.00' }))).status, 201);
  });
  await withDb(async (db) => {
    assert.deepEqual((await db.query('SELECT currency_code, opening_balance_minor::text AS opening FROM vaults')).rows,
      [{ currency_code: 'USD', opening: '500' }]);
  });
});

await check('missing or wrong secret is refused without echoing it, and the fourth attempt is rate limited', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    const guess = 'guess-' + randomBytes(8).toString('hex');
    const missing = await bootstrap(port, validBody(), {});
    const wrongA = await bootstrap(port, validBody(), { 'x-bootstrap-secret': guess });
    const wrongB = await bootstrap(port, validBody(), { 'x-bootstrap-secret': guess });
    const limited = await bootstrap(port, validBody(), { 'x-bootstrap-secret': guess });
    assert.deepEqual([missing.status, wrongA.status, wrongB.status, limited.status], [403, 403, 403, 429]);
    assert.equal(missing.json.error.code, 'BOOTSTRAP_REJECTED');
    for (const res of [missing, wrongA, limited]) {
      assert.doesNotMatch(res.text, new RegExp(guess));
      assert.doesNotMatch(res.text, new RegExp(SECRET));
    }
  });
  await expectCounts(EMPTY);
});

await check('a cross-site origin is refused and creates nothing', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    const res = await bootstrap(port, validBody(), { ...AUTH, origin: 'https://evil.example' });
    assert.equal(res.status, 403);
  });
  await expectCounts(EMPTY);
});

await check('an oversized body is refused before any database work', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    const res = await bootstrap(port, { ...validBody(), officeName: 'A'.repeat(2_000_000) });
    assert.ok(res.status === 413 || res.status === null, `expected 413 or a reset connection, got ${res.status}`);
  });
  await expectCounts(EMPTY);
});

await check('SQL-looking input is stored as plain data and the schema is untouched', async () => {
  await resetDatabase();
  await withApi(async (port) => {
    const res = await bootstrap(port, validBody({
      officeCode: 'SQL-1',
      officeName: "Office'); DROP TABLE offices; --",
      adminName: "Robert'); DROP TABLE app_users;--",
      adminUsername: 'sql.user'
    }));
    assert.equal(res.status, 201);
  });
  await withDb(async (db) => {
    const office = (await db.query('SELECT name FROM offices')).rows;
    assert.deepEqual(office.map((row) => row.name), ["Office'); DROP TABLE offices; --"]);
    const user = (await db.query('SELECT display_name FROM app_users')).rows;
    assert.deepEqual(user.map((row) => row.display_name), ["Robert'); DROP TABLE app_users;--"]);
    const tables = (await db.query("SELECT to_regclass('public.user_office_roles') IS NOT NULL AS ok")).rows[0];
    assert.equal(tables.ok, true);
  });
});

console.log(`\n${checks.length}/${checks.length} setup bootstrap integration checks passed.`);
