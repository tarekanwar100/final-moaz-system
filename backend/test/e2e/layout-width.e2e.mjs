// Phase 3d layout-width E2E: the app shell must never be wider than the viewport.
// Checks, at 390, 1366 and 1440 CSS px: documentElement scrollWidth <= clientWidth, no visible element
// (outside its own scroll container) extends past the right or left edge, and the screen title is inside the viewport.
// Stage 1 checks the logged-out login screen (no API login needed).
// Stage 2 runs only when E2E_USER and E2E_PASSWORD are set: one login, then home, vaults and exchanges views at each width.
// Runner note: run through backend/test/e2e/run-layout-width.sh. Needs a running API (E2E_APP_BASE, default http://127.0.0.1:3937)
// and a Chromium binary (CHROME_PATH, default /usr/bin/chromium). Puppeteer is loaded from PUPPETEER_CORE_PATH.
// Never prints passwords, tokens or cookies.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const CORE = process.env.PUPPETEER_CORE_PATH || '/pnpm/global/5/.pnpm/puppeteer-core@25.19.0_yauzl@3.4.0/node_modules/puppeteer-core';
if (!existsSync(CORE) && !existsSync(CORE + '.js') && !existsSync(CORE + '/package.json')) throw new Error('puppeteer-core not found: set PUPPETEER_CORE_PATH');
const puppeteer = require(CORE);
const APP = process.env.E2E_APP_BASE || 'http://127.0.0.1:3937';
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium';
const WIDTHS = [390, 1366, 1440];
const VIEWS = ['home', 'vaults', 'exchanges'];
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASSWORD;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The API limits each address to 120 requests per minute (static files included), so the session stage paces its page loads.
const PACE_MS = Number(process.env.E2E_PACE_MS || 65000);

const results = [];
function check(name, ok, detail = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
}

const MEASURE = () => {
  const vw = window.innerWidth;
  let maxRight = 0, minLeft = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('[hidden]')) continue;
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
    if (el.closest('.cloud-table-wrap')) continue; // only designed table scroll areas are exempt
    if (r.right > maxRight) maxRight = r.right;
    if (r.left < minLeft) minLeft = r.left;
  }
  const h = document.querySelector('h1, h2');
  const hr = h ? h.getBoundingClientRect() : null;
  const de = document.documentElement;
  return { vw, sw: de.scrollWidth, maxRight: Math.round(maxRight), minLeft: Math.round(minLeft), titleInside: hr ? hr.left >= -1 && hr.right <= vw + 1 : null, navCount: document.querySelectorAll('.cloud-nav [data-view]').length };
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
const widthOk = (m) => m.sw <= m.vw + 1 && m.maxRight <= m.vw + 1 && m.minLeft >= -1;
try {
  for (const w of WIDTHS) {
    await page.setViewport({ width: w, height: w < 600 ? 844 : 900 });
    await page.goto(APP + '/', { waitUntil: 'networkidle0' });
    await page.waitForSelector('#cloud-login', { timeout: 15000 });
    const m = await page.evaluate(MEASURE);
    check(`login screen fits ${w}px`, widthOk(m) && m.titleInside !== false, `sw=${m.sw} maxRight=${m.maxRight} minLeft=${m.minLeft}`);
  }
  if (USER && PASS) {
    let first = true;
    await sleep(PACE_MS);
    for (const w of WIDTHS) {
      if (!first) await sleep(PACE_MS);
      await page.setViewport({ width: w, height: w < 600 ? 844 : 900 });
      await page.goto(APP + '/', { waitUntil: 'networkidle0' });
      if (first) {
        first = false;
        await page.waitForSelector('#cloud-login', { timeout: 15000 });
        await page.$eval('#cloud-login [name="username"]', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, USER);
        await page.$eval('#cloud-login [name="password"]', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, PASS);
        await page.evaluate(() => document.getElementById('cloud-login').requestSubmit());
        await page.waitForSelector('.cloud-nav', { timeout: 15000 }).catch(() => {});
        check('login succeeded', Boolean(await page.$('.cloud-nav')), 'password change screen or refused login is a failure here');
      }
      if (!(await page.$('.cloud-nav'))) { check(`session at ${w}px`, false); continue; }
      for (const v of VIEWS) {
        const has = await page.evaluate((n) => !!document.querySelector(`.cloud-nav [data-view="${n}"]`), v);
        if (!has) { check(`${v} view exists at ${w}px`, false, 'nav button missing for this role'); continue; }
        if (v !== 'home') { await page.evaluate((n) => document.querySelector(`.cloud-nav [data-view="${n}"]`)?.click(), v); await sleep(1200); }
        const m = await page.evaluate(MEASURE);
        check(`${v} fits ${w}px`, widthOk(m) && m.titleInside !== false, `sw=${m.sw} maxRight=${m.maxRight} minLeft=${m.minLeft}`);
      }
      await sleep(2000);
    }
  } else {
    console.log('SKIP session views: set E2E_USER and E2E_PASSWORD to include them');
  }
} finally {
  await ctx.close();
  await browser.close();
}
const failed = results.filter((x) => !x).length;
console.log(`layout-width: ${results.length - failed} passed, ${failed} failed`);
if (results.length === 0 || failed > 0) process.exit(1);
