import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';

type AuthenticatedRequest = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const accountSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('vault'), id: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('bank'), id: z.string().uuid() }).strict()
]);
const transferSchema = z.object({
  from: accountSchema,
  to: accountSchema,
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  amountMinor: z.number().int().positive().safe(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  referenceNo: z.string().trim().max(120).default(''),
  note: z.string().trim().max(1000).default('')
}).strict().superRefine((value, ctx) => {
  if (value.from.kind === value.to.kind && value.from.id === value.to.id) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'لا يمكن التحويل إلى نفس الحساب' });
  }
  const date = new Date(`${value.businessDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value.businessDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['businessDate'], message: 'تاريخ العملية غير صحيح' });
  }
});
type TransferInput = z.infer<typeof transferSchema>;
type AccountRow = { id: string; currency_code: string; is_active: boolean; opening_balance_minor?: string; name: string };
const headerString = (value: string | string[] | undefined) => typeof value === 'string' ? value : undefined;
const officeId = (request: FastifyRequest) => headerString(request.headers['x-office-id'])!;

async function verifyCsrf(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const cookies = parseCookieHeader(request.headers.cookie);
  const valid = await verifySessionCsrf(
    (request as AuthenticatedRequest).auth.sessionId,
    cookies.get('maadh_csrf'),
    headerString(request.headers['x-csrf-token'])
  );
  if (!valid) await reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
  return valid;
}

export async function registerBankTransferRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: unknown }>('/api/v1/transfers/bank', {
    preHandler: [requireSession, requireOfficePermission('banks.transfer')],
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    if (!(await verifyCsrf(request, reply))) return;
    const parsed = transferSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_BANK_TRANSFER', message: 'راجع بيانات التحويل الداخلي بين الحسابات', details: parsed.error.flatten() } });
    const input = parsed.data;
    const office = officeId(request);
    const actor = (request as AuthenticatedRequest).auth.userId;
    const idemKey = headerString(request.headers['idempotency-key']);
    if (!idemKey || !/^[A-Za-z0-9._:-]{16,128}$/.test(idemKey)) {
      return reply.code(400).send({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'مفتاح العملية مطلوب ويجب أن يكون من 16 إلى 128 حرفاً' } });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const hash = createHash('sha256').update(JSON.stringify(input)).digest();
      const inserted = await client.query(`INSERT INTO idempotency_keys(office_id,actor_user_id,idempotency_key,request_hash)
        VALUES($1,$2,$3,$4) ON CONFLICT(office_id,actor_user_id,idempotency_key) DO NOTHING`, [office, actor, idemKey, hash]);
      const idemResult = await client.query<{ request_hash: Buffer; response_status: number | null; response_body: unknown; completed_at: Date | null }>(
        `SELECT request_hash,response_status,response_body,completed_at FROM idempotency_keys
         WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`, [office, actor, idemKey]);
      const prior = idemResult.rows[0];
      if (!prior || !Buffer.from(prior.request_hash).equals(hash)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'IDEMPOTENCY_CONFLICT', message: 'مفتاح العملية مستخدم لبيانات مختلفة' } });
      }
      if (inserted.rowCount === 0) {
        if (!prior.completed_at || !prior.response_body || !prior.response_status) {
          await client.query('ROLLBACK');
          return reply.code(409).send({ error: { code: 'IDEMPOTENCY_INCOMPLETE', message: 'العملية السابقة غير مكتملة؛ راجع سجل العمليات' } });
        }
        await client.query('COMMIT');
        return reply.code(prior.response_status).send(prior.response_body);
      }

      // Lock account rows in a fixed table order (bank, then vault), and by id within each table.
      const locked = new Map<string, AccountRow>();
      const bankIds = [input.from, input.to].filter(a => a.kind === 'bank').map(a => a.id);
      const vaultIds = [input.from, input.to].filter(a => a.kind === 'vault').map(a => a.id);
      if (bankIds.length) {
        const result = await client.query<AccountRow>(`SELECT id,currency_code,is_active,
            (bank_name || ' - ' || account_label) AS name
          FROM bank_accounts WHERE office_id=$1 AND id=ANY($2::uuid[])
          ORDER BY id FOR UPDATE`, [office, bankIds]);
        for (const row of result.rows) locked.set(`bank:${row.id}`, row);
      }
      if (vaultIds.length) {
        const result = await client.query<AccountRow>(`SELECT id,currency_code,is_active,opening_balance_minor::text,
            name FROM vaults WHERE office_id=$1 AND id=ANY($2::uuid[])
          ORDER BY id FOR UPDATE`, [office, vaultIds]);
        for (const row of result.rows) locked.set(`vault:${row.id}`, row);
      }
      const from = locked.get(`${input.from.kind}:${input.from.id}`);
      const to = locked.get(`${input.to.kind}:${input.to.id}`);
      if (!from || !to || !from.is_active || !to.is_active) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: { code: 'TRANSFER_ACCOUNT_NOT_FOUND', message: 'حساب المصدر أو الوجهة غير موجود أو غير مفعل' } });
      }
      if (from.currency_code.trim() !== input.currencyCode || to.currency_code.trim() !== input.currencyCode) {
        await client.query('ROLLBACK');
        return reply.code(422).send({ error: { code: 'TRANSFER_CURRENCY_MISMATCH', message: 'يجب أن تكون عملة حساب المصدر والوجهة مطابقة لعملة التحويل' } });
      }

      const officeInfo = await client.query<{ timezone: string; is_active: boolean }>('SELECT timezone,is_active FROM offices WHERE id=$1', [office]);
      if (!officeInfo.rows[0]?.is_active) {
        await client.query('ROLLBACK');
        return reply.code(403).send({ error: { code: 'OFFICE_INACTIVE', message: 'المكتب غير مفعل' } });
      }
      const officeDate = await client.query<{ business_date: string }>(
        'SELECT (now() AT TIME ZONE $1)::date::text AS business_date', [officeInfo.rows[0].timezone]);
      if (input.businessDate > officeDate.rows[0]!.business_date) {
        await client.query('ROLLBACK');
        return reply.code(400).send({ error: { code: 'FUTURE_BUSINESS_DATE', message: 'لا يمكن تسجيل عملية بتاريخ مستقبلي' } });
      }
      const closing = await client.query<{ is_closed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS is_closed`,
        [office, input.businessDate]);
      if (closing.rows[0]!.is_closed) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'BUSINESS_DAY_CLOSED', message: 'اليوم مغلق ولا يمكن تسجيل تحويلات عليه' } });
      }

      const amount = BigInt(input.amountMinor);
      const balanceFor = async (account: typeof input.from): Promise<bigint> => {
        const result = await client.query<{ balance_minor: string }>(`
          SELECT (v.opening_balance_minor + COALESCE(sum(m.amount_minor),0))::text AS balance_minor
          FROM ${account.kind === 'vault' ? 'vaults v' : 'bank_accounts v'}
          LEFT JOIN account_movements m ON m.office_id=v.office_id
            AND m.account_kind=$2 AND m.account_id=v.id AND m.currency_code=v.currency_code
          WHERE v.office_id=$1 AND v.id=$3
          GROUP BY v.id`, [office, account.kind, account.id]);
        return BigInt(result.rows[0]?.balance_minor ?? '0');
      };
      const fromBefore = await balanceFor(input.from);
      const toBefore = await balanceFor(input.to);
      if (fromBefore < amount) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'INSUFFICIENT_SOURCE_BALANCE', message: 'رصيد حساب المصدر غير كافٍ' } });
      }

      const year = Number(input.businessDate.slice(0, 4));
      const sequence = await client.query<{ last_value: string }>(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value)
        VALUES($1,'bank_transfer',$2,1)
        ON CONFLICT(office_id,document_type,sequence_year)
        DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`, [office, year]);
      const documentNo = `BTR-${year}-${sequence.rows[0]!.last_value.padStart(6, '0')}`;
      const document = await client.query<{ id: string }>(`INSERT INTO financial_documents
        (office_id,document_type,document_no,business_date,status,settlement_method,description,idempotency_key,created_by,posted_at)
        VALUES($1,'bank_transfer',$2,$3,'posted','internal',$4,$5,$6,now()) RETURNING id`,
      [office, documentNo, input.businessDate, input.note, `${actor}:${idemKey}`, actor]);
      const documentId = document.rows[0]!.id;
      await client.query(`INSERT INTO bank_transfer_details
        (office_id,document_id,from_account_kind,from_vault_id,from_bank_account_id,
         to_account_kind,to_vault_id,to_bank_account_id,currency_code,amount_minor,business_date,reference_no,note)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [office, documentId, input.from.kind, input.from.kind === 'vault' ? input.from.id : null,
        input.from.kind === 'bank' ? input.from.id : null, input.to.kind,
        input.to.kind === 'vault' ? input.to.id : null, input.to.kind === 'bank' ? input.to.id : null,
        input.currencyCode, input.amountMinor, input.businessDate, input.referenceNo || null, input.note]);
      await client.query(`INSERT INTO account_movements
        (office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by)
        VALUES($1,$2,$3,$4,$5,$6,'bank_transfer_out',($7::date::timestamp AT TIME ZONE $8),$9),
              ($1,$2,$10,$11,$5,$12,'bank_transfer_in',($7::date::timestamp AT TIME ZONE $8),$9)`,
      [office, documentId, input.from.kind, input.from.id, input.currencyCode, (-amount).toString(),
        input.businessDate, officeInfo.rows[0].timezone, actor, input.to.kind, input.to.id, amount.toString()]);
      await client.query(`INSERT INTO bank_transfer_events(office_id,document_id,event_type,actor_user_id,note)
        VALUES($1,$2,'created',$3,$4)`, [office, documentId, actor, input.note]);
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data)
        VALUES($1,$2,'bank_transfer.posted','financial_document',$3,$4::jsonb)`,
      [office, actor, documentId, JSON.stringify({ documentNo, from: input.from, to: input.to, currencyCode: input.currencyCode, amountMinor: input.amountMinor, businessDate: input.businessDate })]);

      const responseBody = {
        ok: true,
        document: { id: documentId, documentNo, type: 'bank_transfer', businessDate: input.businessDate, currencyCode: input.currencyCode, amountMinor: input.amountMinor, referenceNo: input.referenceNo || null },
        from: { ...input.from, balanceAfterMinor: (fromBefore - amount).toString() },
        to: { ...input.to, balanceAfterMinor: (toBefore + amount).toString() },
        settlement: 'posted_internal_book_transfer'
      };
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now()
        WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`,
      [office, actor, idemKey, JSON.stringify(responseBody)]);
      await client.query('COMMIT');
      return reply.code(201).send(responseBody);
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error({ err: error }, 'Internal bank transfer posting failed');
      return reply.code(500).send({ error: { code: 'BANK_TRANSFER_FAILED', message: 'تعذر تسجيل التحويل؛ لم يتم اعتماد أي حركة جزئية' } });
    } finally {
      client.release();
    }
  });
}
