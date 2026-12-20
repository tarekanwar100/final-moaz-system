import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, REMOTE_OPT_IN_FLAG, classifyDatabaseTarget, parseArgs } from '../scripts/setup-state.mjs';

// Remote-host guard for scripts/setup-state.mjs. These tests need no database.
// Each runtime test starts the real script as a child process against a local fake listener that
// counts connections, so "refused" can be shown as "zero connections were made".
// The fake listener accepts a socket and closes it at once, so an allowed run ends quickly with an
// unreachable/unknown result (exit 50) and never reads any data.
// The password used here is a probe value; the tests check that it is never printed.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(backendRoot, 'scripts', 'setup-state.mjs');
const PROBE_PASSWORD = 'Pw-Probe-7c1e-remote-guard';
// 127.0.0.2 is a LOCAL loopback address, not a remote host. It is used here only as a safe stand-in
// for a remote host: the guard accepts exactly localhost, 127.0.0.1 and ::1 as this machine, so any other
// address (including 127.0.0.2) is treated as remote. Nothing is sent outside this machine.
// Linux routes the whole 127.0.0.0/8 block to loopback, so the listener can bind 127.0.0.2 there.
// macOS normally has only 127.0.0.1 configured; on such machines the tests that need the stand-in skip
// explicitly and say so, and the classifier test below still runs.
const REMOTE_LOOPBACK_ALIAS = '127.0.0.2';
const STAND_IN_SKIP = 'skipped: 127.0.0.2 (remote stand-in) cannot be bound on this machine; the guard run was not exercised';

function listen(host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      server.connectionCount += 1;
      socket.destroy();
    });
    server.connectionCount = 0;
    server.once('error', reject);
    server.listen(0, host, () => resolve(server));
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function runScript(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], { cwd: backendRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

// Clean environment: nothing from the parent shell (DATABASE_URL, PGHOST, PGSSLMODE) can leak in.
function cleanEnv(databaseUrl, extra = {}) {
  return { PATH: process.env.PATH, HOME: process.env.HOME ?? '/tmp', NODE_ENV: 'test', DATABASE_URL: databaseUrl, ...extra };
}

function assertNoSecrets(result, forbidden) {
  const output = result.stdout + result.stderr;
  assert.equal(output.includes(PROBE_PASSWORD), false, 'password must never be printed');
  for (const value of forbidden) {
    assert.equal(output.includes(value), false, 'host or port must never be printed');
  }
}

test('classifier accepts only localhost, 127.0.0.1 and ::1 as this machine (127.0.0.2 is loopback but refused as remote)', () => {
  for (const url of [
    `postgres://u:${PROBE_PASSWORD}@localhost:5432/maadh_x_test`,
    `postgres://u:${PROBE_PASSWORD}@127.0.0.1/maadh_x_test`,
    `postgres://u:${PROBE_PASSWORD}@[::1]/maadh_x_test`
  ]) {
    assert.deepEqual(classifyDatabaseTarget(url), { problem: null, remote: false }, url.replace(PROBE_PASSWORD, '***'));
  }
  for (const url of [
    `postgres://u:${PROBE_PASSWORD}@db.example.com/maadh`,
    `postgres://u:${PROBE_PASSWORD}@${REMOTE_LOOPBACK_ALIAS}/maadh`, // local loopback, but not one of the three allowed addresses
    `postgres://u:${PROBE_PASSWORD}@db.example.com./maadh`
  ]) {
    assert.deepEqual(classifyDatabaseTarget(url), { problem: null, remote: true }, url.replace(PROBE_PASSWORD, '***'));
  }
});

test('classifier refuses host tricks that the database driver would read differently', () => {
  const tricks = [
    `postgres://u:${PROBE_PASSWORD}@%31%32%37.0.0.1/maadh`, // percent-encoded host decodes to 127.0.0.1 in the driver
    `postgres://u:${PROBE_PASSWORD}@localhost/maadh?host=10.0.0.9`, // query parameter overrides the host
    `postgres://u:${PROBE_PASSWORD}@localhost/maadh?sslmode=disable`, // query parameter changes TLS
    `postgres://u:${PROBE_PASSWORD}@localhost/maadh#fragment`,
    `postgres://u:${PROBE_PASSWORD}@evil.example\\@localhost/maadh`, // backslash in authority
    'postgres:///maadh' // no host: the driver would fall back to environment variables
  ];
  for (const url of tricks) {
    const target = classifyDatabaseTarget(url);
    assert.notEqual(target.problem, null, url.replace(PROBE_PASSWORD, '***'));
    assert.equal(target.remote, false);
    assert.ok(!target.problem.includes(PROBE_PASSWORD) && !target.problem.includes('10.0.0.9'), 'problem label must not echo the URL');
  }
});

test('parseArgs recognises only the explicit remote opt-in flag', () => {
  assert.equal(parseArgs([REMOTE_OPT_IN_FLAG]).allowRemote, true);
  assert.equal(parseArgs(['--json']).allowRemote, false);
  assert.deepEqual(parseArgs(['--allow-remote']).unknown, ['--allow-remote']);
});

test('default run refuses the remote stand-in (127.0.0.2) with exit 3, no connection and no host or password printed', async (t) => {
  const server = await listen(REMOTE_LOOPBACK_ALIAS).catch(() => null);
  if (!server) return t.skip(STAND_IN_SKIP);
  try {
    const port = server.address().port;
    const url = `postgres://u:${PROBE_PASSWORD}@${REMOTE_LOOPBACK_ALIAS}:${port}/maadh_x_test`;
    const result = await runScript(['--json'], cleanEnv(url, { DATABASE_SSL: 'true' }));
    assert.equal(result.code, EXIT.REMOTE_REFUSED);
    assert.equal(result.stdout, '', 'no report is written for a refused remote host');
    assert.match(result.stderr, /Refused: DATABASE_URL names a host that is not localhost, 127\.0\.0\.1 or ::1/);
    assert.equal(server.connectionCount, 0, 'no connection may be attempted by default');
    assertNoSecrets(result, [REMOTE_LOOPBACK_ALIAS, String(port)]);
  } finally {
    await closeServer(server);
  }
});

test('explicit opt-in with TLS connects to the remote stand-in (127.0.0.2), prints the banner, and keeps the output free of secrets', async (t) => {
  const server = await listen(REMOTE_LOOPBACK_ALIAS).catch(() => null);
  if (!server) return t.skip(STAND_IN_SKIP);
  try {
    const port = server.address().port;
    const url = `postgres://u:${PROBE_PASSWORD}@${REMOTE_LOOPBACK_ALIAS}:${port}/maadh_x_test`;
    const result = await runScript(['--json', REMOTE_OPT_IN_FLAG], cleanEnv(url, { DATABASE_SSL: 'true' }));
    assert.equal(result.code, EXIT.UNREACHABLE, 'the listener drops the connection, so the check reports unreachable or unknown');
    assert.match(result.stderr, /REMOTE DATABASE CHECK ENABLED \(explicit opt-in\)/);
    assert.ok(server.connectionCount >= 1, 'the opted-in run must actually attempt the connection');
    const report = JSON.parse(result.stdout);
    assert.equal(report.remote, true);
    assert.equal(report.readOnly, true);
    assert.equal(report.exitCode, EXIT.UNREACHABLE);
    assertNoSecrets(result, [REMOTE_LOOPBACK_ALIAS, String(port)]);
  } finally {
    await closeServer(server);
  }
});

test('opt-in without DATABASE_SSL=true is refused with exit 2 and no connection', async (t) => {
  const server = await listen(REMOTE_LOOPBACK_ALIAS).catch(() => null);
  if (!server) return t.skip(STAND_IN_SKIP);
  try {
    const port = server.address().port;
    const url = `postgres://u:${PROBE_PASSWORD}@${REMOTE_LOOPBACK_ALIAS}:${port}/maadh_x_test`;
    const result = await runScript(['--json', REMOTE_OPT_IN_FLAG], cleanEnv(url, { DATABASE_SSL: 'false' }));
    assert.equal(result.code, EXIT.CONFIG_ERROR);
    assert.match(result.stderr, /needs DATABASE_SSL=true/);
    assert.equal(server.connectionCount, 0);
    assertNoSecrets(result, [REMOTE_LOOPBACK_ALIAS, String(port)]);
  } finally {
    await closeServer(server);
  }
});

test('query-parameter host override is refused with exit 2 and never connects to the overriding host', async () => {
  const server = await listen('127.0.0.1');
  try {
    const port = server.address().port;
    const url = `postgres://u:${PROBE_PASSWORD}@localhost:${port}/maadh_x_test?host=${REMOTE_LOOPBACK_ALIAS}`;
    const result = await runScript(['--json', REMOTE_OPT_IN_FLAG], cleanEnv(url, { DATABASE_SSL: 'true' }));
    assert.equal(result.code, EXIT.CONFIG_ERROR);
    assert.equal(server.connectionCount, 0);
    assertNoSecrets(result, [REMOTE_LOOPBACK_ALIAS, String(port)]);
  } finally {
    await closeServer(server);
  }
});

test('percent-encoded host that decodes to loopback is refused with exit 2 and no connection', async () => {
  const server = await listen('127.0.0.1');
  try {
    const port = server.address().port;
    const url = `postgres://u:${PROBE_PASSWORD}@%31%32%37.0.0.1:${port}/maadh_x_test`;
    const result = await runScript(['--json'], cleanEnv(url));
    assert.equal(result.code, EXIT.CONFIG_ERROR);
    assert.equal(server.connectionCount, 0);
    assertNoSecrets(result, [String(port)]);
  } finally {
    await closeServer(server);
  }
});

test('loopback target runs without the opt-in, prints no remote banner, and reports remote false', async () => {
  const server = await listen('127.0.0.1');
  try {
    const port = server.address().port;
    const url = `postgres://u:${PROBE_PASSWORD}@127.0.0.1:${port}/maadh_x_test`;
    const result = await runScript(['--json'], cleanEnv(url));
    assert.equal(result.code, EXIT.UNREACHABLE);
    assert.ok(server.connectionCount >= 1, 'a loopback target is checked without the opt-in');
    assert.equal(result.stderr, '', 'no banner or refusal for a loopback target');
    assert.equal(JSON.parse(result.stdout).remote, false);
    assertNoSecrets(result, [String(port)]);
  } finally {
    await closeServer(server);
  }
});
