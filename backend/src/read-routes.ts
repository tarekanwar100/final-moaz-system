import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import { requireOfficePermission, requireSession } from './auth-routes.js';

type OfficeRequest = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const listQuerySchema = z.object({
  from: z.string().regex(datePattern).optional(),
  to: z.string().regex(datePattern).optional(),
  type: z.enum(['cash_receipt', 'cash_payment', 'invoice', 'vault_transfer', 'bank_transfer']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(10000).default(0)
}).strict().superRefine((q, ctx) => {
  if (q.from && q.to && q.from > q.to) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['from'], message: 'تاريخ البداية يجب ألا يتجاوز تاريخ النهاية' });
});

function officeId(request: FastifyRequest): string {
  return request.headers['x-office-id'] as string;
}

export async function registerReadRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/invoice-lookups', {
    preHandler: [requireSession, async (request, reply) => {
      const office = officeId(request);
      const membership = (request as OfficeRequest).auth.offices.find(o => o.id === office);
      const allowed = ['invoices.create','currency_exchange.create','transactions.create','inter_office_transfers.send','inter_office_transfers.receive']
        .some(permission => membership?.permissions.includes(permission));
      if (!membership || !allowed) return reply.code(403).send({ error: { code: 'OFFICE_PERMISSION_REQUIRED', message: 'ليس لديك صلاحية الوصول إلى بيانات العمليات' } });
    }]
  }, async (request) => {
    const office = officeId(request);
    const [vaults, banks, customers, currencies] = await Promise.all([
      pool.query('SELECT id,code,name,currency_code FROM vaults WHERE office_id=$1 AND is_active=true ORDER BY code', [office]),
      pool.query('SELECT id,code,bank_name,account_label,currency_code FROM bank_accounts WHERE office_id=$1 AND is_active=true ORDER BY code', [office]),
      pool.query('SELECT id,customer_no,name,id_number FROM customers WHERE office_id=$1 AND is_active=true ORDER BY lower(name) LIMIT 500', [office]),
      pool.query('SELECT code,minor_unit FROM currencies WHERE is_active=true ORDER BY code')
    ]);
    return {
      vaults: vaults.rows.map((v: any) => ({ id:v.id, code:v.code, name:v.name, currencyCode:String(v.currency_code).trim() })),
      bankAccounts: banks.rows.map((b: any) => ({ id:b.id, code:b.code, bankName:b.bank_name, accountLabel:b.account_label, currencyCode:String(b.currency_code).trim() })),
      customers: customers.rows.map((c: any) => ({ id:c.id, customerNo:c.customer_no, name:c.name, idNumber:c.id_number })),
      currencies: currencies.rows.map((c: any) => ({ code:String(c.code).trim(), minorUnit:c.minor_unit }))
    };
  });
  app.get('/api/v1/vaults', {
    preHandler: [requireSession, requireOfficePermission('vaults.read')]
  }, async (request) => {
    const office = officeId(request);
    const result = await pool.query<{
      id: string; code: string; name: string; currency_code: string; local_currency_code: string;
      opening_balance_minor: string; movement_total_minor: string; balance_minor: string;
    }>(`
      SELECT v.id, v.code, v.name, v.currency_code, o.local_currency_code,
        v.opening_balance_minor::text,
        COALESCE(SUM(m.amount_minor),0)::text AS movement_total_minor,
        (v.opening_balance_minor + COALESCE(SUM(m.amount_minor),0))::text AS balance_minor
      FROM vaults v JOIN offices o ON o.id=v.office_id
      LEFT JOIN account_movements m ON m.office_id=v.office_id
        AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code
      WHERE v.office_id=$1 AND v.is_active=true
      GROUP BY v.id, o.local_currency_code ORDER BY v.code`, [office]);
    return { vaults: result.rows.map((v) => ({
      id: v.id, code: v.code, name: v.name, currencyCode: v.currency_code.trim(),
      localCurrencyCode: v.local_currency_code.trim(), openingBalanceMinor: v.opening_balance_minor,
      movementTotalMinor: v.movement_total_minor,
      balanceMinor: v.balance_minor
    })) };
  });

  app.get<{ Querystring: Record<string, unknown> }>('/api/v1/transactions', {
    preHandler: [requireSession, requireOfficePermission('transactions.read')]
  }, async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_FILTER', message: 'فلاتر البحث غير صحيحة', details: parsed.error.flatten() } });
    const q = parsed.data;
    const office = officeId(request);
    const result = await pool.query<{
      id: string; document_no: string; document_type: string; business_date: string;
      status: string; description: string | null; created_at: Date; created_by_name: string;
      transaction_type: string | null; source_kind: string | null; currency_code: string | null;
      amount_minor: string | null; vault_name: string | null; bank_label: string | null;
      invoice_total_minor: string | null; invoice_customer: string | null;
      transfer_amount_minor: string | null; transfer_currency_code: string | null;
    }>(`
      SELECT d.id, d.document_no, d.document_type, d.business_date::text, d.status,
        d.description, d.created_at, u.display_name AS created_by_name,
        rp.transaction_type, rp.source_kind, rp.currency_code,
        rp.amount_minor::text, v.name AS vault_name,
        CASE WHEN rp.bank_account_id IS NOT NULL THEN b.bank_name || ' - ' || b.account_label END AS bank_label,
        i.total_local_minor::text AS invoice_total_minor, i.customer_name_snapshot AS invoice_customer,
        COALESCE(vt.from_amount_minor, bt.amount_minor)::text AS transfer_amount_minor,
        COALESCE(vt.from_currency_code, bt.currency_code) AS transfer_currency_code
      FROM financial_documents d
      JOIN app_users u ON u.id=d.created_by
      LEFT JOIN receipt_payment_details rp ON rp.office_id=d.office_id AND rp.document_id=d.id
      LEFT JOIN vaults v ON v.office_id=rp.office_id AND v.id=rp.vault_id
      LEFT JOIN bank_accounts b ON b.office_id=rp.office_id AND b.id=rp.bank_account_id
      LEFT JOIN invoice_details i ON i.office_id=d.office_id AND i.document_id=d.id
      LEFT JOIN vault_transfer_details vt ON vt.office_id=d.office_id AND vt.document_id=d.id
      LEFT JOIN bank_transfer_details bt ON bt.office_id=d.office_id AND bt.document_id=d.id
      WHERE d.office_id=$1
        AND ($2::date IS NULL OR d.business_date >= $2::date)
        AND ($3::date IS NULL OR d.business_date <= $3::date)
        AND ($4::text IS NULL OR d.document_type=$4)
      ORDER BY d.business_date DESC, d.created_at DESC, d.id DESC
      LIMIT $5 OFFSET $6`, [office, q.from ?? null, q.to ?? null, q.type ?? null, q.limit, q.offset]);
    return { transactions: result.rows.map((d) => ({
      id: d.id, documentNo: d.document_no, type: d.document_type,
      businessDate: d.business_date, status: d.status, description: d.description,
      createdAt: d.created_at, createdBy: d.created_by_name,
      settlement: d.transaction_type ? {
        type: d.transaction_type, source: d.source_kind,
        currencyCode: d.currency_code?.trim() ?? null, amountMinor: d.amount_minor,
        vaultName: d.vault_name, bankLabel: d.bank_label
      } : null,
      invoice: d.invoice_total_minor ? { totalLocalMinor: d.invoice_total_minor, customerName: d.invoice_customer } : null,
      transfer: d.transfer_amount_minor ? { amountMinor: d.transfer_amount_minor, currencyCode: d.transfer_currency_code?.trim() ?? null } : null
    })), pagination: { limit: q.limit, offset: q.offset, returned: result.rowCount ?? 0 } };
  });

  app.get<{ Params: { documentId: string } }>('/api/v1/transactions/:documentId', {
    preHandler: [requireSession, requireOfficePermission('transactions.read')]
  }, async (request, reply) => {
    const id = z.string().uuid().safeParse(request.params.documentId);
    if (!id.success) return reply.code(400).send({ error: { code: 'INVALID_DOCUMENT_ID', message: 'رقم المستند غير صحيح' } });
    const office = officeId(request);
    const result = await pool.query(`
      SELECT d.id, d.document_no, d.document_type, d.business_date::text, d.status,
        d.description, d.created_at, d.posted_at, u.display_name AS created_by_name,
        rp.transaction_type, rp.source_kind, rp.currency_code, rp.amount_minor::text,
        rp.rate_to_local::text, rp.local_amount_minor::text, rp.note,
        v.id AS vault_id, v.name AS vault_name,
        i.settlement_method AS invoice_settlement_method, i.total_local_minor::text AS invoice_total_local_minor,
        i.customer_name_snapshot AS invoice_customer_name, i.note AS invoice_note,
        vt.from_amount_minor::text AS vault_transfer_from_amount, vt.from_currency_code AS vault_transfer_from_currency,
        vt.to_amount_minor::text AS vault_transfer_to_amount, vt.to_currency_code AS vault_transfer_to_currency,
        vt.rate::text AS vault_transfer_rate, fv.name AS from_vault_name, tv.name AS to_vault_name,
        bt.amount_minor::text AS bank_transfer_amount, bt.currency_code AS bank_transfer_currency,
        bt.reference_no AS bank_transfer_reference, bt.note AS bank_transfer_note,
        bt.from_account_kind AS bank_transfer_from_kind, bt.from_vault_id, bt.from_bank_account_id,
        bt.to_account_kind AS bank_transfer_to_kind, bt.to_vault_id, bt.to_bank_account_id,
        COALESCE(bfv.name, bfb.bank_name || ' - ' || bfb.account_label) AS bank_transfer_from_label,
        COALESCE(btv.name, btb.bank_name || ' - ' || btb.account_label) AS bank_transfer_to_label
      FROM financial_documents d
      JOIN app_users u ON u.id=d.created_by
      LEFT JOIN receipt_payment_details rp ON rp.office_id=d.office_id AND rp.document_id=d.id
      LEFT JOIN vaults v ON v.office_id=rp.office_id AND v.id=rp.vault_id
      LEFT JOIN invoice_details i ON i.office_id=d.office_id AND i.document_id=d.id
      LEFT JOIN vault_transfer_details vt ON vt.office_id=d.office_id AND vt.document_id=d.id
      LEFT JOIN vaults fv ON fv.office_id=vt.office_id AND fv.id=vt.from_vault_id
      LEFT JOIN vaults tv ON tv.office_id=vt.office_id AND tv.id=vt.to_vault_id
      LEFT JOIN bank_transfer_details bt ON bt.office_id=d.office_id AND bt.document_id=d.id
      LEFT JOIN vaults bfv ON bfv.office_id=bt.office_id AND bfv.id=bt.from_vault_id
      LEFT JOIN bank_accounts bfb ON bfb.office_id=bt.office_id AND bfb.id=bt.from_bank_account_id
      LEFT JOIN vaults btv ON btv.office_id=bt.office_id AND btv.id=bt.to_vault_id
      LEFT JOIN bank_accounts btb ON btb.office_id=bt.office_id AND btb.id=bt.to_bank_account_id
      WHERE d.office_id=$1 AND d.id=$2`, [office, id.data]);
    if (!result.rows[0]) return reply.code(404).send({ error: { code: 'DOCUMENT_NOT_FOUND', message: 'المستند غير موجود' } });
    const movements = await pool.query(`SELECT account_kind, currency_code, amount_minor::text, movement_kind, effective_at
      FROM account_movements WHERE office_id=$1 AND document_id=$2 ORDER BY created_at`, [office, id.data]);
    const invoiceLines = await pool.query(`SELECT line_no, currency_code, amount_minor::text, rate_to_local::text, local_amount_minor::text
      FROM invoice_lines WHERE office_id=$1 AND invoice_id=$2 ORDER BY line_no`, [office, id.data]);
    const invoiceAllocations = await pool.query(`SELECT a.line_no, a.vault_id, v.code AS vault_code, v.name AS vault_name,
        a.currency_code, a.amount_minor::text
      FROM invoice_vault_allocations a
      JOIN vaults v ON v.office_id=a.office_id AND v.id=a.vault_id
      WHERE a.office_id=$1 AND a.invoice_id=$2
      ORDER BY a.line_no, v.code`, [office, id.data]);
    return { document: result.rows[0], movements: movements.rows, invoiceLines: invoiceLines.rows, invoiceVaultAllocations: invoiceAllocations.rows };
  });
}
