import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';

type AuthReq = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const h = (v: string | string[] | undefined) => typeof v === 'string' ? v : undefined;
const officeOf = (r: FastifyRequest) => h(r.headers['x-office-id'])!;
async function csrf(r: FastifyRequest, reply: FastifyReply) {
  const cookies = parseCookieHeader(r.headers.cookie);
  const ok = await verifySessionCsrf((r as AuthReq).auth.sessionId, cookies.get('maadh_csrf'), h(r.headers['x-csrf-token']));
  if (!ok) await reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
  return ok;
}
function decimalCompare(a: string, b: string): number {
  const [ai = '0', af = ''] = a.split('.'); const [bi = '0', bf = ''] = b.split('.');
  const scale = Math.max(af.length, bf.length); const av = BigInt(ai) * (10n ** BigInt(scale)) + BigInt((af + '0'.repeat(scale)).slice(0, scale) || '0'); const bv = BigInt(bi) * (10n ** BigInt(scale)) + BigInt((bf + '0'.repeat(scale)).slice(0, scale) || '0');
  return av < bv ? -1 : av > bv ? 1 : 0;
}
const rateInput = z.object({ baseCurrency: z.string().regex(/^[A-Z]{3}$/), quoteCurrency: z.string().regex(/^[A-Z]{3}$/), buyRate: z.string().regex(/^\d{1,14}(\.\d{1,10})?$/), sellRate: z.string().regex(/^\d{1,14}(\.\d{1,10})?$/), effectiveAt: z.string().datetime({ offset: true }) }).strict().superRefine((v, ctx) => {
  if (v.baseCurrency === v.quoteCurrency) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['quoteCurrency'], message: 'يجب اختيار عملتين مختلفتين' });
  if (decimalCompare(v.buyRate, '0') <= 0 || decimalCompare(v.sellRate, '0') <= 0) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buyRate'], message: 'سعر الصرف يجب أن يكون أكبر من صفر' });
  if (decimalCompare(v.buyRate, v.sellRate) > 0) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buyRate'], message: 'سعر الشراء لا يجوز أن يتجاوز سعر البيع' });
});
export async function registerRatesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/rates', { preHandler: [requireSession, requireOfficePermission('rates.read')] }, async (request, reply) => {
    const q = z.object({ baseCurrency: z.string().regex(/^[A-Z]{3}$/).optional(), quoteCurrency: z.string().regex(/^[A-Z]{3}$/).optional() }).strict().safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: { code: 'INVALID_RATE_FILTER', message: 'فلاتر أسعار الصرف غير صحيحة' } });
    const result = await pool.query(`SELECT DISTINCT ON (base_currency,quote_currency) id,base_currency,quote_currency,buy_rate::text,sell_rate::text,effective_at,created_at FROM exchange_rates WHERE office_id=$1 AND ($2::char(3) IS NULL OR base_currency=$2) AND ($3::char(3) IS NULL OR quote_currency=$3) ORDER BY base_currency,quote_currency,effective_at DESC,id DESC`, [officeOf(request), q.data.baseCurrency ?? null, q.data.quoteCurrency ?? null]);
    return { rates: result.rows.map((r: any) => ({ id: r.id, baseCurrency: r.base_currency.trim(), quoteCurrency: r.quote_currency.trim(), buyRate: r.buy_rate, sellRate: r.sell_rate, effectiveAt: r.effective_at, createdAt: r.created_at })) };
  });
  app.post('/api/v1/rates', { preHandler: [requireSession, requireOfficePermission('rates.write')], config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!(await csrf(request, reply))) return;
    const parsed = rateInput.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_RATE', message: 'راجع بيانات سعر الصرف', details: parsed.error.flatten() } });
    const key = h(request.headers['idempotency-key']);
    if (!key || !/^[A-Za-z0-9._:-]{16,128}$/.test(key)) return reply.code(400).send({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'مفتاح العملية مطلوب' } });
    const office = officeOf(request), actor = (request as AuthReq).auth.userId, input = parsed.data;
    const hash = createHash('sha256').update(JSON.stringify(input)).digest();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query(`INSERT INTO idempotency_keys(office_id,actor_user_id,idempotency_key,request_hash) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [office, actor, key, hash]);
      const prior = await client.query(`SELECT request_hash,response_status,response_body,completed_at FROM idempotency_keys WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`, [office, actor, key]);
      const p = prior.rows[0];
      if (!p || !Buffer.from(p.request_hash).equals(hash)) { await client.query('ROLLBACK'); return reply.code(409).send({ error: { code: 'IDEMPOTENCY_CONFLICT', message: 'مفتاح العملية مستخدم لبيانات مختلفة' } }); }
      if (ins.rowCount === 0) { if (!p.completed_at) { await client.query('ROLLBACK'); return reply.code(409).send({ error: { code: 'IDEMPOTENCY_INCOMPLETE', message: 'الطلب السابق غير مكتمل' } }); } await client.query('COMMIT'); return reply.code(p.response_status ?? 201).send(p.response_body); }
      const currencies = await client.query(`SELECT code FROM currencies WHERE is_active=true AND code=ANY($1::char(3)[])`, [[input.baseCurrency, input.quoteCurrency]]);
      if (currencies.rowCount !== 2) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'CURRENCY_NOT_AVAILABLE', message: 'إحدى العملتين غير متاحة' } }); }
      const officeInfo = await client.query(`SELECT timezone,is_active FROM offices WHERE id=$1 FOR SHARE`, [office]);
      if (!officeInfo.rows[0]?.is_active) { await client.query('ROLLBACK'); return reply.code(403).send({ error: { code: 'OFFICE_INACTIVE', message: 'المكتب غير مفعل' } }); }
      const localNow = await client.query(`SELECT now() AS now_utc`);
      if (new Date(input.effectiveAt).getTime() > new Date(localNow.rows[0].now_utc).getTime()) { await client.query('ROLLBACK'); return reply.code(400).send({ error: { code: 'FUTURE_RATE', message: 'لا يمكن تسجيل سعر بتاريخ مستقبلي' } }); }
      const inserted = await client.query(`INSERT INTO exchange_rates(office_id,base_currency,quote_currency,buy_rate,sell_rate,effective_at,created_by) VALUES($1,$2,$3,$4::numeric,$5::numeric,$6,$7) RETURNING id,base_currency,quote_currency,buy_rate::text,sell_rate::text,effective_at,created_at`, [office, input.baseCurrency, input.quoteCurrency, input.buyRate, input.sellRate, input.effectiveAt, actor]);
      const r = inserted.rows[0];
      const body = { ok: true, rate: { id: r.id, baseCurrency: r.base_currency.trim(), quoteCurrency: r.quote_currency.trim(), buyRate: r.buy_rate, sellRate: r.sell_rate, effectiveAt: r.effective_at, createdAt: r.created_at } };
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data) VALUES($1,$2,'exchange_rate.created','exchange_rate',$3,$4::jsonb)`, [office, actor, r.id, JSON.stringify(body.rate)]);
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now() WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`, [office, actor, key, JSON.stringify(body)]);
      await client.query('COMMIT'); return reply.code(201).send(body);
    } catch (error) { await client.query('ROLLBACK'); request.log.error({ err: error }, 'Exchange rate creation failed'); return reply.code(500).send({ error: { code: 'RATE_CREATE_FAILED', message: 'تعذر تسجيل سعر الصرف' } }); } finally { client.release(); }
  });
}
