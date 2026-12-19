import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Global limiter check (RATE_LIMIT_MAX_PER_MINUTE) behind one trusted proxy hop. The real API is started through tsx
// with a closed database port. /healthz is not a login route, so only the global budget applies to it.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GLOBAL_MAX = 30; // minimum allowed by config.ts RATE_LIMIT_MAX_PER_MINUTE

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

async function startApi(env) {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: backendRoot,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(port),
      DATABASE_URL: 'postgresql://unused_user:unused_password@127.0.0.1:9/unused_db',
      LOG_LEVEL: 'silent',
      ...env
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { if (stderr.length < 20000) stderr += chunk.toString(); });
  const deadline = Date.now() + 20000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`API exited early: ${stderr.slice(0, 300)}`);
    const up = await new Promise((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port }, () => { s.end(); resolve(true); });
      s.on('error', () => resolve(false));
    });
    if (up) break;
    if (Date.now() > deadline) throw new Error('API did not start listening in time');
    await new Promise((r) => setTimeout(r, 100));
  }
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });
  return { port, stop };
}

// Plain node:http with agent false, so no outbound proxy settings from the environment can intercept loopback requests.
function get(port, forwardedFor) {
  return new Promise((resolve, reject) => {
    const headers = forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor };
    const req = http.request({ host: '127.0.0.1', port, path: '/healthz', method: 'GET', agent: false, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

test('global limiter with TRUST_PROXY_HOPS=1 cannot be reset by rotating a spoofed leading X-Forwarded-For entry', async () => {
  const api = await startApi({ TRUST_PROXY_HOPS: '1', RATE_LIMIT_MAX_PER_MINUTE: String(GLOBAL_MAX) });
  try {
    const REAL_CLIENT = '198.51.100.77';
    const statuses = [];
    for (let i = 0; i < GLOBAL_MAX; i++) {
      statuses.push(await get(api.port, `10.66.${i}.1, ${REAL_CLIENT}`));
    }
    assert.ok(statuses.every((s) => s === 200), `first ${GLOBAL_MAX} requests from one real client must pass: ${statuses.join(',')}`);
    const spoofedReset = await get(api.port, `10.77.0.9, ${REAL_CLIENT}`);
    assert.equal(spoofedReset, 429, 'a new spoofed leading entry must not reset the budget of the real client');
  } finally {
    await api.stop();
  }
});

test('global limiter gives a different real client (right-most entry) its own budget with TRUST_PROXY_HOPS=1', async () => {
  const api = await startApi({ TRUST_PROXY_HOPS: '1', RATE_LIMIT_MAX_PER_MINUTE: String(GLOBAL_MAX) });
  try {
    for (let i = 0; i < GLOBAL_MAX; i++) await get(api.port, '198.51.100.10');
    assert.equal(await get(api.port, '198.51.100.10'), 429, 'the exhausted client is limited');
    assert.equal(await get(api.port, '198.51.100.11'), 200, 'another real client is not limited by it');
  } finally {
    await api.stop();
  }
});
