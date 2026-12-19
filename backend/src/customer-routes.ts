import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';

type AuthenticatedRequest = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const customerInput = z.object({
  name: z.string().trim().min(2).max(160),
  phone: z.string().trim().max(40).optional().default(''),
  idNumber: z.string().trim().max(80).optional().default(''),
  notes: z.string().trim().max(1000).optional().default('')
}).strict();
const listInput = z.object({ q: z.string().trim().max(160).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(10000).default(0) }).strict();
const statementInput = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(10000).default(0) }).strict().superRefine((v,ctx)=>{ if(v.from && v.to && v.from>v.to) ctx.addIssue({code:z.ZodIssueCode.custom,path:['from'],message:'تاريخ البداية يجب ألا يتجاوز النهاية'}); });
const hstr = (v: string | string[] | undefined) => typeof v === 'string' ? v : undefined;
function officeId(request: FastifyRequest): string { return hstr(request.headers['x-office-id'])!; }
async function csrf(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const cookies = parseCookieHeader(request.headers.cookie);
  const token = hstr(request.headers['x-csrf-token']);
  const ok = await verifySessionCsrf((request as AuthenticatedRequest).auth.sessionId, cookies.get('maadh_csrf'), token);
  if (!ok) await reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
  return ok;
}

export async function registerCustomerRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: Record<string, unknown> }>('/api/v1/customers', { preHandler: [requireSession, requireOfficePermission('customers.read')] }, async (request, reply) => {
    const parsed = listInput.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_FILTER', message: 'فلاتر العملاء غير صحيحة' } });
    const q = parsed.data;
    const result = await pool.query(`
      SELECT c.id,c.customer_no,c.name,c.phone,c.id_number,c.notes,c.is_active,c.created_at,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('currencyCode',b.currency_code,'balanceMinor',b.balance_minor) ORDER BY b.currency_code)
          FROM (SELECT m.currency_code,(-sum(m.amount_minor))::text AS balance_minor FROM account_movements m
            WHERE m.office_id=c.office_id AND m.account_kind='customer' AND m.account_id=c.id GROUP BY m.currency_code HAVING sum(m.amount_minor)<>0) b),'[]'::jsonb) AS balances
      FROM customers c WHERE c.office_id=$1 AND ($2::text IS NULL OR c.name ILIKE '%'||$2||'%' OR c.customer_no ILIKE '%'||$2||'%' OR COALESCE(c.phone,'') ILIKE '%'||$2||'%')
      ORDER BY c.is_active DESC, lower(c.name),c.customer_no LIMIT $3 OFFSET $4`, [officeId(request), q.q ?? null, q.limit, q.offset]);
    return { customers: result.rows.map((c:any)=>({ id:c.id, customerNo:c.customer_no, name:c.name, phone:c.phone, idNumber:c.id_number, notes:c.notes, isActive:c.is_active, createdAt:c.created_at, balances:c.balances })) };
  });

  app.get<{ Params: { customerId: string } }>('/api/v1/customers/:customerId', { preHandler: [requireSession, requireOfficePermission('customers.read')] }, async (request, reply) => {
    const id = z.string().uuid().safeParse(request.params.customerId);
    if (!id.success) return reply.code(400).send({ error: { code: 'INVALID_CUSTOMER_ID', message: 'رقم العميل غير صحيح' } });
    const result = await pool.query(`SELECT id,customer_no,name,phone,id_number,notes,is_active,created_at,updated_at FROM customers WHERE office_id=$1 AND id=$2`, [officeId(request), id.data]);
    if (!result.rows[0]) return reply.code(404).send({ error: { code: 'CUSTOMER_NOT_FOUND', message: 'العميل غير موجود' } });
    const balances = await pool.query(`SELECT currency_code,(-sum(amount_minor))::text AS balance_minor FROM account_movements WHERE office_id=$1 AND account_kind='customer' AND account_id=$2 GROUP BY currency_code HAVING sum(amount_minor)<>0 ORDER BY currency_code`, [officeId(request), id.data]);
    const c:any = result.rows[0];
    return { customer: { id:c.id, customerNo:c.customer_no, name:c.name, phone:c.phone, idNumber:c.id_number, notes:c.notes, isActive:c.is_active, createdAt:c.created_at, updatedAt:c.updated_at, balances:balances.rows.map((b:any)=>({currencyCode:b.currency_code.trim(),balanceMinor:b.balance_minor})) } };
  });

  app.get<{ Params: { customerId: string }; Querystring: Record<string, unknown> }>('/api/v1/customers/:customerId/statement', { preHandler: [requireSession, requireOfficePermission('customers.read')] }, async (request, reply) => {
    const id = z.string().uuid().safeParse(request.params.customerId);
    const filters = statementInput.safeParse(request.query);
    if (!id.success) return reply.code(400).send({ error: { code: 'INVALID_CUSTOMER_ID', message: 'رقم العميل غير صحيح' } });
    if (!filters.success) return reply.code(400).send({ error: { code: 'INVALID_FILTER', message: 'فلاتر كشف الحساب غير صحيحة' } });
    const office = officeId(request), q = filters.data;
    const customer = await pool.query('SELECT id,customer_no,name FROM customers WHERE office_id=$1 AND id=$2', [office,id.data]);
    if (!customer.rows[0]) return reply.code(404).send({ error: { code: 'CUSTOMER_NOT_FOUND', message: 'العميل غير موجود' } });
    const result = await pool.query(`SELECT m.id,m.document_id,d.document_no,d.document_type,d.business_date::text,m.currency_code,m.amount_minor::text,m.movement_kind,m.effective_at
      FROM account_movements m JOIN financial_documents d ON d.office_id=m.office_id AND d.id=m.document_id
      WHERE m.office_id=$1 AND m.account_kind='customer' AND m.account_id=$2
        AND ($3::date IS NULL OR d.business_date >= $3::date) AND ($4::date IS NULL OR d.business_date <= $4::date)
      ORDER BY d.business_date DESC,m.created_at DESC,m.id DESC LIMIT $5 OFFSET $6`, [office,id.data,q.from??null,q.to??null,q.limit,q.offset]);
    const totals = await pool.query(`SELECT currency_code,(-sum(amount_minor))::text AS balance_minor FROM account_movements WHERE office_id=$1 AND account_kind='customer' AND account_id=$2 GROUP BY currency_code ORDER BY currency_code`, [office,id.data]);
    return { customer: customer.rows[0], statement: result.rows.map((m:any)=>({id:m.id,documentId:m.document_id,documentNo:m.document_no,documentType:m.document_type,businessDate:m.business_date,currencyCode:m.currency_code.trim(),amountMinor:m.amount_minor,movementKind:m.movement_kind,effectiveAt:m.effective_at})), balances:totals.rows.map((b:any)=>({currencyCode:b.currency_code.trim(),balanceMinor:b.balance_minor})), pagination:{limit:q.limit,offset:q.offset,returned:result.rowCount??0} };
  });

  app.post<{ Body: unknown }>('/api/v1/customers', { preHandler: [requireSession, requireOfficePermission('customers.write')], config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!(await csrf(request,reply))) return;
    const parsed = customerInput.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code:'INVALID_CUSTOMER',message:'راجع بيانات العميل',details:parsed.error.flatten() } });
    const office=officeId(request), actor=(request as AuthenticatedRequest).auth.userId, input=parsed.data;
    const idem=hstr(request.headers['idempotency-key']);
    if (!idem || !/^[A-Za-z0-9._:-]{16,128}$/.test(idem)) return reply.code(400).send({error:{code:'IDEMPOTENCY_KEY_REQUIRED',message:'مفتاح العملية مطلوب'}});
    const hash=createHash('sha256').update(JSON.stringify(input)).digest();
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const ins=await client.query(`INSERT INTO idempotency_keys(office_id,actor_user_id,idempotency_key,request_hash) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[office,actor,idem,hash]);
      const prior=await client.query('SELECT request_hash,response_status,response_body,completed_at FROM idempotency_keys WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE',[office,actor,idem]);
      const p=prior.rows[0];
      if(!p || !Buffer.from(p.request_hash).equals(hash)){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_CONFLICT',message:'مفتاح العملية مستخدم لبيانات مختلفة'}});}
      if(ins.rowCount===0){if(!p.completed_at){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_INCOMPLETE',message:'الطلب السابق غير مكتمل'}});}await client.query('COMMIT');return reply.code(p.response_status??201).send(p.response_body);}
      const year=new Date().getUTCFullYear();
      const seq=await client.query(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value) VALUES($1,'customer',$2,1) ON CONFLICT(office_id,document_type,sequence_year) DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`,[office,year]);
      const customerNo=`CUS-${year}-${seq.rows[0].last_value.padStart(6,'0')}`;
      const created=await client.query(`INSERT INTO customers(office_id,customer_no,name,phone,id_number,notes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,customer_no,name,phone,id_number,notes,is_active,created_at`,[office,customerNo,input.name,input.phone||null,input.idNumber||null,input.notes||null,actor]);
      const c=created.rows[0];
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data) VALUES($1,$2,'customer.created','customer',$3,$4::jsonb)`,[office,actor,c.id,JSON.stringify({customerNo,name:input.name})]);
      const body={ok:true,customer:{id:c.id,customerNo:c.customer_no,name:c.name,phone:c.phone,idNumber:c.id_number,notes:c.notes,isActive:c.is_active,createdAt:c.created_at}};
      await client.query('UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now() WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3',[office,actor,idem,JSON.stringify(body)]);
      await client.query('COMMIT');return reply.code(201).send(body);
    } catch(error){await client.query('ROLLBACK');request.log.error({err:error},'Customer creation failed');return reply.code(500).send({error:{code:'CUSTOMER_CREATE_FAILED',message:'تعذر إضافة العميل'}});} finally{client.release();}
  });

  app.patch<{ Params:{customerId:string}; Body:unknown }>('/api/v1/customers/:customerId', { preHandler:[requireSession,requireOfficePermission('customers.write')] }, async(request,reply)=>{
    if(!(await csrf(request,reply)))return;
    const id=z.string().uuid().safeParse(request.params.customerId),parsed=customerInput.safeParse(request.body);
    if(!id.success)return reply.code(400).send({error:{code:'INVALID_CUSTOMER_ID',message:'رقم العميل غير صحيح'}});
    if(!parsed.success)return reply.code(400).send({error:{code:'INVALID_CUSTOMER',message:'راجع بيانات العميل',details:parsed.error.flatten()}});
    const office=officeId(request),actor=(request as AuthenticatedRequest).auth.userId,input=parsed.data,client=await pool.connect();
    try{await client.query('BEGIN');const before=await client.query('SELECT id,customer_no,name,phone,id_number,notes,is_active FROM customers WHERE office_id=$1 AND id=$2 FOR UPDATE',[office,id.data]);if(!before.rows[0]){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'CUSTOMER_NOT_FOUND',message:'العميل غير موجود'}});}if(!before.rows[0].is_active){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'CUSTOMER_INACTIVE',message:'لا يمكن تعديل عميل غير نشط'}});}const updated=await client.query(`UPDATE customers SET name=$3,phone=$4,id_number=$5,notes=$6,updated_at=now() WHERE office_id=$1 AND id=$2 RETURNING id,customer_no,name,phone,id_number,notes,is_active,updated_at`,[office,id.data,input.name,input.phone||null,input.idNumber||null,input.notes||null]);await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,before_data,after_data) VALUES($1,$2,'customer.updated','customer',$3,$4::jsonb,$5::jsonb)`,[office,actor,id.data,JSON.stringify(before.rows[0]),JSON.stringify(input)]);await client.query('COMMIT');const c=updated.rows[0];return{ok:true,customer:{id:c.id,customerNo:c.customer_no,name:c.name,phone:c.phone,idNumber:c.id_number,notes:c.notes,isActive:c.is_active,updatedAt:c.updated_at}};}catch(error){await client.query('ROLLBACK');request.log.error({err:error},'Customer update failed');return reply.code(500).send({error:{code:'CUSTOMER_UPDATE_FAILED',message:'تعذر تعديل بيانات العميل'}});}finally{client.release();}
  });

  app.post<{ Params:{customerId:string} }>('/api/v1/customers/:customerId/deactivate', { preHandler:[requireSession,requireOfficePermission('customers.write')] }, async(request,reply)=>{
    if(!(await csrf(request,reply)))return;
    const id=z.string().uuid().safeParse(request.params.customerId);if(!id.success)return reply.code(400).send({error:{code:'INVALID_CUSTOMER_ID',message:'رقم العميل غير صحيح'}});
    const office=officeId(request),actor=(request as AuthenticatedRequest).auth.userId,client=await pool.connect();
    try{await client.query('BEGIN');const before=await client.query('SELECT id,customer_no,name,is_active FROM customers WHERE office_id=$1 AND id=$2 FOR UPDATE',[office,id.data]);if(!before.rows[0]){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'CUSTOMER_NOT_FOUND',message:'العميل غير موجود'}});}if(!before.rows[0].is_active){await client.query('COMMIT');return{ok:true,alreadyInactive:true};}await client.query('UPDATE customers SET is_active=false,updated_at=now() WHERE office_id=$1 AND id=$2',[office,id.data]);await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,before_data,after_data) VALUES($1,$2,'customer.deactivated','customer',$3,$4::jsonb,'{"isActive":false}'::jsonb)`,[office,actor,id.data,JSON.stringify(before.rows[0])]);await client.query('COMMIT');return{ok:true,customerId:id.data,isActive:false};}catch(error){await client.query('ROLLBACK');request.log.error({err:error},'Customer deactivation failed');return reply.code(500).send({error:{code:'CUSTOMER_DEACTIVATE_FAILED',message:'تعذر إيقاف العميل'}});}finally{client.release();}
  });
}
