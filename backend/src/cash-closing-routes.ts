import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';
type AuthReq = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const h = (v: string | string[] | undefined) => typeof v === 'string' ? v : undefined;
const officeOf = (r: FastifyRequest) => h(r.headers['x-office-id'])!;
async function csrf(r: FastifyRequest, reply: FastifyReply) { const c = parseCookieHeader(r.headers.cookie); const ok = await verifySessionCsrf((r as AuthReq).auth.sessionId, c.get('maadh_csrf'), h(r.headers['x-csrf-token'])); if (!ok) await reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } }); return ok; }
const closeInput = z.object({ businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), lines: z.array(z.object({ vaultId: z.string().uuid(), countedMinor: z.number().int().nonnegative().safe(), note: z.string().trim().max(500).default(''), signedBy: z.string().trim().max(160).default('') }).strict()).min(1).max(100) }).strict();
export async function registerCashClosingRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/cash-closings', { preHandler: [requireSession, requireOfficePermission('cash_closing.close')] }, async (request, reply) => {
    if (!(await csrf(request, reply))) return;
    const parsed = closeInput.safeParse(request.body); if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_CASH_CLOSING', message: 'راجع بيانات إغلاق الخزائن', details: parsed.error.flatten() } });
    const office = officeOf(request), actor = (request as AuthReq).auth.userId, input = parsed.data;
    if (Number.isNaN(Date.parse(`${input.businessDate}T00:00:00Z`)) || new Date(`${input.businessDate}T00:00:00Z`).toISOString().slice(0, 10) !== input.businessDate) return reply.code(400).send({ error: { code: 'INVALID_BUSINESS_DATE', message: 'تاريخ الإغلاق غير صحيح' } });
    const ids = input.lines.map(x => x.vaultId); if (new Set(ids).size !== ids.length) return reply.code(400).send({ error: { code: 'DUPLICATE_VAULT', message: 'لا يمكن تكرار الخزنة في الإغلاق' } });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const officeInfo = await client.query(`SELECT timezone,is_active FROM offices WHERE id=$1 FOR SHARE`, [office]);
      if (!officeInfo.rows[0]?.is_active) { await client.query('ROLLBACK'); return reply.code(403).send({ error: { code: 'OFFICE_INACTIVE', message: 'المكتب غير مفعل' } }); }
      const today = await client.query(`SELECT (now() AT TIME ZONE $1)::date::text AS business_date`, [officeInfo.rows[0].timezone]);
      if (input.businessDate > today.rows[0].business_date) { await client.query('ROLLBACK'); return reply.code(400).send({ error: { code: 'FUTURE_BUSINESS_DATE', message: 'لا يمكن إغلاق يوم مستقبلي' } }); }
      const vaults = await client.query(`SELECT id,currency_code,opening_balance_minor::text FROM vaults WHERE office_id=$1 AND is_active=true ORDER BY id FOR UPDATE`, [office]);
      if (vaults.rowCount !== input.lines.length || vaults.rows.some((v: any) => !ids.includes(v.id))) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'CLOSING_VAULT_SET_MISMATCH', message: 'يجب إدخال الجرد لكل الخزائن النشطة مرة واحدة' } }); }
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`cash-closing:${office}:${input.businessDate}`]);
      const already = await client.query(`SELECT id FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed' FOR UPDATE`, [office, input.businessDate]);
      if (already.rows[0]) { await client.query('ROLLBACK'); return reply.code(409).send({ error: { code: 'DAY_ALREADY_CLOSED', message: 'اليوم مغلق بالفعل' } }); }
      const closing = await client.query(`INSERT INTO cash_closings(office_id,business_date,status,closed_by) VALUES($1,$2,'closed',$3) RETURNING id,closed_at`, [office, input.businessDate, actor]);
      const closingId = closing.rows[0].id;
      const output: any[] = [];
      for (const line of input.lines) {
        const vault = vaults.rows.find((v: any) => v.id === line.vaultId)!;
        const expected = await client.query(`SELECT ($3::bigint+COALESCE(sum(m.amount_minor),0))::text AS amount FROM account_movements m WHERE m.office_id=$1 AND m.account_kind='vault' AND m.account_id=$2 AND m.currency_code=$4 AND m.effective_at < (($5::date+1)::timestamp AT TIME ZONE $6)`, [office, line.vaultId, vault.opening_balance_minor, vault.currency_code, input.businessDate, officeInfo.rows[0].timezone]);
        const expectedMinor = BigInt(expected.rows[0].amount), counted = BigInt(line.countedMinor), diff = counted - expectedMinor;
        await client.query(`INSERT INTO cash_closing_lines(office_id,closing_id,vault_id,currency_code,expected_minor,counted_minor,difference_minor,note,signed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [office, closingId, line.vaultId, vault.currency_code, expectedMinor.toString(), counted.toString(), diff.toString(), line.note, line.signedBy]);
        output.push({ vaultId: line.vaultId, currencyCode: vault.currency_code.trim(), expectedMinor: expectedMinor.toString(), countedMinor: counted.toString(), differenceMinor: diff.toString() });
      }
      await client.query(`INSERT INTO cash_closing_events(office_id,closing_id,event_type,actor_user_id,reason) VALUES($1,$2,'closed',$3,'إغلاق يومي')`, [office, closingId, actor]);
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data) VALUES($1,$2,'cash_closing.closed','cash_closing',$3,$4::jsonb)`, [office, actor, closingId, JSON.stringify({ businessDate: input.businessDate, lines: output })]);
      await client.query('COMMIT'); return reply.code(201).send({ ok: true, closing: { id: closingId, businessDate: input.businessDate, status: 'closed', lines: output } });
    } catch (error) { await client.query('ROLLBACK'); request.log.error({ err: error }, 'Cash closing failed'); return reply.code(500).send({ error: { code: 'CASH_CLOSING_FAILED', message: 'تعذر إغلاق اليوم؛ لم يتم اعتماد إغلاق جزئي' } }); } finally { client.release(); }
  });
  app.post('/api/v1/cash-closings/:closingId/reopen', { preHandler: [requireSession, requireOfficePermission('cash_closing.reopen')] }, async (request, reply) => {
    if (!(await csrf(request, reply))) return;
    const id = z.string().uuid().safeParse((request.params as any).closingId), body = z.object({ reason: z.string().trim().min(5).max(500) }).strict().safeParse(request.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: { code: 'INVALID_REOPEN_REQUEST', message: 'رقم الإغلاق وسبب إعادة الفتح مطلوبان' } });
    const office = officeOf(request), actor = (request as AuthReq).auth.userId, client = await pool.connect();
    try { await client.query('BEGIN'); const before = await client.query(`SELECT id,business_date::text,status FROM cash_closings WHERE office_id=$1 AND id=$2 FOR UPDATE`, [office, id.data]); if (!before.rows[0]) { await client.query('ROLLBACK'); return reply.code(404).send({ error: { code: 'CLOSING_NOT_FOUND', message: 'الإغلاق غير موجود' } }); } if (before.rows[0].status !== 'closed') { await client.query('ROLLBACK'); return reply.code(409).send({ error: { code: 'CLOSING_NOT_ACTIVE', message: 'الإغلاق ليس مغلقًا حاليًا' } }); }
      await client.query(`UPDATE cash_closings SET status='reopened',reopened_by=$3,reopened_at=now(),reopen_reason=$4 WHERE office_id=$1 AND id=$2`, [office, id.data, actor, body.data.reason]);
      await client.query(`INSERT INTO cash_closing_events(office_id,closing_id,event_type,actor_user_id,reason) VALUES($1,$2,'reopened',$3,$4)`, [office, id.data, actor, body.data.reason]);
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,before_data,after_data) VALUES($1,$2,'cash_closing.reopened','cash_closing',$3,$4::jsonb,$5::jsonb)`, [office, actor, id.data, JSON.stringify(before.rows[0]), JSON.stringify({ status: 'reopened', reason: body.data.reason })]);
      await client.query('COMMIT'); return { ok: true, closingId: id.data, status: 'reopened' };
    } catch (error) { await client.query('ROLLBACK'); request.log.error({ err: error }, 'Cash closing reopen failed'); return reply.code(500).send({ error: { code: 'CASH_CLOSING_REOPEN_FAILED', message: 'تعذر إعادة فتح اليوم' } }); } finally { client.release(); }
  });
}
