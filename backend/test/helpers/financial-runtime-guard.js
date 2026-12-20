import { randomBytes } from 'node:crypto';

// Safety guard for the financial runtime tests. It decides whether an admin connection string may be used to
// create one throwaway database. Its results never contain the connection string, the user name or the password,
// so the reasons it returns are safe to print.

export const ADMIN_URL_ENV = 'FINANCIAL_RUNTIME_TEST_ADMIN_URL';
const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1']);
const TEST_DATABASE_PATTERN = /^maadh_fin_[a-f0-9]{12}_test$/;
const FORBIDDEN_NAME_PATTERN = /prod|stag|live|neon|render|railway|amazonaws|supabase/i;

const refuse = (reason) => ({ ok: false, reason });

/** True only for names this harness generates: a fixed prefix, twelve random hex characters, and the _test suffix. */
export function isGeneratedTestDatabaseName(name) {
  return typeof name === 'string' && TEST_DATABASE_PATTERN.test(name) && name.length <= 63;
}

/** @returns {string} a fresh name such as maadh_fin_3f9a0c12bd4e_test */
export function generateTestDatabaseName() {
  const name = `maadh_fin_${randomBytes(6).toString('hex')}_test`;
  if (!isGeneratedTestDatabaseName(name)) throw new Error('generated database name failed its own check');
  return name;
}

/**
 * Checks the admin connection string. It must point at localhost or 127.0.0.1, use the postgres scheme,
 * carry a user name, carry no query string or fragment (those can override the host), and name a plain
 * maintenance database that does not look like a production or staging name.
 * @param {string | undefined} raw
 * @returns {{ ok: true, adminUrl: URL } | { ok: false, reason: string }}
 */
export function checkAdminUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return refuse(`${ADMIN_URL_ENV} is not set`);
  }
  if (raw !== raw.trim() || /\s/.test(raw)) {
    return refuse('the admin URL must not contain whitespace');
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    return refuse('the admin URL could not be parsed');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    return refuse('the admin URL must use the postgres scheme');
  }
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    return refuse('the admin URL host must be localhost or 127.0.0.1');
  }
  if (url.search !== '' || url.hash !== '') {
    return refuse('the admin URL must not carry query parameters or a fragment');
  }
  if (url.port !== '' && !/^\d{1,5}$/.test(url.port)) {
    return refuse('the admin URL port must be numeric');
  }
  if (url.username === '') {
    return refuse('the admin URL must name a database user');
  }
  const maintenanceDb = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!/^[a-z0-9_]{1,63}$/.test(maintenanceDb)) {
    return refuse('the admin URL must name a plain maintenance database');
  }
  if (FORBIDDEN_NAME_PATTERN.test(url.hostname) || FORBIDDEN_NAME_PATTERN.test(maintenanceDb)) {
    return refuse('the admin URL looks like a non-local or production-style target');
  }
  return { ok: true, adminUrl: url };
}

/**
 * Builds the connection URL for the throwaway database from the checked admin URL.
 * Only the database name changes; host, port and credentials stay as they were checked.
 * @param {URL} adminUrl
 * @param {string} databaseName
 * @returns {{ ok: true, testUrl: string } | { ok: false, reason: string }}
 */
export function testUrlFor(adminUrl, databaseName) {
  if (!isGeneratedTestDatabaseName(databaseName)) {
    return refuse('the throwaway database name does not match the guarded pattern');
  }
  const testUrl = new URL(adminUrl.href);
  testUrl.pathname = `/${databaseName}`;
  if (decodeURIComponent(testUrl.pathname.replace(/^\//, '')) === decodeURIComponent(adminUrl.pathname.replace(/^\//, ''))) {
    return refuse('the throwaway database must differ from the admin maintenance database');
  }
  return { ok: true, testUrl: testUrl.toString() };
}
