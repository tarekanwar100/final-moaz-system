import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';

const cashTransactionSchema = z.object({
  type: z.enum(['receipt', 'payment']),
  vaultId: z.string().uuid(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  amountMinor: z.number().int().positive().safe(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().max(1000).default(''),
  overrideNegative: z.boolean().default(false),
  overrideReason: z.string().max(500).default('')
}).strict().superRefine((value, ctx) => {
  const date = new Date(`${value.businessDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value.businessDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['businessDate'], message: 'Invalid calendar date' });
  }
  if (value.overrideNegative && value.overrideReason.trim().length < 5) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['overrideReason'], message: 'سبب تجاوز الرصيد مطلوب' });
  }
  if (!value.overrideNegative && value.overrideReason.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['overrideReason'], message: 'لا يمكن إرسال سبب تجاوز بدون تفعيل التجاوز' });
  }
});

type CashTransactionInput = z.infer<typeof cashTransactionSchema>;
type AuthenticatedRequest = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };

function requestHash(input: CashTransactionInput): Buffer {
  return createHash('sha256').update(JSON.stringify({
    type: input.type, vaultId: input.vaultId, currencyCode: input.currencyCode,
    amountMinor: input.amountMinor, businessDate: input.businessDate,
    note: input.note, overrideNegative: input.overrideNegative,
    overrideReason: input.overrideReason
  })).digest();
}

function headerString(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

async function verifyMutationCsrf(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const cookies = parseCookieHeader(request.headers.cookie);
  const valid = await verifySessionCsrf(
    request.auth!.sessionId,
    cookies.get('maadh_csrf'),
    headerString(request.headers['x-csrf-token'])
  );
  if (!valid) {
    await reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
    return false;
  }
  return true;
}

/**
 * First deliberately narrow financial write endpoint.
 * It posts cash receipts/payments only; bank, customer-credit settlement,
 * invoices and exchange invoices remain disabled until their posting rules
 * have dedicated integration tests against PostgreSQL.
 */
export async function registerFinancialRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: unknown }>('/api/v1/transactions/cash', {
    preHandler: [requireSession, requireOfficePermission('transactions.create')],
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    if (!(await verifyMutationCsrf(request, reply))) return;
    const parsed = cashTransactionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'INVALID_TRANSACTION', message: 'راجع بيانات العملية', details: parsed.error.flatten() } });
    }
    const input = parsed.data;
    const officeId = headerString(request.headers['x-office-id'])!;
    const idempotencyKey = headerString(request.headers['idempotency-key']);
    if (!idempotencyKey || !/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return reply.code(400).send({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'مفتاح العملية مطلوب ويجب أن يكون من 16 إلى 128 حرفاً' } });
    }

    const actorId = (request as AuthenticatedRequest).auth.userId;
    const hash = requestHash(input);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const idemInsert = await client.query(`INSERT INTO idempotency_keys
        (office_id, actor_user_id, idempotency_key, request_hash)
        VALUES ($1,$2,$3,$4) ON CONFLICT (office_id,actor_user_id,idempotency_key) DO NOTHING`,
      [officeId, actorId, idempotencyKey, hash]);
      const idem = await client.query<{ request_hash: Buffer; response_status: number | null; response_body: unknown; completed_at: Date | null }>(
        `SELECT request_hash,response_status,response_body,completed_at FROM idempotency_keys
         WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`,
        [officeId, actorId, idempotencyKey]);
      const prior = idem.rows[0];
      if (!prior || !prior.request_hash.equals(hash)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'IDEMPOTENCY_CONFLICT', message: 'مفتاح العملية مستخدم لبيانات مختلفة' } });
      }
      if (idemInsert.rowCount === 0) {
        if (!prior.completed_at || !prior.response_body || !prior.response_status) {
          await client.query('ROLLBACK');
          return reply.code(409).send({ error: { code: 'IDEMPOTENCY_INCOMPLETE', message: 'العملية السابقة غير مكتملة؛ راجع سجل العمليات' } });
        }
        await client.query('COMMIT');
        return reply.code(prior.response_status).send(prior.response_body);
      }

      // Lock the vault row so concurrent postings to the same vault serialize.
      const vaultResult = await client.query<{ currency_code: string; opening_balance_minor: string; timezone: string; local_currency_code: string }>(`
        SELECT v.currency_code, v.opening_balance_minor::text, o.timezone, o.local_currency_code
        FROM vaults v JOIN offices o ON o.id=v.office_id
        WHERE v.id=$1 AND v.office_id=$2 AND v.is_active=true AND o.is_active=true
        FOR UPDATE OF v`, [input.vaultId, officeId]);
      const vault = vaultResult.rows[0];
      if (!vault) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: { code: 'VAULT_NOT_FOUND', message: 'الخزنة غير موجودة أو غير مفعلة' } });
      }
      const officeDate = await client.query<{ business_date: string }>(
        'SELECT (now() AT TIME ZONE $1)::date::text AS business_date', [vault.timezone]);
      if (input.businessDate > officeDate.rows[0]!.business_date) {
        await client.query('ROLLBACK');
        return reply.code(400).send({ error: { code: 'FUTURE_BUSINESS_DATE', message: 'لا يمكن تسجيل عملية بتاريخ مستقبلي' } });
      }
      const closing = await client.query<{ is_closed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS is_closed`,
        [officeId, input.businessDate]);
      if (closing.rows[0]!.is_closed) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'BUSINESS_DAY_CLOSED', message: 'اليوم مغلق ولا يمكن تسجيل عمليات جديدة عليه' } });
      }
      if (vault.currency_code.trim() !== input.currencyCode) {
        await client.query('ROLLBACK');
        return reply.code(400).send({ error: { code: 'VAULT_CURRENCY_MISMATCH', message: 'عملة العملية لا تطابق عملة الخزنة' } });
      }

      const currencyResult = await client.query<{ minor_unit: number }>('SELECT minor_unit FROM currencies WHERE code=$1 AND is_active=true', [input.currencyCode]);
      if (!currencyResult.rows[0]) {
        await client.query('ROLLBACK');
        return reply.code(400).send({ error: { code: 'CURRENCY_UNAVAILABLE', message: 'العملة غير مفعلة' } });
      }

      let rate = '1';
      if (input.currencyCode !== vault.local_currency_code.trim()) {
        const rateResult = await client.query<{ rate: string }>(`
          SELECT CASE WHEN $4='receipt' THEN buy_rate ELSE sell_rate END::text AS rate
          FROM exchange_rates
          WHERE office_id=$1 AND base_currency=$2 AND quote_currency=$3
            AND effective_at < ($5::date + interval '1 day')
          ORDER BY effective_at DESC LIMIT 1`,
        [officeId, input.currencyCode, vault.local_currency_code.trim(), input.type, input.businessDate]);
        if (!rateResult.rows[0]) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: { code: 'EXCHANGE_RATE_MISSING', message: 'لا يوجد سعر صرف مسجل لهذه العملة في تاريخ العملية' } });
        }
        rate = rateResult.rows[0].rate;
      }
      const localCurrencyResult = await client.query<{ minor_unit: number }>('SELECT minor_unit FROM currencies WHERE code=$1 AND is_active=true', [vault.local_currency_code.trim()]);
      if (!localCurrencyResult.rows[0]) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'OFFICE_LOCAL_CURRENCY_INVALID', message: 'العملة المحلية للمكتب غير مفعلة' } });
      }
      const localMinorResult = await client.query<{ local_minor: string }>(`
        SELECT round($1::numeric * $2::numeric * power(10::numeric, $3::integer - $4::integer))::bigint::text AS local_minor`,
      [input.amountMinor, rate, localCurrencyResult.rows[0].minor_unit, currencyResult.rows[0].minor_unit]);
      const localAmountMinor = localMinorResult.rows[0]!.local_minor;

      const balanceResult = await client.query<{ balance_minor: string }>(`
        SELECT (v.opening_balance_minor + COALESCE(sum(m.amount_minor),0))::text AS balance_minor
        FROM vaults v LEFT JOIN account_movements m
          ON m.office_id=v.office_id AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code
        WHERE v.id=$1 AND v.office_id=$2 GROUP BY v.id`, [input.vaultId, officeId]);
      const currentBalance = BigInt(balanceResult.rows[0]!.balance_minor);
      const signedAmount = input.type === 'receipt' ? BigInt(input.amountMinor) : -BigInt(input.amountMinor);
      const balanceAfter = currentBalance + signedAmount;
      if (balanceAfter < 0n && !input.overrideNegative) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'INSUFFICIENT_VAULT_BALANCE', message: 'رصيد الخزنة غير كافٍ؛ يلزم اعتماد التجاوز مع ذكر السبب' } });
      }

      const year = Number(input.businessDate.slice(0, 4));
      const sequence = await client.query<{ last_value: string }>(`
        INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value)
        VALUES ($1,$2,$3,1)
        ON CONFLICT (office_id,document_type,sequence_year)
        DO UPDATE SET last_value=document_sequences.last_value+1
        RETURNING last_value::text`, [officeId, input.type, year]);
      const prefix = input.type === 'receipt' ? 'RCP' : 'PAY';
      const documentNo = `${prefix}-${year}-${sequence.rows[0]!.last_value.padStart(6, '0')}`;
      const document = await client.query<{ id: string }>(`
        INSERT INTO financial_documents(office_id,document_type,document_no,business_date,status,
          settlement_method,description,idempotency_key,created_by,posted_at)
        VALUES ($1,$2,$3,$4,'posted','cash',$5,$6,$7,now()) RETURNING id`,
      [officeId, input.type, documentNo, input.businessDate, input.note, `${actorId}:${idempotencyKey}`, actorId]);
      const documentId = document.rows[0]!.id;
      const netLocal = localAmountMinor;
      await client.query(`INSERT INTO receipt_payment_details
        (office_id,document_id,transaction_type,source_kind,vault_id,currency_code,amount_minor,
         currency_minor_unit,rate_to_local,local_amount_minor,commission_minor,net_local_minor,
         settlement_method,settlement_amount_minor,override_negative,override_reason,note)
        VALUES ($1,$2,$3,'cash',$4,$5,$6,$7,$8,$9,0,$9,'cash',0,$10,$11,$12)`,
      [officeId, documentId, input.type, input.vaultId, input.currencyCode, input.amountMinor,
        currencyResult.rows[0].minor_unit, rate, localAmountMinor, input.overrideNegative, input.overrideReason, input.note]);
      await client.query(`INSERT INTO account_movements
        (office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by)
        VALUES ($1,$2,'vault',$3,$4,$5,$6,($7::date::timestamp AT TIME ZONE $8),$9)`,
      [officeId, documentId, input.vaultId, input.currencyCode, signedAmount.toString(), input.type,
        input.businessDate, vault.timezone, actorId]);
      if (balanceAfter < 0n) {
        await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data)
          VALUES ($1,$2,'vault.negative_balance_override','financial_document',$3,$4::jsonb)`,
        [officeId, actorId, documentId, JSON.stringify({ reason: input.overrideReason, balanceBefore: currentBalance.toString(), balanceAfter: balanceAfter.toString() })]);
      }
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data)
        VALUES ($1,$2,$3,'financial_document',$4,$5::jsonb)`,
      [officeId, actorId, `cash_${input.type}.posted`, documentId,
        JSON.stringify({ documentNo, vaultId: input.vaultId, currencyCode: input.currencyCode, amountMinor: input.amountMinor, localAmountMinor, businessDate: input.businessDate })]);

      const responseBody = { ok: true, document: { id: documentId, documentNo, type: input.type, businessDate: input.businessDate, currencyCode: input.currencyCode, amountMinor: input.amountMinor, rateToLocal: rate, localAmountMinor }, vault: { id: input.vaultId, balanceAfterMinor: balanceAfter.toString() } };
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now()
        WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`,
      [officeId, actorId, idempotencyKey, JSON.stringify(responseBody)]);
      await client.query('COMMIT');
      return reply.code(201).send(responseBody);
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error({ err: error }, 'Cash transaction posting failed');
      return reply.code(500).send({ error: { code: 'TRANSACTION_POST_FAILED', message: 'تعذر تسجيل العملية؛ لم يتم اعتماد أي حركة جزئية' } });
    } finally {
      client.release();
    }
  });
}
