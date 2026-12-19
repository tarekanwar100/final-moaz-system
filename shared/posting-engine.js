/* shared/posting-engine.js — محرك الترحيل المشترك (Task 04B-3)
 * ---------------------------------------------------------------------------
 * استخراج أمين لمنطق بناء الآثار المالية من assets/js/store.js، بلا أي قاعدة
 * محاسبية جديدة: نفس أسماء المخازن والحقول، نفس الدقة والتقريب، نفس ترتيب الآثار.
 *
 * الوحدة نقية وحتمية: لا DOM، لا IndexedDB، لا SQLite، لا شبكة، لا وقت حالي،
 * لا معرّفات عشوائية. كل المعرّفات والطوابع الزمنية وأرقام المستندات تأتي من
 * الوسيط meta. تعمل كما هي في Node والمتصفح.
 *
 * الواجهة:
 *   createTransaction(input, ctx, meta) -> [{store, record}, ...]
 *   createInvoice(input, ctx, meta)     -> [{store, record}, ...]
 *   createTransfer(input, ctx, meta)    -> [{store, record}]
 *   createCustomerTransfer(input, ctx, meta) -> [{store, record}, ...]
 *   createReversal(kind, original, legs, ctx, meta) -> [{store, record}, ...]
 *
 * ctx = { local, currencies:[{code, decimals}], vaults:[{id,currency,name}],
 *         banks:[{id,currency,display_name}], customers:[{id,name}],
 *         office_id, device_id }
 * meta = { id, stamp, docNo, seq, ledgerId, ledgerIds:[], reversalId }
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.PostingEngine = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const num = (v) => Number(v) || 0;
  const DOC_PREFIX = { receipt: 'قبض', payment: 'صرف', invoice: 'فاتورة' };

  function currencyOf(ctx, code) { return (ctx.currencies || []).find((c) => c.code === code) || null; }
  function decimalsOf(ctx, code) { const c = currencyOf(ctx, code); return c ? Number(c.decimals) : 2; }
  /* نفس معادلة store.js حرفياً */
  function convertMinor(ctx, amountMinor, fromCode, toCode, rate) {
    const df = decimalsOf(ctx, fromCode); const dt = decimalsOf(ctx, toCode);
    return Math.round(num(amountMinor) * num(rate) * Math.pow(10, dt - df));
  }
  function toLyd(ctx, minor, code, rate) { return convertMinor(ctx, minor, code, ctx.local, rate); }

  function vaultOf(ctx, id) { return (ctx.vaults || []).find((v) => v.id === id) || null; }
  function bankOf(ctx, id) { return (ctx.banks || []).find((b) => b.id === id) || null; }
  function customerOf(ctx, id) { return (ctx.customers || []).find((c) => c.id === id) || null; }

  const trimmed = (v) => String(v == null ? '' : v).trim();
  const base = (meta) => ({
    created_at: meta.stamp, updated_at: meta.stamp, deleted: false,
    device_id: meta.device_id || null, demo: !!meta.demo,
  });

  /* ---------------- إيصال قبض / صرف ---------------- */
  function createTransaction(input, ctx, meta) {
    const isBank = input.source_kind === 'bank' || !!input.bank_id;
    const bankRec = isBank ? bankOf(ctx, input.bank_id) : null;
    const v = isBank ? null : vaultOf(ctx, input.vault_id);
    const code = isBank ? bankRec.currency : v.currency;
    const dec = decimalsOf(ctx, code);
    const amount = Math.round(num(input.amount_minor));
    const rate = code === ctx.local ? 1 : num(input.rate);
    const lyd = code === ctx.local ? amount : toLyd(ctx, amount, code, rate);
    const type = input.type === 'payment' ? 'payment' : 'receipt';
    const commission = Math.max(0, Math.round(num(input.commission_minor)));
    const netLyd = lyd + (type === 'payment' ? commission : -commission);
    const settlement = input.settlement === 'balance' ? 'balance' : 'cash';
    const settleCcy = input.settle_currency || ctx.local;
    const againstInvoice = input.invoice || null;
    const settleAmount = settleCcy === ctx.local ? netLyd : amount;
    const bankPending = isBank && input.bank_status === 'pending';
    /* العميل المسمّى يُقيَّد حسابه مع الحركة النقدية أيضا؛ والتسوية «على الحساب» تخصّه وحده */
    const hasCustomer = !!(input.customer_id || trimmed(input.customer_name));
    /* رجل تبديل العملة النقدي: يمرّ على الخزنة وحدها ولا يقيّد حساب العميل */
    const postLedger = !input.no_customer_ledger && (settlement === 'balance' || !!againstInvoice || hasCustomer) && !bankPending;
    const delta = postLedger ? (type === 'receipt' ? settleAmount : -settleAmount) : 0;
    const lydVault = (ctx.vaults || []).find((x) => x.currency === ctx.local) || null;
    /* لا يُدفع للعميل نقد محلي في نفس الحركة التي يُقيَّد فيها حسابه */
    const lydLeg = (settlement === 'cash' && code !== ctx.local && !hasCustomer) ? (type === 'receipt' ? -netLyd : netLyd) : 0;
    const holdVaultId = isBank ? null : (againstInvoice ? v.id : (settleCcy === ctx.local ? (lydVault ? lydVault.id : v.id) : v.id));
    const holdBankId = postLedger && isBank ? bankRec.id : null;
    const record = Object.assign({
      id: meta.id, type, doc_no: meta.docNo, doc_label: DOC_PREFIX[type], seq: meta.seq,
      vault_id: isBank ? null : v.id, bank_id: isBank ? bankRec.id : null,
      source_kind: isBank ? 'bank' : 'cash',
      ref_no: trimmed(input.ref_no), ref_date: input.ref_date || '',
      bank_status: isBank ? (['pending', 'returned'].indexOf(input.bank_status) >= 0 ? input.bank_status : 'completed') : null,
      status_log: [],
      currency: code,
      lyd_leg_minor: lydLeg, lyd_vault_id: lydLeg !== 0 && lydVault ? lydVault.id : null,
      amount_minor: amount, rate, lyd_minor: lyd, decimals: dec,
      commission_minor: commission,
      net_lyd_minor: netLyd,
      settlement, settle_currency: settleCcy, settle_amount_minor: (postLedger || !!againstInvoice) ? settleAmount : 0,
      invoice_id: againstInvoice ? againstInvoice.id : null,
      ledger_posted: !!(postLedger && delta !== 0),
      ledger_reversed: false,
      reversal_of: null,
      override_negative: settlement === 'balance' && delta < 0 && !!input.override_negative,
      override_reason: trimmed(input.override_reason),
      customer_id: input.customer_id || null, customer_name: trimmed(input.customer_name),
      customer_id_number: trimmed(input.customer_id_number),
      note: trimmed(input.note), business_date: input.date, office_id: ctx.office_id,
    }, base(meta));
    const out = [{ store: 'transactions', record }];
    if (postLedger && delta !== 0) {
      out.push({ store: 'ledger', record: Object.assign({
        id: meta.ledgerId, customer_id: record.customer_id, customer_name: record.customer_name,
        currency: settleCcy, decimals: decimalsOf(ctx, settleCcy), delta_minor: delta,
        hold_vault_id: holdVaultId, hold_bank_id: holdBankId,
        doc_kind: type, doc_id: meta.id, doc_no: meta.docNo, doc_label: record.doc_label, date: input.date,
        office_id: record.office_id,
        note: record.note, override: record.override_negative, override_reason: record.override_reason,
      }, base(meta)) });
    }
    return out;
  }

  /* ---------------- فاتورة (نقدية / مصرفية / آجلة) ---------------- */
  function createInvoice(input, ctx, meta) {
    const lines = (input.lines || []).filter((l) => num(l.amount_minor) > 0).map((l) => {
      const dec = decimalsOf(ctx, l.currency);
      const rate = l.currency === ctx.local ? 1 : num(l.rate);
      return { currency: l.currency, amount_minor: Math.round(num(l.amount_minor)), rate, decimals: dec, lyd_minor: toLyd(ctx, num(l.amount_minor), l.currency, rate) };
    });
    const commission = Math.max(0, Math.round(num(input.commission_minor)));
    const total = lines.reduce((s, l) => s + l.lyd_minor, 0) + commission;
    const settlement = ['cash', 'bank', 'credit'].indexOf(input.settlement) >= 0 ? input.settlement : 'cash';
    const lydVault = (ctx.vaults || []).find((v) => v.currency === ctx.local) || null;
    let vaultRec = null; let bankRec = null;
    if (settlement === 'cash') vaultRec = vaultOf(ctx, input.vault_id) || lydVault;
    if (settlement === 'bank') bankRec = bankOf(ctx, input.bank_id);
    const custName = trimmed(input.customer_name);
    const record = Object.assign({
      id: meta.id, doc_no: meta.docNo, doc_label: DOC_PREFIX.invoice, seq: meta.seq,
      lines, commission_minor: commission, total_lyd_minor: total,
      settlement, vault_id: vaultRec ? vaultRec.id : null, bank_id: bankRec ? bankRec.id : null,
      ref_no: trimmed(input.ref_no), ref_date: input.ref_date || '',
      bank_status: bankRec ? 'completed' : null,
      customer_id: input.customer_id || null, customer_name: custName,
      customer_id_number: trimmed(input.customer_id_number),
      note: trimmed(input.note), business_date: input.date, office_id: ctx.office_id,
    }, base(meta));
    const out = [{ store: 'invoices', record }];
    if (settlement === 'credit' && total > 0) {
      out.push({ store: 'ledger', record: Object.assign({
        id: meta.ledgerId, customer_id: record.customer_id, customer_name: record.customer_name,
        currency: ctx.local, decimals: decimalsOf(ctx, ctx.local), delta_minor: -total,
        hold_vault_id: lydVault ? lydVault.id : null,
        doc_kind: 'invoice', doc_id: meta.id, doc_no: meta.docNo, doc_label: record.doc_label, date: input.date, office_id: record.office_id,
        note: record.note || 'بيع آجل', credit: true, override: false, override_reason: '',
      }, base(meta)) });
    }
    return out;
  }

  /* ---------------- تحويل بين خزنتين ---------------- */
  function createTransfer(input, ctx, meta) {
    const from = vaultOf(ctx, input.from_vault), to = vaultOf(ctx, input.to_vault);
    const amount = Math.round(num(input.amount_minor));
    const same = from.currency === to.currency;
    const rate = same ? 1 : num(input.rate);
    const received = same ? amount : convertMinor(ctx, amount, from.currency, to.currency, rate);
    const toRate = same ? 1 : num(input.to_rate) || rate;
    return [{
      store: 'transfers',
      record: Object.assign({
        id: meta.id, from_vault: from.id, to_vault: to.id, from_currency: from.currency, to_currency: to.currency,
        amount_minor: amount, received_minor: received, rate, to_rate: toRate,
        lyd_out_minor: from.currency === ctx.local ? amount : toLyd(ctx, amount, from.currency, rate),
        lyd_in_minor: to.currency === ctx.local ? received : Math.round(received * toRate),
        note: trimmed(input.note), business_date: input.date, office_id: ctx.office_id,
      }, base(meta)),
    }];
  }

  /* ---------------- حوالة بين حسابَي عميلين ----------------
     فرق العملة وقرار التجاوز يُحسبان هنا من سياق يمرّره المستدعي؛ المرجع مشتق من الأسعار اليدوية:
       ctx.market_rates    : {CODE: متوسط سعري الشراء والبيع اليدويين بالدينار لكل وحدة}
       ctx.office_positions: {CODE: مركز المكتب بوحدات صغرى}
       ctx.balances        : { "customerId|CODE": رصيد بوحدات صغرى }
     الوحدة تبقى نقية: لا تقرأ أسعاراً ولا أرصدة بنفسها. */
  function marketOf(ctx, code) { return num((ctx.market_rates || {})[code]); }
  function positionOf(ctx, code) { return num((ctx.office_positions || {})[code]); }
  function balanceOf(ctx, customerId, code) { return num((ctx.balances || {})[customerId + '|' + code]); }

  function customerTransferChecks(input, ctx) {
    const from = customerOf(ctx, input.from_customer_id);
    const to = customerOf(ctx, input.to_customer_id);
    const fromCcy = input.from_currency || ctx.local;
    const toCcy = input.to_currency || fromCcy;
    const amount = Math.round(num(input.amount_minor));
    const rate = fromCcy === toCcy ? 1 : num(input.rate);
    const received = fromCcy === toCcy ? amount : convertMinor(ctx, amount, fromCcy, toCcy, rate);
    const commission = Math.max(0, Math.round(num(input.commission_minor)));
    let fxMinor = 0; let refRate = 1; let posShort = false;
    if (fromCcy !== toCcy) {
      const mFrom = marketOf(ctx, fromCcy);
      const mTo = marketOf(ctx, toCcy);
      if (mFrom > 0 && mTo > 0) {
        refRate = mFrom / mTo;
        fxMinor = toLyd(ctx, amount, fromCcy, mFrom) - toLyd(ctx, received, toCcy, mTo);
      }
      const pos = positionOf(ctx, toCcy);
      posShort = pos < received;
    }
    const fromBal = balanceOf(ctx, from.id, fromCcy);
    const lydBal = balanceOf(ctx, from.id, ctx.local);
    const shortAmount = fromBal - amount < 0;
    const shortComm = commission > 0 && (fromCcy === ctx.local ? fromBal - amount - commission < 0 : lydBal - commission < 0);
    const short = !!(shortAmount || shortComm);
    return {
      amount, rate, received, commission, fxMinor, refRate, posShort,
      fromBal, lydBal, shortAmount, shortComm, short,
      override_negative: short && !!input.override_negative,
    };
  }

  function createCustomerTransfer(input, ctx, meta) {
    const from = customerOf(ctx, input.from_customer_id);
    const to = customerOf(ctx, input.to_customer_id);
    const fromCcy = input.from_currency || ctx.local;
    const toCcy = input.to_currency || fromCcy;
    const fdec = decimalsOf(ctx, fromCcy);
    const chk = customerTransferChecks(input, ctx);
    const { amount, rate, received, commission } = chk;
    const record = Object.assign({
      id: meta.id, doc_no: meta.docNo, doc_label: 'حوالة', seq: meta.seq,
      from_customer_id: from.id, from_customer_name: from.name, from_id_number: from.id_number || '',
      to_customer_id: to.id, to_customer_name: to.name, to_id_number: to.id_number || '',
      from_currency: fromCcy, to_currency: toCcy, amount_minor: amount, received_minor: received, rate,
      commission_minor: commission, commission_currency: ctx.local,
      fx_minor: chk.fxMinor, fx_ref_rate: chk.refRate,
      fx_override: !!input.fx_override, fx_override_reason: trimmed(input.fx_override_reason),
      override_negative: chk.override_negative,
      override_reason: trimmed(input.override_reason),
      note: trimmed(input.note), business_date: input.date, office_id: ctx.office_id,
    }, base(meta));
    const vFrom = (ctx.vaults || []).find((v) => v.currency === fromCcy) || null;
    const vTo = (ctx.vaults || []).find((v) => v.currency === toCcy) || null;
    const vLyd = (ctx.vaults || []).find((v) => v.currency === ctx.local) || null;
    const legBase = Object.assign({
      doc_kind: 'accxfer', doc_id: meta.id, doc_no: meta.docNo, doc_label: 'حوالة', date: input.date, office_id: record.office_id,
    }, base(meta));
    const out = [{ store: 'acc_transfers', record }];
    out.push({ store: 'ledger', record: Object.assign({}, legBase, {
      id: meta.ledgerIds[0], customer_id: from.id, customer_name: from.name, currency: fromCcy, decimals: fdec,
      delta_minor: -amount, hold_vault_id: vFrom ? vFrom.id : null,
      note: (record.note ? record.note + ' — ' : '') + 'حوالة إلى ' + to.name,
    }) });
    out.push({ store: 'ledger', record: Object.assign({}, legBase, {
      id: meta.ledgerIds[1], customer_id: to.id, customer_name: to.name, currency: toCcy, decimals: decimalsOf(ctx, toCcy),
      delta_minor: received, hold_vault_id: vTo ? vTo.id : null,
      note: (record.note ? record.note + ' — ' : '') + 'حوالة من ' + from.name,
    }) });
    if (commission > 0) {
      out.push({ store: 'ledger', record: Object.assign({}, legBase, {
        id: meta.ledgerIds[2], customer_id: from.id, customer_name: from.name, currency: ctx.local, decimals: decimalsOf(ctx, ctx.local),
        delta_minor: -commission, hold_vault_id: vLyd ? vLyd.id : null,
        note: 'عمولة حوالة بين حسابين',
      }) });
    }
    return out;
  }

  /* ---------------- القيود العكسية (كما هي في store.js 2.1.1) ---------------- */
  const CANCEL_LABEL = { receipt: 'إيصال قبض', payment: 'إيصال صرف', invoice: 'فاتورة', accxfer: 'حوالة بين حسابين', transfer: 'تحويل بين خزنتين', swap: 'تبديل عملة', btransfer: 'نقل بين المصارف والخزائن', exchange: 'بيع/شراء عملة' };

  function createReversal(kind, row, legs, ctx, meta) {
    const why = trimmed(meta.reason);
    const label = CANCEL_LABEL[kind] || '';
    const stamp = meta.stamp;
    const writes = [];
    const revBase = (lbl) => Object.assign({
      is_reversal: true, reversal_of: row.id, reversal_of_no: row.doc_no || '', cancel_reason: why,
      doc_label: 'إلغاء ' + (lbl || label), created_at: stamp, updated_at: stamp, deleted: false,
      office_id: row.office_id, business_date: row.business_date, demo: !!row.demo, device_id: meta.device_id || null,
    });
    const pushLegs = () => (legs || []).forEach((e, i) => {
      writes.push({ store: 'ledger', record: Object.assign(revBase(row.doc_label), {
        id: meta.ledgerIds[i], customer_id: e.customer_id || null, customer_name: e.customer_name || '',
        currency: e.currency, decimals: e.decimals, delta_minor: -num(e.delta_minor),
        hold_vault_id: e.hold_vault_id || null, hold_bank_id: e.hold_bank_id || null,
        doc_kind: e.doc_kind, doc_id: row.id, doc_no: row.doc_no || '', date: e.date || row.business_date,
        credit: false, override: false, override_reason: '',
        note: 'عكس قيد ' + (row.doc_no || '') + ' — ' + why,
      }) });
    });

    if (kind === 'receipt' || kind === 'payment') {
      const neverPosted = !!row.bank_id && (row.bank_status === 'pending' || row.bank_status === 'returned');
      if (!neverPosted) {
        writes.push({ store: 'transactions', record: Object.assign(revBase(row.doc_label), {
          id: meta.reversalId, type: row.type === 'receipt' ? 'payment' : 'receipt',
          doc_no: row.doc_no || '', seq: num(row.seq), status_log: [],
          vault_id: row.vault_id || null, bank_id: row.bank_id || null,
          source_kind: row.bank_id ? 'bank' : 'cash', bank_status: row.bank_id ? 'completed' : null,
          currency: row.currency, decimals: num(row.decimals) || decimalsOf(ctx, row.currency),
          amount_minor: num(row.amount_minor), rate: num(row.rate) || 1, lyd_minor: num(row.lyd_minor),
          lyd_leg_minor: -num(row.lyd_leg_minor), lyd_vault_id: row.lyd_vault_id || null,
          commission_minor: -num(row.commission_minor),
          net_lyd_minor: -num(row.net_lyd_minor == null ? row.lyd_minor : row.net_lyd_minor),
          /* القيد العكسي يرث وضع تسوية الأصل: مستند «على الحساب» لا خزنة له فلا يُحرّك القيد العكسي خزنة */
          settlement: row.settlement === 'balance' ? 'balance' : 'cash',
          settle_currency: row.settle_currency || ctx.local, settle_amount_minor: 0,
          invoice_id: null, ledger_posted: false, ledger_reversed: false,
          customer_id: row.customer_id || null, customer_name: row.customer_name || '',
          customer_id_number: row.customer_id_number || '',
          ref_no: row.ref_no || '', ref_date: row.ref_date || '',
          note: 'قيد عكسي لإلغاء ' + (row.doc_no || '') + ' — ' + why,
        }) });
      }
      pushLegs();
    } else if (kind === 'invoice') {
      const total = num(row.total_lyd_minor);
      const sett = row.settlement || 'cash';
      if (total > 0) {
        writes.push({ store: 'transactions', record: Object.assign(revBase('فاتورة'), {
          id: meta.reversalId, type: 'payment', doc_no: row.doc_no || '', seq: num(row.seq), status_log: [],
          vault_id: sett === 'cash' ? (row.vault_id || null) : null,
          bank_id: sett === 'bank' ? (row.bank_id || null) : null,
          source_kind: sett === 'bank' ? 'bank' : 'cash', bank_status: sett === 'bank' ? 'completed' : null,
          currency: ctx.local, decimals: decimalsOf(ctx, ctx.local), amount_minor: total, rate: 1, lyd_minor: total,
          lyd_leg_minor: 0, lyd_vault_id: null, commission_minor: -num(row.commission_minor), net_lyd_minor: -total,
          settlement: (sett === 'cash' || sett === 'bank') ? 'cash' : 'balance',
          settle_currency: ctx.local, settle_amount_minor: 0, invoice_id: null,
          ledger_posted: false, ledger_reversed: false,
          customer_id: row.customer_id || null, customer_name: row.customer_name || '',
          customer_id_number: row.customer_id_number || '',
          note: 'قيد عكسي لإلغاء ' + (row.doc_no || '') + ' — ' + why,
        }) });
      }
      pushLegs();
    } else if (kind === 'accxfer' || kind === 'swap') {
      /* حوالة بين حسابين وتبديل عملة: قيود دفتر فقط، لا خزنة ولا مصرف */
      pushLegs();
    } else if (kind === 'btransfer') {
      writes.push({ store: 'bank_transfers', record: Object.assign(revBase('نقل'), {
        id: meta.reversalId, seq: num(row.seq),
        from_kind: row.to_kind, from_id: row.to_id, from_name: row.to_name || '',
        to_kind: row.from_kind, to_id: row.from_id, to_name: row.from_name || '',
        currency: row.currency, decimals: num(row.decimals) || decimalsOf(ctx, row.currency),
        amount_minor: num(row.amount_minor),
        note: 'قيد عكسي لإلغاء نقل — ' + why,
      }) });
    } else if (kind === 'transfer') {
      writes.push({ store: 'transfers', record: Object.assign(revBase('تحويل'), {
        id: meta.reversalId, seq: num(row.seq),
        from_vault: row.to_vault, to_vault: row.from_vault,
        from_currency: row.to_currency, to_currency: row.from_currency,
        amount_minor: num(row.received_minor), received_minor: num(row.amount_minor),
        rate: num(row.to_rate) || 1, to_rate: num(row.rate) || 1,
        lyd_out_minor: num(row.lyd_in_minor), lyd_in_minor: num(row.lyd_out_minor),
        note: 'قيد عكسي لإلغاء تحويل — ' + why,
      }) });
    }
    return writes;
  }

  return { createTransaction, createInvoice, createTransfer, createCustomerTransfer, customerTransferChecks, createReversal, convertMinor, toLyd, decimalsOf, DOC_PREFIX, CANCEL_LABEL };
}));
