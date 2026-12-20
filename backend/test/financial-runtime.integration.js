import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { ADMIN_URL_ENV, checkAdminUrl, generateTestDatabaseName, testUrlFor } from './helpers/financial-runtime-guard.js';

// Runtime financial tests. Every run creates one fresh throwaway database on a local PostgreSQL, applies the
// migrations to it, starts real API processes against it (real HTTP, real sessions, real CSRF and idempotency
// handling), and drops the database in a guaranteed cleanup step. Connection strings and passwords are never printed.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const guard = checkAdminUrl(process.env[ADMIN_URL_ENV]);
if (!guard.ok) {
  console.error(`refusing to run the financial runtime tests: ${guard.reason}.`);
  console.error(`Set ${ADMIN_URL_ENV} to the admin URL of a local throwaway PostgreSQL 16 (localhost or 127.0.0.1). See docs/runbooks/FINANCIAL_RUNTIME_TESTS_AR.md for the steps.`);
  process.exit(2);
}
const DATABASE_NAME = generateTestDatabaseName();
const target = testUrlFor(guard.adminUrl, DATABASE_NAME);
if (!target.ok) {
  console.error(`refusing to run the financial runtime tests: ${target.reason}.`);
  process.exit(2);
}
const ADMIN_URL = guard.adminUrl.href;
const TEST_DATABASE_URL = target.testUrl;

const SECRET = randomBytes(24).toString('hex');
const OWNER = 'owner.runtime';
const PASSWORD = 'correct-horse-battery';
const NEW_PASSWORD = 'staple-battery-horse-2';
const OPENING_MINOR = 1250500n; // 1250.500 TND, bootstrap major-unit input
const TODAY_SQL = "SELECT (now() AT TIME ZONE 'Africa/Tripoli')::date::text AS day";
const COMBOS = [
  { writes: 'false', approval: 'false' },
  { writes: 'true', approval: 'false' },
  { writes: 'false', approval: 'true' },
  { writes: 'true', approval: 'true' }
];

const checks = [];
const check = async (name, fn) => {
  try {
    await fn();
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
  checks.push(name);
  console.log(`PASS ${name}`);
};

const children = new Set();
let adminConnected = false;
const admin = new pg.Client({ connectionString: ADMIN_URL, application_name: 'maadh-financial-runtime-admin' });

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
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`API process exited before listening (code ${child.exitCode})`);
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
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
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

// Starts one API process with the given financial switches. The switches are set only inside this child process.
async function startApi({ writes, approval }) {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: backendRoot,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(port),
      LOG_LEVEL: 'silent',
      DATABASE_URL: TEST_DATABASE_URL,
      DATABASE_SSL: 'false',
      BOOTSTRAP_SECRET: SECRET,
      FINANCIAL_WRITES_ENABLED: writes,
      PRODUCTION_APPROVAL: approval
    },
    stdio: ['ignore', 'ignore', 'ignore']
  });
  children.add(child);
  child.once('exit', () => children.delete(child));
  await waitForPort(port, child);
  return { port, child };
}

async function withApi(combo, fn) {
  const api = await startApi(combo);
  try {
    return await fn(api.port);
  } finally {
    await stopChild(api.child);
  }
}

function request(port, { method = 'GET', path: urlPath, headers = {}, body }) {
  return new Promise((resolve) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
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
    req.on('error', (error) => resolve({ status: null, error: error.code ?? 'REQUEST_ERROR', headers: {}, text: '', json: null }));
    req.end(payload);
  });
}

// Reads the session and CSRF cookies that a response sets. The values are kept in memory only.
function sessionFrom(res) {
  const values = new Map();
  for (const raw of [].concat(res.headers['set-cookie'] ?? [])) {
    const pair = raw.split(';')[0];
    const eq = pair.indexOf('=');
    values.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
  const session = values.get('maadh_session');
  const csrf = values.get('maadh_csrf');
  assert.ok(session && csrf, 'the response must set the session and CSRF cookies');
  return { cookie: `maadh_session=${session}; maadh_csrf=${csrf}`, csrf, session };
}

const authed = (session, officeId, extra = {}) => ({ cookie: session.cookie, 'x-csrf-token': session.csrf, 'x-office-id': officeId, ...extra });
const idemKey = (tag) => `v47s1-${tag}-${randomBytes(6).toString('hex')}`;
const cashBody = (overrides = {}) => ({ type: 'receipt', vaultId: '', currencyCode: 'TND', amountMinor: 1000, businessDate: '', note: 'runtime test', overrideNegative: false, overrideReason: '', ...overrides });
const postCash = (port, headers, body) => request(port, { method: 'POST', path: '/api/v1/transactions/cash', headers, body });
const login = (port, username, password) => request(port, { method: 'POST', path: '/api/v1/auth/login', body: { username, password } });

async function withDb(fn) {
  const db = new pg.Client({ connectionString: TEST_DATABASE_URL, application_name: 'maadh-financial-runtime' });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

// Ledger counters used to prove that refused requests write nothing.
async function ledger() {
  return withDb(async (db) => (await db.query(`SELECT
    (SELECT count(*)::int FROM financial_documents) AS documents,
    (SELECT count(*)::int FROM receipt_payment_details) AS details,
    (SELECT count(*)::int FROM account_movements) AS movements,
    (SELECT count(*)::int FROM idempotency_keys) AS idempotency,
    (SELECT count(*)::int FROM audit_events WHERE action LIKE 'cash_%.posted') AS posted_audit`)).rows[0]);
}

const ZERO_LEDGER = { documents: 0, details: 0, movements: 0, idempotency: 0, posted_audit: 0 };

async function cleanup() {
  let failure = null;
  for (const child of [...children]) await stopChild(child);
  if (adminConnected) {
    try {
      await admin.query(`DROP DATABASE IF EXISTS "${DATABASE_NAME}" WITH (FORCE)`);
      const left = await admin.query('SELECT count(*)::int AS n FROM pg_database WHERE datname = $1', [DATABASE_NAME]);
      if (left.rows[0].n !== 0) failure = 'the throwaway database still exists after cleanup';
      else console.log('cleanup: the throwaway database was dropped and its absence was confirmed');
    } catch (error) {
      failure = `cleanup could not drop the throwaway database (${error.code ?? 'error'})`;
    } finally {
      await admin.end().catch(() => {});
      adminConnected = false;
    }
  }
  if (failure) throw new Error(failure);
}

let cleanupPromise = null;
const runCleanup = () => { cleanupPromise ??= cleanup(); return cleanupPromise; };
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { runCleanup().finally(() => process.exit(130)); });
}

async function main() {
  await admin.connect();
  adminConnected = true;
  await admin.query(`CREATE DATABASE "${DATABASE_NAME}"`);

  await check('fresh throwaway database accepts the migrations from source', async () => {
    const code = await runNode(['--import', 'tsx', 'src/migrate.ts'], { DATABASE_URL: TEST_DATABASE_URL });
    assert.equal(code, 0);
  });

  await check('bootstrap completes while financial writes are closed (the setup path is exempt) and seeds an opening balance', async () => {
    await withApi(COMBOS[0], async (port) => {
      const res = await request(port, {
        method: 'POST',
        path: '/api/v1/setup/bootstrap',
        headers: { 'x-bootstrap-secret': SECRET },
        body: {
          officeCode: 'RUNTIME-HQ', officeName: 'Runtime Office', officePhone: '+218 21 000 0000',
          commercialRegistration: 'CR-RUNTIME-1', officeAddress: 'Tripoli', baseCurrencyCode: 'TND',
          adminName: 'Runtime Owner', adminUsername: OWNER, adminPassword: PASSWORD,
          initialVaultName: 'Main Cash', initialVaultOpeningBalance: '1250.500'
        }
      });
      assert.equal(res.status, 201);
      assert.doesNotMatch(res.text, new RegExp(PASSWORD));
      assert.doesNotMatch(res.text, new RegExp(SECRET));
    });
    const row = (await withDb((db) => db.query('SELECT opening_balance_minor::text AS opening FROM vaults'))).rows;
    assert.deepEqual(row, [{ opening: OPENING_MINOR.toString() }]);
    assert.deepEqual(await ledger(), ZERO_LEDGER);
  });

  const officeId = (await withDb((db) => db.query('SELECT id FROM offices'))).rows[0].id;
  const today = (await withDb((db) => db.query(TODAY_SQL))).rows[0].day;

  for (const combo of COMBOS) {
    const open = combo.writes === 'true' && combo.approval === 'true';
    const label = `writes=${combo.writes}, approval=${combo.approval}`;
    await check(`gate ${label}: ${open ? 'the cash route passes the gate (no 503) and stops at the session check' : 'the cash route answers 503 even with a valid session'}; exempt login and customers stay reachable`, async () => {
      await withApi(combo, async (port) => {
        const anonymous = await postCash(port, { 'x-office-id': officeId, 'idempotency-key': idemKey('anon') }, cashBody({ vaultId: '00000000-0000-4000-8000-000000000000', businessDate: today }));
        if (open) {
          assert.equal(anonymous.status, 401, 'open gate: no session must be refused by the session check');
        } else {
          assert.equal(anonymous.status, 503);
          assert.equal(anonymous.json.error.code, 'FINANCIAL_WRITES_DISABLED');
        }

        const customers = await request(port, { method: 'POST', path: '/api/v1/customers', headers: { 'x-office-id': officeId }, body: {} });
        assert.equal(customers.status, 401, 'an exempt master-data route must not answer with the financial gate');

        const signedIn = await login(port, OWNER, PASSWORD);
        assert.equal(signedIn.status, 200, 'login is exempt from the gate in every combination');
        assert.equal(signedIn.json.user.mustChangePassword, true);
        const session = sessionFrom(signedIn);
        const withSession = await postCash(port, authed(session, officeId, { 'idempotency-key': idemKey('session') }), cashBody({ vaultId: '00000000-0000-4000-8000-000000000000', businessDate: today }));
        if (open) {
          assert.equal(withSession.status, 403);
          assert.equal(withSession.json.error.code, 'PASSWORD_CHANGE_REQUIRED');
        } else {
          assert.equal(withSession.status, 503);
          assert.equal(withSession.json.error.code, 'FINANCIAL_WRITES_DISABLED');
        }
      });
      assert.deepEqual(await ledger(), ZERO_LEDGER, 'no gate combination may write a financial row before the main flow');
    });
  }

  // Main flow: one API process with both switches enabled, only for the duration of this test process.
  await withApi({ writes: 'true', approval: 'true' }, async (port) => {
    let session;
    await check('a signed-in owner who still must change the password cannot post cash, and nothing is written', async () => {
      const signedIn = await login(port, OWNER, PASSWORD);
      session = sessionFrom(signedIn);
      const blocked = await postCash(port, authed(session, officeId, { 'idempotency-key': idemKey('pw-required') }), cashBody({ vaultId: '', businessDate: today }));
      assert.equal(blocked.status, 403);
      assert.equal(blocked.json.error.code, 'PASSWORD_CHANGE_REQUIRED');
      assert.deepEqual(await ledger(), ZERO_LEDGER);
    });

    await check('changing the password rotates the session, clears the flag, and the old session cookie stops working', async () => {
      const oldSession = session;
      const changed = await request(port, {
        method: 'POST', path: '/api/v1/auth/change-password', headers: authed(oldSession, officeId),
        body: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }
      });
      assert.equal(changed.status, 200);
      assert.doesNotMatch(changed.text, new RegExp(NEW_PASSWORD));
      session = sessionFrom(changed);
      const me = await request(port, { path: '/api/v1/auth/me', headers: { cookie: session.cookie } });
      assert.equal(me.status, 200);
      assert.equal(me.json.user.mustChangePassword, false);
      const stale = await request(port, { path: '/api/v1/auth/me', headers: { cookie: oldSession.cookie } });
      assert.equal(stale.status, 401);
    });

    let vaultId;
    await check('the vault list shows the bootstrap opening balance of 1250.500 TND before any posting', async () => {
      const res = await request(port, { path: '/api/v1/vaults/managed', headers: authed(session, officeId) });
      assert.equal(res.status, 200);
      const main = res.json.vaults.find((v) => v.code === 'MAIN');
      assert.equal(main.balanceMinor, OPENING_MINOR.toString());
      vaultId = main.id;
    });

    const postings = { receipt1: null, payment1: null };
    const receiptKey = idemKey('receipt-1');
    const receiptBody = () => cashBody({ type: 'receipt', vaultId, businessDate: today, amountMinor: 2500, note: 'first receipt' });

    await check('a receipt of 2.500 TND posts once: document number, balance 1253.000 TND, one signed movement', async () => {
      const res = await postCash(port, authed(session, officeId, { 'idempotency-key': receiptKey }), receiptBody());
      assert.equal(res.status, 201);
      assert.equal(res.json.ok, true);
      assert.match(res.json.document.documentNo, /^RCP-\d{4}-\d{6}$/);
      assert.equal(res.json.vault.balanceAfterMinor, '1253000');
      assert.doesNotMatch(res.text, new RegExp(SECRET));
      postings.receipt1 = res;
      const counts = await ledger();
      assert.equal(counts.documents, 1);
      assert.equal(counts.movements, 1);
      const movement = (await withDb((db) => db.query('SELECT amount_minor::text AS amount, movement_kind FROM account_movements'))).rows[0];
      assert.deepEqual(movement, { amount: '2500', movement_kind: 'receipt' });
    });

    await check('a payment of 1.000 TND posts and leaves 1252.000 TND', async () => {
      const res = await postCash(port, authed(session, officeId, { 'idempotency-key': idemKey('payment-1') }), cashBody({ type: 'payment', vaultId, businessDate: today, amountMinor: 1000, note: 'first payment' }));
      assert.equal(res.status, 201);
      assert.match(res.json.document.documentNo, /^PAY-\d{4}-\d{6}$/);
      assert.equal(res.json.vault.balanceAfterMinor, '1252000');
      postings.payment1 = res;
      // account_movements ids are random UUIDs, so sort by the amount rather than by insertion order.
      const amounts = (await withDb((db) => db.query('SELECT amount_minor::text AS amount FROM account_movements ORDER BY amount_minor'))).rows.map((r) => r.amount);
      assert.deepEqual(amounts, ['-1000', '2500']);
    });

    await check('idempotency replay with the same key and the same data returns the stored answer and posts nothing new', async () => {
      const before = await ledger();
      const replay = await postCash(port, authed(session, officeId, { 'idempotency-key': receiptKey }), receiptBody());
      assert.equal(replay.status, 201);
      assert.deepEqual(replay.json, postings.receipt1.json);
      assert.deepEqual(await ledger(), before);
      const balance = await request(port, { path: '/api/v1/vaults/managed', headers: authed(session, officeId) });
      assert.equal(balance.json.vaults.find((v) => v.code === 'MAIN').balanceMinor, '1252000');
    });

    await check('the same key with different data answers 409 IDEMPOTENCY_CONFLICT and posts nothing', async () => {
      const before = await ledger();
      const conflict = await postCash(port, authed(session, officeId, { 'idempotency-key': receiptKey }), cashBody({ type: 'receipt', vaultId, businessDate: today, amountMinor: 2600, note: 'first receipt' }));
      assert.equal(conflict.status, 409);
      assert.equal(conflict.json.error.code, 'IDEMPOTENCY_CONFLICT');
      assert.deepEqual(await ledger(), before);
    });

    await check('a payment above the balance answers 409 INSUFFICIENT_VAULT_BALANCE, writes no movement, and the retry is refused the same way', async () => {
      const before = await ledger();
      const key = idemKey('too-much');
      const body = cashBody({ type: 'payment', vaultId, businessDate: today, amountMinor: 1252001, note: 'over balance' });
      const refused = await postCash(port, authed(session, officeId, { 'idempotency-key': key }), body);
      assert.equal(refused.status, 409);
      assert.equal(refused.json.error.code, 'INSUFFICIENT_VAULT_BALANCE');
      assert.deepEqual(await ledger(), before, 'a refused payment must not leave any row behind');
      const retry = await postCash(port, authed(session, officeId, { 'idempotency-key': key }), body);
      assert.equal(retry.status, 409);
      assert.equal(retry.json.error.code, 'INSUFFICIENT_VAULT_BALANCE');
      assert.deepEqual(await ledger(), before);
    });

    await check('a payment of exactly the remaining balance succeeds and leaves zero', async () => {
      const res = await postCash(port, authed(session, officeId, { 'idempotency-key': idemKey('exact') }), cashBody({ type: 'payment', vaultId, businessDate: today, amountMinor: 1252000, note: 'exact balance' }));
      assert.equal(res.status, 201);
      assert.equal(res.json.vault.balanceAfterMinor, '0');
    });

    await check('a receipt of 7.000 TND after that moves the balance to 7.000 TND', async () => {
      const res = await postCash(port, authed(session, officeId, { 'idempotency-key': idemKey('receipt-2') }), cashBody({ type: 'receipt', vaultId, businessDate: today, amountMinor: 7000, note: 'last receipt' }));
      assert.equal(res.status, 201);
      assert.equal(res.json.vault.balanceAfterMinor, '7000');
    });

    await check('reconciliation: the stored formula (opening + SUM of movements), the account-balances report and the independent expected value agree', async () => {
      // Expected value computed here from the postings above, not read back from the database:
      // 1250500 + 2500 - 1000 - 1252000 + 7000 = 7000.
      const independent = OPENING_MINOR + 2500n - 1000n - 1252000n + 7000n;
      assert.equal(independent.toString(), '7000');
      const formula = (await withDb((db) => db.query(`
        SELECT v.code, (v.opening_balance_minor + COALESCE(SUM(m.amount_minor),0))::text AS balance_minor
        FROM vaults v LEFT JOIN account_movements m
          ON m.office_id=v.office_id AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code
        WHERE v.office_id=$1 GROUP BY v.id ORDER BY v.code`, [officeId])))
        .rows;
      const report = await request(port, { path: '/api/v1/reports/account-balances', headers: authed(session, officeId) });
      assert.equal(report.status, 200);
      const reported = report.json.vaults.map((v) => ({ code: v.code, balance_minor: v.balance_minor }));
      assert.deepEqual(formula, reported);
      assert.deepEqual(formula, [{ code: 'MAIN', balance_minor: independent.toString() }]);
    });

    await check('ledger totals match the accepted postings only: 4 documents, 4 movements, 4 idempotency rows, 4 posting audit rows, no override audit', async () => {
      const counts = await ledger();
      assert.deepEqual(counts, { documents: 4, details: 4, movements: 4, idempotency: 4, posted_audit: 4 });
      const overrides = (await withDb((db) => db.query("SELECT count(*)::int AS n FROM audit_events WHERE action = 'vault.negative_balance_override'"))).rows[0].n;
      assert.equal(overrides, 0);
    });
  });
}

let failed = false;
try {
  await main();
} catch (error) {
  failed = true;
  console.error(`FAILED: ${error.message}`);
} finally {
  try {
    await runCleanup();
  } catch (error) {
    failed = true;
    console.error(`FAILED: ${error.message}`);
  }
}
if (!failed) console.log(`financial runtime tests passed: ${checks.length} runtime checks, 0 skipped`);
process.exitCode = failed ? 1 : 0;
