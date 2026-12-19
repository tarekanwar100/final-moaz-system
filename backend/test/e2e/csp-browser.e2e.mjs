// CSP browser E2E: the app must work under the enforcing Content-Security-Policy, and unauthorized script must be blocked.
// Stage 1 (always): loads the login screen, checks the CSP header, checks the app scripts ran (no violation on legitimate
// files), then injects seven unauthorized script forms (inline script, external script, eval, new Function, javascript: link,
// inline onclick attribute, inline onerror attribute). Each must not execute, and each must produce a securitypolicyviolation.
// It also checks the print button mechanism (data-print-page) with window.print replaced by a counter.
// Stage 2 (only when E2E_USER and E2E_PASSWORD are exported): logs in and opens every nav view; no violation allowed.
// Runner: backend/test/e2e/run-csp-browser.sh. Needs a running API (E2E_APP_BASE, default http://127.0.0.1:4007) and
// Chromium (CHROME_PATH, default /usr/bin/chromium). Puppeteer is loaded from PUPPETEER_CORE_PATH.
// Never prints passwords, tokens or cookies.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import http from 'node:http';

const require = createRequire(import.meta.url);
const CORE = process.env.PUPPETEER_CORE_PATH || '/pnpm/global/5/.pnpm/puppeteer-core@25.19.0_yauzl@3.4.0/node_modules/puppeteer-core';
if (!existsSync(CORE) && !existsSync(CORE + '.js') && !existsSync(CORE + '/package.json')) throw new Error('puppeteer-core not found: set PUPPETEER_CORE_PATH');
const puppeteer = require(CORE);
const APP = process.env.E2E_APP_BASE || 'http://127.0.0.1:4007';
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium';
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASSWORD;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, ok, detail = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
}

// Separate loopback server acting as a foreign origin. CSP must block the request before it is sent.
let evilHits = 0;
const evil = http.createServer((req, res) => {
  evilHits++;
  res.writeHead(200, { 'content-type': 'application/javascript' });
  res.end('window.__p2 = 1;');
});
await new Promise((r) => evil.listen(0, '127.0.0.1', r));
const EVIL_URL = `http://127.0.0.1:${evil.address().port}/evil.js`;

// Recorded before any page script runs, so violations from the first load are kept.
const RECORDER = () => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    window.__csp.push({ directive: e.violatedDirective, blocked: e.blockedURI });
  });
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: 1366, height: 900 });
await page.evaluateOnNewDocument(RECORDER);
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err && err.message || err).slice(0, 200)));

const violations = () => page.evaluate(() => window.__csp || []);
const isScriptDirective = (d) => typeof d === 'string' && d.startsWith('script-src');

try {
  const response = await page.goto(APP + '/', { waitUntil: 'networkidle0' });
  const csp = response.headers()['content-security-policy'] || '';
  check('CSP header is enforced on the app shell', csp.includes("script-src 'self'") && !csp.includes('unsafe-eval') && !/script-src[^;]*unsafe-inline/.test(csp) && !!csp, csp ? 'enforce header present' : 'header missing');
  check('CSP header has no report-only header in enforce mode', !response.headers()['content-security-policy-report-only']);

  await page.waitForSelector('#cloud-login', { timeout: 15000 });
  check('legitimate app scripts run under CSP (login screen renders)', await page.evaluate(() => typeof App !== 'undefined'), 'App global present');
  const legitViolations = await violations();
  check('no CSP violation on legitimate page load', legitViolations.length === 0, `violations=${legitViolations.length}`);

  // Unauthorized script probes. Each flag must stay undefined and each probe must add a violation.
  const probes = [
    ['inline script element', 'window.__p1 = 1;', async () => page.evaluate(() => {
      const s = document.createElement('script'); s.textContent = 'window.__p1 = 1;'; document.head.appendChild(s);
    })],
    ['external script from another origin', null, async () => page.evaluate((u) => {
      const s = document.createElement('script'); s.src = u; document.head.appendChild(s);
    }, EVIL_URL)],
    // eval and new Function are probed inside an injected script element: a DevTools evaluate call is not subject to CSP,
    // so page.evaluate cannot show what page code would do. The element itself is blocked, so its eval code never runs.
    ['eval inside injected script', null, async () => page.evaluate(() => {
      const s = document.createElement('script'); s.textContent = "try { eval('window.__p3 = 1'); } catch (e) {}"; document.head.appendChild(s);
    })],
    ['new Function inside injected script', null, async () => page.evaluate(() => {
      const s = document.createElement('script'); s.textContent = "try { new Function('window.__p4 = 1')(); } catch (e) {}"; document.head.appendChild(s);
    })],
    ['javascript: link', null, async () => page.evaluate(() => {
      const a = document.createElement('a'); a.href = 'javascript:window.__p5 = 1'; a.id = 'csp-probe-js'; a.textContent = 'x';
      document.body.appendChild(a); a.click();
    })],
    ['injected onclick attribute', null, async () => page.evaluate(() => {
      const b = document.createElement('button'); b.id = 'csp-probe-onclick'; b.setAttribute('onclick', 'window.__p6 = 1'); document.body.appendChild(b); b.click();
    })],
    ['injected onerror attribute', null, async () => page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<img id="csp-probe-onerror" alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onerror="window.__p7 = 1">');
    })]
  ];
  const flags = ['__p1', null, '__p3', '__p4', '__p5', '__p6', '__p7'];
  for (let i = 0; i < probes.length; i++) {
    const [name, , run] = probes[i];
    const before = (await violations()).length;
    await run();
    await sleep(700);
    const after = await violations();
    const added = after.slice(before);
    const flag = flags[i];
    const executed = flag ? await page.evaluate((f) => window[f] !== undefined, flag) : false;
    const reportedScript = added.some((v) => isScriptDirective(v.directive));
    check(`blocked: ${name}`, !executed && reportedScript, `executed=${executed} reported=${reportedScript}`);
  }
  check('external script request never left the browser', evilHits === 0, `hits=${evilHits}`);
  await page.evaluate(() => {
    document.getElementById('csp-probe-onclick')?.remove();
    document.getElementById('csp-probe-js')?.remove();
    document.getElementById('csp-probe-onerror')?.remove();
  });

  // Print mechanism used by the offices and users views (delegated listener in app.js).
  const printCalls = await page.evaluate(() => {
    window.__printCalls = 0;
    window.print = () => { window.__printCalls++; };
    const b = document.createElement('button'); b.id = 'csp-print-probe'; b.setAttribute('data-print-page', ''); b.textContent = 'print';
    document.body.appendChild(b); b.click(); b.remove();
    return window.__printCalls;
  });
  check('print button (data-print-page) calls print once under CSP', printCalls === 1, `calls=${printCalls}`);
  check('no uncaught page errors during stage 1', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  if (USER && PASS) {
    await page.goto(APP + '/', { waitUntil: 'networkidle0' });
    await page.waitForSelector('#cloud-login, .cloud-nav', { timeout: 15000 });
    await page.$eval('#cloud-login [name="username"]', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, USER);
    await page.$eval('#cloud-login [name="password"]', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, PASS);
    await page.evaluate(() => document.getElementById('cloud-login').requestSubmit());
    await page.waitForSelector('.cloud-nav, #cloud-password', { timeout: 20000 }).catch(() => {});
    if (await page.$('#cloud-password')) {
      // First login of the throwaway admin: the app requires a new password before the session opens.
      const NEW = process.env.E2E_NEW_PASSWORD || '';
      if (NEW.length >= 12) {
        await page.$eval('#cloud-password [name="currentPassword"]', (el, v) => { el.value = v; }, PASS);
        await page.$eval('#cloud-password [name="newPassword"]', (el, v) => { el.value = v; }, NEW);
        await page.evaluate(() => document.getElementById('cloud-password').requestSubmit());
        await page.waitForSelector('.cloud-nav', { timeout: 20000 }).catch(() => {});
      }
    }
    const loggedIn = Boolean(await page.$('.cloud-nav'));
    check('stage 2: login succeeded', loggedIn, 'password change screen or refused login is a failure here');
    if (loggedIn) {
      const views = await page.evaluate(() => [...document.querySelectorAll('.cloud-nav [data-view]')].map((b) => b.dataset.view));
      for (const v of views) {
        const before = (await violations()).length;
        await page.evaluate((n) => document.querySelector(`.cloud-nav [data-view="${n}"]`).click(), v);
        await sleep(1200);
        const filled = await page.evaluate(() => (document.querySelector('#auth .cloud-nav')?.parentElement?.textContent || '').trim().length > 40);
        const added = (await violations()).length - before;
        check(`view opens under CSP: ${v}`, filled && added === 0, `filled=${filled} violations=${added}`);
      }
    }
  }
} catch (err) {
  const where = (page.url() || '').split('?')[0];
  check('CSP E2E run completed', false, `${String(err && err.message || err).slice(0, 200)} at ${where}`);
} finally {
  await browser.close();
  evil.close();
}

const failed = results.filter((r) => !r).length;
console.log(`SUMMARY checks=${results.length} passed=${results.length - failed} failed=${failed}`);
process.exit(failed ? 1 : 0);
