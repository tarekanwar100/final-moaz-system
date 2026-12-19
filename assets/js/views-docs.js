/* views-docs.js — printable receipt / payment voucher / invoice sheets + documents list */
window.Doc = (function () {
  const esc = U.esc;

  function officeBlock() {
    const s = Store.settings();
    const logo = s.print_show_logo && s.logo
      ? '<img src="' + U.esc(s.logo) + '" alt="شعار">'
      : '<span class="mono">' + esc((s.office_name || 'ن').trim().charAt(0)) + '</span>';
    return '<div class="sheet-head">' +
      '<div class="sheet-logo">' + logo + '</div>' +
      '<div class="sheet-office"><h1>' + esc(s.office_name || 'اسم المكتب') + '</h1>' +
        '<p>' + esc(s.office_address || '—') + '</p>' +
        '<p>' + (s.office_phone ? 'هاتف: ' + esc(s.office_phone) : '') + (s.office_license ? ' · س.ت: ' + esc(s.office_license) : '') + '</p>' +
      '</div>';
  }

  function titleOf(kind) {
    if (kind === 'payment') return 'إيصال صرف';
    if (kind === 'invoice') return 'فاتورة';
    if (kind === 'accxfer') return 'حوالة بين حسابين';
    if (kind === 'transfer') return 'تحويل بين خزنتين';
    if (kind === 'btransfer') return 'نقل بين المصارف والخزائن';
    return 'إيصال قبض';
  }

  /* مرجع المستند: الرقم التسلسلي إن وُجد، وإلا مرجع ثابت من معرّف الحركة
     (التحويل بين خزنتين لا يحمل رقماً تسلسلياً في نموذج البيانات — دفتر الخزنة يعرضه «—») */
  function refOf(rec) {
    if (rec && rec.doc_no) return (rec.doc_label ? rec.doc_label + ' ' : '') + rec.doc_no;
    const id = String((rec && rec.id) || '').replace(/[^0-9a-z]/gi, '');
    return 'مرجع ' + (id ? id.slice(0, 8).toUpperCase() : '—');
  }

  /* ورقة التحويل بين خزنتين والنقل بين المصارف والخزائن */
  function transferSheet(kind, rec, size) {
    const s2 = Store.settings();
    const isBank = kind === 'btransfer';
    const cur = isBank ? rec.currency : rec.from_currency;
    const dec = Store.decimalsOf(cur);
    const fromName = isBank ? (rec.from_name || '') : ((Store.vault(rec.from_vault) || {}).name || '');
    const toName = isBank ? (rec.to_name || '') : ((Store.vault(rec.to_vault) || {}).name || '');
    const rows = [
      ['من', esc(fromName || '—')],
      ['إلى', esc(toName || '—')],
      ['العملة', esc(Store.nameOf(cur)) + ' <span class="vault-ccy">' + esc(cur) + '</span>'],
      ['المبلغ', '<b class="mono">' + U.fmtMoney(rec.amount_minor, dec) + '</b> ' + esc(Store.symbolOf(cur))],
    ];
    if (!isBank && rec.from_currency !== rec.to_currency) {
      rows.push(['سعر التحويل', U.fmtRate(rec.rate || 0)]);
      rows.push(['المستلم في الخزنة الأخرى', '<b class="mono">' + U.fmtMoney(rec.received_minor, Store.decimalsOf(rec.to_currency)) + '</b> ' + esc(Store.symbolOf(rec.to_currency))]);
    }
    rows.push(['التاريخ', U.fmtDate(rec.business_date)]);
    if (rec.vault_override) rows.push(['تجاوز رصيد الخزنة', 'مسجّل — ' + esc(rec.vault_override_reason || 'بلا سبب') + (rec.vault_override_by ? ' · ' + esc(rec.vault_override_by) : '')]);
    if (rec.bank_override) rows.push(['تجاوز رصيد الحساب', 'مسجّل — ' + esc(rec.bank_override_reason || 'بلا سبب') + (rec.bank_override_by ? ' · ' + esc(rec.bank_override_by) : '')]);
    return '<div class="sheet ' + size + '" id="doc-sheet">' +
      (rec.cancelled_at ? '<div class="void-stamp"><span>ملغى</span><em>' + esc(String(rec.cancel_reason || '')) + '</em></div>' : '') +
      officeBlock() +
      '<div class="sheet-doc"><div class="t">' + titleOf(kind) + '</div>' +
        '<div class="n"><span class="doc-num">' + esc(refOf(rec)) + '</span></div>' +
        '<div class="d">' + U.fmtDate(rec.business_date) + '</div></div>' +
      '</div>' +
      '<div class="sheet-meta">' + rows.map((r) => '<div class="m"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>').join('') + '</div>' +
      '<h3 class="sheet-sec">تفاصيل الحركة</h3>' +
      '<table class="items"><thead><tr><th>البيان</th><th>الجهة</th><th class="num">المبلغ</th></tr></thead><tbody>' +
        '<tr><td>خارج من</td><td>' + esc(fromName || '—') + '</td><td class="num">' + U.fmtMoney(rec.amount_minor, dec) + ' ' + esc(cur) + '</td></tr>' +
        '<tr><td>داخل إلى</td><td>' + esc(toName || '—') + '</td><td class="num">' + U.fmtMoney(!isBank && rec.from_currency !== rec.to_currency ? rec.received_minor : rec.amount_minor, !isBank && rec.from_currency !== rec.to_currency ? Store.decimalsOf(rec.to_currency) : dec) + ' ' + esc(!isBank && rec.from_currency !== rec.to_currency ? rec.to_currency : cur) + '</td></tr>' +
      '</tbody></table>' +
      (rec.note ? '<div class="sheet-words" style="background:#fff;border-style:solid">ملاحظة: ' + esc(rec.note) + '</div>' : '') +
      '<div class="sheet-sign"><div>أمين الخزنة</div><div>المستلم</div><div>الختم</div></div>' +
      '<div class="sheet-foot"><span>' + esc(refOf(rec)) + ' · ' + esc(s2.office_name || '') + '</span><span>طُبع ' + U.fmtDateTime(new Date().toISOString()) + '</span></div>' +
    '</div>';
  }

  function metaBlock(rec, kind) {
    const vaultName = rec.vault_id && Store.vault(rec.vault_id) ? Store.vault(rec.vault_id).name : (kind === 'invoice' ? '—' : '');
    const rows = [
      ['اسم العميل', esc(rec.customer_name || 'عميل نقدي')],
      ['رقم الهوية / السجل', rec.customer_id_number ? '<span class="mono">' + esc(rec.customer_id_number) + '</span>' : '—'],
    ];
    if (kind !== 'invoice') rows.push(['الخزنة', esc(vaultName || '—')]);
    if (kind === 'invoice') {
      const stl = rec.settlement || 'cash';
      let pay = Store.INVOICE_SETTLE_AR[stl] || 'نقداً';
      if (stl === 'bank') {
        const bk = Store.bank(rec.bank_id);
        pay = 'عبر مصرف — ' + esc(bk ? bk.display_name : '—');
      }
      rows.push(['طريقة الدفع', pay]);
      if (stl === 'bank' && rec.ref_no) rows.push(['مرجع الحوالة', '<span class="mono">' + esc(rec.ref_no) + '</span>' + (rec.ref_date ? ' · ' + U.fmtShortDate(rec.ref_date) : '')]);
      if (stl === 'credit') {
        const st = Store.invoiceStatus(rec);
        rows.push(['حالة الفاتورة', st.state === 'paid' ? '<b style="color:#1e7a4f">مسددة</b>'
          : st.state === 'collecting' ? '<b style="color:#8f5f0c">قيد التحصيل — حوالة مصرفية معلّقة</b>'
          : st.state === 'partial' ? '<b style="color:#8f5f0c">مسددة جزئياً</b>' : '<b style="color:#ab2f26">غير مسددة — آجل</b>']);
        rows.push(['المسدد', '<span class="mono">' + U.fmtMoney(st.paid, Store.decimalsOf(Store.localCode())) + '</span> ' + U.esc(Store.symbolOf(Store.localCode())) + '']);
        if (st.pending > 0) rows.push(['قيد التحصيل', '<b style="color:#8f5f0c"><span class="mono">' + U.fmtMoney(st.pending, Store.decimalsOf(Store.localCode())) + '</span> ' + U.esc(Store.symbolOf(Store.localCode())) + '</b>']);
        rows.push(['المتبقي', '<b style="color:#ab2f26"><span class="mono">' + U.fmtMoney(st.due, Store.decimalsOf(Store.localCode())) + '</span> ' + U.esc(Store.symbolOf(Store.localCode())) + '</b>']);
      }
      rows.push(['عدد الأسطر', String((rec.lines || []).length)]);
    } else {
      rows.push(['طريقة الدفع', rec.settlement === 'balance' ? 'على حساب العميل' : 'نقداً']);
      if (rec.invoice_id) {
        const inv = Store.d.invoices.find((x) => x.id === rec.invoice_id);
        if (inv) rows.push(['تسوية الفاتورة', '<span class="doc-prefix">' + esc(inv.doc_label || '') + '</span> <span class="doc-num">' + esc(inv.doc_no) + '</span>']);
      }
    }
    if (kind !== 'invoice' && rec.bank_id) {
      const bk = Store.bank(rec.bank_id);
      rows.push(['الحساب المصرفي', esc(bk ? bk.display_name : '—')]);
      if (rec.ref_no) rows.push(['مرجع الحوالة', '<span class="mono">' + esc(rec.ref_no) + '</span>' + (rec.ref_date ? ' · ' + U.fmtShortDate(rec.ref_date) : '')]);
      const st = rec.bank_status || 'completed';
      rows.push(['حالة التحويل', st === 'completed' ? 'منفّذة' : st === 'pending' ? '<b style="color:#8f5f0c">معلّقة — لم تصل</b>' : '<b style="color:#ab2f26">مرتجعة</b>']);
    }
    if (rec.vault_override) rows.push(['تجاوز رصيد الخزنة', 'مسجّل — ' + esc(rec.vault_override_reason || 'بلا سبب') + (rec.vault_override_by ? ' · ' + esc(rec.vault_override_by) : '')]);
    if (rec.bank_override) rows.push(['تجاوز رصيد الحساب', 'مسجّل — ' + esc(rec.bank_override_reason || 'بلا سبب') + (rec.bank_override_by ? ' · ' + esc(rec.bank_override_by) : '')]);
    return '<div class="sheet-meta">' + rows.map((r) => '<div class="m"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>').join('') + '</div>';
  }

  function linesTable(rec, kind) {
    if (kind === 'invoice') {
      const lines = (rec.lines || []).map((l) => '<tr>' +
        '<td>' + (l.currency === Store.localCode() ? 'مبلغ نقدي محلي' : 'صرف / بيع عملة') + ' — ' + esc(Store.nameOf(l.currency)) + '</td>' +
        '<td>' + esc(l.currency) + '</td>' +
        '<td class="num">' + U.fmtMoney(l.amount_minor, Store.decimalsOf(l.currency)) + '</td>' +
        '<td class="num">' + U.fmtRate(l.rate) + '</td>' +
        '<td class="num">' + U.fmtMoney(l.lyd_minor, Store.decimalsOf(Store.localCode())) + '</td></tr>').join('');
      return '<table class="items"><thead><tr><th style="width:42%">البيان</th><th>العملة</th><th class="num">المبلغ</th><th class="num">سعر الصرف</th><th class="num">الإجمالي (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th></tr></thead><tbody>' +
        lines + (rec.commission_minor ? '<tr><td>عمولة الفاتورة</td><td>' + U.esc(Store.nameOf(Store.localCode())) + '</td><td class="num">' + U.fmtMoney(rec.commission_minor, Store.decimalsOf(Store.localCode())) + '</td><td class="num">1.0000</td><td class="num">' + U.fmtMoney(rec.commission_minor, Store.decimalsOf(Store.localCode())) + '</td></tr>' : '') + '<tr class="total"><td colspan="4">إجمالي الفاتورة بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</td><td class="num">' + U.fmtMoney(rec.total_lyd_minor, Store.decimalsOf(Store.localCode())) + '</td></tr></tbody></table>';
    }
    const label = kind === 'payment' ? 'صرف نقد للعميل' : 'استلام نقد من العميل';
    return '<table class="items"><thead><tr><th style="width:42%">البيان</th><th>العملة</th><th class="num">المبلغ</th><th class="num">سعر الصرف</th><th class="num">الإجمالي (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th></tr></thead><tbody>' +
      '<tr><td>' + label + '</td><td>' + esc(Store.nameOf(rec.currency)) + '</td>' +
      '<td class="num">' + U.fmtMoney(rec.amount_minor, Store.decimalsOf(rec.currency)) + '</td>' +
      '<td class="num">' + U.fmtRate(rec.rate) + '</td>' +
      '<td class="num">' + U.fmtMoney(rec.lyd_minor, Store.decimalsOf(Store.localCode())) + '</td></tr>' +
      (rec.commission_minor ? '<tr><td>عمولة العملية</td><td>' + U.esc(Store.nameOf(Store.localCode())) + '</td><td class="num">' + U.fmtMoney(rec.commission_minor, Store.decimalsOf(Store.localCode())) + '</td><td class="num">1.0000</td><td class="num">' + U.fmtMoney(rec.commission_minor, Store.decimalsOf(Store.localCode())) + '</td></tr>' : '') +
      '<tr class="total"><td colspan="4">' + (kind === 'payment' ? 'الصافي المستحق على العميل' : 'الصافي المستلم من العميل') + '</td>' +
      '<td class="num">' + U.fmtMoney(rec.net_lyd_minor == null ? rec.lyd_minor : rec.net_lyd_minor, Store.decimalsOf(Store.localCode())) + '</td></tr></tbody></table>';
  }

  function wordsLine(rec, kind) {
    let txt;
    if (kind === 'invoice') {
      const localWords = Store.wordsOf(Store.localCode());
      txt = U.tafqeet(rec.total_lyd_minor, Store.decimalsOf(Store.localCode()), localWords.one, localWords.sub);
    } else {
      const w = Store.wordsOf(rec.currency);
      txt = U.tafqeet(rec.amount_minor, Store.decimalsOf(rec.currency), w.one, w.sub);
    }
    return '<div class="sheet-words">المبلغ كتابةً: <b>' + esc(txt) + '</b></div>';
  }

  function creditBlock(rec) {
    const st = Store.invoiceStatus(rec);
    const pendRows = (st.pendingSettlements || []).map((t) => '<tr><td>' + U.fmtShortDate(t.business_date) + '</td>' +
      '<td><span class="doc-prefix">' + esc(t.doc_label || '') + '</span> <span class="doc-num">' + esc(t.doc_no) + '</span></td>' +
      '<td class="num">' + U.fmtMoney(t.amount_minor, Store.decimalsOf(Store.localCode())) + '</td>' +
      '<td>معلّقة — لم تُحصَّل</td></tr>').join('');
    const pendBlock = pendRows
      ? '<table><thead><tr><th>تاريخ الحوالة</th><th>المستند</th><th class="num">المبلغ (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th>الحالة</th></tr></thead><tbody>' + pendRows + '</tbody></table>'
      : '';
    if (st.state === 'paid') {
      return '<div class="sheet-credit" style="border-color:#bcdcc9;background:#f0f8f3;color:#1a5c3e">' +
        '<div class="t">فاتورة آجلة — سُدِّدت بالكامل</div>' +
        '<div>إجمالي الفاتورة ' + U.fmtMoney(st.total, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' · المسدد ' + U.fmtMoney(st.paid, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' · المتبقي ' + U.fmtMoney(st.due, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</div></div>';
    }
    const list = st.settlements.map((t) => '<tr><td>' + U.fmtShortDate(t.business_date) + '</td>' +
      '<td><span class="doc-prefix">' + esc(t.doc_label || '') + '</span> <span class="doc-num">' + esc(t.doc_no) + '</span></td>' +
      '<td class="num">' + U.fmtMoney(t.amount_minor, Store.decimalsOf(Store.localCode())) + '</td></tr>').join('');
    return '<div class="sheet-credit">' +
      '<div class="t">' + (st.state === 'collecting' ? 'فاتورة آجلة — قيد التحصيل' : 'فاتورة آجلة — على حساب العميل') + '</div>' +
      '<div>إجمالي الفاتورة ' + U.fmtMoney(st.total, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' · المسدد ' + U.fmtMoney(st.paid, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '' +
        (st.pending > 0 ? ' · <b>قيد التحصيل ' + U.fmtMoney(st.pending, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b>' : '') +
        ' · <b>المتبقي على العميل ' + U.fmtMoney(st.due, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b></div>' +
      (list ? '<table><thead><tr><th>تاريخ التسديد</th><th>المستند</th><th class="num">المبلغ (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th></tr></thead><tbody>' + list + '</tbody></table>' : '') +
      pendBlock +
      '</div>';
  }

  function render(kind, rec, opts) {
    const o = opts || {};
    const size = o.size || (Store.settings().print_size === 'a5' ? 'a5' : 'a4');
    if (kind === 'transfer' || kind === 'btransfer') return transferSheet(kind, rec, size);
    if (kind === 'accxfer') {
      const sheet = accSheet(rec, size, o.side);
      return rec.cancelled_at
        ? sheet.replace('<div class="sheet ', '<div class="sheet ').replace('id="doc-sheet">', 'id="doc-sheet">' +
            '<div class="void-stamp"><span>ملغى</span><em>' + esc(String(rec.cancel_reason || '')) + '</em></div>')
        : sheet;
    }
    const s = Store.settings();
    const dateStr = U.fmtDate(rec.business_date);
    return '<div class="sheet ' + size + '" id="doc-sheet">' +
      (rec.cancelled_at ? '<div class="void-stamp"><span>ملغى</span><em>' + esc(String(rec.cancel_reason || '')) + '</em></div>' : '') +
      officeBlock() +
      '<div class="sheet-doc"><div class="t">' + titleOf(kind) + '</div>' +
        '<div class="n"><span class="doc-prefix">' + esc(rec.doc_label || '') + '</span> <span class="doc-num">' + esc(rec.doc_no) + '</span></div>' +
        '<div class="d">' + dateStr + '</div></div>' +
      '</div>' +
      metaBlock(rec, kind) +
      linesTable(rec, kind) +
      wordsLine(rec, kind) +
      (kind === 'invoice' && (rec.settlement || 'cash') === 'credit' ? creditBlock(rec) : '') +
      (rec.note ? '<div class="sheet-words" style="background:#fff;border-style:solid">ملاحظة: ' + esc(rec.note) + '</div>' : '') +
      '<div class="sheet-sign"><div>توقيع العميل</div><div>أمين الخزنة</div><div>الختم</div></div>' +
      '<div class="sheet-thanks">شكراً لتعاملكم معنا · هذا المستند صادر إلكترونياً من نظام إدارة الصرافة، ويُعد سنداً بالقيمة المذكورة أعلاه.</div>' +
      '<div class="sheet-foot"><span>' + esc((rec.doc_label || '') + ' ' + rec.doc_no) + ' · ' + esc(s.office_name || '') + '</span>' +
        '<span>طُبع ' + U.fmtDateTime(new Date().toISOString()) + '</span></div>' +
    '</div>';
  }

  /* حوالة بين حسابَي عميلين: نسختان — للمُحوِّل وللمستلم */
  function accSheet(rec, size, side) {
    const internal = side === 'office';
    const out = side === 'out' || (!side && true);
    const fdec = Store.decimalsOf(rec.from_currency);
    const tdec = Store.decimalsOf(rec.to_currency);
    const wFrom = Store.wordsOf(rec.from_currency);
    const wTo = Store.wordsOf(rec.to_currency);
    const title = internal ? 'حوالة بين حسابين' : out ? 'حوالة بين حسابين' : 'إشعار استلام حوالة';
    const who = internal ? 'نسخة المكتب — للاستخدام الداخلي' : out ? 'نسخة المُحوِّل' : 'نسخة المستلم';
    const rows = [
      ['المُحوِّل', esc(rec.from_customer_name) + (rec.from_id_number ? ' · <span class="mono">' + esc(rec.from_id_number) + '</span>' : '')],
      ['المستلم', esc(rec.to_customer_name) + (rec.to_id_number ? ' · <span class="mono">' + esc(rec.to_id_number) + '</span>' : '')],
      ['المبلغ المُحوَّل', '<b class="mono">' + U.fmtMoney(rec.amount_minor, fdec) + '</b> ' + esc(rec.from_currency)],
    ];
    if (rec.from_currency !== rec.to_currency) rows.push(['سعر التحويل', U.fmtRate(rec.rate)]);
    rows.push(['المبلغ المستلم', '<b class="mono">' + U.fmtMoney(rec.received_minor, tdec) + '</b> ' + esc(rec.to_currency)]);
    if (rec.commission_minor) rows.push(['عمولة الحوالة', U.fmtMoney(rec.commission_minor, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' — تُخصم من حساب المُحوِّل']);
    /* فرق العملة يظهر على نسخة المُحوِّل ونسخة المكتب، ولا يظهر على نسخة المستلم */
    if (side !== 'in' && rec.from_currency !== rec.to_currency) {
      rows.push(['سعر مرجع السوق', U.fmtRate(rec.fx_ref_rate || 0)]);
      const fx = Number(rec.fx_minor) || 0;
      rows.push(['فرق العملة', '<b style="color:' + (fx >= 0 ? '#1e7a4f' : '#ab2f26') + '">' + U.fmtMoney(Math.abs(fx), Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' ' + (fx > 0 ? 'ربح للمكتب' : fx < 0 ? 'خسارة على المكتب' : 'مطابق للسوق') + '</b>']);
      if (internal) {
        rows.push(['مركز المكتب في ' + esc(rec.to_currency) + ' بعدها', '<span class="mono">' + U.fmtMoney(Store.officePosition(rec.to_currency), Store.decimalsOf(rec.to_currency)) + '</span> ' + esc(rec.to_currency)]);
        if (rec.fx_override) rows.push(['تجاوز مركز العملة', 'مسجّل — ' + esc(rec.fx_override_reason || 'بلا سبب')]);
      }
    }
    const wordsTxt = out
      ? U.tafqeet(rec.amount_minor, fdec, wFrom.one, wFrom.sub)
      : U.tafqeet(rec.received_minor, tdec, wTo.one, wTo.sub);
    return '<div class="sheet ' + size + '" id="doc-sheet">' +
      officeBlock() +
      '<div class="sheet-doc"><div class="t">' + title + '</div>' +
        '<div class="n"><span class="doc-prefix">' + esc(rec.doc_label || '') + '</span> <span class="doc-num">' + esc(rec.doc_no) + '</span></div>' +
        '<div class="d">' + U.fmtDate(rec.business_date) + ' · ' + who + '</div></div>' +
      '</div>' +
      '<div class="sheet-meta">' + rows.map((r) => '<div class="m"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>').join('') + '</div>' +
      '<table class="items"><thead><tr><th style="width:46%">البيان</th><th>من حساب</th><th>إلى حساب</th><th class="num">المبلغ (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th></tr></thead><tbody>' +
        '<tr><td>حوالة داخلية بين حسابَي عميلين — لا نقد مستلم أو مسلّم</td>' +
        '<td>' + esc(rec.from_customer_name) + '</td><td>' + esc(rec.to_customer_name) + '</td>' +
        '<td class="num">' + U.fmtMoney(Store.lydEquivalent(rec.amount_minor, rec.from_currency, rec.business_date), Store.decimalsOf(Store.localCode())) + '</td></tr>' +
        (rec.commission_minor ? '<tr><td>عمولة الحوالة</td><td>' + esc(rec.from_customer_name) + '</td><td>المكتب</td><td class="num">' + U.fmtMoney(rec.commission_minor, Store.decimalsOf(Store.localCode())) + '</td></tr>' : '') +
      '</tbody></table>' +
      '<div class="sheet-words">المبلغ كتابةً: <b>' + esc(wordsTxt) + '</b></div>' +
      (rec.note ? '<div class="sheet-words" style="background:#fff;border-style:solid">ملاحظة: ' + esc(rec.note) + '</div>' : '') +
      '<div class="sheet-sign"><div>توقيع المُحوِّل</div><div>توقيع المستلم</div><div>أمين الخزنة / الختم</div></div>' +
      '<div class="sheet-thanks">حركة على الحسابات فقط: رصيد المُحوِّل ينقص ورصيد المستلم يزيد بالقيمة نفسها. هذا المستند صادر إلكترونياً من نظام إدارة الصرافة.</div>' +
      '<div class="sheet-foot"><span>' + esc((rec.doc_label || '') + ' ' + rec.doc_no) + ' · ' + esc(Store.settings().office_name || '') + '</span>' +
        '<span>طُبع ' + U.fmtDateTime(new Date().toISOString()) + '</span></div>' +
    '</div>';
  }

  return { render, titleOf, refOf };
})();

window.Views = window.Views || {};

function docRecord(kind, id) {
  if (kind === 'invoice') return Store.d.invoices.find((x) => x.id === id);
  if (kind === 'transfer') return (Store.d.transfers || []).find((x) => x.id === id) || null;
  if (kind === 'btransfer') return (Store.d.bankTransfers || []).find((x) => x.id === id) || null;
  if (kind === 'accxfer') return Store.accTransfer(id);
  return Store.d.tx.find((x) => x.id === id);
}

function printBar(kind, rec, backHref, side, actions) {
  const size = Store.settings().print_size === 'a5' ? 'a5' : 'a4';
  return '<div class="print-bar no-print">' +
    '<a class="btn btn-ghost btn-sm" href="' + U.esc(backHref) + '">' + U.ico('back', 'sm') + 'رجوع</a>' +
    '<span class="badge ' + (kind === 'payment' ? 'red' : kind === 'invoice' || kind === 'accxfer' ? 'blue' : 'green') + '">' + Doc.titleOf(kind) + ' · ' + U.esc(Doc.refOf(rec)) + '</span>' +
    (actions || '') +
    '<span class="spacer"></span>' +
    (kind === 'accxfer' ? '<div class="seg" id="side-seg" style="padding:3px">' +
      '<button data-side="out" class="' + (!side || side === 'out' ? 'on' : '') + '" aria-pressed="' + (!side || side === 'out' ? 'true' : 'false') + '">نسخة المُحوِّل</button>' +
      '<button data-side="in" class="' + (side === 'in' ? 'on' : '') + '" aria-pressed="' + (side === 'in' ? 'true' : 'false') + '">نسخة المستلم</button>' +
      '<button data-side="office" class="' + (side === 'office' ? 'on' : '') + '" aria-pressed="' + (side === 'office' ? 'true' : 'false') + '">نسخة المكتب</button></div>' : '') +
    '<div class="seg" id="size-seg" style="padding:3px">' +
      '<button data-size="a4" class="' + (size === 'a4' ? 'on' : '') + '" aria-pressed="' + (size === 'a4' ? 'true' : 'false') + '">A4</button>' +
      '<button data-size="a5" class="' + (size === 'a5' ? 'on' : '') + '" aria-pressed="' + (size === 'a5' ? 'true' : 'false') + '">A5</button>' +
    '</div>' +
    '<button class="btn btn-outline btn-sm" id="btn-pdf">' + U.ico('download', 'sm') + 'حفظ PDF</button>' +
    '<button class="btn btn-sm" id="btn-print">' + U.ico('print', 'sm') + 'طباعة</button>' +
  '</div>';
}

/* شريط الطباعة للكشوف: نفس أزرار المستندات (طباعة، حفظ PDF، A4/A5) */
function stmtBar(opts) {
  const size = Store.settings().print_size === 'a5' ? 'a5' : 'a4';
  return '<div class="print-bar no-print">' +
    '<a class="btn btn-ghost btn-sm" href="' + (opts.backHref || '#/dashboard') + '">' + U.ico('back', 'sm') + U.esc(opts.backLabel || 'رجوع') + '</a>' +
    '<span class="badge blue">' + U.esc(opts.badge || 'كشف') + '</span>' +
    (opts.extra || '') +
    '<span class="spacer"></span>' +
    '<div class="seg" id="size-seg" style="padding:3px">' +
      '<button data-size="a4" class="' + (size === 'a4' ? 'on' : '') + '" aria-pressed="' + (size === 'a4' ? 'true' : 'false') + '">A4</button>' +
      '<button data-size="a5" class="' + (size === 'a5' ? 'on' : '') + '" aria-pressed="' + (size === 'a5' ? 'true' : 'false') + '">A5</button>' +
    '</div>' +
    '<button class="btn btn-outline btn-sm" id="btn-pdf">' + U.ico('download', 'sm') + 'حفظ PDF</button>' +
    '<button class="btn btn-sm" id="btn-print">' + U.ico('print', 'sm') + 'طباعة</button>' +
  '</div>';
}
function bindStmtBar() {
  const sizeSeg = document.getElementById('size-seg');
  if (sizeSeg) sizeSeg.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-size]');
    if (!b) return;
    await Store.saveSettings({ print_size: b.dataset.size });
    App.rerender();
  });
  const bp = document.getElementById('btn-print');
  if (bp) bp.onclick = () => window.print();
  const pdf = document.getElementById('btn-pdf');
  if (pdf) pdf.onclick = () => {
    U.toast('في نافذة الطباعة اختر «حفظ كـ PDF» ثم حفظ', 'ok', 4200);
    setTimeout(() => window.print(), 350);
  };
}

function bindPrintBar(kind, rec, ctx) {
  const sideSeg = document.getElementById('side-seg');
  if (sideSeg) sideSeg.addEventListener('click', (e) => {
    const b2 = e.target.closest('button[data-side]');
    if (!b2) return;
    App.go('#/doc/accxfer/' + rec.id + (b2.dataset.side && b2.dataset.side !== 'out' ? '?side=' + b2.dataset.side : ''));
  });
  const sizeSeg = document.getElementById('size-seg');
  if (sizeSeg) sizeSeg.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-size]');
    if (!b) return;
    await Store.saveSettings({ print_size: b.dataset.size });
    App.rerender();
  });
  const bp = document.getElementById('btn-print');
  if (bp) bp.addEventListener('click', () => window.print());
  const pdf = document.getElementById('btn-pdf');
  if (pdf) pdf.addEventListener('click', () => {
    U.toast('في نافذة الطباعة اختر «حفظ كـ PDF» ثم حفظ', 'ok', 4200);
    setTimeout(() => window.print(), 350);
  });
}

Views.printDoc = function (ctx) {
  const kind = ctx.params[0] || 'receipt';
  const rec = docRecord(kind, ctx.params[1]);
  if (!rec) return '<div class="view-inner">' + V.empty('file', 'المستند غير موجود', 'ربما تم حذفه أو أن الرابط غير صحيح.', '<a class="btn btn-outline" href="#/docs">المستندات</a>') + '</div>';
  const sideQ2 = (ctx.query || {}).side;
  const side = sideQ2 === 'in' || sideQ2 === 'office' ? sideQ2 : 'out';
  return '<div class="view-inner">' + printBar(kind, rec, '#/docs', side) + '<div class="sheet-scroll">' + Doc.render(kind, rec, { side }) + '</div></div>';
};
Views.printDoc.mount = function (ctx) {
  const kind = ctx.params[0] || 'receipt';
  const rec = docRecord(kind, ctx.params[1]);
  if (rec) bindPrintBar(kind, rec, ctx);
};

Views.docView = function (ctx) {
  const kind = ctx.params[0] || 'receipt';
  const rec = docRecord(kind, ctx.params[1]);
  if (!rec) return '<div class="view-inner">' + V.empty('file', 'المستند غير موجود', 'ربما تم حذفه.', '<a class="btn btn-outline" href="#/docs">المستندات</a>') + '</div>';
  const sideQ = (ctx.query || {}).side;
  const side = sideQ === 'in' || sideQ === 'office' ? sideQ : 'out';
  const invSt = kind === 'invoice' ? Store.invoiceStatus(rec) : null;
  const cancelled = !!rec.cancelled_at;
  const cancelBanner = cancelled
    ? '<div class="notice danger" style="max-width:210mm;margin:0 auto 12px">' + U.ico('alert', 'sm') +
      '<div><b>مستند ملغى</b> — السبب: ' + U.esc(rec.cancel_reason || '') + ' · بواسطة: ' + U.esc(rec.cancelled_by || 'غير معروف') +
      ' · في ' + U.esc(String(rec.cancelled_at || '').slice(0, 16).replace('T', ' ')) +
      '<div style="margin-top:6px">' + (rec.doc_no ? 'الرقم ' + U.esc(rec.doc_no) + ' محفوظ ولا يُعاد استخدامه.' : U.esc(Doc.refOf(rec)) + ' محفوظ في السجل ولا يُعاد استخدامه.') + ' القيود العكسية: ' + ((rec.reversal_refs || []).length) +
      (rec.reversal_refs && rec.reversal_refs.length ? '' : ' (لم يكن للمستند أثر مالي مرحّل)') + '.</div></div></div>'
    : '';
  const isCredit = kind === 'invoice' && (rec.settlement || 'cash') === 'credit';
  const banner = isCredit
    ? '<div class="notice ' + (invSt.due > 0 ? 'warn' : 'ok') + '" style="max-width:210mm;margin:0 auto 12px">' + U.ico(invSt.due > 0 ? 'alert' : 'check', 'sm') +
      '<div>' + (invSt.due > 0
        ? '<b>فاتورة آجلة — المتبقي على العميل ' + U.fmtMoney(invSt.due, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b> من إجمالي ' + U.fmtMoney(invSt.total, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '' + (invSt.paid ? ' (مسدد ' + U.fmtMoney(invSt.paid, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ')' : '') + ' — تُسجَّل على حسابه في كشف العميل.'
        : '<b>الفاتورة مسددة بالكامل</b> — ' + U.fmtMoney(invSt.paid, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '.') +
        (invSt.pending > 0
          ? '<div style="margin-top:6px">حوالة مصرفية معلّقة بقيمة <b>' + U.fmtMoney(invSt.pending, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b> — تبقى الفاتورة «قيد التحصيل» ولا يُخفَّض حساب العميل حتى تُحصَّل الحوالة فعلاً.</div>'
          : '') +
        '</div></div>'
    : '';
  /* أزرار المستند في الشريط العلوي بجوار الطباعة: كانت تحت ورقة A4 فتخرج عن الشاشة على اللابتوب */
  const docActions =
    (!cancelled && isCredit && invSt.due > 0 ? '<button class="btn btn-green btn-sm" id="btn-settle-inv">' + U.ico('cash', 'sm') + 'تسوية / استلام دفعة</button>' : '') +
    (!cancelled ? DocActions.buttons(kind, rec) : '');
  const vaultOverrideNote = rec.vault_override
    ? '<div class="notice warn" style="max-width:210mm;margin:0 auto 12px">' + U.ico('alert', 'sm') +
      '<div><b>تجاوز رصيد الخزنة</b> — المبلغ تجاوز نقد الخزنة بمقدار ' + U.fmtMoney(rec.vault_short_minor || 0, Store.decimalsOf(rec.currency)) + ' ' + U.esc(rec.currency) +
      '، فصار رصيدها سالباً أي أن المكتب مدين للمالك بالفرق. السبب: ' + U.esc(rec.vault_override_reason || '') +
      (rec.vault_override_by ? ' · بواسطة: ' + U.esc(rec.vault_override_by) : '') + '.</div></div>'
    : '';
  const bankOverrideNote = rec.bank_override
    ? '<div class="notice warn" style="max-width:210mm;margin:0 auto 12px">' + U.ico('alert', 'sm') +
      '<div><b>تجاوز رصيد الحساب</b> — المبلغ تجاوز رصيد الحساب المصرفي بمقدار ' + U.fmtMoney(rec.bank_short_minor || 0, Store.decimalsOf(rec.currency)) + ' ' + U.esc(rec.currency) +
      '، فصار رصيده سالباً أي أن المكتب مدين للمالك بالفرق. السبب: ' + U.esc(rec.bank_override_reason || '') +
      (rec.bank_override_by ? ' · بواسطة: ' + U.esc(rec.bank_override_by) : '') + '.</div></div>'
    : '';
  return '<div class="view-inner">' +
    printBar(kind, rec, '#/docs', side, docActions) +
    cancelBanner +
    vaultOverrideNote +
    bankOverrideNote +
    banner +
    '<div class="sheet-scroll">' + Doc.render(kind, rec, { side }) + '</div>' +
    '</div>';
};
Views.docView.mount = function (ctx) {
  const kind = ctx.params[0] || 'receipt';
  const rec = docRecord(kind, ctx.params[1]);
  if (!rec) return;
  bindPrintBar(kind, rec, ctx);
  const sb = document.getElementById('btn-settle-inv');
  if (sb) sb.addEventListener('click', () => invoiceSettleModal(rec));
  if (!rec.cancelled_at) DocActions.wire(kind, rec, () => App.rerender());
};


/* ---- تعديل وحذف المستندات: يظهران في كل صفحة مستند بدل «إلغاء» ----
   التعديل: عكس القيم السابقة وترحيل المصحّح بنفس الرقم.
   الحذف: عكس كامل وإخراج المستند من القوائم، بصف واحد في سجل التدقيق. */
window.DocActions = (function () {
  const esc = U.esc;

  function deleteModal(kind, rec) {
    return new Promise((resolve) => {
      let done = false;
      const m = U.modal({
        title: 'حذف المستند ' + (rec.doc_no || ''),
        body: '<div class="notice danger" style="margin-bottom:12px">' + U.ico('alert', 'sm') +
            '<div>الحذف يُرجع كل أرصدة الخزائن والمصارف والعملاء إلى ما كانت عليه قبل المستند، ويُخرج المستند من قائمة المستندات. رقمه يبقى محفوظاً ولا يُعاد استخدامه، ويبقى في سجل التدقيق سطر واحد فقط بالسبب.</div></div>' +
          '<div class="field"><label>سبب الحذف <span class="req">*</span></label>' +
            '<textarea class="input" id="dx-reason" rows="3" placeholder="مثال: سُجِّل على المكتب الخطأ — الصحيح مكتب آخر"></textarea>' +
            '<div class="hint" id="dx-err" style="color:var(--red);display:none">سبب الحذف مطلوب</div></div>' +
          '<div class="field"><label class="checkbox"><input type="checkbox" id="dx-override"><span>تجاوز الرصيد السالب إن ظهر (يُسجَّل بالسبب نفسه)</span></label></div>',
        footer: '<button class="btn btn-outline" id="dx-cancel">تراجع</button><div class="spacer"></div>' +
          '<button class="btn btn-red" id="dx-ok">تأكيد الحذف</button>',
      });
      const el = m.el;
      const finish = (v) => { if (done) return; done = true; resolve(v); m.close(); };
      const origClose = m.close;
      m.close = () => { if (!done) { done = true; resolve(null); } origClose(); };
      el.querySelector('#dx-cancel').addEventListener('click', () => finish(null));
      el.querySelector('#dx-ok').addEventListener('click', async (e) => {
        const ta = el.querySelector('#dx-reason');
        const why = (ta.value || '').trim();
        if (!why) { el.querySelector('#dx-err').style.display = 'block'; ta.focus(); return; }
        e.target.disabled = true;
        try {
          const ov = el.querySelector('#dx-override');
          const out = await Store.deleteDocument(kind, rec.id, why, { override_negative: !!(ov && ov.checked), override_reason: why });
          finish(out);
        } catch (err) { e.target.disabled = false; U.toast(err.message, 'err'); }
      });
    });
  }

  /* حقول التعديل لكل نوع — تُبنى من مدخلات الترحيل نفسها (Store.docToInput) */
  function fieldsFor(kind, rec, src) {
    const vaultOpts = (sel) => Store.bankTransferSources().map((x) => '<option value="' + U.esc(x.kind) + ':' + x.id + '"' + (sel === x.kind + ':' + x.id ? ' selected' : '') + '>' + esc(x.name) + ' · ' + esc(x.currency) + '</option>').join('');
    const vaults = Store.d.vaults.map((v) => '<option value="' + U.esc(v.id) + '">' + esc(v.name) + ' · ' + esc(v.currency) + '</option>').join('');
    const banks = Store.d.banks.map((b) => '<option value="' + U.esc(b.id) + '">' + esc(b.display_name) + ' · ' + esc(b.currency) + '</option>').join('');
    const cur = (sel) => Store.d.currencies.map((c) => '<option value="' + U.esc(c.code) + '"' + (sel === c.code ? ' selected' : '') + '>' + esc(c.name) + ' · ' + c.code + '</option>').join('');
    const amount = (id, label, val, code) => { const dec = Store.decimalsOf(code || Store.localCode()); return '<div class="field"><label>' + label + '</label><div class="input-group"><input class="input input-num" id="' + U.esc(id) + '" inputmode="decimal" value="' + Number((val || 0) / Math.pow(10, dec)).toFixed(dec) + '"><span class="suffix">' + esc(code || '') + '</span></div></div>'; };
    const f = [];
    if (kind === 'receipt' || kind === 'payment') {
      const isBank = !!src.bank_id;
      f.push('<div class="field"><label>الخزنة / المصرف</label><select class="select" id="ed-src">' +
        (isBank ? '<option value="bank:' + src.bank_id + '" selected>' + esc((Store.bank(src.bank_id) || {}).display_name || '') + '</option>' : '') +
        (isBank ? '' : '<option value="cash:' + src.vault_id + '" selected>' + esc((Store.vault(src.vault_id) || {}).name || '') + '</option>') +
        vaultOpts(isBank ? 'bank:' + src.bank_id : 'cash:' + src.vault_id) + '</select></div>');
      f.push(amount('ed-amount', 'المبلغ', src.amount_minor, isBank ? (Store.bank(src.bank_id) || {}).currency : (Store.vault(src.vault_id) || {}).currency));
      f.push('<div class="field"><label>التسوية</label><select class="select" id="ed-settle"><option value="cash"' + (src.settlement !== 'balance' ? ' selected' : '') + '>نقداً</option><option value="balance"' + (src.settlement === 'balance' ? ' selected' : '') + '>على حساب العميل</option></select></div>');
      f.push('<div class="field"><label>سعر الصرف</label><input class="input mono" id="ed-rate" value="' + (Number(src.rate || 1).toFixed(4)) + '"></div>');
      f.push('<div class="field"><label>اسم العميل</label><input class="input" id="ed-cust" value="' + esc(src.customer_name || '') + '"></div>');
    } else if (kind === 'invoice') {
      f.push('<div class="field"><label>التسوية</label><select class="select" id="ed-settle">' +
        ['cash', 'bank', 'credit'].map((x) => '<option value="' + U.esc(x) + '"' + (src.settlement === x ? ' selected' : '') + '>' + (x === 'cash' ? 'نقداً' : x === 'bank' ? 'عبر مصرف' : 'آجل') + '</option>').join('') + '</select></div>');
      f.push('<div class="field"><label>الخزنة</label><select class="select" id="ed-vault">' + vaults + '</select></div>');
      f.push('<div class="field"><label>حساب المصرف</label><select class="select" id="ed-bank">' + banks + '</select></div>');
      (src.lines || []).forEach((l, i) => f.push(amount('ed-line-' + i, 'سطر ' + (i + 1) + ' — ' + Store.nameOf(l.currency), l.amount_minor, l.currency)));
      f.push('<div class="field"><label>العمولة</label><input class="input mono" id="ed-comm" value="' + Number((src.commission_minor || 0) / Math.pow(10, Store.decimalsOf(Store.localCode()))).toFixed(Store.decimalsOf(Store.localCode())) + '"></div>');
      f.push('<div class="field"><label>اسم العميل</label><input class="input" id="ed-cust" value="' + esc(src.customer_name || '') + '"></div>');
    } else if (kind === 'exchange') {
      f.push('<div class="field"><label>العملة المدفوعة</label><select class="select" id="ed-payccy">' + cur(src.pay_currency) + '</select></div>');
      f.push('<div class="field"><label>العملة المستلمة</label><select class="select" id="ed-takeccy">' + cur(src.take_currency) + '</select></div>');
      f.push(amount('ed-pay', 'المبلغ المدفوع', src.pay_amount_minor, src.pay_currency));
      f.push(amount('ed-take', 'المبلغ المستلم', src.take_amount_minor, src.take_currency));
      f.push('<div class="field"><label>سعر الصرف</label><input class="input mono" id="ed-rate" value="' + Number(src.rate || 1).toFixed(4) + '"></div>');
      f.push('<div class="field"><label>التسوية</label><select class="select" id="ed-settle"><option value="cash"' + (src.settlement !== 'balance' ? ' selected' : '') + '>نقداً</option><option value="balance"' + (src.settlement === 'balance' ? ' selected' : '') + '>على حساب العميل</option></select></div>');
    } else if (kind === 'swap') {
      f.push('<div class="field"><label>من عملة</label><select class="select" id="ed-fromccy">' + cur(src.from_currency) + '</select></div>');
      f.push('<div class="field"><label>إلى عملة</label><select class="select" id="ed-toccy">' + cur(src.to_currency) + '</select></div>');
      f.push(amount('ed-amount', 'المبلغ الخارج', src.amount_minor, src.from_currency));
      f.push(amount('ed-received', 'المبلغ الداخل', src.received_minor, src.to_currency));
      f.push('<div class="field"><label>سعر التبديل</label><input class="input mono" id="ed-rate" value="' + Number(src.rate || 1).toFixed(4) + '"></div>');
    } else if (kind === 'accxfer') {
      f.push(amount('ed-amount', 'المبلغ', src.amount_minor, src.from_currency));
      f.push('<div class="field"><label>سعر التحويل</label><input class="input mono" id="ed-rate" value="' + Number(src.rate || 1).toFixed(4) + '"></div>');
      f.push('<div class="field"><label>العمولة</label><input class="input mono" id="ed-comm" value="' + Number((src.commission_minor || 0) / Math.pow(10, Store.decimalsOf(Store.localCode()))).toFixed(Store.decimalsOf(Store.localCode())) + '"></div>');
    } else if (kind === 'transfer') {
      f.push('<div class="field"><label>من خزنة</label><select class="select" id="ed-from">' + vaults.replace('value="' + U.esc(src.from_vault) + '"', 'value="' + U.esc(src.from_vault) + '" selected') + '</select></div>');
      f.push('<div class="field"><label>إلى خزنة</label><select class="select" id="ed-to">' + vaults.replace('value="' + U.esc(src.to_vault) + '"', 'value="' + U.esc(src.to_vault) + '" selected') + '</select></div>');
      f.push(amount('ed-amount', 'المبلغ', src.amount_minor, (Store.vault(src.from_vault) || {}).currency));
      f.push('<div class="field"><label>سعر التحويل</label><input class="input mono" id="ed-rate" value="' + Number(src.rate || 1).toFixed(4) + '"></div>');
    } else if (kind === 'btransfer') {
      f.push('<div class="field"><label>من</label><select class="select" id="ed-from">' + vaultOpts(src.from_kind + ':' + src.from_id) + '</select></div>');
      f.push('<div class="field"><label>إلى</label><select class="select" id="ed-to">' + vaultOpts(src.to_kind + ':' + src.to_id) + '</select></div>');
      f.push(amount('ed-amount', 'المبلغ', src.amount_minor, (Store.bankTransferSources().find((x) => x.kind + ':' + x.id === src.from_kind + ':' + src.from_id) || {}).currency));
    }
    f.push('<div class="field"><label>التاريخ</label><input class="input" type="date" id="ed-date" value="' + esc(src.date || U.todayISO()) + '"></div>');
    f.push('<div class="field full"><label>ملاحظة</label><input class="input" id="ed-note" value="' + esc(src.note || '') + '"></div>');
    return f.join('');
  }

  function readInput(kind, rec, src, el) {
    const val = (id) => (el.querySelector('#' + id) || {}).value || '';
    const amt = (id, code) => Math.round(U.parseAmount(val(id), Store.decimalsOf(code || Store.localCode())));
    const base = { date: val('ed-date'), note: val('ed-note') };
    if (kind === 'receipt' || kind === 'payment') {
      const srcSel = val('ed-src');
      const isBank = srcSel.indexOf('bank:') === 0;
      return Object.assign(base, {
        type: kind, source_kind: isBank ? 'bank' : 'cash',
        vault_id: isBank ? null : srcSel.slice(5), bank_id: isBank ? srcSel.slice(5) : null,
        amount_minor: amt('ed-amount', isBank ? (Store.bank(srcSel.slice(5)) || {}).currency : (Store.vault(srcSel.slice(5)) || {}).currency), rate: Number(U.toLatinDigits(val('ed-rate'))) || 1,
        settlement: val('ed-settle'), settle_currency: src.settle_currency || (isBank ? (Store.bank(srcSel.slice(5)) || {}).currency : (Store.vault(srcSel.slice(5)) || {}).currency),
        customer_id: src.customer_id, customer_name: val('ed-cust') || src.customer_name,
        customer_id_number: src.customer_id_number, commission_minor: src.commission_minor || 0,
      });
    }
    if (kind === 'invoice') {
      return Object.assign(base, {
        customer_id: src.customer_id, customer_name: val('ed-cust') || src.customer_name,
        customer_id_number: src.customer_id_number, settlement: val('ed-settle'),
        vault_id: val('ed-vault') || src.vault_id, bank_id: val('ed-bank') || src.bank_id,
        commission_minor: Math.round(U.parseAmount(val('ed-comm') || '0', Store.decimalsOf(Store.localCode()))),
        lines: (src.lines || []).map((l, i) => ({ currency: l.currency, amount_minor: amt('ed-line-' + i, l.currency), rate: l.rate })),
      });
    }
    if (kind === 'exchange') {
      return Object.assign(base, {
        direction: src.direction, customer_id: src.customer_id, customer_name: src.customer_name || ((Store.customer(src.customer_id) || {}).name || ''),
        pay_currency: val('ed-payccy'), take_currency: val('ed-takeccy'),
        pay_amount_minor: amt('ed-pay', val('ed-payccy')), take_amount_minor: amt('ed-take', val('ed-takeccy')),
        rate: Number(U.toLatinDigits(val('ed-rate'))) || 1, settlement: val('ed-settle'),
      });
    }
    if (kind === 'swap') {
      return Object.assign(base, {
        customer_id: src.customer_id, from_currency: val('ed-fromccy'), to_currency: val('ed-toccy'),
        amount_minor: amt('ed-amount', val('ed-fromccy')), received_minor: amt('ed-received', val('ed-toccy')),
        rate: Number(U.toLatinDigits(val('ed-rate'))) || 1,
      });
    }
    if (kind === 'accxfer') {
      return Object.assign(base, {
        from_customer_id: src.from_customer_id, to_customer_id: src.to_customer_id,
        from_currency: src.from_currency, to_currency: src.to_currency,
        amount_minor: amt('ed-amount', src.from_currency), rate: Number(U.toLatinDigits(val('ed-rate'))) || 1,
        commission_minor: Math.round(U.parseAmount(val('ed-comm') || '0', Store.decimalsOf(Store.localCode()))),
      });
    }
    if (kind === 'transfer') {
      return Object.assign(base, {
        from_vault: val('ed-from'), to_vault: val('ed-to'), amount_minor: amt('ed-amount', (Store.vault(val('ed-from')) || {}).currency),
        rate: Number(U.toLatinDigits(val('ed-rate'))) || 1, to_rate: src.to_rate || 1,
      });
    }
    if (kind === 'btransfer') {
      const fromSel = val('ed-from'), toSel = val('ed-to');
      return Object.assign(base, {
        from_kind: fromSel.split(':')[0], from_id: fromSel.split(':').slice(1).join(':'),
        to_kind: toSel.split(':')[0], to_id: toSel.split(':').slice(1).join(':'),
        amount_minor: amt('ed-amount', (Store.bankTransferSources().find((x) => x.kind + ':' + x.id === fromSel) || {}).currency),
      });
    }
    return base;
  }

  function editModal(kind, rec) {
    return new Promise((resolve) => {
      let done = false;
      const src = Store.docToInput(kind, rec.id);
      const m = U.modal({
        title: 'تعديل المستند ' + (rec.doc_no || ''),
        body: '<div class="notice warn" style="margin-bottom:12px">' + U.ico('alert', 'sm') +
            '<div>التعديل يعكس القيم السابقة ويرحّل المستند المصحّح بنفس الرقم. الأرصدة تنتهي كما لو كان المصحّح هو المستند الوحيد، والقيم قبل وبعد تُسجَّل في سجل التدقيق.</div></div>' +
          '<div class="form-grid">' + fieldsFor(kind, rec, src) + '</div>',
        footer: '<button class="btn btn-outline" id="ed-cancel">تراجع</button><div class="spacer"></div>' +
          '<button class="btn btn-green" id="ed-ok">حفظ التعديل</button>',
      });
      const el = m.el;
      const finish = (v) => { if (done) return; done = true; resolve(v); m.close(); };
      const origClose = m.close;
      m.close = () => { if (!done) { done = true; resolve(null); } origClose(); };
      el.querySelector('#ed-cancel').addEventListener('click', () => finish(null));
      el.querySelector('#ed-ok').addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          const input = readInput(kind, rec, src, el);
          const out = await Store.editDocument(kind, rec.id, input, {});
          finish(out);
        } catch (err) { e.target.disabled = false; U.toast(err.message, 'err'); }
      });
    });
  }

  function buttons(kind, rec) {
    if (!rec) return '';
    const canEdit = Store.canEditDocument(kind);
    const canDel = Store.canCancel();
    return (canEdit ? '<button class="btn btn-outline btn-sm" id="btn-edit-doc">' + U.ico('edit', 'sm') + 'تعديل</button>' : '') +
      (canDel ? '<button class="btn btn-danger-ghost btn-sm" id="btn-delete-doc">' + U.ico('x', 'sm') + 'حذف</button>' : '');
  }

  function wire(kind, rec, after) {
    const eb = document.getElementById('btn-edit-doc');
    if (eb) eb.addEventListener('click', async () => {
      const out = await editModal(kind, rec);
      if (out) {
        U.toast('تم تعديل المستند ' + out.doc_no, 'ok');
        /* المصحّح سجل جديد بنفس الرقم — ننتقل إلى صفحته */
        if (out.id) App.go('#/doc/' + kind + '/' + out.id);
        else (after || App.rerender)();
      }
    });
    const db = document.getElementById('btn-delete-doc');
    if (db) db.addEventListener('click', async () => {
      const out = await deleteModal(kind, rec);
      if (out) { U.toast('تم حذف المستند ' + out.doc_no + ' وإرجاع الأرصدة', 'ok'); App.go('#/docs'); }
    });
  }

  return { deleteModal, editModal, buttons, wire };
})();

/* تسوية فاتورة آجلة — إيصال قبض مرتبط بالفاتورة */
function invoiceSettleModal(inv) {
  const local = Store.localCode();
  const st = Store.invoiceStatus(inv);
  const acc = V.moneyAccounts();
  const vaultOpts = acc.vaultOpts;
  const bankOpts = acc.bankOpts;
  let source = 'cash';
  const m = U.modal({
    title: 'تسوية الفاتورة ' + inv.doc_no,
    body: '<div class="notice warn" style="margin-bottom:12px">' + U.ico('alert', 'sm') +
        '<div>على العميل <b>' + U.esc(inv.customer_name || '') + '</b> مبلغ <b class="mono">' + U.fmtMoney(st.due, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b> من إجمالي ' + U.fmtMoney(st.total, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '.' +
        (st.paid ? ' سبق تسديد ' + U.fmtMoney(st.paid, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '.' : '') + '</div></div>' +
      '<div class="form-grid">' +
        '<div class="field"><label>المبلغ المستلم (' + U.esc(Store.symbolOf(Store.localCode())) + ') <span class="req">*</span></label>' +
          '<input class="input mono" id="st-amount" inputmode="decimal" value="' + (st.due / Math.pow(10, Store.decimalsOf(Store.localCode()))).toFixed(Store.decimalsOf(Store.localCode())) + '"></div>' +
        '<div class="field"><label>التاريخ</label><input class="input" type="date" id="st-date" value="' + U.esc(U.todayISO()) + '"></div>' +
        '<div class="field full"><label>طريقة الاستلام</label>' +
          V.seg('st-seg', [
            { value: 'cash', label: 'نقداً في الخزنة', icon: 'cash', tone: 'green' },
            { value: 'bank', label: 'عبر مصرف', icon: 'db', tone: 'green' },
          ], 'cash') + '</div>' +
        '<div class="field" id="st-vault-wrap"><label>الخزنة</label><select class="select" id="st-vault">' + vaultOpts + '</select></div>' +
        '<div class="field" id="st-bank-wrap" hidden><label>الحساب المصرفي</label><select class="select" id="st-bank">' + bankOpts + '</select></div>' +
        '<div class="field" id="st-ref-wrap" hidden><label>مرجع الحوالة</label><input class="input mono" id="st-ref" placeholder="اختياري"></div>' +
        '<div class="field" id="st-status-wrap" hidden><label>حالة الحوالة عند التسجيل</label>' +
          '<select class="select" id="st-status">' +
            '<option value="pending">معلّقة — لم تُحصَّل بعد</option>' +
            '<option value="completed">منفّذة — المال وصل الحساب</option>' +
          '</select><span class="hint">المعلّقة لا تخفّض حساب العميل ولا تُعدّ تسديداً؛ تبقى الفاتورة «قيد التحصيل» حتى تُعلن وصول المال.</span></div>' +
        '<div class="field full"><label>ملاحظة</label><input class="input" id="st-note" placeholder="تسوية الفاتورة ' + U.esc(inv.doc_no) + '"></div>' +
      '</div>' +
      '<p class="small muted" style="margin:10px 0 0">يُصدر النظام إيصال قبض مرتبطاً بالفاتورة، ويخفض ما على العميل بقيمة المبلغ. يمكن التسديد على دفعات. الحوالة المعلّقة تُرحَّل مرة واحدة عند تحصيلها، وتُعكس مرة واحدة إذا رجعت من المصرف.</p>',
    footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="st-save">حفظ التسوية</button>',
    onMount(el, close) {
      const seg = el.querySelector('#st-seg');
      seg.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-value]');
        if (!b) return;
        source = b.dataset.value;
        V.segSet(seg, source, 'green');
        el.querySelector('#st-vault-wrap').hidden = source !== 'cash';
        el.querySelector('#st-bank-wrap').hidden = source !== 'bank';
        el.querySelector('#st-ref-wrap').hidden = source !== 'bank';
        el.querySelector('#st-status-wrap').hidden = source !== 'bank';
      });
      el.querySelector('[data-close]').onclick = close;
      el.querySelector('#st-save').onclick = async () => {
        const btn = el.querySelector('#st-save');
        btn.disabled = true;
        try {
          const amount = U.parseAmount(el.querySelector('#st-amount').value, Store.decimalsOf(Store.localCode()));
          if (amount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
          if (source === 'bank' && !el.querySelector('#st-bank').value) throw new Error('أضف حساباً مصرفياً بعملة ' + Store.nameOf(Store.localCode()) + ' أولاً');
          const rec = await Store.settleInvoice({
            invoice_id: inv.id, amount_minor: amount, source_kind: source,
            bank_status: source === 'bank' ? el.querySelector('#st-status').value : null,
            vault_id: source === 'cash' ? el.querySelector('#st-vault').value : null,
            bank_id: source === 'bank' ? el.querySelector('#st-bank').value : null,
            ref_no: source === 'bank' ? el.querySelector('#st-ref').value : '',
            date: el.querySelector('#st-date').value || U.todayISO(),
            note: el.querySelector('#st-note').value,
          });
          close();
          U.toast((Store.bankStatusOf(rec) === 'pending' ? 'سُجّلت حوالة معلّقة — إيصال قبض رقم ' : 'تم تسجيل التسوية — إيصال قبض رقم ') + rec.doc_no, 'ok');
          App.go('#/doc/receipt/' + rec.id);
        } catch (err) { U.toast(err.message || 'تعذّر الحفظ', 'bad'); btn.disabled = false; }
      };
    },
  });
  return m;
}

/* ---------------- documents list ---------------- */
Views.docs = function (ctx) {
  const q = ctx.query || {};
  const tab = q.tab || 'all';
  const search = (q.q || '').trim();
  const local = Store.localCode();
  let items = [];
  Store.d.tx.forEach((t) => { if (!Store.isOperational(t)) return; items.push({
    id: t.exchange_id || t.id, kind: t.exchange_id ? 'exchange' : t.type, doc_no: t.exchange_no || t.doc_no,
    doc_label: t.exchange_id ? (t.exchange_dir === 'buy' ? 'العميل يبيع عملة للمكتب' : 'العميل يشتري عملة من المكتب') : t.doc_label,
    date: t.business_date, created_at: t.created_at, exchange_id: t.exchange_id || null, exchange_side: t.exchange_side || null,
    customer: t.customer_name || 'عميل نقدي', currency: t.currency, amount: t.amount_minor, lyd: t.lyd_minor,
    cancelled: !!t.cancelled_at,
  }); });
  (Store.d.accTransfers || []).forEach((t) => { if (!Store.isOperational(t)) return; items.push({
    id: t.id, kind: 'accxfer', doc_no: t.doc_no, doc_label: t.doc_label, date: t.business_date, created_at: t.created_at,
    customer: (t.from_customer_name || '') + ' ← ' + (t.to_customer_name || ''), currency: t.from_currency,
    amount: t.amount_minor, lyd: Store.lydEquivalent(t.amount_minor, t.from_currency, t.business_date),
    cancelled: !!t.cancelled_at,
  }); });
  (Store.d.swaps || []).forEach((x) => { if (!Store.isOperational(x)) return; items.push({
    id: x.id, kind: 'swap', doc_no: x.doc_no, doc_label: 'تبديل عملة', date: x.business_date, created_at: x.created_at,
    customer: x.customer_name || '', currency: x.from_currency,
    amount: x.from_amount_minor, lyd: Store.lydEquivalent(x.from_amount_minor, x.from_currency, x.business_date),
    swap_to: x.to_currency, swap_to_amount: x.to_amount_minor, cancelled: !!x.cancelled_at,
  }); });
  (Store.d.transfers || []).forEach((t) => { if (!Store.isOperational(t)) return; items.push({
    id: t.id, kind: 'transfer', doc_no: Doc.refOf(t), doc_label: t.doc_label || 'تحويل', date: t.business_date, created_at: t.created_at,
    customer: ((Store.vault(t.from_vault) || {}).name || '—') + ' ← ' + ((Store.vault(t.to_vault) || {}).name || '—'),
    currency: t.from_currency, amount: t.amount_minor, lyd: Store.lydEquivalent(t.amount_minor, t.from_currency, t.business_date),
    cancelled: !!t.cancelled_at,
  }); });
  (Store.d.bankTransfers || []).forEach((t) => { if (!Store.isOperational(t)) return; items.push({
    id: t.id, kind: 'btransfer', doc_no: t.doc_no, doc_label: t.doc_label || 'نقل', date: t.business_date, created_at: t.created_at,
    customer: (t.from_name || '—') + ' ← ' + (t.to_name || '—'),
    currency: t.currency, amount: t.amount_minor, lyd: Store.lydEquivalent(t.amount_minor, t.currency, t.business_date),
    cancelled: !!t.cancelled_at,
  }); });
  Store.d.invoices.forEach((i) => { if (!Store.isOperational(i)) return; items.push({
    id: i.id, kind: 'invoice', doc_no: i.doc_no, doc_label: i.doc_label, date: i.business_date, created_at: i.created_at,
    customer: i.customer_name || 'عميل نقدي', currency: (i.lines && i.lines[0] ? i.lines[0].currency : local),
    amount: i.lines && i.lines[0] ? i.lines[0].amount_minor : 0, lyd: i.total_lyd_minor, multi: (i.lines || []).length > 1,
    inv_state: Store.invoiceStatus(i).state, cancelled: !!i.cancelled_at,
  }); });
  if (tab === 'transfers') items = items.filter((x) => x.kind === 'transfer' || x.kind === 'btransfer');
  else if (tab !== 'all') items = items.filter((x) => x.kind === tab);
  if (search) {
    const s = search.toLowerCase();
    items = items.filter((x) => ((x.doc_label || '') + ' ' + x.doc_no + ' ' + x.customer + ' ' + x.date).toLowerCase().indexOf(s) >= 0);
  }
  items.sort((a, b) => (a.date === b.date ? (a.created_at < b.created_at ? 1 : -1) : (a.date < b.date ? 1 : -1)));
  const opTx = Store.d.tx.filter((t) => Store.isOperational(t));
  const opInv = Store.d.invoices.filter((i) => Store.isOperational(i));
  const opAcc = (Store.d.accTransfers || []).filter((t) => Store.isOperational(t));
  const opSwaps = (Store.d.swaps || []);
  const opTransfers = (Store.d.transfers || []).filter((t) => Store.isOperational(t));
  const opBt = (Store.d.bankTransfers || []).filter((t) => Store.isOperational(t));
  const counts = { all: opTx.length + opInv.length + opAcc.length + opSwaps.length + opTransfers.length + opBt.length,
    receipt: 0, payment: 0, invoice: opInv.length, swap: opSwaps.length, transfers: opTransfers.length + opBt.length };
  opTx.forEach((t) => { counts[t.type]++; });

  const ccyF = q.ccy || '';
  const fromF = q.from || '';
  const toF = q.to || '';
  if (ccyF) items = items.filter((x) => x.currency === ccyF);
  if (fromF) items = items.filter((x) => x.date >= fromF);
  if (toF) items = items.filter((x) => x.date <= toF);
  const sort = q.sort || 'date';
  const dir = q.dir === 'asc' ? 'asc' : 'desc';
  const sortKey = { date: 'date', doc: 'doc_no', customer: 'customer', amount: 'lyd' }[sort] || 'date';
  items.sort((a, b) => {
    const A = a[sortKey], B = b[sortKey];
    const r = typeof A === 'number' ? A - B : String(A).localeCompare(String(B), 'ar', { numeric: true });
    return dir === 'asc' ? r : -r;
  });
  const perPage = 20;
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(Math.max(1, parseInt(q.page || '1', 10) || 1), pages);
  const slice = items.slice((page - 1) * perPage, page * perPage);
  const docUrl = (over) => {
    const pp = Object.assign({ tab, q: search, ccy: ccyF, from: fromF, to: toF, sort, dir, page: '1' }, over || {});
    return '#/docs?' + Object.keys(pp).filter((k) => pp[k] !== '' && pp[k] != null).map((k) => k + '=' + encodeURIComponent(pp[k])).join('&');
  };
  const sortLink = (k, label, cls) => '<th class="' + (cls || '') + ' sortable' + (sort === k ? ' sorted' : '') + '">' +
    '<a href="' + docUrl({ sort: k, dir: sort === k && dir === 'desc' ? 'asc' : 'desc' }) + '" style="color:inherit">' + label +
    '<span class="sort-ic">' + (sort === k ? (dir === 'asc' ? '▲' : '▼') : '▲') + '</span></a></th>';
  const pager = pages > 1 ? '<div class="card-foot flex" style="gap:10px;flex-wrap:wrap"><span class="pager-info">' +
      ((page - 1) * perPage + 1) + '–' + Math.min(page * perPage, total) + ' من ' + total + '</span><span class="spacer"></span><nav class="pager">' +
      '<a class="' + (page === 1 ? 'off' : '') + '" href="' + U.esc(docUrl({ page: page - 1 })) + '">السابق</a>' +
      Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1)
        .map((n, i, arr) => (i && n - arr[i - 1] > 1 ? '<span class="gap">…</span>' : '') +
          '<a class="' + (n === page ? 'on' : '') + '" href="' + U.esc(docUrl({ page: n })) + '">' + n + '</a>').join('') +
      '<a class="' + (page === pages ? 'off' : '') + '" href="' + docUrl({ page: page + 1 }) + '">التالي</a></nav></div>' : '';
  const rows = slice.map((x) => '<tr class="row-link" data-go="#/doc/' + x.kind + '/' + x.id + '">' +
    '<td class="nowrap"><a class="row-link-a" href="#/doc/' + x.kind + '/' + x.id + '">' + V.docNo(x.doc_label, x.doc_no) + '</a>' + (x.cancelled ? ' <span class="badge red dot">ملغى</span>' : '') + '</td>' +
    '<td>' + V.badge(x.kind) +
      (x.kind === 'invoice' && x.inv_state && x.inv_state !== 'paid'
        ? ' <span class="badge ' + (x.inv_state === 'collecting' || x.inv_state === 'partial' ? 'amber' : 'red') + ' dot">' +
          (x.inv_state === 'collecting' ? 'آجل — قيد التحصيل' : x.inv_state === 'partial' ? 'آجل — جزئي' : 'آجل — غير مسددة') + '</span>'
        : '') + '</td>' +
    '<td>' + U.esc(x.customer) + '</td>' +
    '<td class="num">' + (x.multi ? '—' : V.num(x.amount, x.currency)) + '</td>' +
    '<td class="hide-sm"><span class="vault-ccy">' + U.esc(x.currency) + '</span></td>' +
    '<td class="num strong">' + V.num(x.lyd, local) + '</td>' +
    '<td class="hide-sm nowrap muted">' + U.fmtShortDate(x.date) + '</td>' +
    '<td class="nowrap" style="width:1%"><a class="btn btn-ghost btn-sm" href="#/print/' + x.kind + '/' + x.id + '" title="طباعة">' + U.ico('print', 'sm') + '</a></td>' +
  '</tr>').join('');

  const cards = slice.map((x) => '<a class="act-row" href="#/doc/' + x.kind + '/' + x.id + '">' +
    '<div class="act-main"><b>' + V.docNo(x.doc_label, x.doc_no) + (x.cancelled ? ' <span class="badge red dot">ملغى</span>' : '') + '</b>' +
      '<span>' + U.esc(x.customer) + ' · ' + U.fmtShortDate(x.date) + (x.inv_state === 'collecting' ? ' · آجل — قيد التحصيل' : '') + '</span></div>' +
    '<div style="text-align:end"><div class="act-amt">' + (x.multi ? '—' : V.num(x.amount, x.currency)) + '</div>' +
      '<div class="small muted">' + V.num(x.lyd, local) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</div></div></a>').join('');

  return '<div class="view-inner">' +
    V.pageHead('المستندات', counts.all + ' مستند محفوظ · إيصالات وفواتير وتحويلات ونقل',
      '<a class="btn btn-green" href="#/tx/new?type=receipt">' + U.ico('plus', 'sm') + 'إيصال قبض</a>' +
      '<a class="btn btn-outline" href="#/tx/new?type=payment">' + U.ico('plus', 'sm') + 'إيصال صرف</a>' +
      '<a class="btn btn-outline" href="#/exchange/new">' + U.ico('swap', 'sm') + 'بيع/شراء عملة</a>' +
      '<a class="btn btn-outline" href="#/swap/new">' + U.ico('swap', 'sm') + 'تبديل عملة بين حسابين</a>' +
      '<a class="btn btn-outline hide-sm" href="#/invoice/new">' + U.ico('file', 'sm') + 'فاتورة</a>') +
    '<div class="tabs">' +
      ['all', 'receipt', 'payment', 'invoice', 'transfers'].map((k) => {
        const label = k === 'all' ? 'الكل' : k === 'receipt' ? 'إيصالات القبض' : k === 'payment' ? 'إيصالات الصرف' : k === 'invoice' ? 'الفواتير' : 'التحويلات';
        return '<a class="' + (tab === k ? 'on' : '') + '" href="#/docs?tab=' + k + '">' + label + ' <span class="muted">(' + counts[k] + ')</span></a>';
      }).join('') +
    '</div>' +
    '<div class="toolbar">' +
      '<div class="search">' + U.ico('search', 'sm') + '<input class="input" id="doc-search" placeholder="ابحث برقم المستند أو العميل" value="' + U.esc(search) + '"></div>' +
      '<span class="spacer"></span><span class="muted small">' + total + ' نتيجة</span>' +
      '<button class="btn btn-outline btn-sm" id="btn-csv-docs">' + U.ico('download', 'sm') + 'تصدير CSV</button>' +
    '</div>' +
    '<div class="toolbar" style="gap:8px;flex-wrap:wrap">' +
      '<select class="select" id="doc-ccy" aria-label="العملة" style="width:auto"><option value="">كل العملات</option>' +
        Store.d.currencies.map((c) => '<option value="' + U.esc(c.code) + '"' + (ccyF === c.code ? ' selected' : '') + '>' + U.esc(c.name_ar) + '</option>').join('') + '</select>' +
      '<input class="input" type="date" id="doc-from" value="' + U.esc(fromF) + '" style="width:auto" aria-label="من تاريخ">' +
      '<input class="input" type="date" id="doc-to" value="' + U.esc(toF) + '" style="width:auto" aria-label="إلى تاريخ">' +
      '<a class="btn btn-ghost btn-sm" href="#/docs?tab=' + tab + '">مسح الفلاتر</a>' +
    '</div>' +
    '<div class="card">' +
      (items.length ? '<div class="only-sm card-body tight"><div class="act-list">' + cards + '</div></div>' : '') +
      '<div class="table-wrap hide-table" style="border:0;border-radius:var(--r-lg)">' +
      (items.length ? '<table class="tbl"><thead><tr>' + sortLink('doc', 'رقم المستند') + '<th>النوع</th>' + sortLink('customer', 'العميل') + '<th class="num">المبلغ</th><th class="hide-sm">العملة</th>' + sortLink('amount', 'الإجمالي (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'num') + sortLink('date', 'التاريخ', 'hide-sm') + '<th><span class="sr-only">طباعة</span></th></tr></thead><tbody>' + rows + '</tbody></table>' + pager
        : V.empty('file', 'لا توجد مستندات', 'سجّل إيصال قبض أو صرف أو أنشئ فاتورة لتظهر هنا.', '<a class="btn btn-green" href="#/tx/new?type=receipt">إيصال قبض جديد</a>')) +
    '</div></div>' +
  '</div>';
};
Views.docs.mount = function (ctx) {
  const csv = document.getElementById('btn-csv-docs');
  if (csv) csv.addEventListener('click', () => {
    const rows = [];
    Store.d.tx.forEach((t) => { if (Store.isReversal(t)) return; rows.push([t.business_date, (t.doc_label || '') + ' ' + t.doc_no, t.type === 'receipt' ? 'قبض' : 'صرف',
      t.customer_name || 'عميل نقدي', t.customer_id_number || '', t.currency,
      Export.numCell(t.amount_minor, Store.decimalsOf(t.currency)), t.rate,
      Export.numCell(t.lyd_minor, 2), Export.numCell(t.commission_minor || 0, 2),
      Export.numCell(t.net_lyd_minor == null ? t.lyd_minor : t.net_lyd_minor, 2), (t.cancelled_at ? 'ملغى — ' : '') + (t.note || '')]); });
    (Store.d.transfers || []).forEach((t2) => { if (!Store.isOperational(t2)) return; rows.push([t2.business_date, Doc.refOf(t2), 'تحويل بين خزنتين',
      ((Store.vault(t2.from_vault) || {}).name || '') + ' ← ' + ((Store.vault(t2.to_vault) || {}).name || ''), '', t2.from_currency,
      Export.numCell(t2.amount_minor, Store.decimalsOf(t2.from_currency)), t2.rate || '', Export.numCell(t2.lyd_out_minor || 0, 2), '', '', (t2.cancelled_at ? 'ملغى — ' : '') + (t2.note || '')]); });
    (Store.d.bankTransfers || []).forEach((t2) => { if (!Store.isOperational(t2)) return; rows.push([t2.business_date, (t2.doc_label || 'نقل') + ' ' + t2.doc_no, 'نقل بين المصارف والخزائن',
      (t2.from_name || '') + ' ← ' + (t2.to_name || ''), '', t2.currency,
      Export.numCell(t2.amount_minor, Store.decimalsOf(t2.currency)), '', Export.numCell(Store.lydEquivalent(t2.amount_minor, t2.currency, t2.business_date), 2), '', '', (t2.cancelled_at ? 'ملغى — ' : '') + (t2.note || '')]); });
    Store.d.invoices.forEach((i) => rows.push([i.business_date, (i.doc_label || '') + ' ' + i.doc_no, 'فاتورة',
      i.customer_name || 'عميل نقدي', i.customer_id_number || '', (i.lines[0] || {}).currency || '',
      Export.numCell((i.lines[0] || {}).amount_minor || 0, 2), '', Export.numCell(i.total_lyd_minor, 2),
      Export.numCell(i.commission_minor || 0, 2), Export.numCell(i.total_lyd_minor, 2), i.note || '']));
    (Store.d.accTransfers || []).forEach((t) => rows.push([t.business_date, (t.doc_label || '') + ' ' + t.doc_no, 'حوالة بين حسابين',
      t.from_customer_name + ' ← ' + t.to_customer_name, t.from_id_number || '', t.from_currency,
      Export.numCell(t.amount_minor, Store.decimalsOf(t.from_currency)), t.rate,
      Export.numCell(Store.lydEquivalent(t.amount_minor, t.from_currency, t.business_date), 2),
      Export.numCell(t.commission_minor || 0, 2), Export.numCell(t.received_minor, Store.decimalsOf(t.to_currency)), t.note || '']));
    rows.sort((a, b) => (a[0] < b[0] ? 1 : -1));
    Export.csv('transactions-' + U.todayISO() + '.csv',
      ['التاريخ', 'المستند', 'النوع', 'العميل', 'رقم الهوية', 'العملة', 'المبلغ', 'سعر الصرف', 'الإجمالي (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'العمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'الصافي (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'ملاحظة'], rows);
    U.toast('تم تصدير ' + rows.length + ' مستنداً', 'ok');
  });
  const cur = () => { const h = location.hash || ''; const qi = h.indexOf('?'); const o = {}; if (qi >= 0) new URLSearchParams(h.slice(qi + 1)).forEach((v, k) => { o[k] = v; }); return o; };
  const apply = (over) => {
    const o = Object.assign(cur(), over);
    const qs = Object.keys(o).filter((k) => o[k] !== '' && o[k] != null).map((k) => k + '=' + encodeURIComponent(o[k])).join('&');
    App.go('#/docs' + (qs ? '?' + qs : ''));
  };
  ['doc-ccy', 'doc-from', 'doc-to'].forEach((fid) => {
    const el = document.getElementById(fid);
    if (el) el.addEventListener('change', () => apply({
      ccy: (document.getElementById('doc-ccy') || {}).value || '',
      from: (document.getElementById('doc-from') || {}).value || '',
      to: (document.getElementById('doc-to') || {}).value || '', page: '1',
    }));
  });
  const inp = document.getElementById('doc-search');
  if (!inp) return;
  const tab = (ctx.query && ctx.query.tab) || 'all';
  inp.addEventListener('input', U.debounce(() => {
    App.go('#/docs?tab=' + tab + '&q=' + encodeURIComponent(inp.value), { replace: true, keepFocus: true });
  }, 260));
  if (ctx.query && ctx.query.q) {
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  }
};
