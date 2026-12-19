import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from './db.js';
import { parseCookieHeader } from './auth-security.js';
import { requireOfficePermission, requireSession, verifySessionCsrf } from './auth-routes.js';

type AuthReq = FastifyRequest & { auth: NonNullable<FastifyRequest['auth']> };
const h = (v: string | string[] | undefined) => typeof v === 'string' ? v : undefined;
const schema = z.object({
  fromCustomerId: z.string().uuid(),
  toCustomerId: z.string().uuid(),
  fromCurrency: z.string().regex(/^[A-Z]{3}$/),
  toCurrency: z.string().regex(/^[A-Z]{3}$/),
  amountMinor: z.number().int().positive().safe(),
  rate: z.string().regex(/^\d{1,14}(\.\d{1,10})?$/),
  commissionMinor: z.number().int().min(0).safe().default(0),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(1000).default(''),
  overrideNegative: z.boolean().default(false),
  overrideReason: z.string().trim().max(500).default(''),
  fxOverride: z.boolean().default(false),
  fxOverrideReason: z.string().trim().max(500).default('')
}).strict().superRefine((v,ctx) => {
  if (v.fromCustomerId === v.toCustomerId) ctx.addIssue({code:z.ZodIssueCode.custom,path:['toCustomerId'],message:'لا يمكن التحويل إلى نفس العميل'});
  if (v.fromCurrency === v.toCurrency && v.rate !== '1' && v.rate !== '1.0' && !/^1\.0+$/.test(v.rate)) ctx.addIssue({code:z.ZodIssueCode.custom,path:['rate'],message:'سعر التحويل بين العملة نفسها يجب أن يساوي 1'});
  if (v.overrideNegative && v.overrideReason.length < 5) ctx.addIssue({code:z.ZodIssueCode.custom,path:['overrideReason'],message:'سبب تجاوز الرصيد مطلوب'});
  if (v.fxOverride && v.fxOverrideReason.length < 5) ctx.addIssue({code:z.ZodIssueCode.custom,path:['fxOverrideReason'],message:'سبب تجاوز مركز العملة مطلوب'});
});
function decimalScaled(value: string): bigint {
  const [whole, frac=''] = value.split('.');
  return BigInt(whole!) * 10_000_000_000n + BigInt((frac + '0000000000').slice(0,10));
}
function roundDiv(n: bigint, d: bigint): bigint { return (n + d / 2n) / d; }
// Formats a 10-decimal scaled BigInt (value * 1e10) as an exact decimal string, e.g. 12500000000 -> '1.2500000000'.
function scaledRatioText(scaled: bigint): string { const whole = scaled / 10_000_000_000n; const frac = (scaled % 10_000_000_000n).toString().padStart(10, '0'); return `${whole}.${frac}`; }
async function csrf(req: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const cookies = parseCookieHeader(req.headers.cookie);
  const ok = await verifySessionCsrf((req as AuthReq).auth.sessionId, cookies.get('maadh_csrf'), h(req.headers['x-csrf-token']));
  if (!ok) await reply.code(403).send({error:{code:'CSRF_REJECTED',message:'تعذر التحقق من الطلب'}});
  return ok;
}
export async function registerCustomerTransferRoutes(app: FastifyInstance): Promise<void> {
  app.get<{Params:{id:string}}>('/api/v1/customer-transfers/:id', {
    preHandler:[requireSession,requireOfficePermission('customer_transfers.read')]
  }, async (request,reply) => {
    const id=z.string().uuid().safeParse(request.params.id);
    if(!id.success) return reply.code(400).send({error:{code:'INVALID_DOCUMENT_ID',message:'رقم المستند غير صحيح'}});
    const result=await pool.query(`SELECT d.id,d.document_no,d.business_date::text,d.status,
        x.from_customer_id,fc.customer_no AS from_customer_no,fc.name AS from_customer_name,
        x.to_customer_id,tc.customer_no AS to_customer_no,tc.name AS to_customer_name,
        x.from_currency,x.to_currency,x.amount_minor::text,x.received_minor::text,x.rate::text,
        x.commission_minor::text,x.commission_currency_code,x.fx_reference_rate::text,x.fx_difference_minor::text,
        x.fx_override,x.fx_override_reason,x.override_negative,x.override_reason,x.note
      FROM financial_documents d JOIN customer_transfer_details x ON x.office_id=d.office_id AND x.document_id=d.id
      JOIN customers fc ON fc.office_id=x.office_id AND fc.id=x.from_customer_id
      JOIN customers tc ON tc.office_id=x.office_id AND tc.id=x.to_customer_id
      WHERE d.office_id=$1 AND d.id=$2`,[h(request.headers['x-office-id']),id.data]);
    if(!result.rows[0]) return reply.code(404).send({error:{code:'CUSTOMER_TRANSFER_NOT_FOUND',message:'حوالة العملاء غير موجودة'}});
    const x:any=result.rows[0];
    return {transfer:{id:x.id,documentNo:x.document_no,businessDate:x.business_date,status:x.status,
      fromCustomer:{id:x.from_customer_id,customerNo:x.from_customer_no,name:x.from_customer_name},
      toCustomer:{id:x.to_customer_id,customerNo:x.to_customer_no,name:x.to_customer_name},
      fromCurrency:x.from_currency.trim(),toCurrency:x.to_currency.trim(),amountMinor:x.amount_minor,
      receivedMinor:x.received_minor,rate:x.rate,commissionMinor:x.commission_minor,
      commissionCurrencyCode:x.commission_currency_code.trim(),fxReferenceRate:x.fx_reference_rate,
      fxDifferenceMinor:x.fx_difference_minor,fxOverride:x.fx_override,fxOverrideReason:x.fx_override_reason,
      overrideNegative:x.override_negative,overrideReason:x.override_reason,note:x.note}};
  });
  app.post('/api/v1/customer-transfers', {
    preHandler:[requireSession,requireOfficePermission('transactions.create')],
    config:{rateLimit:{max:15,timeWindow:'1 minute'}}
  }, async (request,reply) => {
    if (!(await csrf(request,reply))) return;
    const parsed=schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({error:{code:'INVALID_CUSTOMER_TRANSFER',message:'راجع بيانات الحوالة',details:parsed.error.flatten()}});
    const input=parsed.data;
    const office=h(request.headers['x-office-id'])!;
    const actor=(request as AuthReq).auth.userId;
    const key=h(request.headers['idempotency-key']);
    if (!key || !/^[A-Za-z0-9._:-]{16,128}$/.test(key)) return reply.code(400).send({error:{code:'IDEMPOTENCY_KEY_REQUIRED',message:'مفتاح العملية مطلوب'}});
    const hash=createHash('sha256').update(JSON.stringify(input)).digest();
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const ins=await client.query(`INSERT INTO idempotency_keys(office_id,actor_user_id,idempotency_key,request_hash)
        VALUES($1,$2,$3,$4) ON CONFLICT(office_id,actor_user_id,idempotency_key) DO NOTHING`,[office,actor,key,hash]);
      const iq=await client.query(`SELECT request_hash,response_status,response_body,completed_at FROM idempotency_keys
        WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`,[office,actor,key]);
      const prior=iq.rows[0];
      if (!prior || !Buffer.from(prior.request_hash).equals(hash)) { await client.query('ROLLBACK'); return reply.code(409).send({error:{code:'IDEMPOTENCY_CONFLICT',message:'مفتاح العملية مستخدم لبيانات مختلفة'}}); }
      if (ins.rowCount===0) {
        if (!prior.completed_at) { await client.query('ROLLBACK'); return reply.code(409).send({error:{code:'IDEMPOTENCY_INCOMPLETE',message:'الطلب السابق غير مكتمل'}}); }
        await client.query('COMMIT'); return reply.code(prior.response_status??201).send(prior.response_body);
      }
      const officeQ=await client.query(`SELECT local_currency_code,timezone,is_active FROM offices WHERE id=$1`,[office]);
      const o:any=officeQ.rows[0];
      if (!o || !o.is_active) { await client.query('ROLLBACK'); return reply.code(404).send({error:{code:'OFFICE_NOT_FOUND',message:'المكتب غير موجود أو غير مفعل'}}); }
      const ids=[input.fromCustomerId,input.toCustomerId].sort();
      const customers=await client.query(`SELECT id,customer_no,name,id_number,is_active FROM customers
        WHERE office_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,[office,ids]);
      if (customers.rows.length!==2 || customers.rows.some((c:any)=>!c.is_active)) { await client.query('ROLLBACK'); return reply.code(404).send({error:{code:'CUSTOMER_NOT_FOUND',message:'أحد العميلين غير موجود أو غير مفعل'}}); }
      const from=customers.rows.find((c:any)=>c.id===input.fromCustomerId)!;
      const to=customers.rows.find((c:any)=>c.id===input.toCustomerId)!;
      const currencies=await client.query(`SELECT code,minor_unit FROM currencies WHERE code=ANY($1::char(3)[]) AND is_active=true`,[[input.fromCurrency,input.toCurrency]]);
      const fromCur=currencies.rows.find((c:any)=>c.code.trim()===input.fromCurrency);
      const toCur=currencies.rows.find((c:any)=>c.code.trim()===input.toCurrency);
      const localCur=await client.query('SELECT minor_unit FROM currencies WHERE code=$1 AND is_active=true',[o.local_currency_code]);
      if (!fromCur || !toCur || !localCur.rows[0]) { await client.query('ROLLBACK'); return reply.code(400).send({error:{code:'CURRENCY_NOT_AVAILABLE',message:'إحدى العملات غير مفعلة'}}); }
      const officeDate=await client.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`,[o.timezone]);
      if (input.businessDate>officeDate.rows[0].d) { await client.query('ROLLBACK'); return reply.code(400).send({error:{code:'FUTURE_BUSINESS_DATE',message:'لا يمكن تسجيل حوالة بتاريخ مستقبلي'}}); }
      const closed=await client.query(`SELECT EXISTS(SELECT 1 FROM cash_closings WHERE office_id=$1 AND business_date=$2::date AND status='closed') AS closed`,[office,input.businessDate]);
      if (closed.rows[0].closed) { await client.query('ROLLBACK'); return reply.code(409).send({error:{code:'BUSINESS_DAY_CLOSED',message:'اليوم مغلق ولا يمكن تسجيل عمليات جديدة عليه'}}); }
      const rateScaled=input.fromCurrency===input.toCurrency?10_000_000_000n:decimalScaled(input.rate);
      const received=input.fromCurrency===input.toCurrency?BigInt(input.amountMinor):
        roundDiv(BigInt(input.amountMinor)*rateScaled*10n**BigInt(Number(toCur.minor_unit)-Number(fromCur.minor_unit)+6),10n**16n);
      if (received<=0n || received>9_000_000_000_000_000n) { await client.query('ROLLBACK'); return reply.code(422).send({error:{code:'INVALID_RECEIVED_AMOUNT',message:'قيمة العملة المستلمة خارج النطاق'}}); }
      const commission=BigInt(input.commissionMinor);
      if (commission>9_000_000_000_000_000n) { await client.query('ROLLBACK'); return reply.code(422).send({error:{code:'INVALID_COMMISSION',message:'العمولة خارج النطاق'}}); }
      const balanceQ=await client.query(`SELECT currency_code,COALESCE(sum(amount_minor),0)::text AS movement_sum
        FROM account_movements WHERE office_id=$1 AND account_kind='customer' AND account_id=$2
        AND currency_code=ANY($3::char(3)[]) GROUP BY currency_code`,[office,from.id,[input.fromCurrency,o.local_currency_code]]);
      const sums=new Map<string,bigint>(balanceQ.rows.map((r:any):[string,bigint]=>[r.currency_code.trim(),BigInt(r.movement_sum)]));
      const fromBalance=(sums.get(input.fromCurrency)??0n);
      const localBalance=(sums.get(o.local_currency_code.trim())??0n);
      const shortAmount=fromBalance<BigInt(input.amountMinor);
      const shortCommission=commission>0n && (input.fromCurrency===o.local_currency_code ? fromBalance-BigInt(input.amountMinor)-commission<0n : localBalance<commission);
      if ((shortAmount||shortCommission) && !input.overrideNegative) { await client.query('ROLLBACK'); return reply.code(409).send({error:{code:'CUSTOMER_BALANCE_INSUFFICIENT',message:'رصيد العميل غير كافٍ؛ يلزم اعتماد تجاوز مع تسجيل السبب'}}); }
      let fxReferenceRate = '1';
      let fxDifferenceMinor = 0n;
      if (input.fromCurrency !== input.toCurrency) {
        const rates = await client.query(`SELECT DISTINCT ON (base_currency) base_currency,
            ((buy_rate + sell_rate) / 2)::numeric(24,10)::text AS market_rate
          FROM exchange_rates WHERE office_id=$1 AND quote_currency=$2 AND base_currency=ANY($3::char(3)[])
            AND effective_at <= ($4::date + interval '1 day') ORDER BY base_currency,effective_at DESC`,
          [office,o.local_currency_code,[input.fromCurrency,input.toCurrency],input.businessDate]);
        const market = new Map<string,string>(rates.rows.map((x:any):[string,string]=>[x.base_currency.trim(),String(x.market_rate)]));
        const fromMarket = input.fromCurrency===o.local_currency_code ? '1' : market.get(input.fromCurrency);
        const toMarket = input.toCurrency===o.local_currency_code ? '1' : market.get(input.toCurrency);
        const hasMarket = !!(fromMarket && toMarket && Number(fromMarket)>0 && Number(toMarket)>0);
        if (hasMarket) {
          const fm=decimalScaled(fromMarket!), tm=decimalScaled(toMarket!);
          fxReferenceRate = scaledRatioText(roundDiv(fm*10_000_000_000n, tm));
          const fromLocal=roundDiv(BigInt(input.amountMinor)*fm*10n**BigInt(Number(localCur.rows[0].minor_unit)-Number(fromCur.minor_unit)+6),10n**16n);
          const toLocal=roundDiv(received*tm*10n**BigInt(Number(localCur.rows[0].minor_unit)-Number(toCur.minor_unit)+6),10n**16n);
          fxDifferenceMinor=fromLocal-toLocal;
        }
        if (hasMarket) {
        const position = await client.query(`WITH cash AS (
            SELECT v.currency_code, (v.opening_balance_minor + COALESCE(sum(m.amount_minor),0))::numeric AS amount
              FROM vaults v LEFT JOIN account_movements m ON m.office_id=v.office_id AND m.account_kind='vault' AND m.account_id=v.id AND m.currency_code=v.currency_code
             WHERE v.office_id=$1 AND v.currency_code=$2 AND v.is_active=true GROUP BY v.id
            UNION ALL
            SELECT b.currency_code, COALESCE(sum(m.amount_minor),0)::numeric
              FROM bank_accounts b LEFT JOIN account_movements m ON m.office_id=b.office_id AND m.account_kind='bank' AND m.account_id=b.id AND m.currency_code=b.currency_code
             WHERE b.office_id=$1 AND b.currency_code=$2 AND b.is_active=true GROUP BY b.id
          ), held AS (
            SELECT account_id, sum(amount_minor)::numeric AS amount FROM account_movements
             WHERE office_id=$1 AND account_kind='customer' AND currency_code=$2 GROUP BY account_id
          )
          SELECT (COALESCE((SELECT sum(amount) FROM cash),0) -
                  COALESCE((SELECT sum(GREATEST(amount,0)) FROM held),0))::text AS position_minor`,
          [office,input.toCurrency]);
        const positionMinor=BigInt(position.rows[0]?.position_minor??'0');
        if (positionMinor<received && !input.fxOverride) { await client.query('ROLLBACK'); return reply.code(409).send({error:{code:'OFFICE_CURRENCY_POSITION_INSUFFICIENT',message:'مركز المكتب في عملة الاستلام غير كافٍ؛ يلزم تجاوز مسجل بالسبب'}}); }
        }
      }
      const seq=await client.query(`INSERT INTO document_sequences(office_id,document_type,sequence_year,last_value)
        VALUES($1,'customer_transfer',$2,1) ON CONFLICT(office_id,document_type,sequence_year)
        DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value::text`,[office,Number(input.businessDate.slice(0,4))]);
      const documentNo=`CTX-${input.businessDate.slice(0,4)}-${seq.rows[0].last_value.padStart(6,'0')}`;
      const doc=await client.query(`INSERT INTO financial_documents(office_id,document_type,document_no,business_date,status,customer_id,settlement_method,description,idempotency_key,created_by,posted_at)
        VALUES($1,'customer_transfer',$2,$3,'posted',$4,'customer_balance',$5,$6,$7,now()) RETURNING id`,
        [office,documentNo,input.businessDate,from.id,input.note,`${actor}:${key}`,actor]);
      const documentId=doc.rows[0].id;
      const rate=input.fromCurrency===input.toCurrency?'1':input.rate;
      await client.query(`INSERT INTO customer_transfer_details(office_id,document_id,from_customer_id,to_customer_id,from_currency,to_currency,amount_minor,received_minor,rate,commission_minor,commission_currency_code,override_negative,override_reason,fx_reference_rate,fx_difference_minor,fx_override,fx_override_reason,note)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [office,documentId,from.id,to.id,input.fromCurrency,input.toCurrency,input.amountMinor,received.toString(),rate,commission.toString(),o.local_currency_code,input.overrideNegative,input.overrideReason,fxReferenceRate,fxDifferenceMinor.toString(),input.fxOverride,input.fxOverrideReason,input.note]);
      const effectiveAt=`${input.businessDate} 12:00:00`;
      await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by)
        VALUES($1,$2,'customer',$3,$4,$5,'customer_transfer_out',($6::date::timestamp AT TIME ZONE $7),$8),
              ($1,$2,'customer',$9,$10,$11,'customer_transfer_in',($6::date::timestamp AT TIME ZONE $7),$8)`,
        [office,documentId,from.id,input.fromCurrency,(-BigInt(input.amountMinor)).toString(),input.businessDate,o.timezone,actor,to.id,input.toCurrency,received.toString()]);
      if (commission>0n) await client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,effective_at,created_by)
        VALUES($1,$2,'customer',$3,$4,$5,'customer_transfer_commission',($6::date::timestamp AT TIME ZONE $7),$8)`,
        [office,documentId,from.id,o.local_currency_code,(-commission).toString(),input.businessDate,o.timezone,actor]);
      await client.query(`INSERT INTO audit_events(office_id,actor_user_id,action,entity_type,entity_id,after_data)
        VALUES($1,$2,'customer_transfer.posted','financial_document',$3,$4::jsonb)`,
        [office,actor,documentId,JSON.stringify({documentNo,fromCustomerId:from.id,toCustomerId:to.id,fromCurrency:input.fromCurrency,toCurrency:input.toCurrency,amountMinor:input.amountMinor,receivedMinor:received.toString(),rate,commissionMinor:commission.toString(),overrideNegative:input.overrideNegative,overrideReason:input.overrideReason,fxReferenceRate,fxDifferenceMinor:fxDifferenceMinor.toString(),fxOverride:input.fxOverride,fxOverrideReason:input.fxOverrideReason})]);
      const body={ok:true,document:{id:documentId,documentNo,documentType:'customer_transfer',businessDate:input.businessDate,fromCustomer:{id:from.id,name:from.name},toCustomer:{id:to.id,name:to.name},fromCurrency:input.fromCurrency,toCurrency:input.toCurrency,amountMinor:input.amountMinor,receivedMinor:received.toString(),rate,commissionMinor:commission.toString(),commissionCurrency:o.local_currency_code,status:'posted'}};
      await client.query(`UPDATE idempotency_keys SET response_status=201,response_body=$4::jsonb,completed_at=now()
        WHERE office_id=$1 AND actor_user_id=$2 AND idempotency_key=$3`,[office,actor,key,JSON.stringify(body)]);
      await client.query('COMMIT');
      return reply.code(201).send(body);
    } catch(error) {
      await client.query('ROLLBACK');
      request.log.error({err:error},'Customer transfer posting failed');
      return reply.code(500).send({error:{code:'CUSTOMER_TRANSFER_FAILED',message:'تعذر تسجيل الحوالة؛ لم يتم اعتماد أي حركة'}});
    } finally { client.release(); }
  });
}
