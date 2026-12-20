import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { config } from './config.js';
import {
  clearAuthCookies, csrfCookie, csrfMatches, hashPassword, newOpaqueToken,
  parseCookieHeader, sessionCookie, sha256, verifyPassword
} from './auth-security.js';

type SessionContext = {
  sessionId: string;
  userId: string;
  username: string;
  displayName: string;
  mustChangePassword: boolean;
  offices: Array<{ id: string; code: string; name: string; role: string; permissions: string[] }>;
};

declare module 'fastify' {
  interface FastifyRequest { auth: SessionContext | null }
}

const ABSOLUTE_SESSION_SECONDS = 8 * 60 * 60;
const IDLE_SESSION_SECONDS = 30 * 60;
// A process-local dummy hash keeps unknown/inactive/locked usernames on the same expensive path.
const DUMMY_PASSWORD_HASH = hashPassword(newOpaqueToken());
const secureCookies = config.NODE_ENV === 'production';
const safeEqualText = (a: string, b: string) => {
  const aa = Buffer.from(a); const bb = Buffer.from(b);
  return aa.length === bb.length && aa.length > 0 && (awaitlessTimingSafeEqual(aa, bb));
};
function awaitlessTimingSafeEqual(a: Buffer, b: Buffer): boolean {
  // Equal-length values only; constant-time comparison is delegated to crypto.
  return timingSafeEqual(a, b);
}
import { timingSafeEqual } from 'node:crypto';

function headerValue(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function clientIp(request: FastifyRequest): string | null {
  const ip = request.ip;
  return ip && ip.length <= 64 ? ip : null;
}

function assertSameOrigin(request: FastifyRequest, reply: FastifyReply): boolean {
  const origin = request.headers.origin;
  if (!origin) return true; // Non-browser clients still require the CSRF token.
  const host = request.headers.host;
  const expected = `${secureCookies ? 'https' : 'http'}://${host}`;
  if (host && safeEqualText(origin, expected)) return true;
  void reply.code(403).send({ error: { code: 'ORIGIN_REJECTED', message: 'مصدر الطلب غير مسموح' } });
  return false;
}

export async function loadSession(request: FastifyRequest): Promise<SessionContext | null> {
  const token = parseCookieHeader(request.headers.cookie).get('maadh_session');
  if (!token || token.length < 32 || token.length > 128) return null;
  const result = await pool.query<{
    session_id: string; user_id: string; username: string; display_name: string;
    must_change_password: boolean; office_id: string; office_code: string; office_name: string;
    role_code: string; permission_code: string | null;
  }>(`
    SELECT s.id AS session_id, u.id AS user_id, u.username::text AS username,
      u.display_name, u.must_change_password, o.id AS office_id, o.code AS office_code,
      o.name AS office_name, r.code AS role_code, rp.permission_code
    FROM auth_sessions s
    JOIN app_users u ON u.id = s.user_id
    LEFT JOIN user_office_roles uor ON uor.user_id = u.id
    LEFT JOIN offices o ON o.id = uor.office_id AND o.is_active = true
    LEFT JOIN roles r ON r.id = uor.role_id
    LEFT JOIN role_permissions rp ON rp.role_id = r.id
    WHERE s.token_hash = $1 AND s.revoked_at IS NULL
      AND s.expires_at > now() AND s.idle_expires_at > now() AND u.is_active = true
    ORDER BY o.code, r.code, rp.permission_code`, [sha256(token)]);
  if (result.rowCount === 0) return null;
  const first = result.rows[0]!;
  const officeMap = new Map<string, SessionContext['offices'][number]>();
  for (const row of result.rows) {
    if (!row.office_id) continue;
    let office = officeMap.get(row.office_id);
    if (!office) {
      office = { id: row.office_id, code: row.office_code, name: row.office_name, role: row.role_code, permissions: [] };
      officeMap.set(row.office_id, office);
    }
    if (row.permission_code && !office.permissions.includes(row.permission_code)) office.permissions.push(row.permission_code);
  }
  return {
    sessionId: first.session_id, userId: first.user_id, username: first.username,
    displayName: first.display_name, mustChangePassword: first.must_change_password,
    offices: [...officeMap.values()]
  };
}

export async function requireSession(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    request.auth = await loadSession(request);
    if (!request.auth) {
      await reply.code(401).send({ error: { code: 'UNAUTHENTICATED', message: 'سجّل الدخول أولاً' } });
      return;
    }
    await pool.query('UPDATE auth_sessions SET last_seen_at = now(), idle_expires_at = LEAST(expires_at, now() + ($2::text || \' seconds\')::interval) WHERE id = $1', [request.auth.sessionId, IDLE_SESSION_SECONDS]);
  } catch (error) {
    request.log.error({ err: error }, 'Session validation failed');
    await reply.code(503).send({ error: { code: 'AUTH_UNAVAILABLE', message: 'تعذر التحقق من الجلسة حالياً' } });
  }
}

export function requireOfficePermission(permission: string) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!request.auth) {
      await reply.code(401).send({ error: { code: 'UNAUTHENTICATED', message: 'سجّل الدخول أولاً' } });
      return;
    }
    if (request.auth.mustChangePassword && permission !== 'users.password.change') {
      await reply.code(403).send({ error: { code: 'PASSWORD_CHANGE_REQUIRED', message: 'يجب تغيير كلمة المرور أولاً' } });
      return;
    }
    const officeId = request.headers['x-office-id'];
    if (typeof officeId !== 'string' || !officeId) {
      await reply.code(400).send({ error: { code: 'OFFICE_CONTEXT_REQUIRED', message: 'يجب تحديد المكتب النشط' } });
      return;
    }
    const office = request.auth.offices.find((item) => item.id === officeId);
    if (!office) {
      await reply.code(403).send({ error: { code: 'OFFICE_ACCESS_DENIED', message: 'ليس لديك حق الوصول لهذا المكتب' } });
      return;
    }
    if (!office.permissions.includes(permission)) {
      await reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'ليست لديك الصلاحية المطلوبة' } });
    }
  };
}

export async function verifySessionCsrf(sessionId: string, cookieToken: string | undefined, headerToken: string | undefined): Promise<boolean> {
  if (!csrfMatches(cookieToken, headerToken) || !headerToken) return false;
  const result = await pool.query('SELECT 1 FROM auth_sessions WHERE id = $1 AND csrf_token_hash = $2 AND revoked_at IS NULL', [sessionId, sha256(headerToken)]);
  return result.rowCount === 1;
}

// ---- First-time setup ---------------------------------------------------------------------------------
// Bootstrap creates the office, its first owner (office_admin), the initial vault and the opening balance
// in ONE transaction under a fixed advisory lock. State is re-read under the lock, so two racing requests
// cannot both succeed, and any failure rolls back everything: no office without an owner or vault is left.
// The opening balance follows the vault model used by POST /api/v1/vaults: it is stored on vaults
// (opening_balance_minor), not as an account_movements row, so the append-only ledger stays untouched.
// This route is exempt from the financial write gate by path (financial-write-gate.js). The vault insert
// inside this transaction is the only ledger-adjacent write it makes; the gate stays closed for everything else.

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((value) => (value && value.length > 0 ? value : null));

const DECIMAL_AMOUNT = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/;
const MAX_MINOR_AMOUNT = BigInt('999999999999999999');

const bootstrapSchema = z.object({
  officeCode: z.string().trim().regex(/^[A-Za-z0-9_-]{2,16}$/).transform((value) => value.toUpperCase()),
  officeName: z.string().trim().min(2).max(120),
  officePhone: optionalText(24).refine((value) => value === null || /^\+?[0-9 ()-]{6,24}$/.test(value)),
  commercialRegistration: optionalText(60),
  officeAddress: optionalText(200),
  baseCurrencyCode: z.string().trim().regex(/^[A-Z]{3}$/).optional().default('TND'),
  adminName: z.string().trim().min(2).max(120),
  adminUsername: z.string().trim().regex(/^[A-Za-z0-9._-]{3,40}$/).transform((value) => value.toLowerCase()),
  adminPassword: z.string().min(12).max(256),
  initialVaultName: z.string().trim().min(2).max(100),
  initialVaultOpeningBalance: z.string().trim().regex(DECIMAL_AMOUNT).optional().default('0')
}).strict();

// Converts a decimal major-unit string to integer minor units. Returns null when the amount has more
// decimal places than the currency allows, or when it does not fit the 18-digit amount limit.
function majorToMinor(amount: string, minorUnit: number): string | null {
  const [whole = '0', fraction = ''] = amount.split('.');
  // Trailing zeros carry no value, so "0.00" is accepted for a 0-digit currency; any other extra digit is refused.
  if (fraction.replace(/0+$/, '').length > minorUnit) return null;
  const minor = BigInt(whole) * BigInt(10) ** BigInt(minorUnit) + BigInt(fraction.slice(0, minorUnit).padEnd(minorUnit, '0') || '0');
  return minor > MAX_MINOR_AMOUNT ? null : minor.toString();
}

type SetupDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

// The schema check is a single query so a partly migrated database answers "not ready" instead of erroring
// on a missing table. Migration 014 columns are required because the bootstrap insert writes them.
async function setupSchemaReady(db: SetupDb): Promise<boolean> {
  const result = await db.query(`SELECT
      to_regclass('public.offices') IS NOT NULL AND to_regclass('public.app_users') IS NOT NULL
      AND to_regclass('public.user_office_roles') IS NOT NULL AND to_regclass('public.roles') IS NOT NULL
      AND to_regclass('public.currencies') IS NOT NULL AND to_regclass('public.vaults') IS NOT NULL
      AND to_regclass('public.audit_events') IS NOT NULL
      AND (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'offices'
           AND column_name IN ('phone', 'commercial_registration', 'address')) = 3 AS ready`);
  return result.rows[0]?.ready === true;
}

async function setupRowsPresent(db: SetupDb): Promise<{ hasUsers: boolean; hasOffices: boolean }> {
  const result = await db.query('SELECT EXISTS(SELECT 1 FROM app_users) AS has_users, EXISTS(SELECT 1 FROM offices) AS has_offices');
  return { hasUsers: result.rows[0]?.has_users === true, hasOffices: result.rows[0]?.has_offices === true };
}

// SQLSTATE classes 08 (connection), 53 (resources), 57P01-57P03 (shutdown or cannot-connect) and 40 (serialization or
// deadlock) are transient. Node network codes cover a connection dropped mid-transaction.
function isTransientDbError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (/^(08|53|57P0[1-3]|40)/.test(code) || ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE'].includes(code));
}

// Thrown inside the bootstrap transaction to roll back and answer with a specific, non-leaking code.
class SetupRejection extends Error {
  status: number;
  code: string;
  publicMessage: string;
  constructor(status: number, code: string, publicMessage: string) {
    super(code);
    this.status = status;
    this.code = code;
    this.publicMessage = publicMessage;
  }
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.decorateRequest('auth', null);

  // Minimal, unauthenticated setup state for the boot flow. It answers only whether the first office is
  // still missing. Any database or schema failure is a 503: it never reports setupRequired when unsure.
  app.get('/api/v1/setup/status', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      if (!(await setupSchemaReady(pool))) {
        return reply.code(503).send({ error: { code: 'SCHEMA_NOT_READY', message: 'قاعدة البيانات غير جاهزة؛ يجب تشغيل الترحيلات أولاً' } });
      }
      const rows = await setupRowsPresent(pool);
      return { setupRequired: !rows.hasUsers && !rows.hasOffices };
    } catch (error) {
      request.log.error({ err: error }, 'Setup status check failed');
      return reply.code(503).send({ error: { code: 'SETUP_STATUS_UNAVAILABLE', message: 'تعذر التحقق من حالة الإعداد الآن' } });
    }
  });

  // One-time first-office setup. The secret must be generated outside the app, injected only for setup,
  // then removed from the deployment environment. A wrong secret is 403 before any database work.
  app.post<{ Body: unknown }>('/api/v1/setup/bootstrap', {
    config: { rateLimit: { max: 3, timeWindow: '1 hour' } }
  }, async (request, reply) => {
    if (!config.BOOTSTRAP_SECRET) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'المسار غير موجود' } });
    if (!assertSameOrigin(request, reply)) return;
    const supplied = headerValue(request.headers['x-bootstrap-secret']);
    if (!supplied || !safeEqualText(supplied, config.BOOTSTRAP_SECRET)) {
      return reply.code(403).send({ error: { code: 'BOOTSTRAP_REJECTED', message: 'تعذر التحقق من صلاحية الإعداد الأولي' } });
    }
    const parsed = bootstrapSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'INVALID_BOOTSTRAP_DATA', message: 'راجع بيانات المكتب والمدير والخزنة وكلمة المرور (12 حرفاً على الأقل)' } });
    }
    const input = parsed.data;
    const passwordHash = await hashPassword(input.adminPassword);

    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      request.log.error({ err: error }, 'Setup database connection failed');
      return reply.code(503).send({ error: { code: 'SETUP_UNAVAILABLE', message: 'قاعدة البيانات غير متاحة الآن؛ لم يتم إنشاء أي بيانات' } });
    }

    let outcome: { status: number; body: unknown };
    let broken = false;
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('maadh:first-admin-bootstrap'))");
      if (!(await setupSchemaReady(client))) {
        throw new SetupRejection(503, 'SCHEMA_NOT_READY', 'قاعدة البيانات غير جاهزة؛ يجب تشغيل الترحيلات أولاً');
      }
      const rows = await setupRowsPresent(client);
      if (rows.hasUsers && rows.hasOffices) {
        throw new SetupRejection(409, 'BOOTSTRAP_ALREADY_USED', 'تم إعداد النظام بالفعل');
      }
      if (rows.hasUsers || rows.hasOffices) {
        throw new SetupRejection(409, 'SETUP_INCONSISTENT', 'توجد بيانات إعداد جزئية؛ لم يتم تعديل شيء. راجع الدعم الفني قبل المحاولة');
      }
      const currency = await client.query<{ minor_unit: number }>(
        'SELECT minor_unit FROM currencies WHERE code = $1 AND is_active FOR SHARE', [input.baseCurrencyCode]);
      const minorUnit = currency.rows[0]?.minor_unit;
      if (typeof minorUnit !== 'number') {
        throw new SetupRejection(422, 'CURRENCY_UNAVAILABLE', 'العملة الأساسية غير متاحة للتشغيل');
      }
      const openingMinor = majorToMinor(input.initialVaultOpeningBalance, minorUnit);
      if (openingMinor === null) {
        throw new SetupRejection(400, 'INVALID_BOOTSTRAP_DATA', 'راجع الرصيد الافتتاحي؛ عدد الكسور أكبر مما تسمح به هذه العملة');
      }

      const office = await client.query<{ id: string }>(`INSERT INTO offices(code, name, local_currency_code, timezone, phone, commercial_registration, address)
        VALUES ($1, $2, $3, 'Africa/Tripoli', $4, $5, $6) RETURNING id`,
        [input.officeCode, input.officeName, input.baseCurrencyCode, input.officePhone, input.commercialRegistration, input.officeAddress]);
      const officeId = office.rows[0]!.id;
      const user = await client.query<{ id: string }>(`INSERT INTO app_users(username, display_name, password_hash, must_change_password)
        VALUES ($1, $2, $3, true) RETURNING id`, [input.adminUsername, input.adminName, passwordHash]);
      const userId = user.rows[0]!.id;
      const adminRole = await client.query(`INSERT INTO user_office_roles(user_id, office_id, role_id)
        SELECT $1, $2, id FROM roles WHERE code = 'office_admin' RETURNING role_id`, [userId, officeId]);
      if (adminRole.rowCount !== 1) throw new Error('Required office_admin role is missing');
      // Same statement shape and audit payload as POST /api/v1/vaults (office-asset-routes.ts), so the initial
      // vault is indistinguishable from a vault created through the normal route.
      const vault = await client.query(`INSERT INTO vaults(office_id, code, name, currency_code, opening_balance_minor)
        VALUES ($1, 'MAIN', $2, $3, $4::bigint) RETURNING id, code, name, currency_code, opening_balance_minor::text, is_active, created_at`,
        [officeId, input.initialVaultName, input.baseCurrencyCode, openingMinor]);
      const vaultRow = vault.rows[0]!;
      const vaultId = vaultRow.id as string;
      await client.query(`INSERT INTO audit_events(office_id, actor_user_id, action, entity_type, entity_id, after_data)
        VALUES ($1, $2, 'vault.created', 'vault', $3, $4::jsonb)`,
        [officeId, userId, vaultId, JSON.stringify({ ...vaultRow, openingBalanceReason: openingMinor === '0' ? null : 'initial setup' })]);
      await client.query(`INSERT INTO audit_events(office_id, actor_user_id, action, entity_type, entity_id, after_data)
        VALUES ($1, $2, 'system.bootstrap_completed', 'office', $1, $3::jsonb)`,
        [officeId, userId, JSON.stringify({ baseCurrencyCode: input.baseCurrencyCode, initialVaultCode: 'MAIN', openingBalanceMinor: openingMinor })]);
      await client.query('COMMIT');
      outcome = { status: 201, body: { ok: true, message: 'تم إنشاء المكتب والمدير الأول. احذف BOOTSTRAP_SECRET من إعدادات الاستضافة ثم سجّل الدخول وغيّر كلمة المرور.' } };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { broken = true; });
      if (error instanceof SetupRejection) {
        outcome = { status: error.status, body: { error: { code: error.code, message: error.publicMessage } } };
      } else if (isTransientDbError(error)) {
        // Connection loss, shutdown, resource or serialization failures. A connection lost during COMMIT can leave the outcome
        // unknown, so the message tells the operator to check the state before retrying (a retry then answers BOOTSTRAP_ALREADY_USED).
        request.log.error({ err: error }, 'Initial bootstrap hit a transient database error');
        outcome = { status: 503, body: { error: { code: 'SETUP_UNAVAILABLE', message: 'قاعدة البيانات غير متاحة الآن. أعد فتح الصفحة للتحقق من حالة الإعداد قبل أي محاولة جديدة' } } };
      } else {
        request.log.error({ err: error }, 'Initial bootstrap failed');
        outcome = { status: 409, body: { error: { code: 'BOOTSTRAP_FAILED', message: 'تعذر إتمام الإعداد الأولي؛ لم يتم إنشاء بيانات جزئية' } } };
      }
    } finally {
      client.release(broken);
    }
    return reply.code(outcome.status).send(outcome.body);
  });

  app.post<{ Body: { username?: string; password?: string } }>('/api/v1/auth/login', {
    config: { rateLimit: { max: 30, timeWindow: '15 minutes' } }
  }, async (request, reply) => {
    if (!assertSameOrigin(request, reply)) return;
    const username = request.body?.username?.trim();
    const password = request.body?.password;
    if (!username || username.length > 120 || !password || password.length > 256) {
      return reply.code(400).send({ error: { code: 'INVALID_CREDENTIALS_FORMAT', message: 'بيانات الدخول غير مكتملة' } });
    }
    const userResult = await pool.query<{
      id: string; username: string; display_name: string; password_hash: string;
      is_active: boolean; must_change_password: boolean; failed_login_count: number; locked_until: Date | null;
    }>('SELECT id, username::text, display_name, password_hash, is_active, must_change_password, failed_login_count, locked_until FROM app_users WHERE username = $1', [username]);
    const user = userResult.rows[0];
    if (!user || !user.is_active || (user.locked_until && user.locked_until > new Date())) {
      // Perform equivalent password work even when the account cannot authenticate.
      await verifyPassword(password, await DUMMY_PASSWORD_HASH);
      return reply.code(401).send({ error: { code: 'LOGIN_FAILED', message: 'اسم المستخدم أو كلمة المرور غير صحيحة' } });
    }
    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      await pool.query(`UPDATE app_users SET failed_login_count = failed_login_count + 1,
        locked_until = CASE WHEN failed_login_count + 1 >= 8 THEN now() + interval '15 minutes' ELSE locked_until END,
        updated_at = now() WHERE id = $1`, [user.id]);
      await pool.query(`INSERT INTO audit_events(actor_user_id, action, entity_type, entity_id, ip)
        VALUES ($1, 'auth.login_failed', 'app_user', $1, $2::inet)`, [user.id, clientIp(request)]);
      return reply.code(401).send({ error: { code: 'LOGIN_FAILED', message: 'اسم المستخدم أو كلمة المرور غير صحيحة' } });
    }

    const token = newOpaqueToken();
    const csrf = newOpaqueToken(24);
    const sessionId = randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`UPDATE app_users SET failed_login_count = 0, locked_until = NULL, last_login_at = now(), updated_at = now() WHERE id = $1`, [user.id]);
      await client.query(`INSERT INTO auth_sessions(id, user_id, token_hash, csrf_token_hash, expires_at, idle_expires_at, ip, user_agent)
        VALUES ($1, $2, $3, $4, now() + ($5::text || ' seconds')::interval,
          now() + ($6::text || ' seconds')::interval, $7::inet, $8)`,
        [sessionId, user.id, sha256(token), sha256(csrf), ABSOLUTE_SESSION_SECONDS, IDLE_SESSION_SECONDS, clientIp(request), headerValue(request.headers['user-agent'])?.slice(0, 500) ?? null]);
      await client.query(`INSERT INTO audit_events(actor_user_id, action, entity_type, entity_id, ip)
        VALUES ($1, 'auth.login_success', 'app_user', $1, $2::inet)`, [user.id, clientIp(request)]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
    reply.header('Set-Cookie', [sessionCookie(token, secureCookies, ABSOLUTE_SESSION_SECONDS), csrfCookie(csrf, secureCookies, ABSOLUTE_SESSION_SECONDS)]);
    return reply.send({ user: { id: user.id, username: user.username, displayName: user.display_name, mustChangePassword: user.must_change_password }, session: { expiresIn: ABSOLUTE_SESSION_SECONDS } });
  });

  app.get('/api/v1/auth/me', { preHandler: requireSession }, async (request) => ({
    user: { id: request.auth!.userId, username: request.auth!.username, displayName: request.auth!.displayName, mustChangePassword: request.auth!.mustChangePassword },
    offices: request.auth!.offices
  }));

  app.post('/api/v1/auth/logout', { preHandler: requireSession }, async (request, reply) => {
    if (!assertSameOrigin(request, reply)) return;
    const cookies = parseCookieHeader(request.headers.cookie);
    if (!(await verifySessionCsrf(request.auth!.sessionId, cookies.get('maadh_csrf'), headerValue(request.headers['x-csrf-token'])))) {
      return reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
    }
    await pool.query('UPDATE auth_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [request.auth!.sessionId]);
    reply.header('Set-Cookie', clearAuthCookies(secureCookies));
    return reply.send({ ok: true });
  });

  app.post<{ Body: { currentPassword?: string; newPassword?: string } }>('/api/v1/auth/change-password', { preHandler: requireSession }, async (request, reply) => {
    if (!assertSameOrigin(request, reply)) return;
    const cookies = parseCookieHeader(request.headers.cookie);
    if (!(await verifySessionCsrf(request.auth!.sessionId, cookies.get('maadh_csrf'), headerValue(request.headers['x-csrf-token'])))) {
      return reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
    }
    const { currentPassword, newPassword } = request.body ?? {};
    if (!currentPassword || !newPassword || newPassword.length < 12 || newPassword.length > 256) {
      return reply.code(400).send({ error: { code: 'INVALID_PASSWORD', message: 'كلمة المرور الجديدة يجب أن تكون 12 حرفاً على الأقل' } });
    }
    const found = await pool.query<{ password_hash: string }>('SELECT password_hash FROM app_users WHERE id = $1 AND is_active = true', [request.auth!.userId]);
    if (!found.rows[0] || !(await verifyPassword(currentPassword, found.rows[0].password_hash))) {
      return reply.code(400).send({ error: { code: 'CURRENT_PASSWORD_INVALID', message: 'كلمة المرور الحالية غير صحيحة' } });
    }
    const passwordHash = await hashPassword(newPassword);
    const rotatedToken = newOpaqueToken();
    const rotatedCsrf = newOpaqueToken(24);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE app_users SET password_hash = $2, must_change_password = false, failed_login_count = 0, locked_until = NULL, updated_at = now() WHERE id = $1', [request.auth!.userId, passwordHash]);
      await client.query('UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [request.auth!.userId, request.auth!.sessionId]);
      await client.query(`UPDATE auth_sessions SET token_hash = $2, csrf_token_hash = $3,
        rotated_from_session_id = NULL, last_seen_at = now(), idle_expires_at = LEAST(expires_at, now() + ($4::text || ' seconds')::interval)
        WHERE id = $1 AND revoked_at IS NULL`, [request.auth!.sessionId, sha256(rotatedToken), sha256(rotatedCsrf), IDLE_SESSION_SECONDS]);
      await client.query(`INSERT INTO audit_events(actor_user_id, action, entity_type, entity_id, ip)
        VALUES ($1, 'auth.password_changed', 'app_user', $1, $2::inet)`, [request.auth!.userId, clientIp(request)]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
    reply.header('Set-Cookie', [sessionCookie(rotatedToken, secureCookies, ABSOLUTE_SESSION_SECONDS), csrfCookie(rotatedCsrf, secureCookies, ABSOLUTE_SESSION_SECONDS)]);
    return reply.send({ ok: true, message: 'تم تغيير كلمة المرور' });
  });

  app.get('/api/v1/users', { preHandler: [requireSession, requireOfficePermission('users.read')] }, async (request, reply) => {
    const officeId = headerValue(request.headers['x-office-id'])!;
    const result = await pool.query(`SELECT u.id, u.username::text AS username, u.display_name, u.is_active,
      u.last_login_at, r.code AS role_code, r.name_ar AS role_name
      FROM user_office_roles uor JOIN app_users u ON u.id = uor.user_id
      JOIN roles r ON r.id = uor.role_id WHERE uor.office_id = $1 ORDER BY u.display_name`, [officeId]);
    return reply.send({ users: result.rows });
  });

  app.post<{ Body: { username?: string; displayName?: string; temporaryPassword?: string; role?: string } }>('/api/v1/users', {
    preHandler: [requireSession, requireOfficePermission('users.manage')],
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } }
  }, async (request, reply) => {
    if (!assertSameOrigin(request, reply)) return;
    const cookies = parseCookieHeader(request.headers.cookie);
    if (!(await verifySessionCsrf(request.auth!.sessionId, cookies.get('maadh_csrf'), headerValue(request.headers['x-csrf-token'])))) {
      return reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
    }
    const username = request.body?.username?.trim().toLowerCase();
    const displayName = request.body?.displayName?.trim();
    const password = request.body?.temporaryPassword;
    const role = request.body?.role;
    if (!username || !/^[a-z0-9._-]{3,40}$/.test(username) || !displayName || displayName.length > 120 ||
        !password || password.length < 12 || password.length > 256 || !['accountant','auditor','viewer'].includes(role ?? '')) {
      return reply.code(400).send({ error: { code: 'INVALID_USER_DATA', message: 'بيانات المستخدم أو الدور غير صحيحة' } });
    }
    const officeId = headerValue(request.headers['x-office-id'])!;
    const passwordHash = await hashPassword(password);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = await client.query<{ id: string }>(`INSERT INTO app_users(username, display_name, password_hash, must_change_password)
        VALUES ($1, $2, $3, true) RETURNING id`, [username, displayName, passwordHash]);
      await client.query(`INSERT INTO user_office_roles(user_id, office_id, role_id)
        SELECT $1, $2, id FROM roles WHERE code = $3`, [created.rows[0]!.id, officeId, role]);
      await client.query(`INSERT INTO audit_events(office_id, actor_user_id, action, entity_type, entity_id, after_data)
        VALUES ($1, $2, 'users.created', 'app_user', $3, jsonb_build_object('username',$4::text,'role',$5::text))`,
        [officeId, request.auth!.userId, created.rows[0]!.id, username, role]);
      await client.query('COMMIT');
      return reply.code(201).send({ ok: true, userId: created.rows[0]!.id, mustChangePassword: true });
    } catch (error) {
      await client.query('ROLLBACK');
      const code = (error as { code?: string }).code;
      if (code === '23505') return reply.code(409).send({ error: { code: 'USERNAME_EXISTS', message: 'اسم المستخدم مستخدم بالفعل' } });
      throw error;
    } finally { client.release(); }
  });

  app.post<{ Params: { userId: string } }>('/api/v1/users/:userId/deactivate', {
    preHandler: [requireSession, requireOfficePermission('users.manage')]
  }, async (request, reply) => {
    if (!assertSameOrigin(request, reply)) return;
    const cookies = parseCookieHeader(request.headers.cookie);
    if (!(await verifySessionCsrf(request.auth!.sessionId, cookies.get('maadh_csrf'), headerValue(request.headers['x-csrf-token'])))) {
      return reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
    }
    const targetId = request.params.userId;
    if (targetId === request.auth!.userId) return reply.code(400).send({ error: { code: 'CANNOT_DEACTIVATE_SELF', message: 'لا يمكن تعطيل حسابك من هنا' } });
    const officeId = headerValue(request.headers['x-office-id'])!;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const target = await client.query(`SELECT u.id FROM app_users u JOIN user_office_roles uor ON uor.user_id = u.id
        WHERE u.id = $1 AND uor.office_id = $2 FOR UPDATE`, [targetId, officeId]);
      if (!target.rowCount) { await client.query('ROLLBACK'); return reply.code(404).send({ error: { code: 'USER_NOT_FOUND', message: 'المستخدم غير موجود في هذا المكتب' } }); }
      await client.query('DELETE FROM user_office_roles WHERE user_id = $1 AND office_id = $2', [targetId, officeId]);
      const remaining = await client.query('SELECT EXISTS(SELECT 1 FROM user_office_roles WHERE user_id = $1) AS has_memberships', [targetId]);
      if (!remaining.rows[0]?.has_memberships) {
        await client.query('UPDATE app_users SET is_active = false, updated_at = now() WHERE id = $1', [targetId]);
        await client.query('UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [targetId]);
      }
      await client.query(`INSERT INTO audit_events(office_id, actor_user_id, action, entity_type, entity_id, after_data)
        VALUES ($1, $2, 'users.office_access_removed', 'app_user', $3, jsonb_build_object('remaining_offices', $4::boolean))`,
        [officeId, request.auth!.userId, targetId, Boolean(remaining.rows[0]?.has_memberships)]);
      await client.query('COMMIT');
      return reply.send({ ok: true });
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  });

}
