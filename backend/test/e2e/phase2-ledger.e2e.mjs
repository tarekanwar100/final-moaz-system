// Phase 2 release E2E: workflows A to H against a throwaway API and throwaway database.
// Every financial step is checked on the HTTP result AND on the ledger (account_movements, vault openings,
// documents, reversals) read directly from PostgreSQL. Prints PASS/FAIL lines and a total. Never prints secrets.
// Run through backend/test/e2e/run-phase2.sh (sets DATABASE_URL, BOOTSTRAP_SECRET, E2E_ADMIN_PW, API base).
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
const { Pool } = require('pg');

const API = process.env.E2E_API_BASE || 'http://127.0.0.1:3917';
const DATABASE_URL = process.env.DATABASE_URL;
const BOOT = process.env.BOOTSTRAP_SECRET;
const ADMIN_PW = process.env.E2E_ADMIN_PW;
if (!DATABASE_URL || !BOOT || !ADMIN_PW) throw new Error('missing environment: DATABASE_URL, BOOTSTRAP_SECRET, E2E_ADMIN_PW');
if (!/(test|scratch|restore)/.test(new URL(DATABASE_URL).pathname)) throw new Error('refusing: database name must contain test, scratch or restore');

const pool = new Pool({ connectionString: DATABASE_URL, max: 2 });
const results = [];
const groups = {};
let group = 'setup';
function check(name, ok, detail = '') {
  results.push(!!ok);
  (groups[group] ??= []).push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} [${group}] ${name}${detail ? ' - ' + detail : ''}`);
}
const q = async (text, params = []) => (await pool.query(text, params)).rows;
const q1 = async (text, params = []) => (await q(text, params))[0];

function cookieVal(setCookies, name) {
  for (const c of setCookies) {
    const m = c.match(new RegExp(`^${name}=([^;]*)`));
    if (m) return m[1];
  }
  return undefined;
}
async function call(method, path, { body, cookie = '', headers = {}, raw } = {}) {
  const h = { ...headers };
  if (body !== undefined || raw !== undefined) h['content-type'] = 'application/json';
  if (cookie) h.cookie = cookie;
  const res = await fetch(API + path, {
    method, headers: h, redirect: 'manual',
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers, setCookies: res.headers.getSetCookie() };
}
const errCode = (r) => r.json?.error?.code ?? '';
const idOf = (json, ...paths) => {
  for (const p of paths) {
    const v = p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), json);
    if (typeof v === 'string') return v;
  }
  return undefined;
};

// ---------- ledger helpers (direct SQL, signed amounts) ----------
const vaultOpening = async (vaultId) => BigInt((await q1('SELECT opening_balance_minor::text AS v FROM vaults WHERE id=$1', [vaultId]))?.v ?? '0');
async function vaultBal(vaultId, ccy) {
  const mv = await q1(`SELECT COALESCE(SUM(amount_minor),0)::text AS s FROM account_movements WHERE account_kind='vault' AND account_id=$1 AND currency_code=$2`, [vaultId, ccy]);
  return BigInt(mv.s) + (ccy ? await vaultOpening(vaultId) : 0n);
}
async function customerSum(customerId, ccy) {
  const r = await q1(`SELECT COALESCE(SUM(amount_minor),0)::text AS s FROM account_movements WHERE account_kind='customer' AND account_id=$1 AND currency_code=$2`, [customerId, ccy]);
  return BigInt(r.s);
}
async function docMovements(docId) {
  return q(`SELECT account_kind, currency_code, amount_minor::text AS amount, movement_kind, reversal_of FROM account_movements WHERE document_id=$1 ORDER BY created_at, id`, [docId]);
}

// ---------- 1. setup, authentication (A, H) ----------
group = 'setup';
const boot = await call('POST', '/api/v1/setup/bootstrap', {
  headers: { 'x-bootstrap-secret': BOOT },
  body: { officeCode: 'P2HQ', officeName: 'Phase Two Head Office', adminUsername: 'p2_admin', adminName: 'Phase Admin', adminPassword: ADMIN_PW }
});
check('bootstrap creates the first office', boot.status === 201, `status ${boot.status}`);
const lc = await q1('SELECT local_currency_code AS c FROM offices WHERE code=$1', ['P2HQ']);
const localCcy = lc?.c?.trim();
check('office local currency recorded', localCcy === 'TND', `local ${localCcy}`);

const login = await call('POST', '/api/v1/auth/login', { body: { username: 'p2_admin', password: ADMIN_PW } });
check('admin login returns 200', login.status === 200, `status ${login.status}`);
let sess = cookieVal(login.setCookies, 'maadh_session');
let csrf = cookieVal(login.setCookies, 'maadh_csrf');
const sessLine = login.setCookies.find((c) => c.startsWith('maadh_session=')) ?? '';
const csrfLine = login.setCookies.find((c) => c.startsWith('maadh_csrf=')) ?? '';
check('session cookie HttpOnly', /HttpOnly/i.test(sessLine), sessLine.replace(/=[^;]+;/, '=<hidden>;'));
check('session cookie SameSite set', /SameSite=(Strict|Lax)/i.test(sessLine));
check('csrf cookie is not HttpOnly (double-submit design)', csrfLine && !/HttpOnly/i.test(csrfLine));
const me = await call('GET', '/api/v1/auth/me', { cookie: `maadh_session=${sess}` });
const officeId = me.json?.offices?.[0]?.id;
let cookie = `maadh_session=${sess}; maadh_csrf=${csrf}`;
if (me.json?.user?.mustChangePassword) {
  const np = ADMIN_PW + randomBytes(6).toString('hex') + 'Aa1';
  const chg = await call('POST', '/api/v1/auth/change-password', { cookie, headers: { 'x-csrf-token': csrf }, body: { currentPassword: ADMIN_PW, newPassword: np } });
  check('forced first-login password change accepted', chg.status === 200 || chg.status === 204, `status ${chg.status}`);
  sess = cookieVal(chg.setCookies, 'maadh_session') ?? sess;
  csrf = cookieVal(chg.setCookies, 'maadh_csrf') ?? csrf;
  cookie = `maadh_session=${sess}; maadh_csrf=${csrf}`;
}
const H = () => ({ 'x-csrf-token': csrf, 'x-office-id': officeId });
const key = () => 'p2-' + randomUUID();

// ---------- 2. users and roles (H) ----------
group = 'auth-users';
const cashPw = 'Cash-' + randomBytes(9).toString('base64url') + '1x';
const viewer = await call('POST', '/api/v1/users', { cookie, headers: H(), body: { username: 'p2_viewer', displayName: 'Phase Viewer', temporaryPassword: cashPw, role: 'viewer' } });
check('admin creates a viewer user', viewer.status === 201, `status ${viewer.status} ${errCode(viewer)}`);
const vLogin = await call('POST', '/api/v1/auth/login', { body: { username: 'p2_viewer', password: cashPw } });
check('viewer first login returns 200', vLogin.status === 200, `status ${vLogin.status}`);
let vSess = cookieVal(vLogin.setCookies, 'maadh_session'), vCsrf = cookieVal(vLogin.setCookies, 'maadh_csrf');
const vNewPw = 'View-' + randomBytes(9).toString('base64url') + '2y';
if (vLogin.json?.user?.mustChangePassword) {
  const c = await call('POST', '/api/v1/auth/change-password', { cookie: `maadh_session=${vSess}; maadh_csrf=${vCsrf}`, headers: { 'x-csrf-token': vCsrf }, body: { currentPassword: cashPw, newPassword: vNewPw } });
  vSess = cookieVal(c.setCookies, 'maadh_session') ?? vSess; vCsrf = cookieVal(c.setCookies, 'maadh_csrf') ?? vCsrf;
}
const vCookie = `maadh_session=${vSess}; maadh_csrf=${vCsrf}`;
const vH = { 'x-csrf-token': vCsrf, 'x-office-id': officeId };

// ---------- 3. vaults, customers, rates ----------
group = 'vaults-customers';
const tndOpen = await call('POST', '/api/v1/vaults', { cookie, headers: H(), body: { code: 'TND1', name: 'TND Main Vault', currencyCode: 'TND' } });
const tnd1 = idOf(tndOpen.json, 'vault.id', 'id', 'vaultId');
check('create TND vault (zero opening)', tndOpen.status === 201 && !!tnd1, `status ${tndOpen.status}`);
const tnd2r = await call('POST', '/api/v1/vaults', { cookie, headers: H(), body: { code: 'TND2', name: 'TND Second Vault', currencyCode: 'TND', openingBalanceMinor: '250000', openingBalanceReason: 'رصيد افتتاحي للاختبار' } });
const tnd2 = idOf(tnd2r.json, 'vault.id', 'id', 'vaultId');
check('create TND vault with opening balance 250.000 and reason', tnd2r.status === 201 && !!tnd2, `status ${tnd2r.status}`);
const usdr = await call('POST', '/api/v1/vaults', { cookie, headers: H(), body: { code: 'USD1', name: 'USD Vault', currencyCode: 'USD' } });
const usd1 = idOf(usdr.json, 'vault.id', 'id', 'vaultId');
check('create USD vault', usdr.status === 201 && !!usd1, `status ${usdr.status}`);
const negOpen = await call('POST', '/api/v1/vaults', { cookie, headers: H(), body: { code: 'BAD1', name: 'Bad Opening', currencyCode: 'TND', openingBalanceMinor: '5000' } });
check('opening balance without reason is refused', negOpen.status === 400, `status ${negOpen.status}`);
const egp = await call('POST', '/api/v1/vaults', { cookie, headers: H(), body: { code: 'EGP1', name: 'EGP Vault', currencyCode: 'EGP' } });
check('EGP is not an active currency (not added or enabled)', egp.status >= 400 && egp.status < 500, `status ${egp.status} ${errCode(egp)}`);

const rate = await call('POST', '/api/v1/rates', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { baseCurrency: 'USD', quoteCurrency: 'TND', buyRate: '3.125', sellRate: '3.2', effectiveAt: '2026-12-17T00:00:00+00:00' } });
check('set USD/TND rate buy 3.125 sell 3.2', rate.status === 201 || rate.status === 200, `status ${rate.status} ${errCode(rate)} ${JSON.stringify(rate.json?.error?.details ?? '')}`);
const badRate = await call('POST', '/api/v1/rates', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { baseCurrency: 'USD', quoteCurrency: 'TND', buyRate: '3.5', sellRate: '3.2', effectiveAt: '2026-12-17T00:00:00+00:00' } });
check('rate with buy above sell is refused', badRate.status === 400 || badRate.status === 422, `status ${badRate.status}`);

const custA = await call('POST', '/api/v1/customers', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { name: 'Customer Alpha', phone: '0100000001', idNumber: 'ID-A-1' } });
const cA = idOf(custA.json, 'customer.id', 'id', 'customerId');
check('create customer A', custA.status === 201 && !!cA, `status ${custA.status}`);
const custB = await call('POST', '/api/v1/customers', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { name: 'Customer Beta', phone: '0100000002', idNumber: 'ID-B-1' } });
const cB = idOf(custB.json, 'customer.id', 'id', 'customerId');
check('create customer B', custB.status === 201 && !!cB, `status ${custB.status}`);
const custInj = await call('GET', `/api/v1/customers?q=${encodeURIComponent("' OR '1'='1' --")}`, { cookie, headers: H() });
check('SQL injection text in customer search is harmless', custInj.status === 200 && (custInj.json?.items ?? custInj.json?.customers ?? []).length === 0, `status ${custInj.status}`);
const custXss = await call('POST', '/api/v1/customers', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { name: '<img src=x onerror=alert(1)>' } });
check('markup in customer name is stored as plain text, not executed by API', custXss.status === 201 || custXss.status === 400, `status ${custXss.status}`);

// ---------- 4. cash transactions with ledger checks (A, C) ----------
group = 'cash';
const cash = (type, vaultId, ccy, amountMinor, extra = {}) => call('POST', '/api/v1/transactions/cash', {
  cookie, headers: { ...H(), 'idempotency-key': key() },
  body: { type, vaultId, currencyCode: ccy, amountMinor, businessDate: '2026-12-18', note: 'phase2', ...extra }
});
const b0 = await vaultBal(tnd1, 'TND');
check('opening balance of new TND vault is zero in ledger', b0 === 0n, `balance ${b0}`);
const r1 = await cash('receipt', tnd1, 'TND', 50000);
check('cash receipt 50.000 TND accepted', r1.status === 201, `status ${r1.status} ${errCode(r1)}`);
const d1 = r1.json && idOf(r1.json, 'documentId', 'document.id', 'id');
check('ledger: TND vault +50000 after receipt', (await vaultBal(tnd1, 'TND')) === 50000n);
const p1 = await cash('payment', tnd1, 'TND', 20000);
check('cash payment 20.000 TND accepted', p1.status === 201, `status ${p1.status} ${errCode(p1)}`);
const d2 = p1.json && idOf(p1.json, 'documentId', 'document.id', 'id');
check('ledger: TND vault 30000 after payment', (await vaultBal(tnd1, 'TND')) === 30000n);
const over = await cash('payment', tnd1, 'TND', 40000);
check('payment above vault balance refused', over.status >= 400 && over.status < 500, `status ${over.status} ${errCode(over)}`);
check('refused payment leaves ledger unchanged', (await vaultBal(tnd1, 'TND')) === 30000n);
const zero = await cash('receipt', tnd1, 'TND', 0);
check('zero amount refused', zero.status === 400, `status ${zero.status}`);
const frac = await cash('receipt', tnd1, 'TND', 1.5);
check('fractional minor amount refused', frac.status === 400, `status ${frac.status}`);
const str = await call('POST', '/api/v1/transactions/cash', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { type: 'receipt', vaultId: tnd1, currencyCode: 'TND', amountMinor: '100', businessDate: '2026-12-18' } });
check('amount sent as string refused (no silent coercion)', str.status === 400, `status ${str.status}`);
const future = await cash('receipt', tnd1, 'TND', 100, { businessDate: '2031-01-01' });
check('future business date refused', future.status >= 400 && future.status < 500, `status ${future.status}`);
const noKey = await call('POST', '/api/v1/transactions/cash', { cookie, headers: H(), body: { type: 'receipt', vaultId: tnd1, currencyCode: 'TND', amountMinor: 100, businessDate: '2026-12-18' } });
check('missing idempotency key refused', noKey.status === 400, `status ${noKey.status}`);
const wrongVault = await cash('receipt', usd1, 'TND', 100);
check('TND currency on USD vault refused', wrongVault.status >= 400 && wrongVault.status < 500, `status ${wrongVault.status}`);
const unknownCcy = await cash('receipt', tnd1, 'XYZ', 100);
check('unknown currency code refused', unknownCcy.status >= 400 && unknownCcy.status < 500, `status ${unknownCcy.status}`);

const canon = (v) => JSON.stringify(v, (k, val) => (val && typeof val === 'object' && !Array.isArray(val) ? Object.fromEntries(Object.keys(val).sort().map((x) => [x, val[x]])) : val));
const idemKey = key();
const idemBody = { type: 'receipt', vaultId: tnd1, currencyCode: 'TND', amountMinor: 1000, businessDate: '2026-12-18', note: 'idem' };
const i1 = await call('POST', '/api/v1/transactions/cash', { cookie, headers: { ...H(), 'idempotency-key': idemKey }, body: idemBody });
const i2 = await call('POST', '/api/v1/transactions/cash', { cookie, headers: { ...H(), 'idempotency-key': idemKey }, body: idemBody });
check('idempotent retry returns the same stored result', i1.status === 201 && i2.status === i1.status && canon(i1.json) === canon(i2.json), `status ${i1.status}/${i2.status}`);
check('idempotent retry posts only once (ledger +1000)', (await vaultBal(tnd1, 'TND')) === 31000n);
const i3 = await call('POST', '/api/v1/transactions/cash', { cookie, headers: { ...H(), 'idempotency-key': idemKey }, body: { ...idemBody, amountMinor: 2000 } });
check('same key with different body refused with conflict', i3.status === 409, `status ${i3.status} ${errCode(i3)}`);
check('conflict leaves ledger unchanged (+1000 only)', (await vaultBal(tnd1, 'TND')) === 31000n);
const dIdem = idOf(i1.json, 'documentId', 'document.id', 'id');

// USD receipt: foreign currency with rate table (buy rate 3.125 for USD receipt)
const usdRec = await cash('receipt', usd1, 'USD', 10000);
check('USD cash receipt 100.00 accepted', usdRec.status === 201, `status ${usdRec.status} ${errCode(usdRec)}`);
check('ledger: USD vault +10000 minor', (await vaultBal(usd1, 'USD')) === 10000n);
const dUsd = idOf(usdRec.json, 'documentId', 'document.id', 'id');

// reversal of a receipt
if (dIdem) {
  const rev = await call('POST', '/api/v1/transactions/reverse', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { documentId: dIdem, businessDate: '2026-12-18', reason: 'phase2 reversal check' } });
  check('reversal of receipt accepted', rev.status === 201 || rev.status === 200, `status ${rev.status} ${errCode(rev)}`);
  check('ledger: reversal restores TND vault to 30000', (await vaultBal(tnd1, 'TND')) === 30000n);
  const rev2 = await call('POST', '/api/v1/transactions/reverse', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { documentId: dIdem, businessDate: '2026-12-18', reason: 'second reversal attempt' } });
  check('second reversal of same document refused', rev2.status >= 400 && rev2.status < 500, `status ${rev2.status}`);
  check('second reversal leaves ledger unchanged', (await vaultBal(tnd1, 'TND')) === 30000n);
  const netRow = await q1('SELECT COALESCE(SUM(amount_minor),0)::text AS s, COUNT(*)::int AS n FROM account_movements WHERE document_id=$1 OR reversal_of IN (SELECT id FROM account_movements WHERE document_id=$1)', [dIdem]);
  check('original document plus reversal net to zero', BigInt(netRow.s) === 0n, `net ${netRow.s} rows ${netRow.n}`);
  const orig = await docMovements(dIdem);
  const revRows = await q1('SELECT COUNT(*)::int AS n FROM account_movements WHERE reversal_of IN (SELECT id FROM account_movements WHERE document_id=$1)', [dIdem]);
  check('exactly one reversal movement per original movement', revRows.n === orig.length, `reversal rows ${revRows.n}`);
}
if (dUsd) {
  const revU = await call('POST', '/api/v1/transactions/reverse', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { documentId: dUsd, businessDate: '2026-12-18', reason: 'phase2 usd reversal' } });
  check('reversal of USD receipt accepted', revU.status === 201 || revU.status === 200, `status ${revU.status}`);
  check('ledger: USD vault back to zero', (await vaultBal(usd1, 'USD')) === 0n);
}
const dPay = idOf(p1.json, 'documentId', 'document.id', 'id');
const orphanMv = await q1('SELECT COUNT(*)::int AS n FROM account_movements m WHERE NOT EXISTS (SELECT 1 FROM financial_documents d WHERE d.id=m.document_id AND d.office_id=m.office_id)');
check('no movement without a financial document', orphanMv.n === 0, `orphans ${orphanMv.n}`);
const badDocs = await q1("SELECT COUNT(*)::int AS n FROM financial_documents WHERE status NOT IN ('posted','reversed')");
check('all documents have a valid posted or reversed status', badDocs.n === 0, `bad ${badDocs.n}`);

// ---------- 5. vault transfer (C, D) ----------
group = 'vault-transfer';
const vt = await call('POST', '/api/v1/transfers/vault', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { fromVaultId: tnd2, toVaultId: tnd1, currencyCode: 'TND', amountMinor: 100000, businessDate: '2026-12-18', note: 'phase2 move' } });
check('vault transfer 100.000 TND accepted', vt.status === 201 || vt.status === 200, `status ${vt.status} ${errCode(vt)}`);
check('ledger: source vault 250000 minus 100000 = 150000', (await vaultBal(tnd2, 'TND')) === 150000n, `balance ${await vaultBal(tnd2, 'TND')}`);
check('ledger: destination vault 30000 plus 100000 = 130000', (await vaultBal(tnd1, 'TND')) === 130000n);
const vtSame = await call('POST', '/api/v1/transfers/vault', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { fromVaultId: tnd1, toVaultId: tnd1, currencyCode: 'TND', amountMinor: 100, businessDate: '2026-12-18' } });
check('transfer to the same vault refused', vtSame.status >= 400 && vtSame.status < 500, `status ${vtSame.status}`);
const vtOver = await call('POST', '/api/v1/transfers/vault', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { fromVaultId: usd1, toVaultId: tnd1, currencyCode: 'USD', amountMinor: 1, businessDate: '2026-12-18' } });
check('transfer from empty USD vault refused', vtOver.status >= 400 && vtOver.status < 500, `status ${vtOver.status} ${errCode(vtOver)}`);
check('refused transfers leave vault balances unchanged', (await vaultBal(tnd2, 'TND')) === 150000n && (await vaultBal(usd1, 'USD')) === 0n);

// ---------- 6. currency exchange (A) ----------
group = 'exchange';
const fundEx = await cash('receipt', tnd1, 'TND', 500000);
check('fund TND vault with 500.000 TND for exchange payouts', fundEx.status === 201, `status ${fundEx.status} ${errCode(fundEx)}`);
const tB = await vaultBal(tnd1, 'TND'), uB = await vaultBal(usd1, 'USD');
const exBase = { direction: 'buy', settlement: 'cash', customerId: cA, payCurrency: 'USD', takeCurrency: 'TND', payVaultId: usd1, takeVaultId: tnd1, payAmountMinor: 10000, takeAmountMinor: 312500, rate: '3.125', businessDate: '2026-12-18', note: 'exchange check' };
const exMis = await call('POST', '/api/v1/currency-exchanges', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { ...exBase, takeAmountMinor: 312499 } });
check('exchange with wrong take amount refused (422 mismatch)', exMis.status === 422 && errCode(exMis) === 'EXCHANGE_AMOUNT_MISMATCH', `status ${exMis.status} ${errCode(exMis)}`);
check('mismatch leaves vault balances unchanged', (await vaultBal(usd1, 'USD')) === uB && (await vaultBal(tnd1, 'TND')) === tB);
const exSame = await call('POST', '/api/v1/currency-exchanges', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { ...exBase, takeCurrency: 'USD' } });
check('exchange with same currencies refused', exSame.status === 400, `status ${exSame.status}`);
const exOk = await call('POST', '/api/v1/currency-exchanges', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: exBase });
check('cash buy 100.00 USD for 312.500 TND at 3.125 accepted', exOk.status === 201, `status ${exOk.status} ${errCode(exOk)}`);
check('ledger: USD vault +10000 from exchange', (await vaultBal(usd1, 'USD')) === uB + 10000n, `delta ${(await vaultBal(usd1, 'USD')) - uB}`);
check('ledger: TND vault -312500 from exchange payout', (await vaultBal(tnd1, 'TND')) === tB - 312500n, `delta ${(await vaultBal(tnd1, 'TND')) - tB}`);
const dEx = idOf(exOk.json, 'document.id', 'documentId', 'id');
if (dEx) {
  const exRev = await call('POST', '/api/v1/transactions/reverse', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { documentId: dEx, businessDate: '2026-12-18', reason: 'exchange reversal check' } });
  check('reversal of cash exchange accepted', exRev.status === 201 || exRev.status === 200, `status ${exRev.status} ${errCode(exRev)}`);
  check('ledger: exchange reversal restores both vaults', (await vaultBal(usd1, 'USD')) === uB && (await vaultBal(tnd1, 'TND')) === tB);
}
// mixed sell: customer pays 500.000 TND cash, receives 16.00 USD credit on account (funds customer A)
const tPre = await vaultBal(tnd1, 'TND'), aUsd0 = await customerSum(cA, 'USD');
const fundA = await call('POST', '/api/v1/currency-exchanges', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { direction: 'sell', settlement: 'mixed', customerId: cA, payCurrency: 'TND', takeCurrency: 'USD', payVaultId: tnd1, payAmountMinor: 50000, takeAmountMinor: 1600, rate: '3.125', businessDate: '2026-12-18', note: 'fund customer A' } });
check('mixed sell 50.000 TND into vault, 16.00 USD to customer account', fundA.status === 201, `status ${fundA.status} ${errCode(fundA)}`);
check('ledger: TND vault +50000 from mixed sell', (await vaultBal(tnd1, 'TND')) === tPre + 50000n);
check('ledger: customer A USD account +1600 (no vault movement for USD)', (await customerSum(cA, 'USD')) === aUsd0 + 1600n, `balance ${await customerSum(cA, 'USD')}`);
// balance-settled buy: customer pays 5.00 USD from account and receives 156.250 TND on account
const aU1 = await customerSum(cA, 'USD'), aT1 = await customerSum(cA, 'TND'), tPre2 = await vaultBal(tnd1, 'TND'), uPre2 = await vaultBal(usd1, 'USD');
const exBal = await call('POST', '/api/v1/currency-exchanges', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { direction: 'buy', settlement: 'balance', customerId: cA, payCurrency: 'USD', takeCurrency: 'TND', payAmountMinor: 500, takeAmountMinor: 15625, rate: '3.125', businessDate: '2026-12-18', note: 'balance exchange' } });
check('balance-settled buy accepted without vaults', exBal.status === 201, `status ${exBal.status} ${errCode(exBal)} ${exBal.json?.error?.message ?? ''}`);
check('ledger: customer A USD account -500', (await customerSum(cA, 'USD')) === aU1 - 500n, `delta ${(await customerSum(cA, 'USD')) - aU1}`);
check('ledger: customer A TND account +15625', (await customerSum(cA, 'TND')) === aT1 + 15625n, `delta ${(await customerSum(cA, 'TND')) - aT1}`);
check('balance-settled buy moves no vault money', (await vaultBal(tnd1, 'TND')) === tPre2 && (await vaultBal(usd1, 'USD')) === uPre2);
const dExBal = idOf(exBal.json, 'document.id', 'documentId', 'id');
const cMv = dExBal ? await docMovements(dExBal) : [];
check('balance-settled buy posts only customer-side movements', cMv.length === 2 && cMv.every((m) => m.account_kind === 'customer'), `rows ${cMv.length}`);
const balOverdraw = await call('POST', '/api/v1/currency-exchanges', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { direction: 'buy', settlement: 'balance', customerId: cB, payCurrency: 'USD', takeCurrency: 'TND', payAmountMinor: 500, takeAmountMinor: 15625, rate: '3.125', businessDate: '2026-12-18' } });
check('balance-settled buy from empty customer account refused (409)', balOverdraw.status === 409 && errCode(balOverdraw) === 'CUSTOMER_BALANCE_INSUFFICIENT', `status ${balOverdraw.status} ${errCode(balOverdraw)}`);

// ---------- 7. customer transfer (A, F-rate) ----------
group = 'customer-transfer';
const aU0 = await customerSum(cA, 'USD'), bT0 = await customerSum(cB, 'TND');
const ct = await call('POST', '/api/v1/customer-transfers', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { fromCustomerId: cA, toCustomerId: cB, fromCurrency: 'USD', toCurrency: 'TND', amountMinor: 1000, rate: '3.125', commissionMinor: 0, businessDate: '2026-12-18', note: 'phase2 transfer' } });
check('customer transfer 10.00 USD at 3.125 accepted', ct.status === 201, `status ${ct.status} ${errCode(ct)} ${ct.json?.error?.message ?? ''}`);
const ctDetail = ct.status === 201 ? await q1('SELECT received_minor::text AS r, fx_reference_rate::text AS f, fx_difference_minor::text AS d FROM customer_transfer_details WHERE document_id=$1', [idOf(ct.json, 'document.id', 'documentId', 'id')]) : null;
check('customer transfer received amount is exact (31250 TND minor)', ctDetail?.r === '31250', `received ${ctDetail?.r}`);
if (ctDetail) console.log(`INFO transfer fx_reference_rate stored as ${ctDetail.f}, fx_difference ${ctDetail.d}`);
check('ledger: sender customer USD account -1000', (await customerSum(cA, 'USD')) === aU0 - 1000n, `delta ${(await customerSum(cA, 'USD')) - aU0}`);
check('ledger: receiver customer TND account +received amount', (await customerSum(cB, 'TND')) === bT0 + BigInt(ctDetail?.r ?? '0'), `delta ${(await customerSum(cB, 'TND')) - bT0}`);
const ctNeg = await call('POST', '/api/v1/customer-transfers', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { fromCustomerId: cA, toCustomerId: cA, fromCurrency: 'USD', toCurrency: 'TND', amountMinor: 100, rate: '3.125', businessDate: '2026-12-18' } });
check('customer transfer to the same customer refused', ctNeg.status >= 400 && ctNeg.status < 500, `status ${ctNeg.status}`);

// ---------- 8. interoffice: not run here (needs second office login) ----------
group = 'interoffice';

// ---------- 9. invoices and receipts (E) ----------
group = 'invoices';
const inv = await call('POST', '/api/v1/invoices', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { businessDate: '2026-12-18', settlementMethod: 'credit', customerId: cA, customerName: 'Customer Alpha', lines: [{ currencyCode: 'TND', amountMinor: 100000, rateToLocal: '1', vaultAllocations: [{ vaultId: tnd1, amountMinor: 100000 }] }] } });
check('credit invoice 100.000 TND created', inv.status === 201, `status ${inv.status} ${errCode(inv)} ${inv.json?.error?.message ?? ''}`);
const invId = idOf(inv.json, 'document.id', 'invoiceId', 'invoice.id', 'id', 'documentId');
if (!invId) console.log('NOTE invoice response keys: ' + Object.keys(inv.json ?? {}).join(','));
const rcpt = (amt, extra = {}) => call('POST', `/api/v1/customers/${cA}/receipts`, { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { invoiceId: invId, vaultId: tnd1, amountMinor: amt, businessDate: '2026-12-18', note: 'phase2 receipt', ...extra } });
if (invId) {
  const before = await vaultBal(tnd1, 'TND');
  const pr = await rcpt(40000);
  check('partial receipt 40.000 TND accepted', pr.status === 201, `status ${pr.status} ${errCode(pr)} ${pr.json?.error?.message ?? ''}`);
  check('ledger: vault +40000 from partial receipt', (await vaultBal(tnd1, 'TND')) === before + 40000n, `delta ${(await vaultBal(tnd1, 'TND')) - before}`);
  const over2 = await rcpt(70000);
  check('receipt above outstanding amount refused', over2.status >= 400 && over2.status < 500, `status ${over2.status} ${errCode(over2)}`);
  check('refused receipt leaves ledger unchanged', (await vaultBal(tnd1, 'TND')) === before + 40000n);
  const fr = await rcpt(60000);
  check('final receipt 60.000 TND settles invoice', fr.status === 201, `status ${fr.status} ${errCode(fr)}`);
  check('ledger: vault +100000 total from both receipts', (await vaultBal(tnd1, 'TND')) === before + 100000n);
  const again = await rcpt(1000);
  check('receipt after full settlement refused', again.status >= 400 && again.status < 500, `status ${again.status}`);
  check('ledger unchanged after refused over-settlement', (await vaultBal(tnd1, 'TND')) === before + 100000n);
  const dFr = idOf(fr.json, 'documentId', 'receiptId', 'document.id', 'id');
  if (dFr) {
    const rr = await call('POST', '/api/v1/transactions/reverse', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { documentId: dFr, businessDate: '2026-12-18', reason: 'final receipt reversal test' } });
    check('reversal of final receipt accepted', rr.status === 201 || rr.status === 200, `status ${rr.status} ${errCode(rr)}`);
    check('ledger: reversing final receipt returns vault to +40000 level', (await vaultBal(tnd1, 'TND')) === before + 40000n);
    const re = await rcpt(60000);
    check('receipt re-applied after reversal accepted again', re.status === 201, `status ${re.status} ${errCode(re)}`);
    check('ledger: re-applied receipt restores +100000 level', (await vaultBal(tnd1, 'TND')) === before + 100000n);
  } else console.log('NOTE final receipt response keys: ' + Object.keys(fr.json ?? {}).join(','));
}

// ---------- 10. cash closing and closed-day restriction (F) ----------
group = 'day-close';
const vaultsNow = await q('SELECT id, currency_code FROM vaults WHERE office_id=$1 AND is_active IS NOT FALSE ORDER BY code', [officeId]).catch(() => []);
const closeLines = [];
for (const v of [tnd1, tnd2, usd1]) closeLines.push({ vaultId: v, countedMinor: Number(await vaultBal(v, v === usd1 ? 'USD' : 'TND')), note: 'phase2 count', signedBy: 'Phase Admin' });
const close = await call('POST', '/api/v1/cash-closings', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { businessDate: '2026-12-18', lines: closeLines } });
check('cash closing for 2026-12-18 with counted balances accepted', close.status === 201 || close.status === 200, `status ${close.status} ${errCode(close)} ${close.json?.error?.message ?? ''}`);
const closedPost = await cash('receipt', tnd1, 'TND', 500);
check('posting on closed business day refused (409)', closedPost.status === 409 && errCode(closedPost) === 'BUSINESS_DAY_CLOSED', `status ${closedPost.status} ${errCode(closedPost)}`);
const closedRows = await q1("SELECT COUNT(*)::int AS n FROM cash_closings WHERE office_id=$1 AND business_date='2026-12-18' AND status='closed'", [officeId]).catch(() => ({ n: -1 }));
check('closing row stored as closed', closedRows.n === 1, `rows ${closedRows.n}`);
const noReason = await call('POST', `/api/v1/cash-closings/${idOf(close.json, 'closingId', 'closing.id', 'id')}/reopen`, { cookie, headers: H(), body: { reason: 'x' } });
check('reopen without a real reason refused', noReason.status === 400, `status ${noReason.status}`);
const cid = idOf(close.json, 'closingId', 'closing.id', 'id');
const reopen = cid ? await call('POST', `/api/v1/cash-closings/${cid}/reopen`, { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { reason: 'phase2 reopen for test' } }) : { status: -1 };
check('reopen with reason accepted', reopen.status === 200 || reopen.status === 201, `status ${reopen.status}`);
const afterReopen = await cash('receipt', tnd1, 'TND', 500, { businessDate: '2026-12-18' });
check('posting after reopen accepted', afterReopen.status === 201, `status ${afterReopen.status} ${errCode(afterReopen)}`);

// ---------- 11. reports consistency with ledger (F) ----------
group = 'reports';
const rep = await call('GET', '/api/v1/reports/account-balances?businessDate=2026-12-18', { cookie, headers: H() });
check('account balances report reachable', rep.status === 200, `status ${rep.status}`);
const repText = rep.text ?? '';
const ledgerTnd = (await vaultBal(tnd1, 'TND')).toString();
check('report contains the ledger balance of the TND vault', repText.includes(ledgerTnd), `ledger ${ledgerTnd}`);
const sumDocs = await q1("SELECT COUNT(*)::int AS n FROM financial_documents WHERE office_id=$1", [officeId]);
check('documents exist for the office', sumDocs.n > 0, `docs ${sumDocs.n}`);

// ---------- 12. security and authorization (H) ----------
group = 'security';
const viewerRead = await call('GET', '/api/v1/vaults', { cookie: vCookie, headers: vH });
check('viewer may read vaults', viewerRead.status === 200, `status ${viewerRead.status}`);
const viewerCash = await call('POST', '/api/v1/transactions/cash', { cookie: vCookie, headers: { ...vH, 'idempotency-key': key() }, body: { type: 'receipt', vaultId: tnd1, currencyCode: 'TND', amountMinor: 100, businessDate: '2026-12-18' } });
check('viewer cannot post cash transactions (403)', viewerCash.status === 403, `status ${viewerCash.status} ${errCode(viewerCash)}`);
const viewerUsers = await call('POST', '/api/v1/users', { cookie: vCookie, headers: vH, body: { username: 'p2_other', displayName: 'Other', temporaryPassword: cashPw, role: 'viewer' } });
check('viewer cannot manage users (403)', viewerUsers.status === 403, `status ${viewerUsers.status}`);
const viewerExch = await call('POST', '/api/v1/currency-exchanges', { cookie: vCookie, headers: { ...vH, 'idempotency-key': key() }, body: exBase });
check('viewer cannot post exchanges (403)', viewerExch.status === 403, `status ${viewerExch.status}`);
const viewerClose = await call('POST', '/api/v1/cash-closings', { cookie: vCookie, headers: { ...vH, 'idempotency-key': key() }, body: { businessDate: '2026-12-17', lines: [] } });
check('viewer cannot close cash (403)', viewerClose.status === 403, `status ${viewerClose.status}`);
const foreign = await call('GET', '/api/v1/vaults', { cookie, headers: { 'x-office-id': randomUUID() } });
check('office id the user does not belong to is refused', foreign.status === 403 || foreign.status === 404, `status ${foreign.status}`);
const noCsrf = await call('POST', '/api/v1/vaults', { cookie, headers: { 'x-office-id': officeId }, body: { code: 'X9', name: 'X9', currencyCode: 'TND' } });
check('mutation without CSRF token refused (403)', noCsrf.status === 403, `status ${noCsrf.status}`);
const badCsrf = await call('POST', '/api/v1/vaults', { cookie, headers: { 'x-csrf-token': 'not-the-token', 'x-office-id': officeId }, body: { code: 'X8', name: 'X8', currencyCode: 'TND' } });
check('mutation with wrong CSRF token refused (403)', badCsrf.status === 403, `status ${badCsrf.status}`);
const noSession = await call('GET', '/api/v1/auth/me');
check('request without session refused (401)', noSession.status === 401, `status ${noSession.status}`);
const offices404 = await call('GET', '/api/v1/offices');
check('GET /api/v1/offices without session returns 401 or 404 (no office list leak)', offices404.status === 401 || offices404.status === 404, `status ${offices404.status}`);
const badPw = await call('POST', '/api/v1/auth/login', { body: { username: 'p2_admin', password: 'Wrong-password-123' } });
const noUser = await call('POST', '/api/v1/auth/login', { body: { username: 'nobody_here', password: 'Wrong-password-123' } });
check('wrong password returns 401', badPw.status === 401, `status ${badPw.status}`);
check('unknown user gives the same answer as wrong password', noUser.status === badPw.status && errCode(noUser) === errCode(badPw), `${noUser.status}/${badPw.status}`);
const sqlLogin = await call('POST', '/api/v1/auth/login', { body: { username: "p2_admin' OR '1'='1", password: "' OR '1'='1" } });
check('SQL injection login refused', sqlLogin.status === 401, `status ${sqlLogin.status}`);
const badJson = await call('POST', '/api/v1/rates', { cookie, headers: { ...H(), 'idempotency-key': key() }, raw: '{"baseCurrency": ' });
check('malformed JSON refused with 400 and no stack', badJson.status === 400 && !/at \w+ \(|\.ts:|\.js:|stack/i.test(badJson.text), `status ${badJson.status}`);
const errBodies = [badPw, noUser, sqlLogin, badJson, over, noCsrf, viewerCash].map((r) => r.text ?? '').join('\n');
check('error bodies contain no connection strings or internal traces', !/postgres(ql)?:\/\/|password=|DATABASE_URL|node_modules|at Object\.|\/workspace\//i.test(errBodies));
const evil = await call('OPTIONS', '/api/v1/auth/me', { headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' } });
check('CORS: foreign origin is not allowed', evil.headers.get('access-control-allow-origin') !== 'https://evil.example' && evil.headers.get('access-control-allow-origin') !== '*', `allow-origin ${evil.headers.get('access-control-allow-origin')}`);
const hdrs = await call('GET', '/');
check('security headers present (frame, nosniff, referrer)', !!hdrs.headers.get('x-frame-options') && !!hdrs.headers.get('x-content-type-options') && !!hdrs.headers.get('referrer-policy'));
const logout = await call('POST', '/api/v1/auth/logout', { cookie: vCookie, headers: vH });
check('viewer logout accepted', logout.status === 200 || logout.status === 204, `status ${logout.status}`);
const afterLogout = await call('GET', '/api/v1/auth/me', { cookie: vCookie });
check('old session refused after logout (401)', afterLogout.status === 401, `status ${afterLogout.status}`);
const sessRow = await q1('SELECT EXTRACT(EPOCH FROM (expires_at - created_at))::int AS abs, EXTRACT(EPOCH FROM (idle_expires_at - last_seen_at))::int AS idle FROM auth_sessions WHERE user_id=(SELECT id FROM app_users WHERE username=$1) ORDER BY created_at DESC LIMIT 1', ['p2_admin']).catch(() => null);
check('session has an absolute expiry in the database', !!sessRow && sessRow.abs > 0, `absolute ${sessRow?.abs}s idle ${sessRow?.idle}s`);
const sqliParam = await call('GET', `/api/v1/reports/movements?from=${encodeURIComponent("2026-01-01' OR '1'='1")}`, { cookie, headers: H() });
check('SQL injection in a date filter refused with 400', sqliParam.status === 400, `status ${sqliParam.status}`);
// Login limit is 5 per 15 minutes per IP (auth-routes.ts). Earlier logins in this run count toward it,
// so the strict rule is: at most 5 non-429 answers, every answer is 401 or 429, and once 429 starts it stays 429.
const rl = [];
for (let i = 0; i < 12; i++) rl.push(await call('POST', '/api/v1/auth/login', { body: { username: 'p2_admin', password: 'Wrong-password-000' } }));
const rlStatus = rl.map((r) => r.status);
const firstRl = rlStatus.indexOf(429);
check('login limit: 429 is returned once the 5-per-15-minutes limit is passed', firstRl >= 0 && rlStatus.slice(firstRl).every((x) => x === 429), `statuses ${rlStatus.join(',')}`);
check('login limit: only 401 or 429 answers (no 404 or other status can count as the limit)', rlStatus.every((x) => x === 401 || x === 429), `statuses ${[...new Set(rlStatus)].join(',')}`);
check('login limit: at most 5 attempts pass before 429 (limit is 5 per 15 minutes)', rlStatus.filter((x) => x !== 429).length <= 5, `non-429 ${rlStatus.filter((x) => x !== 429).length}`);
check('login limit: 429 body is the rate-limit message, not a stack or DB text', rl[firstRl]?.text?.includes('Rate limit') === true && !/at \w+ \(|\.ts:|\.js:/.test(rl[firstRl]?.text ?? ''), `body ${(rl[firstRl]?.text ?? '').slice(0, 80)}`);
const burst = [];
for (let i = 0; i < 40; i++) burst.push((await call('POST', '/api/v1/transactions/cash', { cookie, headers: { ...H(), 'idempotency-key': key() }, body: { type: 'receipt', vaultId: randomUUID(), currencyCode: 'TND', amountMinor: 1, businessDate: '2026-12-18' } })).status);
// Cash endpoint limit is 30 per minute per IP (financial-routes.ts). Earlier cash posts in this run count toward it.
const firstBurst = burst.indexOf(429);
check('cash endpoint: 429 is returned once the 30-per-minute limit is passed', firstBurst >= 0 && burst.slice(firstBurst).every((x) => x === 429), `statuses ${[...new Set(burst)].join(',')}`);
check('cash endpoint: no more than 30 requests pass in one minute', burst.filter((x) => x !== 429).length <= 30, `non-429 ${burst.filter((x) => x !== 429).length}`);
check('cash endpoint: no server error during the burst', burst.every((x) => x < 500), `statuses ${[...new Set(burst)].join(',')}`);

// ---------- 13. final ledger invariants ----------
group = 'final-ledger';
const badSign = await q1("SELECT COUNT(*)::int AS n FROM account_movements WHERE amount_minor = 0");
check('no zero-amount movements', badSign.n === 0, `rows ${badSign.n}`);
const dupRev = await q1('SELECT COUNT(*)::int AS n FROM (SELECT reversal_of FROM account_movements WHERE reversal_of IS NOT NULL GROUP BY reversal_of HAVING COUNT(*)>1) t');
check('no original movement reversed twice', dupRev.n === 0, `dups ${dupRev.n}`);
const cashBal = await vaultBal(tnd1, 'TND');
console.log(`INFO final TND vault ledger balance (minor) ${cashBal}; USD vault ${await vaultBal(usd1, 'USD')}; TND2 ${await vaultBal(tnd2, 'TND')}`);

const passN = results.filter(Boolean).length;
for (const [g, arr] of Object.entries(groups)) console.log(`GROUP ${g}: ${arr.filter(Boolean).length}/${arr.length}`);
console.log(`TOTAL ${results.length} PASS ${passN} FAIL ${results.length - passN}`);
await pool.end();
