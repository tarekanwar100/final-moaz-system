import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// These tests start the real API entry point (src/server.ts through tsx) with a closed database port.
// The login and bootstrap routes reject bad input before any database query, so no database is needed.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGIN_MAX_ATTEMPTS = 30; // same as the login rateLimit in src/auth-routes.ts (30 per 15 minutes)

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

function baseEnv(extra) {
  return {
    PATH: process.env.PATH,
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    DATABASE_URL: 'postgresql://unused_user:unused_password@127.0.0.1:9/unused_db',
    LOG_LEVEL: 'silent',
    ...extra
  };
}

function spawnApi(env) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: backendRoot,
    env: baseEnv(env),
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { if (stderr.length < 20000) stderr += chunk.toString(); });
  return { child, getStderr: () => stderr };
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

async function startApi(env) {
  const port = await freePort();
  const { child, getStderr } = spawnApi({ PORT: String(port), ...env });
  await waitForPort(port, child);
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });
  return { port, stop, getStderr };
}

// Plain node:http, so no outbound proxy settings from the environment can intercept loopback requests.
function httpPost(port, urlPath, headers, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'POST', agent: false,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function postLogin(port, headers = {}) {
  return httpPost(port, '/api/v1/auth/login', headers, '{}');
}

async function sendLoginSeries(port, count, headersFor) {
  const statuses = [];
  for (let attempt = 1; attempt <= count; attempt += 1) {
    statuses.push(await postLogin(port, headersFor(attempt)));
  }
  return statuses;
}

function assertLimitedOnlyAtLastAttempt(statuses) {
  assert.equal(statuses.length, LOGIN_MAX_ATTEMPTS + 1);
  assert.ok(statuses.slice(0, LOGIN_MAX_ATTEMPTS).every((status) => status !== 429), `early attempts were limited: ${statuses.join(',')}`);
  assert.equal(statuses[LOGIN_MAX_ATTEMPTS], 429, `the attempt after the limit was not limited: ${statuses.join(',')}`);
}

test('direct requests without a forwarding header are keyed by the socket address (TRUST_PROXY_HOPS=0)', async () => {
  const api = await startApi({ TRUST_PROXY_HOPS: '0' });
  try {
    assertLimitedOnlyAtLastAttempt(await sendLoginSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, () => ({})));
    // Bootstrap is closed without BOOTSTRAP_SECRET: the route answers 404 before any other check.
    assert.equal(await httpPost(api.port, '/api/v1/setup/bootstrap', {}, '{}'), 404);
  } finally {
    await api.stop();
  }
});

test('with TRUST_PROXY_HOPS=0 a spoofed X-Forwarded-For is ignored entirely', async () => {
  const api = await startApi({ TRUST_PROXY_HOPS: '0' });
  try {
    const statuses = await sendLoginSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, (i) => ({ 'x-forwarded-for': `10.8.0.${i}` }));
    assertLimitedOnlyAtLastAttempt(statuses);
  } finally {
    await api.stop();
  }
});

test('with TRUST_PROXY_HOPS=1 a spoofed leading X-Forwarded-For entry cannot bypass the login limiter', async () => {
  const api = await startApi({ TRUST_PROXY_HOPS: '1' });
  try {
    // The client sends a fake leading address; the trusted load balancer appends the real client (198.51.100.44).
    const statuses = await sendLoginSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, (i) => ({ 'x-forwarded-for': `10.9.1.${i}, 198.51.100.44` }));
    assertLimitedOnlyAtLastAttempt(statuses);
    // Requests without any forwarding header still use the socket address as their key.
    assertLimitedOnlyAtLastAttempt(await sendLoginSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, () => ({})));
  } finally {
    await api.stop();
  }
});

test('with TRUST_PROXY_HOPS=1 different real clients (right-most entries) get separate login budgets', async () => {
  const api = await startApi({ TRUST_PROXY_HOPS: '1', BOOTSTRAP_SECRET: randomBytes(24).toString('hex') });
  try {
    const statuses = await sendLoginSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, (i) => ({ 'x-forwarded-for': `198.51.100.${100 + i}` }));
    assert.ok(statuses.every((status) => status !== 429), `distinct clients were limited together: ${statuses.join(',')}`);

    // Bootstrap with a secret configured but a wrong or missing secret is rejected before any database work.
    const bootstrap = (headers) => httpPost(api.port, '/api/v1/setup/bootstrap', { 'x-forwarded-for': '198.51.100.250', ...headers }, '{}');
    assert.equal(await bootstrap({}), 403);
    assert.equal(await bootstrap({ 'x-bootstrap-secret': 'wrong-secret-value-that-is-long-enough' }), 403);
  } finally {
    await api.stop();
  }
});

for (const invalid of ['true', '*', '1.5', '-1', '4', 'abc', '']) {
  test(`invalid TRUST_PROXY_HOPS value ${JSON.stringify(invalid)} stops startup`, async () => {
    const port = await freePort();
    const { child, getStderr } = spawnApi({ PORT: String(port), TRUST_PROXY_HOPS: invalid });
    const code = await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve('timeout'); }, 20000);
      child.once('exit', (exitCode) => { clearTimeout(timer); resolve(exitCode); });
    });
    assert.notEqual(code, 0);
    assert.notEqual(code, 'timeout');
    assert.match(getStderr(), /TRUST_PROXY_HOPS/);
  });
}
