import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';

type AuthenticatedRequest = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const transferSchema = z.object({
  fromVaultId: z.string().uuid(),
  toVaultId: z.string().uuid(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  amountMinor: z.number().int().positive().safe(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(1000).default('')
}).strict().superRefine((value, ctx) => {
  if (value.fromVaultId === value.toVaultId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['toVaultId'], message: 'لا يمكن التحويل إلى نفس الخزنة' });
  const date = new Date(`${value.businessDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value.businessDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['businessDate'], message: 'تاريخ العملية غير صحيح' });
  }
});
type TransferInput = z.infer<typeof transferSchema>;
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

function requestHash(input: TransferInput): Buffer {
  return createHash('sha256').update(JSON.stringify(input)).digest();
}

export async function registerVaultTransferRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: unknown }>('/api/v1/transfers/vault', {
    preHandler: [requireSession, requireOfficePermission('vaults.transfer')],
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    if (!(await verifyCsrf(request, reply))) return;
    const parsed = transferSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_VAULT_TRANSFER', message: 'راجع بيانات التحويل بين الخزائن', details: parsed.error.flatten() } });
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
      const hash = requestHash(input);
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

      // Lock both vaults in a deterministic order to prevent deadlocks and serialize balance checks.
      const vaultResult = await client.query<{
        id: string; code: string; name: string; currency_code: string; opening_balance_minor: string;
        timezone: string; is_active: boolean; office_active: boolean;
      }>(`SELECT v.id,v.code,v.name,v.currency_code,v.opening_balance_minor::text,v.is_active,
          o.timezone,o.is_active AS office_active
        FROM vaults v JOIN offices o ON o.id=v.office_id
        WHERE v.office_id=$1 AND v.id=ANY($2::uuid[])
        ORDER BY v.id FOR UPDATE OF v`, [office, [input.fromVaultId, input.toVaultId]]);
      if (vaultResult.rows.length !== 2 || vaultResult.rows.some(v => !v.is_active || !v.office_active)) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: { code: 'VAULT_NOT_FOUND', message: 'إحدى الخزنتين غير موجودة أو غير مفعلة' } });
      }
      const from = vaultResult.rows.find(v => v.id === input.fromVaultId)!;
      const to = vaultResult.rows.find(v => v.id === input.toVaultId)!;
      if (from.currency_code.trim() !== input.currencyCode || to.currency_code.trim() !== input.currencyCode) {
        await client.query('ROLLBACK');
        return reply.code(422).send({ error: { code: 'VAULT_CURRENCY_MISMATCH', message: 'التحويل الحالي يدعم خزنتين بنفس العملة فقط؛ تحويل العملات يحتاج مستند صرف مستقل' } });
      }

      const officeDate = await client.query<{ business_date: string }>('SELECT (now() AT TIME ZONE $1)::date::text AS business_date', [from.timezone]);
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

      const balanceResult = await client.query<{ vault_id: string; balance_minor: string }>(`SELECT v.id AS vault_id,
          (v.opening_balance_minor + COALESCE(sum(m.amount_minor),0))::text AS balance_minor
        FROM vaults v LEFT JOIN account_movements m ON m.office_id=v.office_id
          AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code
        WHERE v.office_id=$1 AND v.id=ANY($2::uuid[]) GROUP BY v.id`, [office, [input.fromVaultId, input.toVaultId]]);
      const balances = new Map(balanceResult.rows.map(row => [row.vault_id, BigInt(row.balance_minor)]));
      const fromBefore = balances.get(from.id);
      const toBefore = balances.get(to.id);
      const amount = BigInt(input.amountMinor);
      if (fromBefore === undefined || toBefore === undefined || fromBefore < amount) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'INSUFFICIENT_VAULT_BALANCE', message: 'رصيد خزنة المصدر غير كافٍ' } });
      }

      const year = Number(input.businessDate.slice(0, 4));
      const sequence = await client.query<{ last_value: string }>(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value)
        VALUES($1,'vault_transfer',$2,1)
        ON CONFLICT(office_id,document_type,sequence_year)
        DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`, [office, year]);
      const documentNo = `VTR-${year}-${sequence.rows[0]!.last_value.padStart(6, '0')}`;
      const document = await client.query<{ id: string }>(`INSERT INTO financial_documents
        (office_id,document_type,document_no,business_date,status,settlement_method,description,idempotency_key,created_by,posted_at)
        VALUES($1,'vault_transfer',$2,$3,'posted','internal',$4,$5,$6,now()) RETURNING id`,
      [office, documentNo, input.businessDate, input.note, `${actor}:${idemKey}`, actor]);
      const documentId = document.rows[0]!.id;
      await client.query(`INSERT INTO vault_transfer_details
        (office_id,document_id,from_vault_id,to_vault_id,from_currency_code,from_amount_minor,to_currency_code,to_amount_minor,rate,note)
        VALUES($1,$2,$3,$4,$5,$6,$5,$6,1,$7)`,
      [office, documentId, from.id, to.id, input.currencyCode, input.amountMinor, input.note]);
      await client.query(`INSERT INTO account_movements
        (office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by)
        VALUES($1,$2,'vault',$3,$4,$5,'vault_transfer_out',($6::date::timestamp AT TIME ZONE $7),$8),
              ($1,$2,'vault',$9,$4,$10,'vault_transfer_in',($6::date::timestamp AT TIME ZONE $7),$8)`,
      [office, documentId, from.id, input.currencyCode, (-amount).toString(), input.businessDate, from.timezone, actor, to.id, amount.toString()]);
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data)
        VALUES($1,$2,'vault_transfer.posted','financial_document',$3,$4::jsonb)`,
      [office, actor, documentId, JSON.stringify({ documentNo, fromVaultId: from.id, toVaultId: to.id, currencyCode: input.currencyCode, amountMinor: input.amountMinor, businessDate: input.businessDate })]);

      const responseBody = { ok: true, document: { id: documentId, documentNo, type: 'vault_transfer', businessDate: input.businessDate, currencyCode: input.currencyCode, amountMinor: input.amountMinor },
        fromVault: { id: from.id, balanceAfterMinor: (fromBefore - amount).toString() },
        toVault: { id: to.id, balanceAfterMinor: (toBefore + amount).toString() } };
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now()
        WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`, [office, actor, idemKey, JSON.stringify(responseBody)]);
      await client.query('COMMIT');
      return reply.code(201).send(responseBody);
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error({ err: error }, 'Vault transfer posting failed');
      return reply.code(500).send({ error: { code: 'VAULT_TRANSFER_FAILED', message: 'تعذر تسجيل التحويل؛ لم يتم اعتماد أي حركة جزئية' } });
    } finally {
      client.release();
    }
  });
}
