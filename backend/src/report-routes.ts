import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import { requireOfficePermission, requireSession } from './auth-routes.js';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const officeOf = (request: FastifyRequest) => request.headers['x-office-id'] as string;
const periodBaseSchema = z.object({
  from: z.string().regex(datePattern).optional(),
  to: z.string().regex(datePattern).optional()
}).strict();

const validatePeriodRange = (value: { from?: string | undefined; to?: string | undefined }, ctx: z.RefinementCtx) => {
  if (value.from && value.to && value.from > value.to) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['from'], message: 'تاريخ البداية يجب ألا يتجاوز تاريخ النهاية' });
  }
};

const periodSchema = periodBaseSchema.superRefine(validatePeriodRange);

function invalid(reply: any) {
  return reply.code(400).send({ error: { code: 'INVALID_REPORT_FILTER', message: 'فلاتر التقرير غير صحيحة' } });
}

export async function registerReportRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/dashboard/summary', {
    preHandler: [requireSession, requireOfficePermission('dashboard.read')]
  }, async (request) => {
    const office = officeOf(request);
    const [documents, customers, balances, pending] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS total_documents,
        COUNT(*) FILTER (WHERE d.business_date=(now() AT TIME ZONE o.timezone)::date)::int AS today_documents,
        COUNT(*) FILTER (WHERE d.status='posted' AND d.business_date=(now() AT TIME ZONE o.timezone)::date)::int AS today_posted
        FROM financial_documents d JOIN offices o ON o.id=d.office_id WHERE d.office_id=$1`, [office]),
      pool.query(`SELECT COUNT(*)::int AS total_customers,
        COUNT(*) FILTER (WHERE is_active)::int AS active_customers
        FROM customers WHERE office_id=$1`, [office]),
      pool.query(`WITH balances AS (
        SELECT 'vault'::text AS account_kind, v.currency_code,
          v.opening_balance_minor + COALESCE(SUM(m.amount_minor),0) AS balance_minor
        FROM vaults v LEFT JOIN account_movements m ON m.office_id=v.office_id AND m.account_kind='vault'
          AND m.account_id=v.id AND m.currency_code=v.currency_code
        WHERE v.office_id=$1 GROUP BY v.office_id,v.id
        UNION ALL
        SELECT 'bank', b.currency_code,
          b.opening_balance_minor + COALESCE(SUM(m.amount_minor),0)
        FROM bank_accounts b LEFT JOIN account_movements m ON m.office_id=b.office_id AND m.account_kind='bank'
          AND m.account_id=b.id AND m.currency_code=b.currency_code
        WHERE b.office_id=$1 GROUP BY b.office_id,b.id
        UNION ALL
        SELECT 'customer', m.currency_code, SUM(m.amount_minor)
        FROM account_movements m JOIN customers c ON c.office_id=m.office_id AND c.id=m.account_id
        WHERE m.office_id=$1 AND m.account_kind='customer' GROUP BY m.currency_code
      ) SELECT currency_code,
        COALESCE(SUM(balance_minor) FILTER (WHERE account_kind='vault'),0)::text AS vault_balance_minor,
        COALESCE(SUM(balance_minor) FILTER (WHERE account_kind='bank'),0)::text AS bank_balance_minor,
        COALESCE(SUM(balance_minor) FILTER (WHERE account_kind='customer'),0)::text AS customer_balance_minor
        FROM balances GROUP BY currency_code ORDER BY currency_code`, [office]),
      pool.query(`SELECT COUNT(*)::int AS pending_bank_transfers FROM bank_transfer_details bt
        JOIN financial_documents d ON d.office_id=bt.office_id AND d.id=bt.document_id
        WHERE bt.office_id=$1 AND d.status='posted'
          AND EXISTS (SELECT 1 FROM bank_transfer_events e WHERE e.office_id=bt.office_id AND e.document_id=bt.document_id AND e.event_type='created')
          AND NOT EXISTS (SELECT 1 FROM bank_transfer_events e WHERE e.office_id=bt.office_id AND e.document_id=bt.document_id AND e.event_type IN ('confirmed','returned','cancelled','reversed'))`, [office])
    ]);
    return {
      documents: documents.rows[0],
      customers: customers.rows[0],
      balancesByCurrency: balances.rows.map((row: any) => ({
        currencyCode: String(row.currency_code).trim(), vaultBalanceMinor: row.vault_balance_minor,
        bankBalanceMinor: row.bank_balance_minor, customerNetBalanceMinor: row.customer_balance_minor
      })),
      pendingBankTransfers: pending.rows[0]?.pending_bank_transfers ?? 0
    };
  });

  app.get('/api/v1/reports/account-balances', {
    preHandler: [requireSession, requireOfficePermission('reports.read')]
  }, async (request) => {
    const office = officeOf(request);
    const [vaults, banks, customers] = await Promise.all([
      pool.query(`SELECT v.id,v.code,v.name,v.currency_code,
        (v.opening_balance_minor+COALESCE(SUM(m.amount_minor),0))::text AS balance_minor,v.is_active
        FROM vaults v LEFT JOIN account_movements m ON m.office_id=v.office_id AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code
        WHERE v.office_id=$1 GROUP BY v.office_id,v.id ORDER BY v.code`, [office]),
      pool.query(`SELECT b.id,b.code,b.bank_name,b.account_label,b.currency_code,
        (b.opening_balance_minor+COALESCE(SUM(m.amount_minor),0))::text AS balance_minor,b.is_active
        FROM bank_accounts b LEFT JOIN account_movements m ON m.office_id=b.office_id AND m.account_kind='bank' AND m.account_id=b.id AND m.currency_code=b.currency_code
        WHERE b.office_id=$1 GROUP BY b.office_id,b.id ORDER BY b.code`, [office]),
      pool.query(`SELECT c.id,c.customer_no,c.name,m.currency_code,SUM(m.amount_minor)::text AS balance_minor
        FROM customers c JOIN account_movements m ON m.office_id=c.office_id AND m.account_kind='customer' AND m.account_id=c.id
        WHERE c.office_id=$1 GROUP BY c.office_id,c.id,m.currency_code ORDER BY lower(c.name),m.currency_code`, [office])
    ]);
    return {
      vaults: vaults.rows.map((r: any) => ({ ...r, currency_code: String(r.currency_code).trim() })),
      bankAccounts: banks.rows.map((r: any) => ({ ...r, currency_code: String(r.currency_code).trim() })),
      customers: customers.rows.map((r: any) => ({ ...r, currency_code: String(r.currency_code).trim() }))
    };
  });

  app.get('/api/v1/reports/movements', {
    preHandler: [requireSession, requireOfficePermission('reports.read')]
  }, async (request, reply) => {
    const parsed = periodBaseSchema.extend({
      accountKind: z.enum(['vault', 'bank', 'customer']).optional(),
      currencyCode: z.string().length(3).toUpperCase().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
      offset: z.coerce.number().int().min(0).max(20000).default(0)
    }).strict().superRefine(validatePeriodRange).safeParse(request.query);
    if (!parsed.success) return invalid(reply);
    const q = parsed.data;
    const result = await pool.query(`SELECT m.id,m.document_id,d.document_no,d.document_type,d.business_date::text,
      m.account_kind,m.account_id,m.currency_code,m.amount_minor::text,m.movement_kind,m.effective_at,
      c.name AS customer_name,v.name AS vault_name,
      CASE WHEN b.id IS NOT NULL THEN b.bank_name || ' - ' || b.account_label END AS bank_label
      FROM account_movements m JOIN financial_documents d ON d.office_id=m.office_id AND d.id=m.document_id
      LEFT JOIN customers c ON m.account_kind='customer' AND c.office_id=m.office_id AND c.id=m.account_id
      LEFT JOIN vaults v ON m.account_kind='vault' AND v.office_id=m.office_id AND v.id=m.account_id
      LEFT JOIN bank_accounts b ON m.account_kind='bank' AND b.office_id=m.office_id AND b.id=m.account_id
      WHERE m.office_id=$1 AND ($2::date IS NULL OR d.business_date >= $2::date)
        AND ($3::date IS NULL OR d.business_date <= $3::date)
        AND ($4::text IS NULL OR m.account_kind=$4)
        AND ($5::char(3) IS NULL OR m.currency_code=$5)
      ORDER BY d.business_date DESC,m.created_at DESC,m.id DESC LIMIT $6 OFFSET $7`,
      [officeOf(request), q.from ?? null, q.to ?? null, q.accountKind ?? null, q.currencyCode ?? null, q.limit, q.offset]);
    return { movements: result.rows, pagination: { limit: q.limit, offset: q.offset, returned: result.rowCount ?? 0 } };
  });

  app.get('/api/v1/reports/movements/export', {
    preHandler: [requireSession, requireOfficePermission('reports.read')]
  }, async (request, reply) => {
    const parsed = periodBaseSchema.extend({
      accountKind: z.enum(['vault', 'bank', 'customer']).optional(),
      accountId: z.string().uuid().optional(),
      currencyCode: z.string().length(3).regex(/^[A-Z]{3}$/).optional()
    }).strict().superRefine(validatePeriodRange).safeParse(request.query);
    if (!parsed.success) return invalid(reply);
    const q = parsed.data;
    if (q.accountId && !q.accountKind) {
      return reply.code(400).send({ error: { code: 'ACCOUNT_KIND_REQUIRED', message: 'نوع الحساب مطلوب عند تحديد حساب بعينه' } });
    }
    const result = await pool.query(`SELECT m.id,m.document_id,d.document_no,d.document_type,
      d.business_date::text AS business_date,m.account_kind,m.account_id,m.currency_code,
      m.amount_minor::text AS amount_minor,m.movement_kind,m.effective_at,
      c.customer_no,c.name AS customer_name,v.code AS vault_code,v.name AS vault_name,
      b.code AS bank_code,b.bank_name,b.account_label AS bank_label
      FROM account_movements m JOIN financial_documents d
        ON d.office_id=m.office_id AND d.id=m.document_id
      LEFT JOIN customers c ON m.account_kind='customer' AND c.office_id=m.office_id AND c.id=m.account_id
      LEFT JOIN vaults v ON m.account_kind='vault' AND v.office_id=m.office_id AND v.id=m.account_id
      LEFT JOIN bank_accounts b ON m.account_kind='bank' AND b.office_id=m.office_id AND b.id=m.account_id
      WHERE m.office_id=$1 AND ($2::date IS NULL OR d.business_date >= $2::date)
        AND ($3::date IS NULL OR d.business_date <= $3::date)
        AND ($4::text IS NULL OR m.account_kind=$4)
        AND ($5::uuid IS NULL OR m.account_id=$5::uuid)
        AND ($6::char(3) IS NULL OR m.currency_code=$6)
      ORDER BY d.business_date,m.created_at,m.id LIMIT 50001`,
      [officeOf(request), q.from ?? null, q.to ?? null, q.accountKind ?? null,
       q.accountId ?? null, q.currencyCode ?? null]);
    if (result.rows.length > 50000) {
      return reply.code(413).send({ error: { code: 'EXPORT_TOO_LARGE', message: 'نتائج التصدير أكبر من 50000 حركة؛ ضيّق الفترة أو حدّد حسابًا بعينه' } });
    }
    const columns = [
      ['business_date', 'تاريخ العمل'], ['document_no', 'رقم المستند'], ['document_type', 'نوع المستند'],
      ['account_kind', 'نوع الحساب'], ['account_id', 'معرّف الحساب'], ['customer_no', 'رقم العميل'],
      ['customer_name', 'اسم العميل'], ['vault_code', 'كود الخزنة'], ['vault_name', 'اسم الخزنة'],
      ['bank_code', 'كود البنك'], ['bank_name', 'اسم البنك'], ['bank_label', 'الحساب البنكي'],
      ['currency_code', 'العملة'], ['amount_minor', 'المبلغ بالوحدات الصغرى'],
      ['movement_kind', 'نوع الحركة'], ['effective_at', 'وقت التسجيل']
    ] as const;
    const csvCell = (value: unknown): string => {
      let text = value == null ? '' : value instanceof Date ? value.toISOString() : String(value);
      // Prevent spreadsheet formula execution when CSV is opened in Excel/LibreOffice.
      if (/^[\s\u0000-\u001f]*[=+@]/.test(text) || /^-[=+@]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const csv = '\ufeff' + [columns.map(([, label]) => csvCell(label)).join(','),
      ...result.rows.map((row: Record<string, unknown>) => columns.map(([key]) => csvCell(row[key])).join(','))
    ].join('\r\n');
    const suffix = q.from || q.to ? `${q.from ?? 'start'}_${q.to ?? 'today'}` : 'all-dates';
    return reply.header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="maadh-account-movements-${suffix}.csv"`)
      .header('Cache-Control', 'no-store')
      .send(csv);
  });

  app.get('/api/v1/reports/daily-document-summary', {
    preHandler: [requireSession, requireOfficePermission('reports.read')]
  }, async (request, reply) => {
    const parsed = periodSchema.safeParse(request.query);
    if (!parsed.success) return invalid(reply);
    const result = await pool.query(`SELECT business_date::text,document_type,status,COUNT(*)::int AS document_count
      FROM financial_documents WHERE office_id=$1
        AND ($2::date IS NULL OR business_date >= $2::date)
        AND ($3::date IS NULL OR business_date <= $3::date)
      GROUP BY business_date,document_type,status ORDER BY business_date DESC,document_type,status`,
      [officeOf(request), parsed.data.from ?? null, parsed.data.to ?? null]);
    return { dailySummary: result.rows };
  });
}
