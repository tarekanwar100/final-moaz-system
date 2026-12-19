import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Header contract: starts the real API (src/server.ts through tsx) with a closed database port and checks the
// Content-Security-Policy header served for the app shell. No database is needed for a static GET.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(backendRoot, '..');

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

async function startApi(extraEnv) {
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
      ...extraEnv
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { if (stderr.length < 20000) stderr += chunk.toString(); });
  const deadline = Date.now() + 20000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`API exited early: ${stderr.slice(0, 500)}`);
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

function get(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'GET', agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.headers));
    });
    req.on('error', reject);
    req.end();
  });
}

function parseCsp(value) {
  const map = new Map();
  for (const part of String(value).split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length) map.set(tokens[0], tokens.slice(1));
  }
  return map;
}

const EXPECTED = {
  'default-src': ["'self'"],
  'base-uri': ["'self'"],
  'object-src': ["'none'"],
  'frame-ancestors': ["'none'"],
  'form-action': ["'self'"],
  'script-src': ["'self'"],
  'script-src-attr': ["'none'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'"],
  'manifest-src': ["'self'"],
  'worker-src': ["'self'"]
};

function assertExactPolicy(csp) {
  for (const [name, sources] of Object.entries(EXPECTED)) {
    assert.deepEqual(csp.get(name), sources, `${name} must be exactly ${sources.join(' ')}`);
  }
  const scriptSrc = csp.get('script-src');
  for (const bad of ["'unsafe-inline'", "'unsafe-eval'", '*', 'data:', 'blob:', 'https:', 'http:']) {
    assert.ok(!scriptSrc.includes(bad), `script-src must not include ${bad}`);
  }
  assert.ok(!csp.has('upgrade-insecure-requests'), 'upgrade-insecure-requests is intentionally not set');
}

test('enforce mode (default) serves an exact enforcing CSP on the app shell', async () => {
  const api = await startApi({});
  try {
    const headers = await get(api.port, '/');
    assert.equal(headers['content-security-policy-report-only'], undefined, 'enforce mode must not be report-only');
    assert.ok(headers['content-security-policy'], 'Content-Security-Policy header must be present');
    assertExactPolicy(parseCsp(headers['content-security-policy']));
    assert.equal(headers['x-content-type-options'], 'nosniff', 'other Helmet headers are kept');
    assert.ok(headers['x-frame-options'] || headers['content-security-policy'].includes("frame-ancestors 'none'"));
  } finally {
    await api.stop();
  }
});

test('report-only mode uses the same policy under the report-only header', async () => {
  const api = await startApi({ CSP_MODE: 'report-only' });
  try {
    const headers = await get(api.port, '/');
    assert.equal(headers['content-security-policy'], undefined, 'report-only mode must not enforce');
    assert.ok(headers['content-security-policy-report-only'], 'report-only header must be present');
    assertExactPolicy(parseCsp(headers['content-security-policy-report-only']));
  } finally {
    await api.stop();
  }
});

test('CSP_MODE rejects values other than enforce or report-only (no way to switch CSP off)', async () => {
  for (const bad of ['off', 'false', 'disabled', '']) {
    const port = await freePort();
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
      cwd: backendRoot,
      env: { PATH: process.env.PATH, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port),
        DATABASE_URL: 'postgresql://unused_user:unused_password@127.0.0.1:9/unused_db', LOG_LEVEL: 'silent', CSP_MODE: bad },
      stdio: ['ignore', 'ignore', 'pipe']
    });
    const code = await new Promise((resolve) => child.on('exit', resolve));
    assert.notEqual(code, 0, `CSP_MODE=${JSON.stringify(bad)} must stop startup`);
  }
});

test('source keeps CSP enabled and frontend markup free of inline event-handler attributes', () => {
  const server = fs.readFileSync(path.join(backendRoot, 'src/server.ts'), 'utf8');
  assert.ok(!/contentSecurityPolicy:\s*false/.test(server), 'CSP must never be disabled');
  const index = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(index), 'index.html must not contain inline script blocks');
  assert.ok(!/<style[\s>]/i.test(index), 'index.html must not contain style blocks (style-src relies on the stylesheet files)');
  const jsDir = path.join(repoRoot, 'assets/js');
  const markupHandler = /\son[a-z]+\s*=\s*["'][^"']*["']/i;
  for (const file of fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(jsDir, file), 'utf8');
    const lines = text.split('\n').filter((line) => markupHandler.test(line));
    assert.deepEqual(lines, [], `${file} must not build inline on* event-handler attributes`);
  }
});
