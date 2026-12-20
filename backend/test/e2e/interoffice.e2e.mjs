// Phase 3b inter-office E2E: two offices, vaults, send, receive, return, cancel, duplicates,
// forced rollback, cross-office authorization, closed-day guard and history immutability.
// Every money step is checked on the HTTP result AND on the ledger read directly from PostgreSQL.
// Run through backend/test/e2e/run-interoffice.sh (sets DATABASE_URL, BOOTSTRAP_SECRET, API base).
// Never prints passwords, tokens or cookies.
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
const { Pool } = require('pg');

const API = process.env.E2E_API_BASE || 'http://127.0.0.1:3947';
const DATABASE_URL = process.env.DATABASE_URL;
const BOOT = process.env.BOOTSTRAP_SECRET;
if (!DATABASE_URL || !BOOT) throw new Error('missing environment: DATABASE_URL, BOOTSTRAP_SECRET');
if (!/(test|scratch|restore)/.test(new URL(DATABASE_URL).pathname)) throw new Error('refusing: database name must contain test, scratch or restore');

const pool = new Pool({ connectionString: DATABASE_URL, max: 3 });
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
const cnt = async (text, params = []) => Number((await q1(text, params)).n);
const K = () => 'p3b-' + randomUUID();

function cookieVal(setCookies, name) {
  for (const c of setCookies) {
    const m = c.match(new RegExp(`^${name}=([^;]*)`));
    if (m) return m[1];
  }
  return undefined;
}
async function call(method, path, { body, cookie = '', headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (cookie) h.cookie = cookie;
  const res = await fetch(API + path, { method, headers: h, redirect: 'manual', body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, setCookies: res.headers.getSetCookie() };
}
const errCode = (r) => r.json?.error?.code ?? '';

// Logs in; if the account must change its password, changes it once. Returns a session handle.
async function login(username, pw) {
  const r = await call('POST', '/api/v1/auth/login', { body: { username, password: pw } });
  if (r.status !== 200) throw new Error(`login failed for ${username}: status ${r.status}`);
  let sess = cookieVal(r.setCookies, 'maadh_session');
  let csrf = cookieVal(r.setCookies, 'maadh_csrf');
  let cur = pw;
  const me = await call('GET', '/api/v1/auth/me', { cookie: `maadh_session=${sess}` });
  if (me.json?.user?.mustChangePassword) {
    const np = 'Ch-' + randomBytes(10).toString('base64url') + '9z';
    const c = await call('POST', '/api/v1/auth/change-password', { cookie: `maadh_session=${sess}; maadh_csrf=${csrf}`, headers: { 'x-csrf-token': csrf }, body: { currentPassword: pw, newPassword: np } });
    if (c.status !== 200 && c.status !== 204) throw new Error(`password change failed for ${username}: status ${c.status}`);
    sess = cookieVal(c.setCookies, 'maadh_session') ?? sess;
    csrf = cookieVal(c.setCookies, 'maadh_csrf') ?? csrf;
  }
  const s = { cookie: `maadh_session=${sess}; maadh_csrf=${csrf}`, csrf, username };
  return s;
}
// Office-scoped API client: sends the session cookie, CSRF token and active office header.
const as = (s, office) => {
  const base = () => ({ cookie: s.cookie, headers: { 'x-csrf-token': s.csrf, 'x-office-id': office } });
  return {
    post: (path, body, extra = {}) => call('POST', path, { body, cookie: s.cookie, headers: { ...base().headers, ...extra } }),
    get: (path, extra = {}) => call('GET', path, { cookie: s.cookie, headers: { 'x-office-id': office, ...extra } })
  };
};
const bal = async (vaultId) => BigInt((await q1(
  `SELECT (v.opening_balance_minor + COALESCE((SELECT sum(m.amount_minor) FROM account_movements m WHERE m.office_id=v.office_id AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code),0))::text AS b FROM vaults v WHERE v.id=$1`,
  [vaultId])).b);
const vaultId = async (office, code) => (await q1('SELECT id FROM vaults WHERE office_id=$1 AND code=$2', [office, code])).id;
const transferRow = (docId) => q1('SELECT * FROM inter_office_transfers WHERE document_id=$1', [docId]);
const docCount = (office, type) => cnt('SELECT count(*)::int AS n FROM financial_documents WHERE office_id=$1 AND document_type=$2', [office, type]);
const idemRows = (key) => cnt('SELECT count(*)::int AS n FROM idempotency_keys WHERE idempotency_key=$1', [key]);

// ---------- 1. setup: head office, second office (direct row), users, vaults ----------
group = 'setup';
const ownerPw = 'Own-' + randomBytes(9).toString('base64url') + '1x';
const boot = await call('POST', '/api/v1/setup/bootstrap', {
  headers: { 'x-bootstrap-secret': BOOT },
  body: { officeCode: 'IOHQ', officeName: 'Interoffice Head Office', adminUsername: 'p3b_owner', adminName: 'P3B Owner', adminPassword: ownerPw }
});
check('bootstrap creates head office and owner', boot.status === 201, `status ${boot.status}`);
const office1 = (await q1(`SELECT id FROM offices WHERE code='IOHQ'`)).id;
// No API creates a second office, so the branch row is inserted directly, mirroring the schema requirements.
const office2 = (await q1(`INSERT INTO offices(code,name,local_currency_code,timezone) VALUES('BR2','Interoffice Branch Two','TND','Africa/Tripoli') RETURNING id`)).id;
const ownerId = (await q1(`SELECT id FROM app_users WHERE username='p3b_owner'`)).id;
await q(`INSERT INTO user_office_roles(user_id,office_id,role_id) SELECT $1,$2,id FROM roles WHERE code='office_admin'`, [ownerId, office2]);
check('second office row exists with TND local currency', !!office2 && (await q1('SELECT local_currency_code AS c FROM offices WHERE id=$1', [office2])).c.trim() === 'TND');

const owner = await login('p3b_owner', ownerPw);
const me = await call('GET', '/api/v1/auth/me', { cookie: owner.cookie });
check('owner sees both offices in session', (me.json?.offices ?? []).length === 2, `offices ${(me.json?.offices ?? []).length}`);
const O1 = as(owner, office1), O2 = as(owner, office2);

const d1 = (await q1(`SELECT (now() AT TIME ZONE timezone)::date::text AS d FROM offices WHERE id=$1`, [office1])).d;
const d2 = (await q1(`SELECT (now() AT TIME ZONE timezone)::date::text AS d FROM offices WHERE id=$1`, [office2])).d;

const outPw = 'Out-' + randomBytes(9).toString('base64url') + '2y';
const brPw = 'Br-' + randomBytes(9).toString('base64url') + '3x';
const uOut = await O1.post('/api/v1/users', { username: 'p3b_outsider', displayName: 'P3B Office One Only', temporaryPassword: outPw, role: 'accountant' });
check('owner creates an office-one-only accountant', uOut.status === 201, `status ${uOut.status} ${errCode(uOut)}`);
const uBr = await O2.post('/api/v1/users', { username: 'p3b_brstaff', displayName: 'P3B Office Two Only', temporaryPassword: brPw, role: 'accountant' });
check('owner creates an office-two-only accountant', uBr.status === 201, `status ${uBr.status} ${errCode(uBr)}`);
const outsider = await login('p3b_outsider', outPw);
const brStaff = await login('p3b_brstaff', brPw);
const OUT1 = as(outsider, office1), OUT2 = as(outsider, office2), BR2 = as(brStaff, office2), BR1 = as(brStaff, office1);

const vA = await O1.post('/api/v1/vaults', { code: 'TA', name: 'Office one TND', currencyCode: 'TND', openingBalanceMinor: '500000', openingBalanceReason: 'رصيد افتتاحي للاختبار' });
const vU = await O1.post('/api/v1/vaults', { code: 'TU', name: 'Office one USD', currencyCode: 'USD' });
const vB = await O2.post('/api/v1/vaults', { code: 'TB', name: 'Office two TND', currencyCode: 'TND' });
const vBU = await O2.post('/api/v1/vaults', { code: 'TBU', name: 'Office two USD', currencyCode: 'USD' });
check('four vaults created (two per office)', [vA, vU, vB, vBU].every((r) => r.status === 201), [vA, vU, vB, vBU].map((r) => r.status).join(','));
const TA = await vaultId(office1, 'TA'), TU = await vaultId(office1, 'TU'), TB = await vaultId(office2, 'TB'), TBU = await vaultId(office2, 'TBU');
check('opening balance of office one TND vault is 500000 in the ledger', (await bal(TA)) === 500000n, `balance ${await bal(TA)}`);
check('office two vault starts at zero', (await bal(TB)) === 0n);

// ---------- 2. send: ledger and API on the sending side ----------
group = 'send';
const K1 = K();
const body1 = { toOfficeId: office2, fromVaultId: TA, currencyCode: 'TND', amountMinor: 120000, businessDate: d1, referenceNo: 'REF-P3B-1', note: 'تحويل اختبار أول' };
const s1 = await O1.post('/api/v1/inter-office-transfers', body1, { 'idempotency-key': K1 });
check('send 120.000 TND from office one to office two returns 201', s1.status === 201, `status ${s1.status} ${errCode(s1)}`);
const T1 = s1.json?.transfer?.id, T1no = s1.json?.transfer?.documentNo;
check('send response reports sender sent and receiver pending', s1.json?.transfer?.senderStatus === 'sent' && s1.json?.transfer?.receiverStatus === 'pending');
check('sender vault ledger reduced by 120000 (380000 left)', (await bal(TA)) === 380000n, `balance ${await bal(TA)}`);
const mv1 = await q(`SELECT account_kind,account_id,office_id,currency_code,amount_minor::text AS a,movement_kind FROM account_movements WHERE document_id=$1`, [T1]);
check('sender ledger has exactly one outflow of -120000 from TA in office one',
  mv1.length === 1 && mv1[0].movement_kind === 'inter_office_transfer_out' && mv1[0].a === '-120000' && mv1[0].office_id === office1 && mv1[0].account_id === TA && mv1[0].currency_code.trim() === 'TND');
const tr1 = await transferRow(T1);
check('transfer row: sender sent, receiver pending, no receiver document yet',
  tr1 && tr1.sender_status === 'sent' && tr1.receiver_status === 'pending' && tr1.receiver_document_id === null && tr1.to_office_id === office2 && tr1.from_office_id === office1);
check('no receipt document exists in office two before receipt', (await docCount(office2, 'inter_office_receipt')) === 0);
check('office two vault untouched before receipt', (await bal(TB)) === 0n);
const inbox = await BR2.get('/api/v1/inter-office-transfers?direction=received');
check('office two sees the incoming transfer in its list', inbox.status === 200 && (inbox.json?.transfers ?? []).some((t) => t.document_id === T1), `status ${inbox.status}`);

const s2 = await O1.post('/api/v1/inter-office-transfers', body1, { 'idempotency-key': K1 });
check('same key and same body replays 201 with the same document', s2.status === 201 && s2.json?.transfer?.documentNo === T1no && s2.json?.transfer?.id === T1, `status ${s2.status}`);
check('duplicate did not post again (one document, one movement, balance unchanged)',
  (await docCount(office1, 'inter_office_transfer')) === 1 && (await cnt('SELECT count(*)::int AS n FROM account_movements WHERE document_id=$1', [T1])) === 1 && (await bal(TA)) === 380000n);
const s3 = await O1.post('/api/v1/inter-office-transfers', { ...body1, amountMinor: 120001 }, { 'idempotency-key': K1 });
check('same key with a different body is rejected 409 IDEMPOTENCY_CONFLICT', s3.status === 409 && errCode(s3) === 'IDEMPOTENCY_CONFLICT', `status ${s3.status}`);
check('conflicting duplicate changed nothing', (await bal(TA)) === 380000n && (await docCount(office1, 'inter_office_transfer')) === 1);

const K1b = K();
const s4 = await O1.post('/api/v1/inter-office-transfers', { ...body1, amountMinor: 999999999 }, { 'idempotency-key': K1b });
check('send more than the vault holds is rejected 409 SOURCE_BALANCE_INSUFFICIENT', s4.status === 409 && errCode(s4) === 'SOURCE_BALANCE_INSUFFICIENT', `status ${s4.status} ${errCode(s4)}`);
check('insufficient send left no document and no movement', (await bal(TA)) === 380000n && (await docCount(office1, 'inter_office_transfer')) === 1 && (await idemRows(K1b)) === 0);
const s5 = await O1.post('/api/v1/inter-office-transfers', { ...body1, currencyCode: 'USD' }, { 'idempotency-key': K() });
check('send in a currency the vault does not hold is rejected 422 SOURCE_VAULT_INVALID', s5.status === 422 && errCode(s5) === 'SOURCE_VAULT_INVALID', `status ${s5.status}`);
const s6 = await O1.post('/api/v1/inter-office-transfers', { ...body1, toOfficeId: office1 }, { 'idempotency-key': K() });
check('send to the same office is rejected 422 INVALID_TARGET_OFFICE', s6.status === 422 && errCode(s6) === 'INVALID_TARGET_OFFICE', `status ${s6.status}`);
const s7 = await call('POST', '/api/v1/inter-office-transfers', { body: body1, cookie: outsider.cookie, headers: { 'x-csrf-token': outsider.csrf, 'x-office-id': office1, 'idempotency-key': K() } });
check('office-one-only user cannot send to office two (403 TARGET_OFFICE_ACCESS_REQUIRED)', s7.status === 403 && errCode(s7) === 'TARGET_OFFICE_ACCESS_REQUIRED', `status ${s7.status} ${errCode(s7)}`);
const s8 = await O1.post('/api/v1/inter-office-transfers', body1, {});
check('send without an idempotency key is rejected 400', s8.status === 400 && errCode(s8) === 'IDEMPOTENCY_KEY_REQUIRED', `status ${s8.status}`);
check('rejected sends left the sender balance at 380000', (await bal(TA)) === 380000n);

group = 'closed-day';
await q(`INSERT INTO cash_closings(office_id,business_date,status,closed_by) VALUES($1,'2000-01-02','closed',$2)`, [office1, ownerId]);
const cd = await O1.post('/api/v1/inter-office-transfers', { ...body1, businessDate: '2000-01-02' }, { 'idempotency-key': K() });
check('send on a closed business day of the sending office is rejected 409 BUSINESS_DAY_CLOSED', cd.status === 409 && errCode(cd) === 'BUSINESS_DAY_CLOSED', `status ${cd.status}`);
check('closed-day rejection left the balance unchanged', (await bal(TA)) === 380000n);

// ---------- 3. receive: authorization, forced failure, normal receipt, replay ----------
group = 'receive';
const r1 = await OUT2.post(`/api/v1/inter-office-transfers/${T1}/receive`, { toVaultId: TB, receivedBusinessDate: d2, note: 'محاولة غير مصرح بها' }, { 'idempotency-key': K() });
check('office-one-only user cannot receive for office two (403 OFFICE_ACCESS_DENIED)', r1.status === 403 && errCode(r1) === 'OFFICE_ACCESS_DENIED', `status ${r1.status}`);
const r2 = await OUT1.post(`/api/v1/inter-office-transfers/${T1}/receive`, { toVaultId: TA, receivedBusinessDate: d1, note: '' }, { 'idempotency-key': K() });
check('office one cannot receive a transfer addressed to office two (404 TRANSFER_NOT_FOUND)', r2.status === 404 && errCode(r2) === 'TRANSFER_NOT_FOUND', `status ${r2.status}`);
check('office one receive attempt left the transfer pending', (await transferRow(T1)).receiver_status === 'pending');
const r3 = await O2.post(`/api/v1/inter-office-transfers/${T1}/receive`, { toVaultId: TBU, receivedBusinessDate: d2, note: '' }, { 'idempotency-key': K() });
check('receiving into a USD vault for a TND transfer is rejected 422 DESTINATION_VAULT_INVALID', r3.status === 422 && errCode(r3) === 'DESTINATION_VAULT_INVALID', `status ${r3.status}`);

// Forced mid-way failure: the receiver's ledger insert raises after the transfer is validated.
group = 'rollback';
const RK1 = K();
await q(`CREATE OR REPLACE FUNCTION p3b_force_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'p3b forced failure'; END $$`);
await q(`CREATE TRIGGER p3b_fail_receive BEFORE INSERT ON account_movements FOR EACH ROW WHEN (NEW.movement_kind='inter_office_transfer_in') EXECUTE FUNCTION p3b_force_failure()`);
let rf;
try {
  rf = await O2.post(`/api/v1/inter-office-transfers/${T1}/receive`, { toVaultId: TB, receivedBusinessDate: d2, note: '' }, { 'idempotency-key': RK1 });
} finally {
  await q(`DROP TRIGGER IF EXISTS p3b_fail_receive ON account_movements`);
}
check('receive with a forced mid-way failure returns 500 INTER_OFFICE_RECEIVE_FAILED', rf.status === 500 && errCode(rf) === 'INTER_OFFICE_RECEIVE_FAILED', `status ${rf.status}`);
const trAfterFail = await transferRow(T1);
check('failed receive rolled back: transfer still pending with no receiver document', trAfterFail.receiver_status === 'pending' && trAfterFail.receiver_document_id === null && trAfterFail.to_vault_id === null);
check('failed receive rolled back: no receipt document, no movement, office two balance zero',
  (await docCount(office2, 'inter_office_receipt')) === 0 && (await bal(TB)) === 0n && (await cnt(`SELECT count(*)::int AS n FROM account_movements WHERE office_id=$1 AND movement_kind='inter_office_transfer_in'`, [office2])) === 0);
check('failed receive rolled back: its idempotency key was not kept', (await idemRows(RK1)) === 0);
await q(`DROP FUNCTION IF EXISTS p3b_force_failure()`);

const rr = await O2.post(`/api/v1/inter-office-transfers/${T1}/receive`, { toVaultId: TB, receivedBusinessDate: d2, note: 'استلام اختبار' }, { 'idempotency-key': RK1 });
check('receive after the fault is cleared returns 201 with a receipt number', rr.status === 201 && /^IR-/.test(rr.json?.receipt?.documentNo ?? ''), `status ${rr.status} ${errCode(rr)}`);
const RCP1 = rr.json?.receipt?.receiverDocumentId;
check('receiving vault ledger increased by 120000 (120000 in office two)', (await bal(TB)) === 120000n, `balance ${await bal(TB)}`);
check('sender ledger unchanged by the receipt (no double count, still 380000)', (await bal(TA)) === 380000n);
check('office totals conserved: 380000 + 120000 = 500000 opening', (await bal(TA)) + (await bal(TB)) === 500000n);
const trRec = await transferRow(T1);
check('transfer row: receiver received, receiver document linked, sender still sent', trRec.receiver_status === 'received' && trRec.receiver_document_id === RCP1 && trRec.sender_status === 'sent' && trRec.to_vault_id === TB);
const mvIn = await q(`SELECT account_id,office_id,amount_minor::text AS a,movement_kind FROM account_movements WHERE document_id=$1`, [RCP1]);
check('receipt ledger has exactly one inflow of +120000 into TB', mvIn.length === 1 && mvIn[0].a === '120000' && mvIn[0].account_id === TB && mvIn[0].office_id === office2 && mvIn[0].movement_kind === 'inter_office_transfer_in');

const rr2 = await O2.post(`/api/v1/inter-office-transfers/${T1}/receive`, { toVaultId: TB, receivedBusinessDate: d2, note: 'استلام ثانٍ' }, { 'idempotency-key': K() });
check('second receipt with a new key is rejected 409 TRANSFER_NOT_RECEIVABLE', rr2.status === 409 && errCode(rr2) === 'TRANSFER_NOT_RECEIVABLE', `status ${rr2.status}`);
const rr3 = await O2.post(`/api/v1/inter-office-transfers/${T1}/receive`, { toVaultId: TB, receivedBusinessDate: d2, note: 'استلام اختبار' }, { 'idempotency-key': RK1 });
check('receipt replayed with the same key returns the same receipt', rr3.status === 201 && rr3.json?.receipt?.receiverDocumentId === RCP1);
const rr4 = await O2.post(`/api/v1/inter-office-transfers/${T1}/receive`, { toVaultId: TB, receivedBusinessDate: d2, note: 'مختلف' }, { 'idempotency-key': RK1 });
check('receipt with the same key and a different body is 409 IDEMPOTENCY_CONFLICT', rr4.status === 409 && errCode(rr4) === 'IDEMPOTENCY_CONFLICT');
check('replays created no extra receipts or movements', (await docCount(office2, 'inter_office_receipt')) === 1 && (await bal(TB)) === 120000n);

// ---------- 4. send rollback: forced failure on the sender side ----------
group = 'send-rollback';
const K2 = K();
const body2 = { toOfficeId: office2, fromVaultId: TA, currencyCode: 'TND', amountMinor: 50000, businessDate: d1, referenceNo: 'REF-P3B-2', note: 'تحويل اختبار ثانٍ' };
await q(`CREATE OR REPLACE FUNCTION p3b_force_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'p3b forced failure'; END $$`);
await q(`CREATE TRIGGER p3b_fail_send BEFORE INSERT ON account_movements FOR EACH ROW WHEN (NEW.movement_kind='inter_office_transfer_out') EXECUTE FUNCTION p3b_force_failure()`);
let sf;
try {
  sf = await O1.post('/api/v1/inter-office-transfers', body2, { 'idempotency-key': K2 });
} finally {
  await q(`DROP TRIGGER IF EXISTS p3b_fail_send ON account_movements`);
  await q(`DROP FUNCTION IF EXISTS p3b_force_failure()`);
}
check('send with a forced mid-way failure returns 500 INTER_OFFICE_SEND_FAILED', sf.status === 500 && errCode(sf) === 'INTER_OFFICE_SEND_FAILED', `status ${sf.status}`);
check('failed send rolled back: balance 380000, no transfer document, no idempotency key kept',
  (await bal(TA)) === 380000n && (await docCount(office1, 'inter_office_transfer')) === 1 && (await idemRows(K2)) === 0 && (await cnt(`SELECT count(*)::int AS n FROM inter_office_transfers WHERE amount_minor=50000`)) === 0);
const s9 = await O1.post('/api/v1/inter-office-transfers', body2, { 'idempotency-key': K2 });
check('same key works after the fault is cleared (201)', s9.status === 201, `status ${s9.status}`);
const T2 = s9.json?.transfer?.id;
check('sender balance now 330000 (in transit 50000)', (await bal(TA)) === 330000n, `balance ${await bal(TA)}`);

// ---------- 5. return from office two back to office one ----------
group = 'return';
const ret = await O2.post(`/api/v1/inter-office-transfers/${T1}/return`, { fromVaultId: TB, businessDate: d2, reason: 'إرجاع تحويل للاختبار' }, { 'idempotency-key': K() });
check('office two returns the received 120000 (201)', ret.status === 201, `status ${ret.status} ${errCode(ret)}`);
const RET = ret.json?.returnTransfer?.returnDocumentId;
check('office two vault reduced back to zero', (await bal(TB)) === 0n, `balance ${await bal(TB)}`);
const ret2 = await O2.post(`/api/v1/inter-office-transfers/${T1}/return`, { fromVaultId: TB, businessDate: d2, reason: 'إرجاع ثانٍ للاختبار' }, { 'idempotency-key': K() });
check('a second return of the same transfer is rejected 409 TRANSFER_NOT_RETURNABLE', ret2.status === 409 && errCode(ret2) === 'TRANSFER_NOT_RETURNABLE', `status ${ret2.status}`);
const rcv = await O1.post(`/api/v1/inter-office-transfers/${RET}/receive`, { toVaultId: TA, receivedBusinessDate: d1, note: 'استلام المرتجع' }, { 'idempotency-key': K() });
check('office one receives the returned cash (201)', rcv.status === 201, `status ${rcv.status} ${errCode(rcv)}`);
check('office one vault back to 330000 + 120000 = 450000', (await bal(TA)) === 450000n, `balance ${await bal(TA)}`);
const orig = await transferRow(T1);
check('original transfer shows sender returned and receiver returned', orig.sender_status === 'returned' && orig.receiver_status === 'returned');

// ---------- 6. cancel by sender before receipt ----------
group = 'cancel';
const K3 = K();
const s10 = await O1.post('/api/v1/inter-office-transfers', { ...body2, amountMinor: 30000, referenceNo: 'REF-P3B-3', note: 'تحويل للإلغاء' }, { 'idempotency-key': K3 });
check('send 30000 to office two for a later cancel (201)', s10.status === 201, `status ${s10.status}`);
const T3 = s10.json?.transfer?.id;
check('sender balance 420000 after the send', (await bal(TA)) === 420000n);
const cn = await O1.post(`/api/v1/inter-office-transfers/${T3}/cancel`, { cashReturned: true, reason: 'إلغاء تحويل للاختبار' }, { 'idempotency-key': K() });
check('sender cancels before receipt with cash returned (201 or 200)', cn.status === 201 || cn.status === 200, `status ${cn.status} ${errCode(cn)}`);
check('cancel put the cash back in the sender vault (450000)', (await bal(TA)) === 450000n, `balance ${await bal(TA)}`);
const cr = await O2.post(`/api/v1/inter-office-transfers/${T3}/receive`, { toVaultId: TB, receivedBusinessDate: d2, note: '' }, { 'idempotency-key': K() });
check('a cancelled transfer cannot be received (409 TRANSFER_NOT_RECEIVABLE)', cr.status === 409 && errCode(cr) === 'TRANSFER_NOT_RECEIVABLE', `status ${cr.status}`);
const cn2 = await O1.post(`/api/v1/inter-office-transfers/${T3}/cancel`, { cashReturned: true, reason: 'إلغاء مكرر للاختبار' }, { 'idempotency-key': K() });
check('cancelling twice is rejected 409', cn2.status === 409, `status ${cn2.status} ${errCode(cn2)}`);
const cnOther = await BR2.post(`/api/v1/inter-office-transfers/${T3}/cancel`, { cashReturned: true, reason: 'إلغاء من مكتب آخر' }, { 'idempotency-key': K() });
check('office two cannot cancel a transfer it did not send (404)', cnOther.status === 404 && errCode(cnOther) === 'TRANSFER_NOT_FOUND', `status ${cnOther.status}`);
const mvCancel = await cnt(`SELECT count(*)::int AS n FROM account_movements WHERE reversal_of IN (SELECT id FROM account_movements WHERE document_id=$1)`, [T3]);
check('cancel recorded exactly one reversal movement (no duplicate)', mvCancel === 1, `reversals ${mvCancel}`);

// ---------- 7. cross-office isolation for reads and vault scoping ----------
group = 'cross-office';
const g1 = await BR2.get(`/api/v1/inter-office-transfers/${T2}`);
check('office two can read the incoming transfer T2 by id', g1.status === 200, `status ${g1.status}`);
const g2 = await OUT2.get(`/api/v1/inter-office-transfers/${T2}`);
check('office-one-only user cannot read office two context (403 OFFICE_ACCESS_DENIED)', g2.status === 403 && errCode(g2) === 'OFFICE_ACCESS_DENIED', `status ${g2.status}`);
const g3 = await O2.post('/api/v1/inter-office-transfers', { ...body2, fromVaultId: TA, toOfficeId: office1 }, { 'idempotency-key': K() });
check('office two header cannot send from an office one vault (422 SOURCE_VAULT_INVALID)', g3.status === 422 && errCode(g3) === 'SOURCE_VAULT_INVALID', `status ${g3.status} ${errCode(g3)}`);
const g3b = await BR2.post('/api/v1/inter-office-transfers', { ...body2, toOfficeId: office1 }, { 'idempotency-key': K() });
check('office-two-only staff cannot send to office one (403 TARGET_OFFICE_ACCESS_REQUIRED)', g3b.status === 403 && errCode(g3b) === 'TARGET_OFFICE_ACCESS_REQUIRED', `status ${g3b.status}`);
const g4 = await BR1.post(`/api/v1/inter-office-transfers/${T2}/receive`, { toVaultId: TA, receivedBusinessDate: d1, note: '' }, { 'idempotency-key': K() });
check('staff with office-two-only access cannot act in office one (403)', g4.status === 403 && errCode(g4) === 'OFFICE_ACCESS_DENIED', `status ${g4.status}`);

// ---------- 8. final receipt of T2 and reconciliation ----------
group = 'reconcile';
const rT2 = await O2.post(`/api/v1/inter-office-transfers/${T2}/receive`, { toVaultId: TB, receivedBusinessDate: d2, note: '' }, { 'idempotency-key': K() });
check('office two receives the 50000 in transit (201)', rT2.status === 201, `status ${rT2.status} ${errCode(rT2)}`);
check('office two vault 50000 + 120000 returned earlier = 50000 after return (balance 50000)', (await bal(TB)) === 50000n, `balance ${await bal(TB)}`);
check('vault totals across both offices equal the 500000 opening', (await bal(TA)) + (await bal(TB)) === 500000n, `total ${(await bal(TA)) + (await bal(TB))}`);
const inTransit = await cnt(`SELECT count(*)::int AS n FROM inter_office_transfers WHERE sender_status='sent' AND receiver_status='pending'`);
const flow = await q1(`SELECT COALESCE(sum(amount_minor),0)::text AS s FROM account_movements WHERE currency_code='TND' AND movement_kind IN ('inter_office_transfer_out','inter_office_transfer_in','inter_office_return_out','inter_office_transfer_cancel_in')`);
check('inter-office movements net to zero (no transfer in transit now)', BigInt(flow.s) === 0n && inTransit === 0, `net ${flow.s}, pending ${inTransit}`);
const hist = await q(`SELECT document_id,event_type FROM inter_office_transfer_events WHERE document_id=$1 ORDER BY occurred_at,id`, [T1]);
check('event log for T1 has sent and received events', hist.some((e) => e.event_type === 'sent') && hist.some((e) => e.event_type === 'received'), hist.map((e) => e.event_type).join(','));

// ---------- 8b. concurrency: parallel sends and duplicate keys ----------
group = 'concurrency';
const cb = (amt, ref) => ({ ...body1, amountMinor: amt, referenceNo: ref, note: 'تزامن للاختبار' });
const docsBefore = await docCount(office1, 'inter_office_transfer');
const [pc1, pc2] = await Promise.all([O1.post('/api/v1/inter-office-transfers', cb(300000, 'C-A'), { 'idempotency-key': K() }), O1.post('/api/v1/inter-office-transfers', cb(300000, 'C-B'), { 'idempotency-key': K() })]);
const codes = [pc1.status, pc2.status].sort().join(',');
check('two parallel sends of 300000 from a 450000 vault: exactly one succeeds (201) and one is refused (409)', codes === '201,409', `statuses ${codes}`);
const refused = [pc1, pc2].find((r) => r.status === 409);
check('the refused parallel send reports SOURCE_BALANCE_INSUFFICIENT', !!refused && errCode(refused) === 'SOURCE_BALANCE_INSUFFICIENT');
check('vault left with exactly one 300000 debit (150000)', (await bal(TA)) === 150000n, `balance ${await bal(TA)}`);
check('exactly one new document for the parallel pair', (await docCount(office1, 'inter_office_transfer')) === docsBefore + 1);
const KD = K();
const [pd1, pd2] = await Promise.all([O1.post('/api/v1/inter-office-transfers', cb(50000, 'C-D'), { 'idempotency-key': KD }), O1.post('/api/v1/inter-office-transfers', cb(50000, 'C-D'), { 'idempotency-key': KD })]);
const dcodes = [pd1.status, pd2.status].sort().join(',');
check('two parallel requests with the same key both end in a 201 or an incomplete-retry 409 (never two postings)', ['201,201', '201,409', '201,409'].includes(dcodes) || dcodes === '201,201', `statuses ${dcodes}`);
check('same-key parallel pair created exactly one document and one 50000 debit', (await docCount(office1, 'inter_office_transfer')) === docsBefore + 2 && (await bal(TA)) === 100000n, `balance ${await bal(TA)}`);
check('same-key parallel pair left exactly one idempotency record', (await idemRows(KD)) === 1);

// ---------- 9. history cannot be altered ----------
group = 'history';
const before = await q1(`SELECT amount_minor::text AS a, document_no FROM inter_office_transfers t JOIN financial_documents d ON d.office_id=t.office_id AND d.id=t.document_id WHERE t.document_id=$1`, [T1]);
const APPEND_ONLY = /append-only/;
let updBlocked = false, delBlocked = false, mvBlocked = false;
try { await q(`UPDATE inter_office_transfer_events SET note='x' WHERE document_id=$1`, [T1]); } catch (e) { updBlocked = APPEND_ONLY.test(e.message); }
try { await q(`DELETE FROM account_movements WHERE document_id=$1`, [T1]); } catch (e) { delBlocked = APPEND_ONLY.test(e.message); }
try { await q(`UPDATE account_movements SET amount_minor=0 WHERE document_id=$1`, [T1]); } catch (e) { mvBlocked = APPEND_ONLY.test(e.message); }
check('event log rows cannot be updated (trigger)', updBlocked);
check('ledger movements cannot be deleted (append-only)', delBlocked);
check('ledger movements cannot be updated (append-only)', mvBlocked);
const after = await q1(`SELECT amount_minor::text AS a, document_no FROM inter_office_transfers t JOIN financial_documents d ON d.office_id=t.office_id AND d.id=t.document_id WHERE t.document_id=$1`, [T1]);
check('sent transfer amount and number unchanged after attempts', before && after && before.a === after.a && before.document_no === after.document_no && after.a === '120000');
check('sender movement still -120000 after attempts', (await q1(`SELECT amount_minor::text AS a FROM account_movements WHERE document_id=$1`, [T1])).a === '-120000');
const pendingDay = await cnt(`SELECT count(*)::int AS n FROM cash_closings WHERE office_id=$1 AND business_date='2000-01-02' AND status='closed'`, [office1]);
check('test closing record exists only as the closed-day fixture', pendingDay === 1);

// ---------- summary ----------
const total = results.length, passed = results.filter(Boolean).length;
for (const [g, arr] of Object.entries(groups)) console.log(`group ${g}: ${arr.filter(Boolean).length}/${arr.length}`);
console.log(`TOTAL ${passed}/${total}`);
await pool.end();
process.exitCode = passed === total ? 0 : 1;
