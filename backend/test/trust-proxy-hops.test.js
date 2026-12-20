import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trustProxyWarning } from '../src/trust-proxy-warning.js';

// Hop-count coverage for TRUST_PROXY_HOPS = 0, 1, 2 and 3.
// The runtime tests start the real API entry point (src/server.ts through tsx) with a closed database port.
// Login rejects an empty body before any database query, so no database is needed.
// The "simulated proxy" is written into the test: a real reverse proxy would append the client address
// to X-Forwarded-For, so the test sends the client's own (spoofable) entry followed by that appended address.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGIN_MAX_ATTEMPTS = 30; // same as the login rateLimit in src/auth-routes.ts (30 per 15 minutes)
const REAL_CLIENT = '198.51.100.44'; // address a single real proxy would append

test('trustProxyWarning returns no warning for hop counts 0 and 1', () => {
  assert.equal(trustProxyWarning(0), null);
  assert.equal(trustProxyWarning(1), null);
});

test('trustProxyWarning returns an English spoofing warning for hop counts 2 and 3', () => {
  for (const hops of [2, 3]) {
    const message = trustProxyWarning(hops);
    assert.equal(typeof message, 'string');
    assert.match(message, new RegExp(`TRUST_PROXY_HOPS=${hops}`));
    assert.match(message, /spoof X-Forwarded-For/);
    assert.match(message, /TRUST_PROXY_HOPS=1/);
  }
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

function spawnApi(env) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: backendRoot,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      DATABASE_URL: 'postgresql://unused_user:unused_password@127.0.0.1:9/unused_db',
      LOG_LEVEL: 'silent',
      ...env
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  const collect = (chunk) => { if (output.length < 200000) output += chunk.toString(); };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  return { child, getOutput: () => output };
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
  const { child, getOutput } = spawnApi({ PORT: String(port), ...env });
  await waitForPort(port, child);
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });
  return { port, stop, getOutput };
}

// Plain node:http, so no outbound proxy settings from the environment can intercept loopback requests.
function postLogin(port, headers) {
  const body = '{}';
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/v1/auth/login', method: 'POST', agent: false,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function sendSeries(port, count, headersFor) {
  const statuses = [];
  for (let attempt = 1; attempt <= count; attempt += 1) {
    statuses.push(await postLogin(port, headersFor(attempt)));
  }
  return statuses;
}

const ROTATING_SPOOF = (i) => ({ 'x-forwarded-for': `10.7.0.${i}, ${REAL_CLIENT}` });
const FIXED_CLIENT = () => ({ 'x-forwarded-for': `10.7.0.1, ${REAL_CLIENT}` });

test('TRUST_PROXY_HOPS=0 ignores X-Forwarded-For entirely: rotating spoofed entries still share the socket bucket', async () => {
  const api = await startApi({ TRUST_PROXY_HOPS: '0' });
  try {
    const statuses = await sendSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, ROTATING_SPOOF);
    assert.ok(statuses.slice(0, LOGIN_MAX_ATTEMPTS).every((s) => s !== 429), `early attempts limited: ${statuses.join(',')}`);
    assert.equal(statuses[LOGIN_MAX_ATTEMPTS], 429, `attempt after the limit not limited: ${statuses.join(',')}`);
    assert.doesNotMatch(api.getOutput(), /TRUST_PROXY_HOPS=\d trusts more proxy hops/);
  } finally {
    await api.stop();
  }
});

test('TRUST_PROXY_HOPS=1 (one real proxy): a rotating spoofed leading entry cannot pick its own bucket', async () => {
  const api = await startApi({ TRUST_PROXY_HOPS: '1' });
  try {
    const statuses = await sendSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, ROTATING_SPOOF);
    assert.ok(statuses.slice(0, LOGIN_MAX_ATTEMPTS).every((s) => s !== 429), `early attempts limited: ${statuses.join(',')}`);
    assert.equal(statuses[LOGIN_MAX_ATTEMPTS], 429, `spoofed entries bypassed the limiter: ${statuses.join(',')}`);
    assert.doesNotMatch(api.getOutput(), /trusts more proxy hops/);
  } finally {
    await api.stop();
  }
});

for (const hops of ['2', '3']) {
  test(`TRUST_PROXY_HOPS=${hops} (one real proxy, DEMONSTRATED RISK): rotating spoofed entries pick their own buckets`, async () => {
    const api = await startApi({ TRUST_PROXY_HOPS: hops });
    try {
      // Documented risk, not a desired outcome: with one real proxy, the spoofed entry 10.7.0.i is treated as
      // trusted, so every attempt lands in a new bucket and the 31st attempt is not limited.
      const rotating = await sendSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, ROTATING_SPOOF);
      assert.ok(rotating.every((s) => s !== 429), `rotating spoofed entries were limited (risk not shown): ${rotating.join(',')}`);

      // The same client address repeated is still limited, which shows the bucket key is the spoofed entry.
      const fixed = await sendSeries(api.port, LOGIN_MAX_ATTEMPTS + 1, FIXED_CLIENT);
      assert.equal(fixed[LOGIN_MAX_ATTEMPTS], 429, `fixed client was not limited: ${fixed.join(',')}`);
    } finally {
      await api.stop();
    }
  });

  test(`TRUST_PROXY_HOPS=${hops} logs a startup warning that names the value and the risk`, async () => {
    const api = await startApi({ TRUST_PROXY_HOPS: hops, LOG_LEVEL: 'warn' });
    try {
      const output = api.getOutput();
      assert.match(output, new RegExp(`TRUST_PROXY_HOPS=${hops} trusts more proxy hops`));
      assert.match(output, /spoof X-Forwarded-For/);
    } finally {
      await api.stop();
    }
  });
}

for (const hops of ['0', '1']) {
  test(`TRUST_PROXY_HOPS=${hops} does not log the proxy hop warning at startup`, async () => {
    const api = await startApi({ TRUST_PROXY_HOPS: hops, LOG_LEVEL: 'warn' });
    try {
      assert.doesNotMatch(api.getOutput(), /trusts more proxy hops/);
    } finally {
      await api.stop();
    }
  });
}
