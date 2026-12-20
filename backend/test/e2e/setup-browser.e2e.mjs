// Central first-time setup, browser E2E (headless Chromium, enforcing CSP, real PostgreSQL).
// Starts its own API processes on a throwaway database (name must contain test or scratch); it resets the public
// schema each time. Scenarios:
//  S1 unmigrated database: the status check answers 503 and the screen shows the retry state, never the login form.
//  S2 migrated database with a secret: local demo mode makes no setup request; the setup form is shown before any
//     login; validation runs before any request; a wrong secret is refused by the real server; a double click sends
//     one request; success shows the finish screen; the secret never reaches storage or the page; login follows.
//  S3 same database state, responses mocked at the browser level: every server outcome maps to the right Arabic
//     message, retry or stop mode, and the form is cleared of secrets. Mocked requests do not reach the server, so
//     the per-process bootstrap rate limit is not used up.
//  S4 migrated database without BOOTSTRAP_SECRET: the real server answers not found and the screen stops.
// Runner: backend/test/e2e/run-setup-browser.sh. Needs TEST_DATABASE_URL and Chromium (CHROME_PATH).
// Puppeteer is loaded from PUPPETEER_CORE_PATH, then from the backend dependencies. Never prints secrets or passwords.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);

function loadPuppeteer() {
  const candidates = [process.env.PUPPETEER_CORE_PATH, 'puppeteer-core'].filter(Boolean);
  for (const candidate of candidates) {
    try { return require(candidate); } catch { /* try the next location */ }
  }
  throw new Error('puppeteer-core not found: install the backend dev dependencies or set PUPPETEER_CORE_PATH');
}
const puppeteer = loadPuppeteer();
const CHROME = process.env.CHROME_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : '/usr/bin/google-chrome');

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) {
  console.error('TEST_DATABASE_URL is required; DATABASE_URL is intentionally not accepted.');
  process.exit(2);
}
const databaseName = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, ''));
if (!/test|scratch/.test(databaseName)) {
  console.error('refusing: this E2E resets the public schema, so the database name must contain test or scratch');
  process.exit(2);
}

const SECRET = randomBytes(24).toString('hex');
const PASSWORD = 'correct-horse-battery';
const VALUES = {
  officeCode: 'HQ-E2E', officeName: 'Head Office E2E', officePhone: '+218 21 123 4567', commercialRegistration: 'CR-E2E-1',
  officeAddress: 'Tripoli, Al-Fatih Street 12', baseCurrencyCode: 'TND', initialVaultName: 'Main Cash', initialVaultOpeningBalance: '1250,500',
  adminName: 'E2E Owner', adminUsername: 'owner.e2e', adminPassword: PASSWORD, adminPasswordConfirm: PASSWORD
};

const results = [];
function check(name, ok, detail = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- servers and database -------------------------------------------------------------------------------------
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}
async function waitForPort(port, child) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('API process exited before listening');
    const open = await new Promise((resolve) => {
      const socket = net.connect({ host: '127.0.0.1', port }, () => { socket.end(); resolve(true); });
      socket.on('error', () => resolve(false));
    });
    if (open) return;
    await sleep(100);
  }
  throw new Error('API did not start listening in time');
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
    const child = spawn(process.execPath, args, { cwd: backendRoot, env: { PATH: process.env.PATH, NODE_ENV: 'development', DATABASE_SSL: 'false', ...env }, stdio: ['ignore', 'ignore', 'ignore'] });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code));
  });
}
// Resets the throwaway database; migrate=false leaves it empty (no tables) to test the schema-not-ready state.
async function resetDatabase({ migrate }) {
  const db = new pg.Client({ connectionString, application_name: 'maadh-setup-browser-e2e' });
  await db.connect();
  try {
    await db.query('DROP SCHEMA IF EXISTS public CASCADE');
    await db.query('CREATE SCHEMA public');
  } finally {
    await db.end();
  }
  if (!migrate) return;
  const code = await runNode(['--import', 'tsx', 'src/migrate.ts'], { DATABASE_URL: connectionString });
  if (code !== 0) throw new Error('migrations failed on the throwaway database');
}
async function startApi({ secret = SECRET } = {}) {
  const port = await freePort();
  // The global per-IP request limit is raised for this test process only, because every page load fetches many assets.
  // The per-route limits (including the bootstrap limit of 3 per hour) are unchanged.
  const env = { PATH: process.env.PATH, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port), LOG_LEVEL: 'silent', DATABASE_URL: connectionString, DATABASE_SSL: 'false', RATE_LIMIT_MAX_PER_MINUTE: '5000' };
  if (secret) env.BOOTSTRAP_SECRET = secret;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { cwd: backendRoot, env, stdio: ['ignore', 'ignore', 'ignore'] });
  await waitForPort(port, child);
  return { port, child, base: `http://127.0.0.1:${port}` };
}

// ---- browser ----------------------------------------------------------------------------------------------------
// Recorded before any page script runs: CSP violations, and whether the login form was ever drawn.
const RECORDER = () => {
  window.__csp = [];
  window.__loginSeen = false;
  document.addEventListener('securitypolicyviolation', (e) => { window.__csp.push({ directive: e.violatedDirective }); });
  new MutationObserver(() => { if (document.getElementById('cloud-login')) window.__loginSeen = true; }).observe(document, { childList: true, subtree: true });
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });

async function openPage(base, { path: urlPath = '/', mock = {}, viewport = { width: 1366, height: 900 } } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setBypassServiceWorker(true);
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument(RECORDER);
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err && err.message || err).slice(0, 200)));
  const api = [];
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    try {
      const url = new URL(req.url());
      if (url.pathname.startsWith('/api/')) {
        api.push({ method: req.method(), path: url.pathname, query: url.search.length > 0, secretHeader: Boolean(req.headers()['x-bootstrap-secret']) });
      }
      if (url.pathname === '/api/v1/setup/status' && mock.status) return await mock.status(req);
      if (url.pathname === '/api/v1/setup/bootstrap' && mock.bootstrap) return await mock.bootstrap(req);
      return await req.continue();
    } catch { /* the page may have closed */ }
  });
  await page.goto(base + urlPath, { waitUntil: 'domcontentloaded' });
  return { context, page, api, errors, mock };
}
const reply = (status, code) => (req) => req.respond({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message: 'mocked' } }) });
const dropRequest = (req) => req.abort('failed');

async function fillForm(page, overrides = {}) {
  const values = { ...VALUES, bootstrapSecret: SECRET, ...overrides };
  await page.evaluate((vals) => {
    const form = document.getElementById('cloud-setup');
    for (const [key, value] of Object.entries(vals)) { if (value !== undefined) form.elements[key].value = value; }
  }, values);
}
const errorText = (page) => page.$eval('#cloud-setup-error', (el) => el.textContent.trim());
const bootstrapCalls = (api) => api.filter((c) => c.method === 'POST' && c.path === '/api/v1/setup/bootstrap').length;
async function waitForErrorContaining(page, text) {
  await page.waitForFunction((t) => (document.getElementById('cloud-setup-error')?.textContent || '').includes(t), { timeout: 15000 }, text);
}
async function waitForHeading(page, text) {
  await page.waitForFunction((t) => (document.querySelector('h1')?.textContent || '').includes(t), { timeout: 20000 }, text);
}
const pageState = (page) => page.evaluate(() => ({
  loginSeen: window.__loginSeen,
  csp: (window.__csp || []).length,
  login: Boolean(document.getElementById('cloud-login')),
  setup: Boolean(document.getElementById('cloud-setup')),
  retry: Boolean(document.getElementById('cloud-status-retry'))
}));

let serverA; let serverB; let serverB2; let serverC; let serverD;
const started = [];
try {
  // S1: unmigrated database.
  await resetDatabase({ migrate: false });
  serverA = await startApi();
  started.push(serverA);
  {
    const { context, page, api, errors } = await openPage(serverA.base);
    await page.waitForSelector('#cloud-status-retry', { timeout: 20000 });
    const state = await pageState(page);
    const text = await page.$eval('#auth', (el) => el.textContent);
    check('S1 unmigrated database shows the retry state and never the login form', state.retry && !state.login && !state.setup && !state.loginSeen, `retry=${state.retry}`);
    check('S1 the migration message is shown in Arabic', text.includes('الترحيلات'));
    check('S1 no sign-in request is made before the status answer', !api.some((c) => c.path === '/api/v1/auth/me'), `calls=${api.length}`);
    check('S1 no CSP violation or page error', state.csp === 0 && errors.length === 0, `csp=${state.csp} errors=${errors.length}`);
    await context.close();
  }
  await stopChild(serverA.child);

  // S2: migrated database with a secret, real server.
  await resetDatabase({ migrate: true });
  serverB = await startApi();
  started.push(serverB);
  {
    const demo = await openPage(serverB.base, { path: '/?mode=local-demo' });
    await sleep(4000);
    const demoState = await pageState(demo.page);
    check('S2 local demo mode makes no setup status request and shows no setup form', !demo.api.some((c) => c.path === '/api/v1/setup/status') && !demoState.setup, `calls=${demo.api.length}`);
    await demo.context.close();
  }
  {
    const { context, page, api, errors } = await openPage(serverB.base);
    await page.waitForSelector('#cloud-setup', { timeout: 20000 });
    const first = api[0]?.path;
    check('S2 the status check is the first request and the setup form appears before any sign-in', first === '/api/v1/setup/status' && !api.some((c) => c.path === '/api/v1/auth/me'), `first=${first}`);

    await fillForm(page, { officeCode: 'x' });
    await page.click('#cloud-setup-submit');
    await waitForErrorContaining(page, 'رمز المكتب');
    check('S2 an invalid office code is caught in the browser with no server request', bootstrapCalls(api) === 0);

    await fillForm(page, { bootstrapSecret: 'short-secret' });
    await page.evaluate(() => { document.getElementById('cloud-setup').elements.officeCode.value = 'HQ-E2E'; });
    await page.click('#cloud-setup-submit');
    await waitForErrorContaining(page, 'رمز الإعداد يجب أن يكون 32');
    check('S2 a short bootstrap secret is caught in the browser', bootstrapCalls(api) === 0);

    await fillForm(page, { adminPasswordConfirm: 'different-password-here' });
    await page.click('#cloud-setup-submit');
    await waitForErrorContaining(page, 'تأكيد كلمة المرور غير مطابق');
    check('S2 a password mismatch is caught in the browser', bootstrapCalls(api) === 0);

    await fillForm(page, { bootstrapSecret: randomBytes(24).toString('hex') });
    await page.click('#cloud-setup-submit');
    await waitForErrorContaining(page, 'رمز الإعداد غير صحيح');
    const afterWrong = await page.evaluate(() => ({ secret: document.getElementById('cloud-setup').elements.bootstrapSecret.value, password: document.getElementById('cloud-setup').elements.adminPassword.value, disabled: document.getElementById('cloud-setup-submit').disabled }));
    check('S2 a wrong secret is refused by the real server, the form stays open and the secret is cleared', bootstrapCalls(api) === 1 && afterWrong.secret === '' && afterWrong.password === '' && !afterWrong.disabled);

    await fillForm(page);
    await page.evaluate(() => { const b = document.getElementById('cloud-setup-submit'); b.click(); b.click(); });
    await waitForHeading(page, 'تم إنشاء المكتب والمدير الأول');
    check('S2 a double click sends one successful setup request (two requests in total)', bootstrapCalls(api) === 2, `calls=${bootstrapCalls(api)}`);
    const bootstrapCall = api.filter((c) => c.path === '/api/v1/setup/bootstrap');
    check('S2 the secret travels in the header only, never in the address', bootstrapCall.every((c) => c.secretHeader && !c.query));

    const leaks = await page.evaluate((secret) => {
      const stores = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
      return { storage: stores.includes(secret), dom: document.documentElement.outerHTML.includes(secret), cookie: document.cookie.includes(secret) };
    }, SECRET);
    check('S2 the secret is not in storage, cookies or the page after setup', !leaks.storage && !leaks.dom && !leaks.cookie);
    const done = await pageState(page);
    check('S2 the finish screen shows the removal reminder and no CSP violation or page error', (await page.$eval('#auth', (el) => el.textContent)).includes('BOOTSTRAP_SECRET') && done.csp === 0 && errors.length === 0, `csp=${done.csp} errors=${errors.length}`);

    await page.click('#cloud-setup-done');
    await page.waitForSelector('#cloud-login', { timeout: 15000 });
    const afterDone = await pageState(page);
    check('S2 after the finish screen the normal sign-in form is shown', !afterDone.setup && afterDone.login);
    await context.close();
  }
  {
    // After setup, a restarted server process on the same database shows sign-in and never the setup form.
    // A new process is used on purpose: the per-IP request limit of the first process is already used up by this run.
    await stopChild(serverB.child);
    serverB2 = await startApi();
    started.push(serverB2);
    const { context, page, api } = await openPage(serverB2.base);
    await page.waitForSelector('#cloud-login', { timeout: 20000 });
    const state = await pageState(page);
    const statusCall = api.find((c) => c.path === '/api/v1/setup/status');
    check('S2 after setup a restarted server shows sign-in and never the setup form', !state.setup && state.login && !state.retry && Boolean(statusCall), `setup=${state.setup} login=${state.login} status=${Boolean(statusCall)}`);
    await context.close();
  }

  // S3: mocked responses on a fresh unset database (the real server is still asked for status and is not set up).
  await stopChild(serverB2.child);
  await resetDatabase({ migrate: true });
  serverC = await startApi();
  started.push(serverC);
  const mapped = [
    ['503 SETUP_UNAVAILABLE keeps the form open', reply(503, 'SETUP_UNAVAILABLE'), 'retry', 'قاعدة البيانات غير متاحة'],
    ['409 BOOTSTRAP_ALREADY_USED stops the form', reply(409, 'BOOTSTRAP_ALREADY_USED'), 'stop', 'تم إعداد النظام بالفعل'],
    ['409 SETUP_INCONSISTENT stops the form', reply(409, 'SETUP_INCONSISTENT'), 'stop', 'بيانات إعداد جزئية'],
    ['409 BOOTSTRAP_FAILED keeps the form open', reply(409, 'BOOTSTRAP_FAILED'), 'retry', 'تعذر إتمام الإعداد'],
    ['422 CURRENCY_UNAVAILABLE keeps the form open', reply(422, 'CURRENCY_UNAVAILABLE'), 'retry', 'العملة الأساسية المختارة غير متاحة'],
    ['429 stops the form', reply(429, 'TOO_MANY'), 'stop', 'تجاوز عدد محاولات الإعداد'],
    ['404 stops the form', reply(404, 'NOT_FOUND'), 'stop', 'الإعداد الأولي معطل'],
    ['403 ORIGIN_REJECTED stops the form', reply(403, 'ORIGIN_REJECTED'), 'stop', 'هذا العنوان غير مسموح'],
    ['a dropped connection keeps the form open', dropRequest, 'retry', 'تعذر الوصول إلى السيرفر'],
    ['an unexpected 500 keeps the form open', reply(500, 'INTERNAL'), 'retry', 'لم يكتمل الإعداد لسبب غير متوقع']
  ];
  for (const [name, handler, mode, expected] of mapped) {
    const mock = { bootstrap: handler };
    const { context, page } = await openPage(serverC.base, { mock });
    await page.waitForSelector('#cloud-setup', { timeout: 20000 });
    await fillForm(page);
    await page.click('#cloud-setup-submit');
    await waitForErrorContaining(page, expected);
    const state = await page.evaluate(() => ({ disabled: document.getElementById('cloud-setup-submit')?.disabled, stopShown: !document.getElementById('cloud-setup-stop')?.hidden, secret: document.getElementById('cloud-setup')?.elements.bootstrapSecret.value, password: document.getElementById('cloud-setup')?.elements.adminPassword.value }));
    const ok = mode === 'stop' ? state.disabled && state.stopShown : !state.disabled && !state.stopShown;
    check(`S3 ${name}`, ok && state.secret === '' && state.password === '', `mode=${mode}`);
    await context.close();
  }
  {
    // Status mocked as unavailable: retry state, no login or setup form; after the server answers, retry works.
    const mock = { status: reply(503, 'SETUP_STATUS_UNAVAILABLE') };
    const { context, page } = await openPage(serverC.base, { mock });
    await page.waitForSelector('#cloud-status-retry', { timeout: 20000 });
    const state = await pageState(page);
    check('S3 a status failure shows the retry state, never the login or setup form', !state.login && !state.setup && !state.loginSeen);
    mock.status = null;
    await page.click('#cloud-status-retry');
    await page.waitForSelector('#cloud-setup', { timeout: 20000 });
    check('S3 the retry button shows the setup form once the status answers', true);
    await context.close();
  }
  await stopChild(serverC.child);

  // S4: migrated database, no BOOTSTRAP_SECRET configured on the server.
  await resetDatabase({ migrate: true });
  serverD = await startApi({ secret: null });
  started.push(serverD);
  {
    const { context, page, api } = await openPage(serverD.base);
    await page.waitForSelector('#cloud-setup', { timeout: 20000 });
    await fillForm(page);
    await page.click('#cloud-setup-submit');
    await waitForErrorContaining(page, 'الإعداد الأولي معطل');
    const disabled = await page.$eval('#cloud-setup-submit', (el) => el.disabled);
    check('S4 without a configured secret the real server refuses and the form stops', disabled && bootstrapCalls(api) === 1);
    await context.close();
  }
} catch (error) {
  console.error('setup browser e2e crashed:', error && error.message ? error.message : error);
  results.push(false);
} finally {
  await browser.close().catch(() => {});
  for (const server of started) await stopChild(server.child);
}

const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} setup browser checks passed.`);
process.exit(passed === results.length && results.length > 0 ? 0 : 1);
