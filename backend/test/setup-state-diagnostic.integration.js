import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  EXIT,
  NOT_DETECTABLE_FROM_DB,
  SCHEMA_READY_SQL,
  classifySetupState,
  safeErrorCode,
  validateDatabaseUrl
} from '../scripts/setup-state.mjs';

// Runtime checks for scripts/setup-state.mjs. Each run creates a fresh throwaway database whose name ends in _test,
// applies migrations from source, runs the diagnostic as a child process, and drops the database in a guaranteed
// cleanup path. Only a localhost admin URL is accepted. Nothing is ever printed except PASS lines and counts.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(backendRoot, 'scripts', 'setup-state.mjs');
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

if (!adminUrl) {
  console.error('TEST_PG_ADMIN_URL is required (a localhost maintenance-database URL). It is never printed.');
  process.exit(2);
}
let adminParsed;
try {
  adminParsed = new URL(adminUrl);
} catch {
  console.error('refusing: TEST_PG_ADMIN_URL is malformed');
  process.exit(2);
}
if (!['postgres:', 'postgresql:'].includes(adminParsed.protocol) || !LOCAL_HOSTS.has(adminParsed.hostname)) {
  console.error('refusing: the setup-state test database must be on localhost or 127.0.0.1');
  process.exit(2);
}

const checks = [];
const check = async (name, fn) => {
  await fn();
  checks.push(name);
  console.log(`PASS ${name}`);
};

const dbName = `maadh_setup_state_${randomBytes(6).toString('hex')}_test`;
if (!/_test$/.test(dbName)) {
  console.error('refusing: generated database name must end in _test');
  process.exit(2);
}
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
})();

// Output from every run is collected so the no-secret checks can inspect it.
const captured = [];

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

function runNode(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: backendRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => {
      captured.push(stdout, stderr);
      resolve({ code, stdout, stderr });
    });
  });
}

// The diagnostic gets only the variables it needs, never the parent environment's DATABASE_URL.
function diagnosticEnv(databaseUrl) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME ?? '/tmp', NODE_ENV: 'test', DATABASE_SSL: 'false' };
  if (databaseUrl !== undefined) env.DATABASE_URL = databaseUrl;
  return env;
}

async function runDiagnostic(databaseUrl, extraArgs = ['--json']) {
  const result = await runNode([scriptPath, ...extraArgs], diagnosticEnv(databaseUrl));
  let report = null;
  if (extraArgs.includes('--json') && result.stdout.trim() !== '') {
    report = JSON.parse(result.stdout);
  }
  return { ...result, report };
}

async function withClient(url, fn) {
  const client = new pg.Client({ connectionString: url, application_name: 'maadh-setup-state-test' });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

async function resetSchema() {
  await withClient(testUrl, async (db) => {
    await db.query('DROP SCHEMA IF EXISTS public CASCADE');
    await db.query('CREATE SCHEMA public');
  });
}

async function migrate() {
  const result = await runNode(['--import', 'tsx', 'src/migrate.ts'], {
    PATH: process.env.PATH,
    HOME: process.env.HOME ?? '/tmp',
    NODE_ENV: 'test',
    DATABASE_URL: testUrl,
    DATABASE_SSL: 'false',
    FINANCIAL_WRITES_ENABLED: 'false',
    PRODUCTION_APPROVAL: 'false',
    TRUST_PROXY_HOPS: '0'
  });
  assert.equal(result.code, 0, 'migrations must apply cleanly to the fresh throwaway database');
}

// Fixtures mirror the row shape written by the bootstrap transaction in src/auth-routes.ts.
async function addOffice(db, code, { active = true } = {}) {
  const result = await db.query(`INSERT INTO offices(code, name, local_currency_code, timezone, is_active, phone, commercial_registration, address)
    VALUES ($1, 'Fixture Office', 'TND', 'Africa/Tripoli', $2, '+218 21 123 4567', 'CR-FIXTURE', 'Fixture address') RETURNING id`, [code, active]);
  return result.rows[0].id;
}

async function addVault(db, officeId) {
  await db.query(`INSERT INTO vaults(office_id, code, name, currency_code, opening_balance_minor)
    VALUES ($1, 'MAIN', 'Main Cash', 'TND', 0)`, [officeId]);
}

// The password hash is a fixture marker. The diagnostic must never print it.
const FIXTURE_HASH = 'fixture-hash-marker-not-a-real-hash';
async function addOwner(db, username, officeId) {
  const user = await db.query(`INSERT INTO app_users(username, display_name, password_hash, must_change_password)
    VALUES ($1, 'Fixture Owner', $2, false) RETURNING id`, [username, FIXTURE_HASH]);
  if (officeId) {
    await db.query(`INSERT INTO user_office_roles(user_id, office_id, role_id)
      SELECT $1, $2, id FROM roles WHERE code = 'office_admin'`, [user.rows[0].id, officeId]);
  }
  return user.rows[0].id;
}

// Tables whose content must not change while the diagnostic runs.
const WATCHED_TABLES = ['offices', 'app_users', 'user_office_roles', 'roles', 'currencies', 'vaults', 'audit_events', 'auth_sessions', 'schema_migrations'];
async function contentHashes(db) {
  const hashes = {};
  for (const table of WATCHED_TABLES) {
    const result = await db.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM ${table} t`);
    hashes[table] = `${result.rows[0].n}:${result.rows[0].h}`;
  }
  return hashes;
}

async function writeCounters(db) {
  await db.query('SELECT pg_stat_clear_snapshot()');
  const result = await db.query(`SELECT tup_inserted::bigint AS i, tup_updated::bigint AS u, tup_deleted::bigint AS d
    FROM pg_stat_database WHERE datname = current_database()`);
  return { inserted: result.rows[0].i, updated: result.rows[0].u, deleted: result.rows[0].d };
}

// Ordered checks. The database is created before any check and dropped in the finally block, even on failure.
async function main() {
  const admin = new pg.Client({ connectionString: adminUrl, application_name: 'maadh-setup-state-admin' });
  await admin.connect();
  let created = false;
  const cleanup = async () => {
    if (created) {
      await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      created = false;
    }
    await admin.end().catch(() => {});
  };
  const onSignal = () => { cleanup().finally(() => process.exit(130)); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    await admin.query(`CREATE DATABASE "${dbName}"`);
    created = true;

    // Pure classification, no database: confirms the state-to-exit-code mapping.
    await check('classification maps every state to the documented exit code', () => {
      const ok = { users_total: 1, users_active: 1, offices_total: 1, offices_active: 1, active_owners: 1, ready_offices: 1 };
      assert.equal(classifySetupState({ schemaReady: true, counts: { users_total: 0, offices_total: 0, active_owners: 0, ready_offices: 0 } }).exitCode, EXIT.FRESH);
      assert.equal(classifySetupState({ schemaReady: true, counts: ok }).exitCode, EXIT.COMPLETE);
      assert.equal(classifySetupState({ schemaReady: true, counts: { ...ok, offices_total: 0, offices_active: 0, ready_offices: 0 } }).state, 'S4');
      assert.equal(classifySetupState({ schemaReady: true, counts: { ...ok, users_total: 0, active_owners: 0, ready_offices: 0 } }).state, 'S5');
      assert.equal(classifySetupState({ schemaReady: true, counts: { ...ok, active_owners: 0, ready_offices: 0 } }).exitCode, EXIT.OWNER_LOCKOUT);
      assert.equal(classifySetupState({ schemaReady: true, counts: { ...ok, ready_offices: 0 } }).exitCode, EXIT.PARTIAL);
      assert.equal(classifySetupState({ schemaReady: false, counts: null }).exitCode, EXIT.SCHEMA_NOT_READY);
    });

    await check('error classes are reduced to a code and URLs are rejected without echoing them', () => {
      assert.equal(safeErrorCode({ code: '25006' }), '25006');
      assert.equal(safeErrorCode({ code: 'ECONNREFUSED' }), 'ECONNREFUSED');
      assert.equal(safeErrorCode(new Error('postgres://user:pw@host/db leaked')), 'UNKNOWN');
      assert.equal(validateDatabaseUrl(undefined), 'DATABASE_URL is not set');
      assert.equal(validateDatabaseUrl('not a url secret-token'), 'DATABASE_URL is malformed');
      assert.equal(validateDatabaseUrl('https://example.test/db'), 'DATABASE_URL must use the postgres scheme');
      assert.equal(validateDatabaseUrl(testUrl), null);
    });

    await check('the NOT_DETECTABLE list names S6 and S7 and SCHEMA_READY_SQL is a single SELECT', () => {
      assert.deepEqual(NOT_DETECTABLE_FROM_DB.map((item) => item.state), ['S6', 'S7']);
      assert.match(SCHEMA_READY_SQL, /^SELECT\s/);
      assert.doesNotMatch(SCHEMA_READY_SQL, /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE)\b/);
    });

    // Configuration and usage errors (exit 2) never reach the database and never echo the input.
    await check('missing DATABASE_URL exits 2 and prints no URL', async () => {
      const result = await runNode([scriptPath], diagnosticEnv(undefined));
      assert.equal(result.code, EXIT.CONFIG_ERROR);
      assert.match(result.stderr, /DATABASE_URL is not set/);
    });

    await check('malformed DATABASE_URL exits 2 and does not echo the value', async () => {
      const secretLike = 'not-a-url-SECRETVALUE-123';
      const result = await runNode([scriptPath], diagnosticEnv(secretLike));
      assert.equal(result.code, EXIT.CONFIG_ERROR);
      assert.doesNotMatch(result.stderr + result.stdout, /SECRETVALUE/);
    });

    await check('unknown flags exit 2, and --help exits 0 without touching the database', async () => {
      const bad = await runNode([scriptPath, '--repair'], diagnosticEnv(testUrl));
      assert.equal(bad.code, EXIT.CONFIG_ERROR);
      const help = await runNode([scriptPath, '--help'], diagnosticEnv(undefined));
      assert.equal(help.code, EXIT.COMPLETE);
    });

    // Unreachable database: a port that nothing listens on.
    await check('unreachable database exits 50 with only the error class', async () => {
      const port = await freePort();
      const url = new URL(testUrl);
      url.port = String(port);
      const result = await runDiagnostic(url.toString());
      assert.equal(result.code, EXIT.UNREACHABLE);
      assert.equal(result.report.state, 'S2_OR_S7');
      assert.equal(result.report.errorClass, 'ECONNREFUSED');
      assert.doesNotMatch(result.stdout + result.stderr, /127\.0\.0\.1|postgres:\/\//);
    });

    // Fresh: a migrated, empty database.
    await resetSchema();
    await migrate();

    await check('fresh migrated database reports S0 (fresh) with exit 10', async () => {
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.FRESH);
      assert.equal(result.report.state, 'S0');
      assert.equal(result.report.checks.users_total, 0);
      assert.equal(result.report.checks.offices_total, 0);
    });

    await check('the text output also works and says it did not change anything', async () => {
      const result = await runDiagnostic(testUrl, []);
      assert.equal(result.code, EXIT.FRESH);
      assert.match(result.stdout, /Setup state: S0 \(fresh\)/);
      assert.match(result.stdout, /did not change anything/);
    });

    // Schema not ready: a partly migrated database that has only some tables.
    await resetSchema();
    await withClient(testUrl, (db) => db.query('CREATE TABLE offices (id uuid PRIMARY KEY)'));
    await check('partly migrated database reports S1 (schema not ready) with exit 40', async () => {
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.SCHEMA_NOT_READY);
      assert.equal(result.report.state, 'S1');
    });

    // Fixture states on a fully migrated database.
    await resetSchema();
    await migrate();

    await check('owner row only reports S4 (partial) with exit 20', async () => {
      await withClient(testUrl, (db) => addOwner(db, 'owner.only', null));
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.PARTIAL);
      assert.equal(result.report.state, 'S4');
    });

    await resetSchema();
    await migrate();

    await check('office row only reports S5 (partial) with exit 20', async () => {
      await withClient(testUrl, (db) => addOffice(db, 'OFFICE-ONLY'));
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.PARTIAL);
      assert.equal(result.report.state, 'S5');
    });

    await resetSchema();
    await migrate();

    await check('office with owner but no vault reports partial with exit 20', async () => {
      await withClient(testUrl, async (db) => {
        const officeId = await addOffice(db, 'NO-VAULT');
        await addOwner(db, 'owner.novault', officeId);
      });
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.PARTIAL);
      assert.equal(result.report.state, 'PARTIAL');
      assert.equal(result.report.checks.ready_offices, 0);
    });

    await check('inactive base currency leaves the office partial with exit 20', async () => {
      await withClient(testUrl, async (db) => {
        const officeId = await addOffice(db, 'INACTIVE-BASE');
        await addVault(db, officeId);
        await addOwner(db, 'owner.inactive.base', officeId);
        await db.query("UPDATE currencies SET is_active = false WHERE code = 'TND'");
      });
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.PARTIAL);
      assert.equal(result.report.state, 'PARTIAL');
      await withClient(testUrl, (db) => db.query("UPDATE currencies SET is_active = true WHERE code = 'TND'"));
    });

    await resetSchema();
    await migrate();

    await check('complete fixture reports S3 (complete) with exit 0', async () => {
      await withClient(testUrl, async (db) => {
        const officeId = await addOffice(db, 'HQ');
        await addVault(db, officeId);
        await addOwner(db, 'owner.complete', officeId);
      });
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.COMPLETE);
      assert.equal(result.report.state, 'S3');
      assert.equal(result.report.checks.active_owners, 1);
      assert.equal(result.report.checks.ready_offices, 1);
    });

    await check('owner lockout (deactivated owner, membership removed) reports S8 with exit 30', async () => {
      // Mirrors the app's deactivate route: the membership row is deleted and the user is set inactive.
      await withClient(testUrl, async (db) => {
        const user = await db.query("SELECT id FROM app_users WHERE username = 'owner.complete'");
        await db.query('DELETE FROM user_office_roles WHERE user_id = $1', [user.rows[0].id]);
        await db.query('UPDATE app_users SET is_active = false WHERE id = $1', [user.rows[0].id]);
      });
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.OWNER_LOCKOUT);
      assert.equal(result.report.state, 'S8');
      assert.equal(result.report.checks.active_owners, 0);
    });

    await check('inactive owner that keeps a membership row is also S8 with exit 30', async () => {
      await withClient(testUrl, async (db) => {
        const officeId = await addOffice(db, 'KEEPS-ROLE');
        await addVault(db, officeId);
        await addOwner(db, 'owner.keeps.role', officeId);
        await db.query("UPDATE app_users SET is_active = false WHERE username = 'owner.keeps.role'");
      });
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.OWNER_LOCKOUT);
      assert.equal(result.report.state, 'S8');
    });

    // Read-only proof on the complete state: content hashes, write counters, and a refused write.
    await resetSchema();
    await migrate();
    await withClient(testUrl, async (db) => {
      const officeId = await addOffice(db, 'READ-ONLY');
      await addVault(db, officeId);
      await addOwner(db, 'owner.readonly', officeId);
    });

    await check('diagnostic leaves every watched table byte-identical (content hashes)', async () => {
      const before = await withClient(testUrl, contentHashes);
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.COMPLETE);
      const after = await withClient(testUrl, contentHashes);
      assert.deepEqual(after, before);
    });

    await check('pg_stat_database shows no inserted, updated or deleted rows during the diagnostic', async () => {
      const before = await withClient(testUrl, writeCounters);
      const result = await runDiagnostic(testUrl);
      assert.equal(result.code, EXIT.COMPLETE);
      const after = await withClient(testUrl, writeCounters);
      // The probe query on the snapshot connection is read-only too, so the counters must not move.
      assert.deepEqual(after, before);
    });

    await check('a session opened with the same read-only startup option refuses writes (SQLSTATE 25006)', async () => {
      const client = new pg.Client({ connectionString: testUrl, options: '-c default_transaction_read_only=on', application_name: 'maadh-setup-state-test-ro' });
      await client.connect();
      try {
        await client.query('BEGIN READ ONLY');
        await assert.rejects(client.query("INSERT INTO offices(code, name, local_currency_code) VALUES ('X', 'X', 'TND')"), (error) => error.code === '25006');
        await client.query('ROLLBACK');
      } finally {
        await client.end();
      }
    });

    await check('source-pattern: the diagnostic SQL has no write keywords and no repair statements', async () => {
      const { readFile } = await import('node:fs/promises');
      const source = await readFile(scriptPath, 'utf8');
      const sqlParts = [...source.matchAll(/`(SELECT[\s\S]*?)`/g)].map((match) => match[1]);
      assert.ok(sqlParts.length >= 2, 'expected the SQL constants to be found');
      for (const sql of sqlParts) {
        assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE|GRANT|REVOKE)\b/);
      }
      assert.match(source, /BEGIN READ ONLY/);
      assert.match(source, /default_transaction_read_only=on/);
    });

    await check('no output contains the connection string, a password marker or the fixture hash', async () => {
      const result = await runDiagnostic(testUrl);
      const adminPassword = adminParsed.password ? decodeURIComponent(adminParsed.password) : null;
      const all = [result.stdout, result.stderr, ...captured].join('\n');
      assert.doesNotMatch(all, /postgres(ql)?:\/\//);
      assert.doesNotMatch(all, new RegExp(FIXTURE_HASH));
      if (adminPassword && adminPassword.length >= 4) assert.equal(all.includes(adminPassword), false, 'output must not contain the admin password');
    });

    // Cleanup of the test's own database is verified below, after the finally block drops it.
  } finally {
    await cleanup();
  }

  const remaining = await (async () => {
    const probe = new pg.Client({ connectionString: adminUrl, application_name: 'maadh-setup-state-admin' });
    await probe.connect();
    try {
      const result = await probe.query('SELECT count(*)::int AS n FROM pg_database WHERE datname = $1', [dbName]);
      return result.rows[0].n;
    } finally {
      await probe.end();
    }
  })();
  assert.equal(remaining, 0, 'the throwaway database must be dropped');
  console.log(`PASS temporary database was dropped`);
  console.log(`setup-state diagnostic: ${checks.length + 1} checks passed`);
}

main().catch((error) => {
  // Only the assertion or error class is shown. Driver messages can contain connection details.
  console.error(`setup-state diagnostic test failed: ${error.name}${error.code ? ` (${error.code})` : ''}`);
  process.exitCode = 1;
});
