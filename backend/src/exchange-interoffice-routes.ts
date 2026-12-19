import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';

type AuthReq = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const header = (v: string | string[] | undefined) => typeof v === 'string' ? v : undefined;
const officeHeader = (r: FastifyRequest) => header(r.headers['x-office-id'])!;
async function csrf(r: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const cookies = parseCookieHeader(r.headers.cookie);
  const ok = await verifySessionCsrf((r as AuthReq).auth.sessionId, cookies.get('maadh_csrf'), header(r.headers['x-csrf-token']));
  if (!ok) await reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: 'تعذر التحقق من الطلب' } });
  return ok;
}
function idem(req: FastifyRequest, reply: FastifyReply): string | null {
  const key = header(req.headers['idempotency-key']);
  if (!key || !/^[A-Za-z0-9._:-]{16,128}$/.test(key)) {
    void reply.code(400).send({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'مفتاح العملية مطلوب' } });
    return null;
  }
  return key;
}
async function startIdempotency(client: any, office: string, actor: string, key: string, hash: Buffer): Promise<{ conflict?: boolean; duplicate?: boolean; replay?: { status: number | null; body: unknown } | null; fresh?: boolean }> {
  const ins = await client.query(`INSERT INTO idempotency_keys(office_id,actor_user_id,idempotency_key,request_hash) VALUES($1,$2,$3,$4) ON CONFLICT(office_id,actor_user_id,idempotency_key) DO NOTHING`, [office, actor, key, hash]);
  const q = await client.query(`SELECT request_hash,response_status,response_body,completed_at FROM idempotency_keys WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`, [office, actor, key]);
  const prior = q.rows[0];
  if (!prior || !Buffer.from(prior.request_hash).equals(hash)) return { conflict: true };
  if (ins.rowCount === 0) return { duplicate: true, replay: prior.completed_at ? { status: prior.response_status, body: prior.response_body } : null };
  return { fresh: true };
}
function scaledRate(s: string): bigint {
  const [w, f = ''] = s.split('.');
  return BigInt(w!) * 10_000_000_000n + BigInt((f + '0000000000').slice(0, 10));
}
function roundDiv(n: bigint, d: bigint): bigint { return (n + d / 2n) / d; }
function convertMinor(amount: bigint, rate: string, fromUnit: number, toUnit: number): bigint {
  return roundDiv(amount * scaledRate(rate) * 10n ** BigInt(toUnit), 10n ** BigInt(10 + fromUnit));
}
// Legacy exchange rate is always local-currency units per one foreign unit.
// Therefore local -> foreign divides by the rate; foreign -> local multiplies.
function convertExchangeMinor(amount: bigint, rate: string, fromCurrency: string, localCurrency: string, fromUnit: number, toUnit: number): bigint {
  if (fromCurrency !== localCurrency) return convertMinor(amount, rate, fromUnit, toUnit);
  return roundDiv(amount * 10_000_000_000n * 10n ** BigInt(toUnit), scaledRate(rate) * 10n ** BigInt(fromUnit));
}
const exchangeSchema = z.object({
  direction: z.enum(['buy','sell']), settlement: z.enum(['cash','balance','mixed']).default('cash'), customerId: z.string().uuid(),
  payCurrency: z.string().regex(/^[A-Z]{3}$/), takeCurrency: z.string().regex(/^[A-Z]{3}$/),
  payVaultId: z.string().uuid().optional(), takeVaultId: z.string().uuid().optional(),
  payAmountMinor: z.number().int().positive().safe(), takeAmountMinor: z.number().int().positive().safe(),
  rate: z.string().regex(/^\d{1,14}(\.\d{1,10})?$/), businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().trim().max(1000).default('')
}).strict().superRefine((v,c) => {
  if (v.payCurrency === v.takeCurrency) c.addIssue({code:z.ZodIssueCode.custom,path:['takeCurrency'],message:'يجب اختيار عملتين مختلفتين'});
  if (v.settlement === 'cash' && (!v.payVaultId || !v.takeVaultId)) c.addIssue({code:z.ZodIssueCode.custom,path:['payVaultId'],message:'التسوية النقدية تتطلب خزنتي القبض والصرف'});
  if (v.settlement === 'mixed' && (!v.payVaultId || v.takeVaultId)) c.addIssue({code:z.ZodIssueCode.custom,path:['payVaultId'],message:'التسوية المختلطة تتطلب خزنة قبض ولا تتطلب خزنة صرف'});
  if (v.settlement === 'balance' && (v.payVaultId || v.takeVaultId)) c.addIssue({code:z.ZodIssueCode.custom,path:['payVaultId'],message:'التسوية على الحساب لا تستخدم خزائن'});
  if (v.payVaultId && v.takeVaultId && v.payVaultId === v.takeVaultId) c.addIssue({code:z.ZodIssueCode.custom,path:['takeVaultId'],message:'يجب اختيار خزنتين مختلفتين'});
});
const sendSchema = z.object({ toOfficeId: z.string().uuid(), fromVaultId: z.string().uuid(), currencyCode: z.string().regex(/^[A-Z]{3}$/), amountMinor: z.number().int().positive().safe(), businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), referenceNo: z.string().trim().max(120).default(''), note: z.string().trim().max(1000).default('') }).strict();
const receiveSchema = z.object({ toVaultId: z.string().uuid(), receivedBusinessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().trim().max(1000).default('') }).strict();

export async function registerExchangeInterofficeRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/currency-exchanges', { preHandler:[requireSession,requireOfficePermission('currency_exchange.create')] }, async (req,reply) => {
    if (!(await csrf(req,reply))) return;
    const p=exchangeSchema.safeParse(req.body); if(!p.success) return reply.code(400).send({error:{code:'INVALID_EXCHANGE',message:'راجع بيانات عملية بيع وشراء العملة',details:p.error.flatten()}});
    const x=p.data, office=officeHeader(req), actor=(req as AuthReq).auth.userId, key=idem(req,reply); if(!key)return;
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const hash=createHash('sha256').update(JSON.stringify(x)).digest(); const ix=await startIdempotency(client,office,actor,key,hash);
      if(ix.conflict){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_CONFLICT',message:'مفتاح العملية مستخدم لبيانات مختلفة'}})}
      if(ix.duplicate){if(!ix.replay){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_INCOMPLETE',message:'الطلب السابق غير مكتمل'}})} await client.query('COMMIT');return reply.code(ix.replay.status??201).send(ix.replay.body)}
      const oq=await client.query(`SELECT local_currency_code,timezone,is_active FROM offices WHERE id=$1`,[office]); const o=oq.rows[0];
      if(!o?.is_active){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'OFFICE_NOT_FOUND',message:'المكتب غير موجود أو غير مفعل'}})}
      if((x.direction==='sell' && (x.payCurrency!==o.local_currency_code.trim() || x.takeCurrency===o.local_currency_code.trim())) || (x.direction==='buy' && (x.takeCurrency!==o.local_currency_code.trim() || x.payCurrency===o.local_currency_code.trim()))){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'EXCHANGE_DIRECTION_MISMATCH',message:'اتجاه العملية لا يتوافق مع العملة المحلية: البيع يعني أن العميل يدفع المحلية، والشراء يعني أن العميل يستلم المحلية'}})}
      if(x.payCurrency!==o.local_currency_code.trim() && x.takeCurrency!==o.local_currency_code.trim()){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'CROSS_RATE_NOT_SUPPORTED',message:'النظام القديم يشترط أن تكون إحدى العملتين هي العملة المحلية للمكتب'}})}
      const dateQ=await client.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`,[o.timezone]); if(x.businessDate>dateQ.rows[0].d){await client.query('ROLLBACK');return reply.code(400).send({error:{code:'FUTURE_BUSINESS_DATE',message:'لا يمكن تسجيل عملية بتاريخ مستقبلي'}})}
      if(x.settlement!=='balance') { const closed=await client.query(`SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS closed`,[office,x.businessDate]); if(closed.rows[0].closed){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'BUSINESS_DAY_CLOSED',message:'اليوم مغلق'}})} }
      const requiredVaultIds=[x.payVaultId,x.settlement==='cash'?x.takeVaultId:undefined].filter(Boolean) as string[];
      const vaults=requiredVaultIds.length?await client.query(`SELECT v.id,v.currency_code,v.opening_balance_minor::text FROM vaults v WHERE v.office_id=$1 AND v.id=ANY($2::uuid[]) AND v.is_active ORDER BY v.id FOR UPDATE`,[office,requiredVaultIds]):{rows:[] as any[]};
      if(vaults.rows.length!==requiredVaultIds.length){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'VAULT_NOT_FOUND',message:'إحدى الخزائن المطلوبة غير موجودة'}})}
      const pay=x.payVaultId?vaults.rows.find((v:any)=>v.id===x.payVaultId):null, take=x.takeVaultId?vaults.rows.find((v:any)=>v.id===x.takeVaultId):null;
      if((pay&&pay.currency_code.trim()!==x.payCurrency)||(take&&take.currency_code.trim()!==x.takeCurrency)){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'VAULT_CURRENCY_MISMATCH',message:'عملة الخزنة لا تطابق عملة العملية'}})}
      const cust=await client.query(`SELECT id FROM customers WHERE office_id=$1 AND id=$2 AND is_active FOR UPDATE`,[office,x.customerId]); if(!cust.rowCount){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'CUSTOMER_NOT_FOUND',message:'العميل غير موجود أو غير مفعل'}})}
      const cur=await client.query(`SELECT code,minor_unit FROM currencies WHERE code=ANY($1::char(3)[]) AND is_active`,[[x.payCurrency,x.takeCurrency]]); if(cur.rows.length!==2){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'CURRENCY_UNAVAILABLE',message:'إحدى العملتين غير مفعلة'}})}
      const payCur=cur.rows.find((c:any)=>c.code.trim()===x.payCurrency), takeCur=cur.rows.find((c:any)=>c.code.trim()===x.takeCurrency);
      const expected=convertExchangeMinor(BigInt(x.payAmountMinor),x.rate,x.payCurrency,o.local_currency_code.trim(),Number(payCur.minor_unit),Number(takeCur.minor_unit));
      if(expected!==BigInt(x.takeAmountMinor)){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'EXCHANGE_AMOUNT_MISMATCH',message:'المبلغ المستلم لا يطابق المبلغ المدفوع وسعر الصرف'}})}
      if(x.settlement==='cash') {
        const bal=await client.query(`SELECT (v.opening_balance_minor+COALESCE(sum(m.amount_minor),0))::text AS balance FROM vaults v LEFT JOIN account_movements m ON m.office_id=v.office_id AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code WHERE v.id=$1 AND v.office_id=$2 GROUP BY v.id`,[x.takeVaultId,office]);
        if(BigInt(bal.rows[0].balance)<BigInt(x.takeAmountMinor)){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'VAULT_BALANCE_INSUFFICIENT',message:'رصيد خزنة العملة المستلمة غير كافٍ'}})}
      }
      if(x.settlement==='balance') {
        const cb=await client.query(`SELECT COALESCE(sum(amount_minor),0)::text AS balance FROM account_movements WHERE office_id=$1 AND account_kind='customer' AND account_id=$2 AND currency_code=$3`,[office,x.customerId,x.payCurrency]);
        if(BigInt(cb.rows[0].balance)<BigInt(x.payAmountMinor)){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'CUSTOMER_BALANCE_INSUFFICIENT',message:'رصيد العميل في عملة الدفع غير كافٍ'}})}
      }
      const seq=await client.query(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value) VALUES($1,'currency_exchange',$2,1) ON CONFLICT(office_id,document_type,sequence_year) DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`,[office,Number(x.businessDate.slice(0,4))]);
      const no=`EX-${x.businessDate.slice(0,4)}-${seq.rows[0].last_value.padStart(6,'0')}`;
      const d=await client.query(`INSERT INTO financial_documents(office_id,document_type,document_no,business_date,status,customer_id,description,idempotency_key,created_by,posted_at) VALUES($1,'currency_exchange',$2,$3,'posted',$4,$5,$6,$7,now()) RETURNING id`,[office,no,x.businessDate,x.customerId,x.note,`${actor}:${key}`,actor]); const doc=d.rows[0].id;
      await client.query(`INSERT INTO currency_exchange_details(office_id,document_id,direction,customer_id,pay_currency,take_currency,pay_vault_id,take_vault_id,pay_amount_minor,take_amount_minor,rate,note,settlement) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::numeric,$12,$13)`,[office,doc,x.direction,x.customerId,x.payCurrency,x.takeCurrency,x.payVaultId??null,x.takeVaultId??null,x.payAmountMinor,x.takeAmountMinor,x.rate,x.note,x.settlement]);
      const effectiveAt=`($6::date::timestamp AT TIME ZONE $7)`;
      if(x.settlement==='cash') {
        await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by) VALUES($1,$2,'vault',$3,$4,$5,'currency_exchange_in',${effectiveAt},$8),($1,$2,'vault',$9,$10,$11,'currency_exchange_out',${effectiveAt},$8)`,[office,doc,x.payVaultId,x.payCurrency,x.payAmountMinor,x.businessDate,o.timezone,actor,x.takeVaultId,x.takeCurrency,(-BigInt(x.takeAmountMinor)).toString()]);
      } else if(x.settlement==='balance') {
        await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by) VALUES($1,$2,'customer',$3,$4,$5,'currency_exchange_customer_out',${effectiveAt},$8),($1,$2,'customer',$3,$9,$10,'currency_exchange_customer_in',${effectiveAt},$8)`,[office,doc,x.customerId,x.payCurrency,(-BigInt(x.payAmountMinor)).toString(),x.businessDate,o.timezone,actor,x.takeCurrency,x.takeAmountMinor]);
      } else {
        await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by) VALUES($1,$2,'vault',$3,$4,$5,'currency_exchange_in',${effectiveAt},$8),($1,$2,'customer',$9,$10,$11,'currency_exchange_customer_in',${effectiveAt},$8)`,[office,doc,x.payVaultId,x.payCurrency,x.payAmountMinor,x.businessDate,o.timezone,actor,x.customerId,x.takeCurrency,x.takeAmountMinor]);
      }
      const body={ok:true,document:{id:doc,documentNo:no,documentType:'currency_exchange',direction:x.direction,settlement:x.settlement,customerId:x.customerId,payCurrency:x.payCurrency,takeCurrency:x.takeCurrency,payAmountMinor:x.payAmountMinor,takeAmountMinor:x.takeAmountMinor,rate:x.rate,status:'posted'}};
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data) VALUES($1,$2,'currency_exchange.posted','financial_document',$3,$4::jsonb)`,[office,actor,doc,JSON.stringify(body.document)]);
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now() WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`,[office,actor,key,JSON.stringify(body)]);
      await client.query('COMMIT'); return reply.code(201).send(body);
    } catch(e){await client.query('ROLLBACK');req.log.error({err:e},'Currency exchange failed');return reply.code(500).send({error:{code:'CURRENCY_EXCHANGE_FAILED',message:'تعذر تسجيل العملية؛ لم يتم اعتماد أي حركة'}})} finally{client.release()}
  });

  app.post('/api/v1/inter-office-transfers', { preHandler:[requireSession,requireOfficePermission('inter_office_transfers.send')] }, async (req,reply) => {
    if(!(await csrf(req,reply)))return; const p=sendSchema.safeParse(req.body); if(!p.success)return reply.code(400).send({error:{code:'INVALID_INTER_OFFICE_TRANSFER',message:'راجع بيانات التحويل',details:p.error.flatten()}});
    const x=p.data, office=officeHeader(req), actor=(req as AuthReq).auth.userId, key=idem(req,reply); if(!key)return;
    const client=await pool.connect(); try{await client.query('BEGIN'); const hash=createHash('sha256').update(JSON.stringify(x)).digest(); const ix=await startIdempotency(client,office,actor,key,hash);
      if(ix.conflict){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_CONFLICT',message:'مفتاح العملية مستخدم لبيانات مختلفة'}})}
      if(ix.duplicate){if(!ix.replay){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_INCOMPLETE',message:'الطلب السابق غير مكتمل'}})}await client.query('COMMIT');return reply.code(ix.replay.status??201).send(ix.replay.body)}
      const target=(req as AuthReq).auth.offices.find(o=>o.id===x.toOfficeId); if(!target||!target.permissions.includes('inter_office_transfers.receive')){await client.query('ROLLBACK');return reply.code(403).send({error:{code:'TARGET_OFFICE_ACCESS_REQUIRED',message:'يجب أن يكون للمستخدم صلاحية الاستلام في المكتب المستلم'}})}
      const oq=await client.query(`SELECT timezone,is_active FROM offices WHERE id=$1`,[office]); if(!oq.rows[0]?.is_active){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'OFFICE_NOT_FOUND',message:'المكتب المرسل غير متاح'}})}
      const targetQ=await client.query(`SELECT id,is_active FROM offices WHERE id=$1`,[x.toOfficeId]); if(!targetQ.rows[0]?.is_active||x.toOfficeId===office){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'INVALID_TARGET_OFFICE',message:'المكتب المستلم غير صالح'}})}
      const v=await client.query(`SELECT id,currency_code FROM vaults WHERE office_id=$1 AND id=$2 AND is_active FOR UPDATE`,[office,x.fromVaultId]); if(!v.rowCount||v.rows[0].currency_code.trim()!==x.currencyCode){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'SOURCE_VAULT_INVALID',message:'خزنة الإرسال غير موجودة أو عملتها مختلفة'}})}
      const date=await client.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`,[oq.rows[0].timezone]); if(x.businessDate>date.rows[0].d){await client.query('ROLLBACK');return reply.code(400).send({error:{code:'FUTURE_BUSINESS_DATE',message:'لا يمكن التسجيل بتاريخ مستقبلي'}})}
      const closed=await client.query(`SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS closed`,[office,x.businessDate]); if(closed.rows[0].closed){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'BUSINESS_DAY_CLOSED',message:'يوم المكتب المرسل مغلق'}})}
      const bal=await client.query(`SELECT (v.opening_balance_minor+COALESCE(sum(m.amount_minor),0))::text AS balance FROM vaults v LEFT JOIN account_movements m ON m.office_id=v.office_id AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code WHERE v.id=$1 AND v.office_id=$2 GROUP BY v.id`,[x.fromVaultId,office]); if(BigInt(bal.rows[0].balance)<BigInt(x.amountMinor)){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'SOURCE_BALANCE_INSUFFICIENT',message:'رصيد خزنة الإرسال غير كافٍ'}})}
      const seq=await client.query(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value) VALUES($1,'inter_office_transfer',$2,1) ON CONFLICT(office_id,document_type,sequence_year) DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`,[office,Number(x.businessDate.slice(0,4))]); const no=`IO-${x.businessDate.slice(0,4)}-${seq.rows[0].last_value.padStart(6,'0')}`;
      const d=await client.query(`INSERT INTO financial_documents(office_id,document_type,document_no,business_date,status,description,idempotency_key,created_by,posted_at) VALUES($1,'inter_office_transfer',$2,$3,'posted',$4,$5,$6,now()) RETURNING id`,[office,no,x.businessDate,x.note,`${actor}:${key}`,actor]); const doc=d.rows[0].id;
      await client.query(`INSERT INTO inter_office_transfers(office_id,document_id,from_office_id,to_office_id,transfer_kind,currency_code,amount_minor,from_vault_id,sender_status,receiver_status,business_date,reference_no,note,status_log) VALUES($1,$2,$1,$3,'cash',$4,$5,$6,'sent','pending',$7,$8,$9,jsonb_build_array(jsonb_build_object('event','sent','at',now())))`,[office,doc,x.toOfficeId,x.currencyCode,x.amountMinor,x.fromVaultId,x.businessDate,x.referenceNo,x.note]);
      await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by) VALUES($1,$2,'vault',$3,$4,$5,'inter_office_transfer_out',($6::date::timestamp AT TIME ZONE $7),$8)`,[office,doc,x.fromVaultId,x.currencyCode,(-BigInt(x.amountMinor)).toString(),x.businessDate,oq.rows[0].timezone,actor]);
      await client.query(`INSERT INTO inter_office_transfer_events(from_office_id,document_id,actor_user_id,event_type,note) VALUES($1,$2,$3,'sent',$4)`,[office,doc,actor,x.note]);
      const body={ok:true,transfer:{id:doc,documentNo:no,fromOfficeId:office,toOfficeId:x.toOfficeId,currencyCode:x.currencyCode,amountMinor:x.amountMinor,senderStatus:'sent',receiverStatus:'pending'}};
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now() WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`,[office,actor,key,JSON.stringify(body)]); await client.query('COMMIT'); return reply.code(201).send(body);
    }catch(e){await client.query('ROLLBACK');req.log.error({err:e},'Inter-office send failed');return reply.code(500).send({error:{code:'INTER_OFFICE_SEND_FAILED',message:'تعذر إرسال التحويل'}})}finally{client.release()}
  });

  app.post('/api/v1/inter-office-transfers/:id/receive', { preHandler:[requireSession,requireOfficePermission('inter_office_transfers.receive')] }, async (req,reply) => {
    if(!(await csrf(req,reply)))return; const id=z.string().uuid().safeParse((req.params as any).id); const p=receiveSchema.safeParse(req.body); if(!id.success||!p.success)return reply.code(400).send({error:{code:'INVALID_RECEIPT',message:'بيانات الاستلام غير صحيحة'}});
    const x=p.data, target=officeHeader(req), actor=(req as AuthReq).auth.userId, key=idem(req,reply); if(!key)return; const client=await pool.connect();
    try{await client.query('BEGIN'); const hash=createHash('sha256').update(JSON.stringify({id:id.data,...x})).digest(); const ix=await startIdempotency(client,target,actor,key,hash);
      if(ix.conflict){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_CONFLICT',message:'مفتاح العملية مستخدم لبيانات مختلفة'}})} if(ix.duplicate){if(!ix.replay){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_INCOMPLETE',message:'الطلب السابق غير مكتمل'}})}await client.query('COMMIT');return reply.code(ix.replay.status??201).send(ix.replay.body)}
      const t=await client.query(`SELECT i.*,o.timezone FROM inter_office_transfers i JOIN offices o ON o.id=i.to_office_id WHERE i.document_id=$1 AND i.to_office_id=$2 FOR UPDATE OF i`,[id.data,target]); const tr=t.rows[0]; if(!tr){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'TRANSFER_NOT_FOUND',message:'التحويل غير موجود لهذا المكتب'}})} if(tr.receiver_status!=='pending'||tr.sender_status!=='sent'){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'TRANSFER_NOT_RECEIVABLE',message:'التحويل ليس في حالة انتظار الاستلام'}})}
      const v=await client.query(`SELECT id,currency_code FROM vaults WHERE office_id=$1 AND id=$2 AND is_active FOR UPDATE`,[target,x.toVaultId]); if(!v.rowCount||v.rows[0].currency_code.trim()!==tr.currency_code.trim()){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'DESTINATION_VAULT_INVALID',message:'خزنة الاستلام غير متاحة أو عملتها مختلفة'}})}
      const localDate=await client.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`,[tr.timezone]); if(x.receivedBusinessDate>localDate.rows[0].d){await client.query('ROLLBACK');return reply.code(400).send({error:{code:'FUTURE_BUSINESS_DATE',message:'لا يمكن تسجيل الاستلام بتاريخ مستقبلي'}})}
      const close=await client.query(`SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS closed`,[target,x.receivedBusinessDate]); if(close.rows[0].closed){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'BUSINESS_DAY_CLOSED',message:'يوم المكتب المستلم مغلق'}})}
      const seq=await client.query(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value) VALUES($1,'inter_office_receipt',$2,1) ON CONFLICT(office_id,document_type,sequence_year) DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`,[target,Number(x.receivedBusinessDate.slice(0,4))]); const no=`IR-${x.receivedBusinessDate.slice(0,4)}-${seq.rows[0].last_value.padStart(6,'0')}`;
      const d=await client.query(`INSERT INTO financial_documents(office_id,document_type,document_no,business_date,status,description,idempotency_key,created_by,posted_at) VALUES($1,'inter_office_receipt',$2,$3,'posted',$4,$5,$6,now()) RETURNING id`,[target,no,x.receivedBusinessDate,x.note,`${actor}:${key}`,actor]); const receiverDoc=d.rows[0].id;
      await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by) VALUES($1,$2,'vault',$3,$4,$5,'inter_office_transfer_in',($6::date::timestamp AT TIME ZONE $7),$8)`,[target,receiverDoc,x.toVaultId,tr.currency_code,tr.amount_minor,x.receivedBusinessDate,tr.timezone,actor]);
      await client.query(`UPDATE inter_office_transfers SET receiver_status='received',to_vault_id=$3,received_business_date=$4,receiver_document_id=$5::uuid,received_by=$6,received_at=now(),status_log=status_log||jsonb_build_array(jsonb_build_object('event','received','at',now(),'receiver_document_id',$5::uuid)) WHERE office_id=$1 AND document_id=$2`,[tr.office_id,tr.document_id,x.toVaultId,x.receivedBusinessDate,receiverDoc,actor]);
      await client.query(`UPDATE inter_office_transfers original SET sender_status='returned',receiver_status='returned',return_reason='تم استلام التحويل المرتجع',status_log=original.status_log||jsonb_build_array(jsonb_build_object('event','return_received','at',now(),'return_document_id',$3::text)) FROM inter_office_transfers ret WHERE ret.office_id=$1 AND ret.document_id=$2 AND original.return_transfer_office_id=ret.office_id AND original.return_transfer_document_id=ret.document_id`,[tr.office_id,tr.document_id,receiverDoc]);
      await client.query(`INSERT INTO inter_office_transfer_events(from_office_id,document_id,actor_user_id,event_type,note) VALUES($1,$2,$3,'received',$4)`,[tr.office_id,tr.document_id,actor,x.note]);
      await client.query(`INSERT INTO inter_office_transfer_events(from_office_id,document_id,actor_user_id,event_type,note) SELECT original.from_office_id,original.document_id,$3,'returned',$4 FROM inter_office_transfers original WHERE original.return_transfer_office_id=$1 AND original.return_transfer_document_id=$2`,[tr.office_id,tr.document_id,actor,x.note]);
      const body={ok:true,receipt:{transferId:id.data,receiverDocumentId:receiverDoc,documentNo:no,toOfficeId:target,toVaultId:x.toVaultId,currencyCode:tr.currency_code.trim(),amountMinor:tr.amount_minor,receiverStatus:'received'}};
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now() WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`,[target,actor,key,JSON.stringify(body)]); await client.query('COMMIT');return reply.code(201).send(body);
    }catch(e){await client.query('ROLLBACK');req.log.error({err:e},'Inter-office receive failed');return reply.code(500).send({error:{code:'INTER_OFFICE_RECEIVE_FAILED',message:'تعذر اعتماد الاستلام'}})}finally{client.release()}
  });

  const returnSchema=z.object({fromVaultId:z.string().uuid(),businessDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),reason:z.string().trim().min(5).max(500)}).strict();
  app.post('/api/v1/inter-office-transfers/:id/return', { preHandler:[requireSession,requireOfficePermission('inter_office_transfers.send')] }, async (req,reply) => {
    if(!(await csrf(req,reply)))return;
    const id=z.string().uuid().safeParse((req.params as any).id),p=returnSchema.safeParse(req.body);
    if(!id.success||!p.success)return reply.code(400).send({error:{code:'INVALID_TRANSFER_RETURN',message:'بيانات إرجاع التحويل غير صحيحة'}});
    const x=p.data,office=officeHeader(req),actor=(req as AuthReq).auth.userId,key=idem(req,reply);if(!key)return;
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const hash=createHash('sha256').update(JSON.stringify({id:id.data,...x})).digest(),ix=await startIdempotency(client,office,actor,key,hash);
      if(ix.conflict){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_CONFLICT',message:'مفتاح العملية مستخدم لبيانات مختلفة'}})}
      if(ix.duplicate){if(!ix.replay){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_INCOMPLETE',message:'الطلب السابق غير مكتمل'}})}await client.query('COMMIT');return reply.code(ix.replay.status??201).send(ix.replay.body)}
      const oq=await client.query(`SELECT timezone,is_active FROM offices WHERE id=$1`,[office]);if(!oq.rows[0]?.is_active){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'OFFICE_NOT_FOUND',message:'المكتب غير متاح'}})}
      const originalQ=await client.query(`SELECT * FROM inter_office_transfers WHERE to_office_id=$1 AND document_id=$2 FOR UPDATE`,[office,id.data]);const original=originalQ.rows[0];
      if(!original){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'TRANSFER_NOT_FOUND',message:'التحويل غير موجود في المكتب المستلم'}})}
      if(original.receiver_status!=='received'||original.sender_status!=='sent'||original.return_transfer_document_id){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'TRANSFER_NOT_RETURNABLE',message:'التحويل غير مستلم أو سبق بدء إرجاعه'}})}
      const targetAccess=(req as AuthReq).auth.offices.find(o=>o.id===original.from_office_id);if(!targetAccess||!targetAccess.permissions.includes('inter_office_transfers.receive')){await client.query('ROLLBACK');return reply.code(403).send({error:{code:'TARGET_OFFICE_ACCESS_REQUIRED',message:'يجب أن يكون للمستخدم صلاحية الاستلام في المكتب الأصلي'}})}
      const today=await client.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`,[oq.rows[0].timezone]);if(x.businessDate>today.rows[0].d){await client.query('ROLLBACK');return reply.code(400).send({error:{code:'FUTURE_BUSINESS_DATE',message:'لا يمكن إرجاع تحويل بتاريخ مستقبلي'}})}
      const closed=await client.query(`SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS closed`,[office,x.businessDate]);if(closed.rows[0].closed){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'BUSINESS_DAY_CLOSED',message:'يوم المكتب مغلق'}})}
      const vault=await client.query(`SELECT id,currency_code FROM vaults WHERE office_id=$1 AND id=$2 AND is_active FOR UPDATE`,[office,x.fromVaultId]);if(!vault.rowCount||vault.rows[0].currency_code.trim()!==original.currency_code.trim()){await client.query('ROLLBACK');return reply.code(422).send({error:{code:'RETURN_VAULT_INVALID',message:'خزنة الإرجاع غير متاحة أو عملتها مختلفة'}})}
      const bal=await client.query(`SELECT (v.opening_balance_minor+COALESCE(sum(m.amount_minor),0))::text AS balance FROM vaults v LEFT JOIN account_movements m ON m.office_id=v.office_id AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code WHERE v.office_id=$1 AND v.id=$2 GROUP BY v.id`,[office,x.fromVaultId]);if(BigInt(bal.rows[0].balance)<BigInt(original.amount_minor)){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'RETURN_BALANCE_INSUFFICIENT',message:'رصيد خزنة الإرجاع غير كافٍ'}})}
      const seq=await client.query(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value) VALUES($1,'inter_office_return',$2,1) ON CONFLICT(office_id,document_type,sequence_year) DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`,[office,Number(x.businessDate.slice(0,4))]);const no=`IOR-${x.businessDate.slice(0,4)}-${seq.rows[0].last_value.padStart(6,'0')}`;
      const d=await client.query(`INSERT INTO financial_documents(office_id,document_type,document_no,business_date,status,source_document_id,description,idempotency_key,created_by,posted_at) VALUES($1,'inter_office_return',$2,$3,'posted',$4,$5,$6,$7,now()) RETURNING id`,[office,no,x.businessDate,original.receiver_document_id??id.data,x.reason,`${actor}:${key}`,actor]);const returnDoc=d.rows[0].id;
      await client.query(`INSERT INTO inter_office_transfers(office_id,document_id,from_office_id,to_office_id,transfer_kind,currency_code,amount_minor,from_vault_id,sender_status,receiver_status,business_date,reference_no,note,status_log) VALUES($1,$2,$1,$3,'cash',$4,$5,$6,'sent','pending',$7,$8,$9,jsonb_build_array(jsonb_build_object('event','return_sent','at',now(),'original_transfer_id',$10::text)))`,[office,returnDoc,original.from_office_id,original.currency_code,original.amount_minor,x.fromVaultId,x.businessDate,'RETURN-'+id.data,x.reason,id.data]);
      await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by) VALUES($1,$2,'vault',$3,$4,$5,'inter_office_return_out',($6::date::timestamp AT TIME ZONE $7),$8)`,[office,returnDoc,x.fromVaultId,original.currency_code,(-BigInt(original.amount_minor)).toString(),x.businessDate,oq.rows[0].timezone,actor]);
      await client.query(`UPDATE inter_office_transfers SET return_transfer_office_id=$3,return_transfer_document_id=$4::uuid,status_log=status_log||jsonb_build_array(jsonb_build_object('event','return_sent','at',now(),'return_document_id',$4::uuid)),return_reason=$5 WHERE office_id=$1 AND document_id=$2`,[original.office_id,original.document_id,office,returnDoc,x.reason]);
      await client.query(`INSERT INTO inter_office_transfer_events(from_office_id,document_id,actor_user_id,event_type,note) VALUES($1,$2,$3,'sent',$4),($5,$6,$3,'returned',$4)`,[office,returnDoc,actor,x.reason,original.from_office_id,original.document_id]);
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data) VALUES($1,$2,'inter_office_transfer.return_sent','financial_document',$3,$4::jsonb)`,[office,actor,returnDoc,JSON.stringify({originalTransferId:id.data,returnDocumentId:returnDoc,amountMinor:original.amount_minor,currencyCode:original.currency_code.trim(),reason:x.reason})]);
      const body={ok:true,returnTransfer:{originalTransferId:id.data,returnDocumentId:returnDoc,documentNo:no,toOfficeId:original.from_office_id,currencyCode:original.currency_code.trim(),amountMinor:original.amount_minor,receiverStatus:'pending'}};
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now() WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`,[office,actor,key,JSON.stringify(body)]);
      await client.query('COMMIT');return reply.code(201).send(body);
    }catch(e){await client.query('ROLLBACK');req.log.error({err:e},'Inter-office return failed');return reply.code(500).send({error:{code:'INTER_OFFICE_RETURN_FAILED',message:'تعذر إرسال التحويل المرتجع'}})}finally{client.release()}
  });

  app.get('/api/v1/currency-exchanges', { preHandler:[requireSession,requireOfficePermission('currency_exchange.read')] }, async (req,reply) => {
    const q=z.object({from:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),to:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),limit:z.coerce.number().int().min(1).max(100).default(50)}).strict().safeParse(req.query);
    if(!q.success||(q.data.from&&q.data.to&&q.data.from>q.data.to)) return reply.code(400).send({error:{code:'INVALID_EXCHANGE_FILTER',message:'فلاتر عمليات الصرف غير صحيحة'}});
    const r=await pool.query(`SELECT d.id,d.document_no,d.business_date::text,d.status,d.created_at,d.customer_id,c.name AS customer_name,
      x.direction,x.settlement,x.pay_currency,x.take_currency,x.pay_amount_minor::text,x.take_amount_minor::text,x.rate::text,
      x.pay_vault_id,x.take_vault_id,x.note
      FROM currency_exchange_details x JOIN financial_documents d ON d.office_id=x.office_id AND d.id=x.document_id
      JOIN customers c ON c.office_id=x.office_id AND c.id=x.customer_id
      WHERE x.office_id=$1 AND ($2::date IS NULL OR d.business_date >= $2::date) AND ($3::date IS NULL OR d.business_date <= $3::date)
      ORDER BY d.business_date DESC,d.created_at DESC LIMIT $4`,[officeHeader(req),q.data.from??null,q.data.to??null,q.data.limit]);
    return {exchanges:r.rows};
  });

  app.get('/api/v1/currency-exchanges/:id', { preHandler:[requireSession,requireOfficePermission('currency_exchange.read')] }, async (req,reply) => {
    const id=z.string().uuid().safeParse((req.params as any).id); if(!id.success)return reply.code(400).send({error:{code:'INVALID_EXCHANGE_ID',message:'رقم العملية غير صحيح'}});
    const r=await pool.query(`SELECT d.id,d.document_no,d.business_date::text,d.status,d.created_at,d.description,d.customer_id,c.name AS customer_name,
      x.direction,x.settlement,x.pay_currency,x.take_currency,x.pay_amount_minor::text,x.take_amount_minor::text,x.rate::text,
      x.pay_vault_id,pv.name AS pay_vault_name,x.take_vault_id,tv.name AS take_vault_name,x.note
      FROM currency_exchange_details x JOIN financial_documents d ON d.office_id=x.office_id AND d.id=x.document_id
      JOIN customers c ON c.office_id=x.office_id AND c.id=x.customer_id
      LEFT JOIN vaults pv ON pv.office_id=x.office_id AND pv.id=x.pay_vault_id
      LEFT JOIN vaults tv ON tv.office_id=x.office_id AND tv.id=x.take_vault_id
      WHERE x.office_id=$1 AND x.document_id=$2`,[officeHeader(req),id.data]);
    if(!r.rows[0])return reply.code(404).send({error:{code:'EXCHANGE_NOT_FOUND',message:'عملية الصرف غير موجودة'}});
    const movements=await pool.query(`SELECT account_kind,account_id,currency_code,amount_minor::text,movement_kind,effective_at FROM account_movements WHERE office_id=$1 AND document_id=$2 ORDER BY created_at,id`,[officeHeader(req),id.data]);
    return {exchange:r.rows[0],movements:movements.rows};
  });

  app.get('/api/v1/inter-office-transfers', { preHandler:[requireSession,requireOfficePermission('inter_office_transfers.read')] }, async (req,reply) => {
    const q=z.object({direction:z.enum(['sent','received','all']).default('all'),status:z.enum(['pending','received','returned','cancelled']).optional(),limit:z.coerce.number().int().min(1).max(100).default(50)}).strict().safeParse(req.query);
    if(!q.success)return reply.code(400).send({error:{code:'INVALID_INTER_OFFICE_FILTER',message:'فلاتر التحويلات غير صحيحة'}});
    const office=officeHeader(req);
    const r=await pool.query(`SELECT t.office_id AS sender_office_id,t.document_id,d.document_no,d.business_date::text,t.from_office_id,t.to_office_id,
      fo.name AS from_office_name,too.name AS to_office_name,t.currency_code,t.amount_minor::text,t.sender_status,t.receiver_status,
      t.from_vault_id,t.to_vault_id,t.receiver_document_id,t.received_business_date::text,t.reference_no,t.note
      FROM inter_office_transfers t JOIN financial_documents d ON d.office_id=t.office_id AND d.id=t.document_id
      JOIN offices fo ON fo.id=t.from_office_id JOIN offices too ON too.id=t.to_office_id
      WHERE (($2='all' AND ($1=t.from_office_id OR $1=t.to_office_id)) OR ($2='sent' AND $1=t.from_office_id) OR ($2='received' AND $1=t.to_office_id))
        AND ($3::text IS NULL OR CASE WHEN t.sender_status='cancelled' THEN 'cancelled' WHEN t.receiver_status='returned' THEN 'returned' ELSE t.receiver_status END=$3)
      ORDER BY d.business_date DESC,d.created_at DESC LIMIT $4`,[office,q.data.direction,q.data.status??null,q.data.limit]);
    return {transfers:r.rows};
  });

  app.get('/api/v1/inter-office-transfers/:id', { preHandler:[requireSession,requireOfficePermission('inter_office_transfers.read')] }, async (req,reply) => {
    const id=z.string().uuid().safeParse((req.params as any).id); if(!id.success)return reply.code(400).send({error:{code:'INVALID_TRANSFER_ID',message:'رقم التحويل غير صحيح'}});
    const office=officeHeader(req);
    const r=await pool.query(`SELECT t.office_id AS sender_office_id,t.document_id,d.document_no,d.business_date::text,d.status,
      t.from_office_id,t.to_office_id,fo.name AS from_office_name,too.name AS to_office_name,t.currency_code,t.amount_minor::text,
      t.from_vault_id,t.to_vault_id,t.sender_status,t.receiver_status,t.receiver_document_id,t.received_business_date::text,
      t.reference_no,t.note,t.return_reason,t.status_log
      FROM inter_office_transfers t JOIN financial_documents d ON d.office_id=t.office_id AND d.id=t.document_id
      JOIN offices fo ON fo.id=t.from_office_id JOIN offices too ON too.id=t.to_office_id
      WHERE t.document_id=$1 AND (t.from_office_id=$2 OR t.to_office_id=$2)`,[id.data,office]);
    if(!r.rows[0])return reply.code(404).send({error:{code:'TRANSFER_NOT_FOUND',message:'التحويل غير موجود لهذا المكتب'}});
    const events=await pool.query(`SELECT event_type,note,occurred_at,actor_user_id FROM inter_office_transfer_events WHERE from_office_id=$1 AND document_id=$2 ORDER BY occurred_at,id`,[r.rows[0].sender_office_id,id.data]);
    return {transfer:r.rows[0],events:events.rows};
  });

  const cancelSchema=z.object({cashReturned:z.literal(true),reason:z.string().trim().min(5).max(500)}).strict();
  app.post('/api/v1/inter-office-transfers/:id/cancel', { preHandler:[requireSession,requireOfficePermission('inter_office_transfers.cancel')] }, async (req,reply) => {
    if(!(await csrf(req,reply)))return;
    const id=z.string().uuid().safeParse((req.params as any).id),p=cancelSchema.safeParse(req.body);
    if(!id.success||!p.success)return reply.code(400).send({error:{code:'INVALID_TRANSFER_CANCELLATION',message:'يلزم تحديد التحويل وتأكيد عودة النقد فعلياً مع سبب موثق'}});
    const office=officeHeader(req),actor=(req as AuthReq).auth.userId,key=idem(req,reply);if(!key)return;
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const hash=createHash('sha256').update(JSON.stringify({id:id.data,...p.data})).digest();
      const ix=await startIdempotency(client,office,actor,key,hash);
      if(ix.conflict){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_CONFLICT',message:'مفتاح العملية مستخدم لبيانات مختلفة'}})}
      if(ix.duplicate){if(!ix.replay){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'IDEMPOTENCY_INCOMPLETE',message:'الطلب السابق غير مكتمل'}})}await client.query('COMMIT');return reply.code(ix.replay.status??200).send(ix.replay.body)}
      const tq=await client.query(`SELECT t.*,o.timezone FROM inter_office_transfers t JOIN offices o ON o.id=t.from_office_id WHERE t.office_id=$1 AND t.document_id=$2 FOR UPDATE OF t`,[office,id.data]);
      const t=tq.rows[0];if(!t){await client.query('ROLLBACK');return reply.code(404).send({error:{code:'TRANSFER_NOT_FOUND',message:'التحويل غير موجود في المكتب المرسل'}})}
      if(t.sender_status!=='sent'||t.receiver_status!=='pending'){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'TRANSFER_NOT_CANCELLABLE',message:'لا يمكن إلغاء تحويل تم استلامه أو سبق إلغاؤه'}})}
      const day=await client.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`,[t.timezone]);
      const closed=await client.query(`SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS closed`,[office,day.rows[0].d]);
      if(closed.rows[0].closed){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'BUSINESS_DAY_CLOSED',message:'يوم المكتب مغلق؛ لا يمكن تسجيل عودة النقد'}})}
      const v=await client.query(`SELECT id FROM vaults WHERE office_id=$1 AND id=$2 AND is_active FOR UPDATE`,[office,t.from_vault_id]);
      if(!v.rowCount){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'SOURCE_VAULT_UNAVAILABLE',message:'خزنة الإرسال الأصلية غير متاحة'}})}
      const original=await client.query(`SELECT id,amount_minor FROM account_movements WHERE office_id=$1 AND document_id=$2 AND account_kind='vault' AND account_id=$3 AND movement_kind='inter_office_transfer_out' FOR UPDATE`,[office,id.data,t.from_vault_id]);
      if(!original.rows[0]){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'ORIGINAL_MOVEMENT_NOT_FOUND',message:'تعذر العثور على حركة الإرسال الأصلية'}})}
      const already=await client.query(`SELECT 1 FROM account_movements WHERE reversal_of=$1`,[original.rows[0].id]);
      if(already.rowCount){await client.query('ROLLBACK');return reply.code(409).send({error:{code:'TRANSFER_ALREADY_REVERSED',message:'تم عكس حركة هذا التحويل من قبل'}})}
      const seq=await client.query(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value) VALUES($1,'inter_office_cancel',$2,1) ON CONFLICT(office_id,document_type,sequence_year) DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`,[office,Number(day.rows[0].d.slice(0,4))]);
      const no=`IC-${day.rows[0].d.slice(0,4)}-${seq.rows[0].last_value.padStart(6,'0')}`;
      const doc=await client.query(`INSERT INTO financial_documents(office_id,document_type,document_no,business_date,status,source_document_id,description,idempotency_key,created_by,posted_at) VALUES($1,'inter_office_cancel',$2,$3,'posted',$4,$5,$6,$7,now()) RETURNING id`,[office,no,day.rows[0].d,id.data,p.data.reason,`${actor}:${key}`,actor]);
      await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by,reversal_of) VALUES($1,$2,'vault',$3,$4,$5,'inter_office_transfer_cancel_in',now(),$6,$7)`,[office,doc.rows[0].id,t.from_vault_id,t.currency_code,(-BigInt(original.rows[0].amount_minor)).toString(),actor,original.rows[0].id]);
      await client.query(`UPDATE inter_office_transfers SET sender_status='cancelled',receiver_status='returned',return_reason=$3,status_log=status_log||jsonb_build_array(jsonb_build_object('event','cancelled_after_cash_return','at',now(),'reason',$3::text)) WHERE office_id=$1 AND document_id=$2`,[office,id.data,p.data.reason]);
      await client.query(`INSERT INTO inter_office_transfer_events(from_office_id,document_id,actor_user_id,event_type,note) VALUES($1,$2,$3,'cancelled',$4)`,[office,id.data,actor,p.data.reason]);
      const body={ok:true,cancellation:{transferId:id.data,reversalDocumentId:doc.rows[0].id,documentNo:no,status:'cancelled',cashReturned:true}};
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data) VALUES($1,$2,'inter_office_transfer.cancelled','financial_document',$3,$4::jsonb)`,[office,actor,doc.rows[0].id,JSON.stringify(body.cancellation)]);
      await client.query(`UPDATE idempotency_keys SET response_status=200,response_body=$4::jsonb,completed_at=now() WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`,[office,actor,key,JSON.stringify(body)]);
      await client.query('COMMIT');return reply.code(200).send(body);
    }catch(e){await client.query('ROLLBACK');req.log.error({err:e},'Inter-office cancellation failed');return reply.code(500).send({error:{code:'INTER_OFFICE_CANCEL_FAILED',message:'تعذر إلغاء التحويل؛ لم يتم اعتماد أي حركة'}})}finally{client.release()}
  });


}
