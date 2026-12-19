import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';

type AuthenticatedRequest = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const invoiceSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  settlementMethod: z.enum(['cash', 'bank', 'credit']),
  vaultId: z.string().uuid().optional(),
  bankAccountId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
  customerName: z.string().trim().max(160).default(''),
  customerIdNumber: z.string().trim().max(80).default(''),
  commissionMinor: z.number().int().min(0).safe().default(0),
  note: z.string().trim().max(1000).default(''),
  referenceNo: z.string().trim().max(120).default(''),
  referenceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  lines: z.array(z.object({
    currencyCode: z.string().regex(/^[A-Z]{3}$/),
    amountMinor: z.number().int().positive().safe(),
    rateToLocal: z.string().regex(/^\d{1,14}(\.\d{1,10})?$/),
    vaultAllocations: z.array(z.object({
      vaultId: z.string().uuid(),
      amountMinor: z.number().int().positive().safe()
    }).strict()).max(30).optional()
  }).strict()).min(1).max(30)
}).strict().superRefine((v, ctx) => {
  const d = new Date(`${v.businessDate}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v.businessDate) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['businessDate'], message: 'Invalid calendar date' });
  if (v.settlementMethod === 'cash' && (!v.vaultId || v.bankAccountId)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['vaultId'], message: 'اختر خزنة فقط للتسوية النقدية' });
  if (v.settlementMethod === 'bank' && (!v.bankAccountId || v.vaultId)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['bankAccountId'], message: 'اختر حساباً مصرفياً فقط للتسوية المصرفية' });
  if (v.settlementMethod === 'credit' && (!v.customerId || v.vaultId || v.bankAccountId)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['customerId'], message: 'البيع الآجل يتطلب عميلاً مسجلاً ولا يقبل خزنة أو مصرفاً' });
  if (v.settlementMethod !== 'credit' && v.customerId && !v.customerName) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['customerName'], message: 'اسم العميل مطلوب مع رقم العميل' });
  v.lines.forEach((line, index) => {
    if (v.settlementMethod === 'credit' && (!line.vaultAllocations || line.vaultAllocations.length === 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lines', index, 'vaultAllocations'], message: 'يجب توزيع كمية البند على خزنة واحدة على الأقل' });
    }
    if (v.settlementMethod !== 'credit' && line.vaultAllocations?.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lines', index, 'vaultAllocations'], message: 'توزيع الخزائن مخصص للفواتير الآجلة فقط' });
    }
    if (line.vaultAllocations) {
      const ids = line.vaultAllocations.map(a => a.vaultId);
      if (new Set(ids).size !== ids.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lines', index, 'vaultAllocations'], message: 'لا تكرر الخزنة داخل البند الواحد؛ اجمع الكمية في صف واحد' });
      const allocated = line.vaultAllocations.reduce((sum, a) => sum + BigInt(a.amountMinor), 0n);
      if (allocated !== BigInt(line.amountMinor)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lines', index, 'vaultAllocations'], message: 'مجموع توزيع الخزائن يجب أن يساوي كمية البند بالكامل' });
    }
  });
});
type InvoiceInput = z.infer<typeof invoiceSchema>;
const hashInput = (v: InvoiceInput) => createHash('sha256').update(JSON.stringify(v)).digest();
const hstr = (v: string | string[] | undefined) => typeof v === 'string' ? v : undefined;

async function csrf(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const cookies = parseCookieHeader(request.headers.cookie);
  const token = hstr(request.headers['x-csrf-token']);
  const ok = await verifySessionCsrf(request.auth!.sessionId, cookies.get('maadh_csrf'), token);
  if (!ok) await reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
  return ok;
}

/** Invoice posting: one DB transaction creates document, details, lines and ledger movement. */
export async function registerInvoiceRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: unknown }>('/api/v1/invoices', {
    preHandler: [requireSession, requireOfficePermission('invoices.create')],
    config: { rateLimit: { max: 15, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    if (!(await csrf(request, reply))) return;
    const parsed = invoiceSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_INVOICE', message: 'راجع بيانات الفاتورة', details: parsed.error.flatten() } });
    const input = parsed.data;
    const officeId = hstr(request.headers['x-office-id'])!;
    const actorId = (request as AuthenticatedRequest).auth.userId;
    const idemKey = hstr(request.headers['idempotency-key']);
    if (!idemKey || !/^[A-Za-z0-9._:-]{16,128}$/.test(idemKey)) return reply.code(400).send({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'مفتاح العملية مطلوب' } });
    const hash = hashInput(input);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`invoice:${officeId}:${input.businessDate}`]);
      const idemInsert = await client.query(`INSERT INTO idempotency_keys(office_id,actor_user_id,idempotency_key,request_hash)
        VALUES($1,$2,$3,$4) ON CONFLICT(office_id,actor_user_id,idempotency_key) DO NOTHING`, [officeId, actorId, idemKey, hash]);
      const idem = await client.query<{ request_hash: Buffer; response_status: number | null; response_body: unknown; completed_at: Date | null }>(
        `SELECT request_hash,response_status,response_body,completed_at FROM idempotency_keys WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`, [officeId, actorId, idemKey]);
      const prior = idem.rows[0];
      if (!prior || !prior.request_hash.equals(hash)) { await client.query('ROLLBACK'); return reply.code(409).send({ error: { code: 'IDEMPOTENCY_CONFLICT', message: 'مفتاح العملية مستخدم لبيانات مختلفة' } }); }
      if (idemInsert.rowCount === 0) {
        if (!prior.completed_at || !prior.response_body || !prior.response_status) { await client.query('ROLLBACK'); return reply.code(409).send({ error: { code: 'IDEMPOTENCY_INCOMPLETE', message: 'الطلب السابق غير مكتمل' } }); }
        await client.query('COMMIT'); return reply.code(prior.response_status).send(prior.response_body);
      }
      const officeResult = await client.query<{ local_currency_code: string; timezone: string }>('SELECT local_currency_code,timezone FROM offices WHERE id=$1 AND is_active=true', [officeId]);
      const office = officeResult.rows[0];
      if (!office) { await client.query('ROLLBACK'); return reply.code(404).send({ error: { code: 'OFFICE_NOT_FOUND', message: 'المكتب غير متاح' } }); }
      const officeDate = await client.query<{ today: string }>('SELECT (now() AT TIME ZONE $1)::date::text AS today', [office.timezone]);
      if (input.businessDate > officeDate.rows[0]!.today) { await client.query('ROLLBACK'); return reply.code(400).send({ error: { code: 'FUTURE_BUSINESS_DATE', message: 'لا يمكن إصدار فاتورة بتاريخ مستقبلي' } }); }
      const closing = await client.query<{ is_closed: boolean }>(`SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS is_closed`, [officeId, input.businessDate]);
      if (closing.rows[0]!.is_closed) { await client.query('ROLLBACK'); return reply.code(409).send({ error: { code: 'BUSINESS_DAY_CLOSED', message: 'اليوم مغلق ولا يمكن إصدار فواتير عليه' } }); }

      let settlementAccountId: string | null = null;
      if (input.settlementMethod === 'cash') {
        const v = await client.query<{ id: string; currency_code: string }>('SELECT id,currency_code FROM vaults WHERE id=$1 AND office_id=$2 AND is_active=true FOR UPDATE', [input.vaultId, officeId]);
        if (!v.rows[0] || v.rows[0].currency_code.trim() !== office.local_currency_code.trim()) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'INVALID_SETTLEMENT_VAULT', message: 'خزنة التسوية يجب أن تكون نشطة وبالعملة المحلية' } }); }
        settlementAccountId = v.rows[0].id;
      } else if (input.settlementMethod === 'bank') {
        const b = await client.query<{ id: string; currency_code: string }>('SELECT id,currency_code FROM bank_accounts WHERE id=$1 AND office_id=$2 AND is_active=true FOR UPDATE', [input.bankAccountId, officeId]);
        if (!b.rows[0] || b.rows[0].currency_code.trim() !== office.local_currency_code.trim()) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'INVALID_SETTLEMENT_BANK', message: 'الحساب المصرفي يجب أن يكون نشطاً وبالعملة المحلية' } }); }
        settlementAccountId = b.rows[0].id;
      }
      let customerName = input.customerName;
      let customerId: string | null = input.customerId ?? null;
      if (input.settlementMethod === 'credit') {
        const c = await client.query<{ id: string; name: string; id_number: string | null }>('SELECT id,name,id_number FROM customers WHERE id=$1 AND office_id=$2 AND is_active=true FOR UPDATE', [customerId, officeId]);
        if (!c.rows[0]) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'CUSTOMER_NOT_FOUND', message: 'العميل غير موجود أو غير نشط' } }); }
        customerName = c.rows[0].name;
      } else if (customerId) {
        const c = await client.query<{ name: string }>('SELECT name FROM customers WHERE id=$1 AND office_id=$2 AND is_active=true', [customerId, officeId]);
        if (!c.rows[0]) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'CUSTOMER_NOT_FOUND', message: 'العميل غير موجود أو غير نشط' } }); }
        customerName = c.rows[0].name;
      }

      // Credit invoices must explicitly allocate every sold currency amount to office vaults.
      // Lock all referenced vault rows in stable UUID order to serialize concurrent postings.
      const creditVaultIds = input.settlementMethod === 'credit'
        ? [...new Set(input.lines.flatMap(line => (line.vaultAllocations ?? []).map(a => a.vaultId)))].sort()
        : [];
      const lockedVaults = new Map<string, { currency_code: string; opening_balance_minor: string }>();
      if (creditVaultIds.length) {
        const locked = await client.query<{ id: string; currency_code: string; opening_balance_minor: string }>(
          `SELECT id,currency_code,opening_balance_minor::text FROM vaults
           WHERE office_id=$1 AND is_active=true AND id=ANY($2::uuid[])
           ORDER BY id FOR UPDATE`, [officeId, creditVaultIds]);
        for (const row of locked.rows) lockedVaults.set(row.id, row);
        if (lockedVaults.size !== creditVaultIds.length) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: { code: 'CREDIT_ALLOCATION_VAULT_INVALID', message: 'إحدى الخزائن المختارة غير موجودة أو غير نشطة في هذا المكتب' } });
        }
      }

      let totalLocal = BigInt(input.commissionMinor);
      const normalizedLines: Array<{ currency: string; amount: number; minorUnit: number; rate: string; localAmount: string }> = [];
      for (const line of input.lines) {
        const currency = await client.query<{ minor_unit: number; is_active: boolean }>('SELECT minor_unit,is_active FROM currencies WHERE code=$1', [line.currencyCode]);
        if (!currency.rows[0] || !currency.rows[0].is_active) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'CURRENCY_NOT_AVAILABLE', message: `العملة ${line.currencyCode} غير متاحة` } }); }
        const rate = line.currencyCode === office.local_currency_code.trim() ? '1' : line.rateToLocal;
        const local = await client.query<{ amount: string }>(`SELECT round($1::numeric * $2::numeric * power(10::numeric,$3::integer-$4::integer))::bigint::text AS amount`, [line.amountMinor, rate, (await client.query<{ minor_unit: number }>('SELECT minor_unit FROM currencies WHERE code=$1', [office.local_currency_code])).rows[0]!.minor_unit, currency.rows[0].minor_unit]);
        const localAmount = local.rows[0]!.amount;
        if (BigInt(localAmount) <= 0n) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'INVALID_LINE_VALUE', message: 'قيمة أحد البنود أقل من وحدة العملة المحلية' } }); }
        totalLocal += BigInt(localAmount);
        normalizedLines.push({ currency: line.currencyCode, amount: line.amountMinor, minorUnit: currency.rows[0].minor_unit, rate, localAmount });
      }
      if (input.settlementMethod === 'credit') {
        const requiredByVault = new Map<string, bigint>();
        for (const line of input.lines) {
          for (const allocation of line.vaultAllocations ?? []) {
            const vault = lockedVaults.get(allocation.vaultId)!;
            if (vault.currency_code.trim() !== line.currencyCode) {
              await client.query('ROLLBACK');
              return reply.code(422).send({ error: { code: 'CREDIT_ALLOCATION_CURRENCY_MISMATCH', message: 'عملة الخزنة لا تطابق عملة بند الفاتورة' } });
            }
            requiredByVault.set(allocation.vaultId, (requiredByVault.get(allocation.vaultId) ?? 0n) + BigInt(allocation.amountMinor));
          }
        }
        for (const [vaultId, required] of requiredByVault) {
          const vault = lockedVaults.get(vaultId)!;
          const balance = await client.query<{ balance_minor: string }>(
            `SELECT ($3::bigint + COALESCE(sum(m.amount_minor),0))::text AS balance_minor
             FROM account_movements m
             WHERE m.office_id=$1 AND m.account_kind='vault' AND m.account_id=$2 AND m.currency_code=$4`,
            [officeId, vaultId, vault.opening_balance_minor, vault.currency_code]);
          if (BigInt(balance.rows[0]!.balance_minor) < required) {
            await client.query('ROLLBACK');
            return reply.code(409).send({ error: { code: 'CREDIT_ALLOCATION_INSUFFICIENT_BALANCE', message: 'رصيد إحدى الخزائن غير كافٍ للكمية المطلوبة' } });
          }
        }
      }
      if (totalLocal <= 0n || totalLocal > 9_000_000_000_000_000n) { await client.query('ROLLBACK'); return reply.code(422).send({ error: { code: 'INVOICE_TOTAL_INVALID', message: 'إجمالي الفاتورة غير صالح' } }); }
      const year = Number(input.businessDate.slice(0, 4));
      const seq = await client.query<{ last_value: string }>(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value) VALUES($1,'invoice',$2,1) ON CONFLICT(office_id,document_type,sequence_year) DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`, [officeId, year]);
      const documentNo = `INV-${year}-${seq.rows[0]!.last_value.padStart(6, '0')}`;
      const doc = await client.query<{ id: string }>(`INSERT INTO financial_documents(office_id,document_type,document_no,business_date,status,customer_id,settlement_method,description,idempotency_key,created_by,posted_at)
        VALUES($1,'invoice',$2,$3,'posted',$4,$5,$6,$7,$8,now()) RETURNING id`, [officeId, documentNo, input.businessDate, customerId, input.settlementMethod, input.note || `فاتورة ${customerName}`, `${actorId}:${idemKey}`, actorId]);
      const documentId = doc.rows[0]!.id;
      await client.query(`INSERT INTO invoice_details(office_id,document_id,settlement_method,vault_id,bank_account_id,customer_id,customer_name_snapshot,customer_id_number_snapshot,commission_minor,total_local_minor,reference_no,reference_date,bank_status,note)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [officeId, documentId, input.settlementMethod, input.settlementMethod === 'cash' ? settlementAccountId : null, input.settlementMethod === 'bank' ? settlementAccountId : null, customerId, customerName, input.customerIdNumber, input.commissionMinor, totalLocal.toString(), input.referenceNo || null, input.referenceDate ?? null, input.settlementMethod === 'bank' ? 'completed' : null, input.note]);
      for (let i = 0; i < normalizedLines.length; i++) {
        const l = normalizedLines[i]!;
        await client.query(`INSERT INTO invoice_lines(office_id,invoice_id,line_no,currency_code,amount_minor,currency_minor_unit,rate_to_local,local_amount_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [officeId, documentId, i + 1, l.currency, l.amount, l.minorUnit, l.rate, l.localAmount]);
        if (input.settlementMethod === 'credit') {
          for (const allocation of input.lines[i]!.vaultAllocations ?? []) {
            await client.query(`INSERT INTO invoice_vault_allocations
              (office_id,invoice_id,line_no,vault_id,currency_code,amount_minor)
              VALUES($1,$2,$3,$4,$5,$6)`,
            [officeId, documentId, i + 1, allocation.vaultId, l.currency, allocation.amountMinor]);
            await client.query(`INSERT INTO account_movements
              (office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by)
              VALUES($1,$2,'vault',$3,$4,$5,'invoice_credit_vault_out',($6::date::timestamp AT TIME ZONE $7),$8)`,
            [officeId, documentId, allocation.vaultId, l.currency, (-BigInt(allocation.amountMinor)).toString(), input.businessDate, office.timezone, actorId]);
          }
        }
      }
      if (input.settlementMethod === 'cash' || input.settlementMethod === 'bank') {
        await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by)
          VALUES($1,$2,$3,$4,$5,$6,'invoice_settlement',($7::date::timestamp AT TIME ZONE $8),$9)`, [officeId, documentId, input.settlementMethod === 'cash' ? 'vault' : 'bank', settlementAccountId, office.local_currency_code, totalLocal.toString(), input.businessDate, office.timezone, actorId]);
      } else {
        await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by)
          VALUES($1,$2,'customer',$3,$4,$5,'invoice_credit',($6::date::timestamp AT TIME ZONE $7),$8)`, [officeId, documentId, customerId, office.local_currency_code, (-totalLocal).toString(), input.businessDate, office.timezone, actorId]);
      }
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data) VALUES($1,$2,'invoice.posted','financial_document',$3,$4::jsonb)`, [officeId, actorId, documentId, JSON.stringify({ documentNo, settlementMethod: input.settlementMethod, totalLocalMinor: totalLocal.toString(), lineCount: normalizedLines.length, vaultAllocationCount: input.settlementMethod === 'credit' ? input.lines.reduce((n, line) => n + (line.vaultAllocations?.length ?? 0), 0) : 0, businessDate: input.businessDate })]);
      const body = { ok: true, document: { id: documentId, documentNo, type: 'invoice', businessDate: input.businessDate, settlementMethod: input.settlementMethod, totalLocalMinor: totalLocal.toString(), currencyCode: office.local_currency_code.trim() } };
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now() WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`, [officeId, actorId, idemKey, JSON.stringify(body)]);
      await client.query('COMMIT');
      return reply.code(201).send(body);
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error({ err: error }, 'Invoice posting failed');
      return reply.code(500).send({ error: { code: 'INVOICE_POST_FAILED', message: 'تعذر ترحيل الفاتورة؛ لم يتم اعتماد أي حركة جزئية' } });
    } finally { client.release(); }
  });
}
