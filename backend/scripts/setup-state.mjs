#!/usr/bin/env node
// Read-only setup-state diagnostic for Ma'Adh Exchange first-time setup.
//
// It only runs SELECT statements inside a READ ONLY transaction on a session that also starts
// read-only. It never repairs, updates, deletes, reactivates or inserts anything, and it never
// prints connection strings, passwords, password hashes, usernames, host names or office names.
//
// Remote databases are refused by default. The check connects only to a loopback host
// (localhost, 127.0.0.1, ::1). A remote host needs BOTH the explicit flag
// --i-understand-remote-readonly AND DATABASE_SSL=true (TLS with certificate verification).
// Use a remote target only with the owner's approval.
//
// Usage (DATABASE_URL must come from the environment, never from a command-line argument):
//   DATABASE_URL=... node backend/scripts/setup-state.mjs [--json]
//   DATABASE_URL=... DATABASE_SSL=true node backend/scripts/setup-state.mjs --json --i-understand-remote-readonly
//
// Exit codes:
//   0   complete (S3)            an active owner and an active, fully configured office exist
//   10  fresh (S0)              no users and no offices yet; the first-time setup can run
//   20  partial (S4, S5, other) some setup rows exist but setup is not complete
//   30  owner lockout (S8)      offices and users exist but no active owner can sign in
//   40  schema not ready (S1)   migrations 001-014 are not fully applied
//   50  unreachable or unknown  the database could not be reached or a check failed (S2, S7)
//   3   refused                 DATABASE_URL names a remote host and the explicit opt-in was not given
//   2   configuration or usage error (DATABASE_URL missing or malformed, unknown flag)
//   1   unexpected error inside this script

import pg from 'pg';
import { pathToFileURL } from 'node:url';

export const EXIT = Object.freeze({
  COMPLETE: 0,
  FRESH: 10,
  PARTIAL: 20,
  OWNER_LOCKOUT: 30,
  SCHEMA_NOT_READY: 40,
  UNREACHABLE: 50,
  REMOTE_REFUSED: 3,
  CONFIG_ERROR: 2,
  UNEXPECTED: 1
});

export const REMOTE_OPT_IN_FLAG = '--i-understand-remote-readonly';

const USAGE = 'Usage: DATABASE_URL=<url> node backend/scripts/setup-state.mjs [--json]\n' +
  'The database URL must be provided in the DATABASE_URL environment variable.\n' +
  'Remote hosts are refused by default. Only with the owner\'s approval, add ' + REMOTE_OPT_IN_FLAG +
  ' and set DATABASE_SSL=true.\n';

// --help prints the usage and the exit codes, then exits 0. Error paths print only USAGE.
const HELP_TEXT = USAGE +
  'Exit codes: 0 complete, 10 fresh (empty), 20 partial or incomplete setup, 30 owner lockout, ' +
  '40 schema not ready, 50 unreachable or unknown, 3 remote host refused, ' +
  '2 configuration or usage error, 1 unexpected error. --help exits 0.\n';

const REMOTE_REFUSED_TEXT = 'Refused: DATABASE_URL names a host that is not localhost, 127.0.0.1 or ::1. ' +
  'Nothing was connected and nothing was read. Remote checks are off by default. ' +
  'Use a local database for this check. Only with the owner\'s approval, set DATABASE_SSL=true and add ' +
  REMOTE_OPT_IN_FLAG + '. The host is not printed.\n';

const REMOTE_NEEDS_TLS_TEXT = 'Refused: a remote check needs DATABASE_SSL=true (TLS with certificate verification). ' +
  'Nothing was connected.\n';

const REMOTE_BANNER = [
  '==============================================================',
  'REMOTE DATABASE CHECK ENABLED (explicit opt-in)',
  'This run connects to a database host that is not this machine,',
  'over TLS with certificate verification. The check is read-only',
  '(read-only transaction and read-only session), but the connection',
  'leaves this machine. Run it only with the owner\'s approval.',
  '=============================================================='
].join('\n') + '\n';

// Same single-query schema check as the app's setupSchemaReady() in src/auth-routes.ts.
// Migration 014 columns are required because the bootstrap insert writes them.
export const SCHEMA_READY_SQL = `SELECT
    to_regclass('public.offices') IS NOT NULL AND to_regclass('public.app_users') IS NOT NULL
    AND to_regclass('public.user_office_roles') IS NOT NULL AND to_regclass('public.roles') IS NOT NULL
    AND to_regclass('public.currencies') IS NOT NULL AND to_regclass('public.vaults') IS NOT NULL
    AND to_regclass('public.audit_events') IS NOT NULL
    AND (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'offices'
         AND column_name IN ('phone', 'commercial_registration', 'address')) = 3 AS ready`;

// Counts and booleans only. The owner is an active app user holding the office_admin role on an
// active office, which is the same access path the app uses (see the permission query in auth-routes.ts).
// A "ready" office also has an active base currency and at least one active vault.
export const COUNTS_SQL = `SELECT
    (SELECT count(*) FROM app_users) AS users_total,
    (SELECT count(*) FROM app_users WHERE is_active) AS users_active,
    (SELECT count(*) FROM offices) AS offices_total,
    (SELECT count(*) FROM offices WHERE is_active) AS offices_active,
    (SELECT count(DISTINCT u.id)
       FROM app_users u
       JOIN user_office_roles uor ON uor.user_id = u.id
       JOIN roles r ON r.id = uor.role_id AND r.code = 'office_admin'
       JOIN offices o ON o.id = uor.office_id AND o.is_active
      WHERE u.is_active) AS active_owners,
    (SELECT count(*)
       FROM offices o
      WHERE o.is_active
        AND EXISTS (SELECT 1 FROM currencies c WHERE c.code = o.local_currency_code AND c.is_active)
        AND EXISTS (SELECT 1 FROM vaults v WHERE v.office_id = o.id AND v.is_active)
        AND EXISTS (
          SELECT 1
            FROM user_office_roles uor
            JOIN roles r ON r.id = uor.role_id AND r.code = 'office_admin'
            JOIN app_users u ON u.id = uor.user_id AND u.is_active
           WHERE uor.office_id = o.id)) AS ready_offices`;

// Pure classification from the database facts. Kept separate so it can be unit tested without a database.
export function classifySetupState({ schemaReady, counts }) {
  if (!schemaReady) {
    return { state: 'S1', name: 'schema_not_ready', exitCode: EXIT.SCHEMA_NOT_READY,
      description: 'Database migrations are not fully applied. Run the migrations first.' };
  }
  const usersTotal = Number(counts.users_total);
  const officesTotal = Number(counts.offices_total);
  const activeOwners = Number(counts.active_owners);
  const readyOffices = Number(counts.ready_offices);
  const hasUsers = usersTotal > 0;
  const hasOffices = officesTotal > 0;

  if (!hasUsers && !hasOffices) {
    return { state: 'S0', name: 'fresh', exitCode: EXIT.FRESH,
      description: 'No users and no offices. The first-time setup has not been run yet.' };
  }
  if (readyOffices >= 1 && activeOwners >= 1) {
    return { state: 'S3', name: 'complete', exitCode: EXIT.COMPLETE,
      description: 'An active owner and a fully configured active office exist.' };
  }
  if (hasUsers && !hasOffices) {
    return { state: 'S4', name: 'owner_only', exitCode: EXIT.PARTIAL,
      description: 'A user exists but no office. Setup did not finish; do not run setup again blindly.' };
  }
  if (!hasUsers && hasOffices) {
    return { state: 'S5', name: 'office_only', exitCode: EXIT.PARTIAL,
      description: 'An office exists but no user. Setup did not finish.' };
  }
  if (activeOwners === 0) {
    return { state: 'S8', name: 'owner_lockout', exitCode: EXIT.OWNER_LOCKOUT,
      description: 'Users and offices exist but no active owner can sign in. Recovery needs an owner-approved decision.' };
  }
  return { state: 'PARTIAL', name: 'office_incomplete', exitCode: EXIT.PARTIAL,
    description: 'An active owner exists but the office is missing its active base currency or an active vault.' };
}

export const NOT_DETECTABLE_FROM_DB = Object.freeze([
  { state: 'S6', note: 'Commit outcome unknown after a dropped connection. The database cannot tell whether the bootstrap transaction committed; compare the result with the owner.' },
  { state: 'S7', note: 'Other database error inside the setup transaction. Only the error class is visible here, so this shows as unreachable or unknown (exit 50).' }
]);

// Reports only the SQLSTATE class or a Node network code. Raw driver messages can contain host or
// connection details, so they are never printed.
export function safeErrorCode(error) {
  const code = error && typeof error === 'object' ? error.code : undefined;
  if (typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code)) return code;
  if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) return code;
  return 'UNKNOWN';
}

const TRANSIENT_NETWORK = ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN'];
export function isUnreachableError(error) {
  const code = safeErrorCode(error);
  return /^(08|53|57P0[1-3])/.test(code) || TRANSIENT_NETWORK.includes(code);
}

// Validates the URL shape without echoing it. Returns an error label on failure, never the URL.
// Query parameters, fragments, backslashes, whitespace and percent-encoded host characters are refused,
// because the database driver would otherwise read a different host from the one checked here.
export function validateDatabaseUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return 'DATABASE_URL is not set';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return 'DATABASE_URL is malformed';
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') return 'DATABASE_URL must use the postgres scheme';
  if (!parsed.hostname) return 'DATABASE_URL has no host';
  if (/[?#]/.test(raw)) return 'DATABASE_URL must not contain query parameters or a fragment. Percent-encode special characters in the password';
  if (/[\s\\]/.test(raw)) return 'DATABASE_URL contains a character that is not allowed. Percent-encode it';
  if (!/^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)$/.test(parsed.hostname)) return 'DATABASE_URL host has characters that are not allowed';
  return null;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const normalizeHost = (host) => String(host).replace(/^\[|\]$/g, '').toLowerCase();

// Decides whether the target is this machine. Returns { problem, remote } and never the host itself.
// The host that the database driver resolves must equal the host in the URL, so percent-encoding,
// query overrides and environment fallbacks cannot move the connection to another machine.
export function classifyDatabaseTarget(raw) {
  const shape = validateDatabaseUrl(raw);
  if (shape) return { problem: shape, remote: false };
  const urlHost = normalizeHost(new URL(raw).hostname);
  let driverHost;
  try {
    driverHost = normalizeHost(new pg.Client({ connectionString: raw }).host ?? '');
  } catch {
    return { problem: 'DATABASE_URL could not be read by the database driver', remote: false };
  }
  if (driverHost !== urlHost) return { problem: 'DATABASE_URL host could not be verified', remote: false };
  return { problem: null, remote: !LOOPBACK_HOSTS.has(urlHost) };
}

export function parseArgs(argv) {
  const args = { json: false, help: false, allowRemote: false, unknown: [] };
  for (const arg of argv) {
    if (arg === '--json') args.json = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === REMOTE_OPT_IN_FLAG) args.allowRemote = true;
    else args.unknown.push(arg);
  }
  return args;
}

// Runs the checks inside one READ ONLY transaction. The client session is also started with
// default_transaction_read_only=on, so any write attempt fails with SQLSTATE 25006.
export async function inspectSetupState(connectionString, { useSsl = false, statementTimeoutMs = 10000 } = {}) {
  const client = new pg.Client({
    connectionString,
    options: '-c default_transaction_read_only=on',
    application_name: 'maadh-setup-state',
    connectionTimeoutMillis: 5000,
    statement_timeout: statementTimeoutMs,
    ssl: useSsl ? { rejectUnauthorized: true } : undefined
  });
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const schema = await client.query(SCHEMA_READY_SQL);
    const schemaReady = schema.rows[0]?.ready === true;
    let counts = null;
    if (schemaReady) {
      const result = await client.query(COUNTS_SQL);
      counts = Object.fromEntries(Object.entries(result.rows[0]).map(([key, value]) => [key, Number(value)]));
    }
    await client.query('ROLLBACK');
    return { schemaReady, counts };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

export function buildReport(classification, facts, { remote = false } = {}) {
  return {
    state: classification.state,
    name: classification.name,
    exitCode: classification.exitCode,
    description: classification.description,
    remote,
    checks: facts.counts ?? null,
    notDetectableFromDatabase: NOT_DETECTABLE_FROM_DB.map((item) => item.state),
    readOnly: true
  };
}

function formatText(report) {
  const lines = [
    `Setup state: ${report.state} (${report.name})`,
    report.description
  ];
  if (report.remote) lines.push('Target: REMOTE host (explicit opt-in was used). The host is not printed.');
  if (report.checks) {
    lines.push(`Users: ${report.checks.users_total} total, ${report.checks.users_active} active, ${report.checks.active_owners} active owner(s)`);
    lines.push(`Offices: ${report.checks.offices_total} total, ${report.checks.offices_active} active, ${report.checks.ready_offices} ready`);
  }
  lines.push('Not visible from database state: ' + NOT_DETECTABLE_FROM_DB.map((item) => item.state).join(', ') + '. See the Arabic runbook.');
  lines.push('This check is read-only. It did not change anything.');
  return lines.join('\n') + '\n';
}

function unreachableReport(code, { remote = false } = {}) {
  return {
    state: 'S2_OR_S7',
    name: 'unreachable_or_unknown',
    exitCode: EXIT.UNREACHABLE,
    description: 'The database could not be reached or a check failed. Errors are reported by class only.',
    remote,
    errorClass: code,
    checks: null,
    notDetectableFromDatabase: NOT_DETECTABLE_FROM_DB.map((item) => item.state),
    readOnly: true
  };
}

export async function main(argv = process.argv.slice(2), env = process.env, out = process.stdout, err = process.stderr) {
  const args = parseArgs(argv);
  if (args.help) {
    out.write(HELP_TEXT);
    return EXIT.COMPLETE;
  }
  if (args.unknown.length > 0) {
    err.write('Unknown option. ' + USAGE);
    return EXIT.CONFIG_ERROR;
  }
  const target = classifyDatabaseTarget(env.DATABASE_URL);
  if (target.problem) {
    err.write(`${target.problem}. ${USAGE}`);
    return EXIT.CONFIG_ERROR;
  }
  if (target.remote && !args.allowRemote) {
    err.write(REMOTE_REFUSED_TEXT);
    return EXIT.REMOTE_REFUSED;
  }
  const useSsl = env.DATABASE_SSL === 'true';
  if (target.remote && !useSsl) {
    err.write(REMOTE_NEEDS_TLS_TEXT);
    return EXIT.CONFIG_ERROR;
  }
  if (target.remote) err.write(REMOTE_BANNER);

  let report;
  try {
    const facts = await inspectSetupState(env.DATABASE_URL, { useSsl });
    report = buildReport(classifySetupState(facts), facts, { remote: target.remote });
  } catch (error) {
    // Both network failures (S2) and other query failures (S7) end here. Only the error class is kept.
    report = unreachableReport(safeErrorCode(error), { remote: target.remote });
  }

  if (args.json) out.write(JSON.stringify(report, null, 2) + '\n');
  else out.write(formatText(report));
  return report.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => { process.exitCode = code; },
    () => {
      process.stderr.write('Unexpected error in the setup-state check. No details are printed.\n');
      process.exitCode = EXIT.UNEXPECTED;
    }
  );
}
