import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const js = await readFile(new URL('../../assets/js/cloud-app.js', import.meta.url), 'utf8');
const sw = await readFile(new URL('../../sw.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../../assets/css/cloud-app.css', import.meta.url), 'utf8');

// Slices of the file so each rule is checked where it lives.
const routeStart = js.indexOf('async function route()');
const routeEnd = js.indexOf('function setupUnavailable(error)', routeStart);
const bootStart = js.indexOf('async function boot()');
const setupStart = js.indexOf('const SETUP_CURRENCIES');
const setupEnd = js.indexOf('async function boot()', setupStart);
assert.ok(routeStart > 0 && routeEnd > routeStart, 'route() is present');
assert.ok(setupStart > 0 && setupEnd > setupStart, 'setup section is present');
const routeBody = js.slice(routeStart, routeEnd);
const setupBody = js.slice(setupStart, setupEnd);

test('boot routes through the setup status check before any sign-in or session request', () => {
  assert.ok(bootStart > 0, 'boot() is present');
  assert.match(js.slice(bootStart, bootStart + 800), /route\(\)/);
  const statusAt = routeBody.indexOf('fetchSetupStatus()');
  const sessionAt = routeBody.indexOf('loadSession()');
  assert.ok(statusAt >= 0, 'route() asks for the setup status');
  assert.ok(sessionAt > statusAt, 'the session is loaded only after the status answer');
  assert.match(routeBody, /if \(setupRequired\) \{ setupScreen\(\); return; \}/);
  assert.match(routeBody, /catch \(error\) \{ setupUnavailable\(error\); return; \}/);
});

test('a status failure never falls through to the sign-in or setup form', () => {
  assert.match(routeBody, /catch \(error\) \{ if \(error\.status === 401\) login\(\); else setupUnavailable\(error\); \}/);
  assert.match(js, /id="cloud-status-retry"/);
  assert.match(js, /function setupUnavailable\(error\)/);
});

test('the setup status request sends no credentials in the address and is not cached', () => {
  assert.match(js, /fetch\('\/api\/v1\/setup\/status', \{ credentials: 'same-origin', cache: 'no-store'/);
});

test('the bootstrap secret travels only in the x-bootstrap-secret header', () => {
  assert.match(setupBody, /headers: \{ 'Content-Type': 'application\/json', 'x-bootstrap-secret': secret \}/);
  const addresses = [...setupBody.matchAll(/fetch\('([^']*)'/g)].map((m) => m[1]);
  assert.ok(addresses.length >= 2, 'setup fetches are present');
  for (const address of addresses) assert.doesNotMatch(address, /secret/i, `no secret in the request address: ${address}`);
  const payloadStart = setupBody.indexOf('await postBootstrap(secret, {');
  const payloadEnd = setupBody.indexOf('});', payloadStart);
  const payload = setupBody.slice(payloadStart, payloadEnd);
  assert.doesNotMatch(payload, /bootstrapSecret/, 'the secret is not in the JSON body');
});

test('the secret and password fields are cleared before the request goes out', () => {
  assert.match(setupBody, /const secret = form\.elements\.bootstrapSecret\.value;/);
  assert.match(setupBody, /clearSetupSecrets\(form\);\s*\n\s*inFlight = true;/);
  assert.match(setupBody, /SETUP_SECRET_FIELDS = \['bootstrapSecret', 'adminPassword', 'adminPasswordConfirm'\]/);
  assert.match(setupBody, /function clearSetupSecrets\(form\) \{\s*\n\s*SETUP_SECRET_FIELDS\.forEach\(\(name\) => \{ form\.elements\[name\]\.value = ''; \}\);/);
});

test('the secret and the password are never written to storage, cookies or the address', () => {
  assert.doesNotMatch(js, /(localStorage|sessionStorage)\.setItem\([^)]*(secret|password|Secret|Password)/);
  assert.doesNotMatch(js, /document\.cookie\s*=[^;\n]*(secret|password|Secret|Password)/);
  assert.doesNotMatch(js, /history\.(push|replace)State\([^)]*(secret|Secret)/);
  assert.doesNotMatch(js, /location\.(href|search|hash)\s*=[^;\n]*(secret|Secret)/);
  assert.doesNotMatch(js, /\?[^'"`\n]*bootstrapSecret=/);
});

test('the setup form has no inline event handler attributes', () => {
  assert.doesNotMatch(js, /\son[a-z]+\s*=\s*["'\\]/i, 'no onclick="..." style attributes in markup');
  assert.doesNotMatch(setupBody, /\son[a-z]+\s*=/i);
  assert.match(setupBody, /addEventListener\('submit'/);
});

test('double submission is blocked while the request is in flight', () => {
  assert.match(setupBody, /if \(inFlight \|\| stopped\) return;/);
  assert.match(setupBody, /submit\.disabled = true;/);
  assert.match(setupBody, /inFlight = false;/);
});

test('the success screen reminds the operator to remove the bootstrap secret', () => {
  assert.match(js, /BOOTSTRAP_SECRET/);
  assert.match(js, /id="cloud-setup-done"/);
});

test('the service worker cache is versioned and caches the setup assets', () => {
  assert.match(sw, /const CACHE = 'maadh-central-v\d+-r\d+';/);
  assert.match(sw, /'\.\/assets\/js\/cloud-app\.js'/);
  assert.match(sw, /'\.\/assets\/css\/cloud-app\.css'/);
});

test('the setup stylesheet defines the classes used by the setup form', () => {
  for (const cls of ['cloud-setup-form', 'cloud-setup-grid', 'cloud-span-2', 'cloud-actions', 'cloud-state-msg']) {
    assert.match(css, new RegExp('\\.' + cls + '\\b'), `.${cls} is defined`);
  }
});
