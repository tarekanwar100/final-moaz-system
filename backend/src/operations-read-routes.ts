import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import { requireOfficePermission, requireSession } from './auth-routes.js';
const officeOf = (r: FastifyRequest) => r.headers['x-office-id'] as string;
export async function registerOperationsReadRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/cash-closings', { preHandler: [requireSession, requireOfficePermission('cash_closing.read')] }, async (request, reply) => {
    const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }).strict().safeParse(request.query);
    if (!q.success || (q.data.from && q.data.to && q.data.from > q.data.to)) return reply.code(400).send({ error: { code: 'INVALID_CLOSING_FILTER', message: 'فلاتر الإغلاق غير صحيحة' } });
    const result = await pool.query(`SELECT c.id,c.business_date::text,c.status,c.closed_at,c.reopened_at,c.reopen_reason,u.display_name AS closed_by_name,ru.display_name AS reopened_by_name,COUNT(l.vault_id)::int AS vault_count,COALESCE(SUM(l.difference_minor),0)::text AS total_difference_minor FROM cash_closings c JOIN app_users u ON u.id=c.closed_by LEFT JOIN app_users ru ON ru.id=c.reopened_by LEFT JOIN cash_closing_lines l ON l.office_id=c.office_id AND l.closing_id=c.id WHERE c.office_id=$1 AND ($2::date IS NULL OR c.business_date >= $2::date) AND ($3::date IS NULL OR c.business_date <= $3::date) GROUP BY c.id,u.display_name,ru.display_name ORDER BY c.business_date DESC,c.closed_at DESC LIMIT $4`, [officeOf(request), q.data.from ?? null, q.data.to ?? null, q.data.limit]);
    return { closings: result.rows.map((r: any) => ({ id: r.id, businessDate: r.business_date, status: r.status, closedAt: r.closed_at, reopenedAt: r.reopened_at, reopenReason: r.reopen_reason, closedBy: r.closed_by_name, reopenedBy: r.reopened_by_name, vaultCount: r.vault_count, totalDifferenceMinor: r.total_difference_minor })) };
  });
  app.get('/api/v1/cash-closings/:closingId', { preHandler: [requireSession, requireOfficePermission('cash_closing.read')] }, async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as any).closingId); if (!id.success) return reply.code(400).send({ error: { code: 'INVALID_CLOSING_ID', message: 'رقم الإغلاق غير صحيح' } });
    const office = officeOf(request); const head = await pool.query(`SELECT id,business_date::text,status,closed_at,reopened_at,reopen_reason FROM cash_closings WHERE office_id=$1 AND id=$2`, [office, id.data]);
    if (!head.rows[0]) return reply.code(404).send({ error: { code: 'CLOSING_NOT_FOUND', message: 'الإغلاق غير موجود' } });
    const lines = await pool.query(`SELECT l.vault_id,v.code AS vault_code,v.name AS vault_name,l.currency_code,l.expected_minor::text,l.counted_minor::text,l.difference_minor::text,l.note,l.signed_by FROM cash_closing_lines l JOIN vaults v ON v.office_id=l.office_id AND v.id=l.vault_id WHERE l.office_id=$1 AND l.closing_id=$2 ORDER BY v.code`, [office, id.data]);
    const events = await pool.query(`SELECT e.event_type,e.reason,e.occurred_at,u.display_name FROM cash_closing_events e JOIN app_users u ON u.id=e.actor_user_id WHERE e.office_id=$1 AND e.closing_id=$2 ORDER BY e.occurred_at,e.id`, [office, id.data]);
    return { closing: head.rows[0], lines: lines.rows, events: events.rows };
  });
  app.get('/api/v1/banks/:bankAccountId/reconciliations', { preHandler: [requireSession, requireOfficePermission('banks.read')] }, async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as any).bankAccountId); if (!id.success) return reply.code(400).send({ error: { code: 'INVALID_BANK_ACCOUNT_ID', message: 'رقم الحساب البنكي غير صحيح' } });
    const result = await pool.query(`SELECT r.id,r.statement_from::text,r.statement_to::text,r.opening_balance_minor::text,r.closing_balance_minor::text,r.status,r.created_at,r.completed_at,u.display_name AS created_by,COUNT(l.line_no)::int AS line_count,COUNT(l.line_no) FILTER(WHERE l.matched)::int AS matched_count FROM bank_reconciliations r JOIN app_users u ON u.id=r.created_by LEFT JOIN bank_reconciliation_lines l ON l.office_id=r.office_id AND l.reconciliation_id=r.id WHERE r.office_id=$1 AND r.bank_account_id=$2 GROUP BY r.id,u.display_name ORDER BY r.statement_to DESC,r.created_at DESC LIMIT 100`, [officeOf(request), id.data]);
    return { reconciliations: result.rows.map((r: any) => ({ id: r.id, statementFrom: r.statement_from, statementTo: r.statement_to, openingBalanceMinor: r.opening_balance_minor, closingBalanceMinor: r.closing_balance_minor, status: r.status, createdAt: r.created_at, completedAt: r.completed_at, createdBy: r.created_by, lineCount: r.line_count, matchedCount: r.matched_count })) };
  });
}
