/* views-customer.js — ملف العميل وتاريخه */
window.Views = window.Views || {};

function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return (parts[0] || '؟').slice(0, 1) + (parts[1] ? parts[1].slice(0, 1) : '');
}

Views.customer = function (ctx) {
  const h = Store.customerHistory(ctx.params[0]);
  if (!h) {
    return '<div class="view-inner">' +
      V.pageHead('ملف العميل', '') +
      '<div class="err-state"><div class="err-ic">' + U.ico('users') + '</div>' +
      '<h3>العميل غير موجود</h3><p>قد يكون محذوفاً أو أن الرابط غير صحيح.</p>' +
      '<a class="btn btn-outline" href="#/customers">رجوع إلى العملاء</a></div></div>';
  }
  const c = h.customer;
  const t = h.totals;
  const led = Store.customerLedger(c.id);
  const lastSeen = h.last ? U.fmtDate(h.last) : '—';

  const ccyRows = h.byCurrency.map((r) => {
    const dec = Store.decimalsOf(r.currency);
    return '<tr><td><b>' + U.esc(Store.nameOf(r.currency)) + '</b> <span class="vault-ccy">' + U.esc(r.currency) + '</span></td>' +
      '<td class="num">' + r.count + '</td>' +
      '<td class="num pos">' + U.fmtMoney(r.receipts, dec) + '</td>' +
      '<td class="num neg">' + U.fmtMoney(r.payments, dec) + '</td>' +
      '<td class="num strong ' + (r.receipts - r.payments >= 0 ? 'pos' : 'neg') + '">' + U.fmtMoney(r.receipts - r.payments, dec) + '</td></tr>';
  }).join('');

  const txRows = h.tx.map((x) => {
    const dec = Store.decimalsOf(x.currency);
    const isR = x.type === 'receipt';
    return '<tr class="is-click" data-doc="' + U.esc(x.type) + '/' + x.id + '">' +
      '<td class="nowrap">' + U.fmtShortDate(x.business_date) + '</td>' +
      '<td class="nowrap"><a class="row-link-a" href="#/doc/' + x.type + '/' + x.id + '">' + V.docNo(x.doc_label, x.doc_no) + '</a></td>' +
      '<td><span class="badge ' + (isR ? 'green' : 'red') + ' dot">' + (isR ? 'قبض' : 'صرف') + '</span></td>' +
      '<td class="hide-sm"><span class="vault-ccy">' + U.esc(x.currency) + '</span></td>' +
      '<td class="num">' + U.fmtMoney(x.amount_minor, dec) + '</td>' +
      '<td class="num hide-sm">' + U.fmtRate(x.rate) + '</td>' +
      '<td class="num strong">' + U.fmtMoney(x.lyd_minor, Store.decimalsOf(Store.localCode())) + '</td>' +
      '<td class="num hide-sm">' + (x.commission_minor ? U.fmtMoney(x.commission_minor, Store.decimalsOf(Store.localCode())) : '—') + '</td></tr>';
  }).join('');

  const invRows = h.invoices.map((i) => {
    const st = Store.invoiceStatus(i);
    const badge = st.state === 'paid' ? '<span class="badge green dot">مسددة</span>'
      : st.state === 'collecting' ? '<span class="badge amber dot">قيد التحصيل</span>'
      : st.state === 'partial' ? '<span class="badge amber dot">مسددة جزئياً</span>'
      : '<span class="badge red dot">غير مسددة — آجل</span>';
    return '<tr class="is-click" data-doc="invoice/' + i.id + '">' +
      '<td class="nowrap">' + U.fmtShortDate(i.business_date) + '</td>' +
      '<td class="nowrap"><a class="row-link-a" href="#/doc/invoice/' + i.id + '">' + V.docNo(i.doc_label, i.doc_no) + '</a></td>' +
      '<td class="num">' + U.fmtMoney(i.total_lyd_minor, Store.decimalsOf(Store.localCode())) + '</td>' +
      '<td class="num hide-sm">' + (i.commission_minor ? U.fmtMoney(i.commission_minor, Store.decimalsOf(Store.localCode())) : '—') + '</td>' +
      '<td class="hide-sm muted">' + U.esc((i.lines || []).map((l) => l.currency).join(' · ')) + '</td>' +
      '<td class="nowrap">' + badge + '</td>' +
      '<td class="num strong ' + (st.due > 0 ? 'neg' : '') + '">' + (st.due > 0 ? U.fmtMoney(st.due, Store.decimalsOf(Store.localCode())) : '—') + '</td></tr>';
  }).join('');

  const balAll = Store.customerBalances(c.id);
  const accAll = Store.customerAccounts(c.id);
  const owedRows = balAll.rows.filter((b) => b.balance < 0);
  const owedLyd = owedRows.reduce((a, b) => a + Store.lydEquivalent(-b.balance, b.currency, U.todayISO()), 0);
  const owedBanner = owedRows.length
    ? '<div class="notice bad" style="margin-bottom:14px">' + U.ico('alert', 'sm') +
      '<div><b>على العميل ' + U.fmtMoney(owedLyd, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b> (' +
      owedRows.map((b) => U.fmtMoney(-b.balance, b.decimals) + ' ' + U.esc(b.currency)).join(' · ') +
      ') — مبالغ بيع آجل أو تجاوز مسجّل. تُسدَّد بإيصال قبض أو بتسوية الفاتورة الآجلة.</div></div>'
    : '';

  return '<div class="view-inner">' +
    '<nav class="breadcrumb"><a href="#/">الرئيسية</a><span class="sep">/</span><a href="#/customers">العملاء</a><span class="sep">/</span><span>' + U.esc(c.name) + '</span></nav>' +
    V.pageHead('ملف العميل',
      'آخر زيارة: ' + (h.last ? U.fmtShortDate(h.last) : '—') + ' · ' + (h.first ? 'أول تعامل: ' + U.fmtShortDate(h.first) : 'لا تعاملات بعد'),
      '<a class="btn btn-green" href="#/tx/new?type=receipt&customer=' + c.id + '">' + U.ico('plus', 'sm') + 'إيصال قبض</a>' +
      '<a class="btn btn-red" href="#/tx/new?type=payment&customer=' + c.id + '">' + U.ico('plus', 'sm') + 'إيصال صرف</a>' +
      '<a class="btn btn-outline" href="#/invoice/new?customer=' + c.id + '">فاتورة</a>' +
      '<a class="btn btn-outline" href="#/exchange/new?customer_name=' + encodeURIComponent(c.name) + '">' + U.ico('swap', 'sm') + 'بيع/شراء عملة</a>' +
      '<a class="btn btn-outline" href="#/accxfer/new?from=' + c.id + '">' + U.ico('swap', 'sm') + 'تحويل لحساب عميل</a>' +
      '<a class="btn btn-outline" href="#/swap/new?customer=' + c.id + '">' + U.ico('swap', 'sm') + 'تبديل عملة بين حسابين</a>' +
      '<a class="btn btn-outline" href="#/statement/' + c.id + '">' + U.ico('print', 'sm') + 'كشف حساب</a>' +
      '<button class="btn btn-outline" id="btn-edit-cust">' + U.ico('edit', 'sm') + 'تعديل</button>') +
    owedBanner +

    '<div class="card" style="padding:18px;margin-bottom:14px"><div class="flex" style="gap:14px;flex-wrap:wrap">' +
      '<div class="avatar lg gold">' + U.esc(initialsOf(c.name)) + '</div>' +
      '<div style="flex:1;min-width:220px">' +
        '<div style="font-size:var(--fs-xl);font-weight:var(--fw-bold)">' + U.esc(c.name) + '</div>' +
        '<div class="flex" style="gap:14px;flex-wrap:wrap;margin-top:6px">' +
          '<span class="small muted">رقم الهوية: <b class="mono">' + U.esc(c.id_number || '—') + '</b></span>' +
          '<span class="small muted">الهاتف: <b class="mono">' + U.esc(c.phone || '—') + '</b></span>' +
          (c.note ? '<span class="small muted">' + U.esc(c.note) + '</span>' : '') +
        '</div>' +
      '</div>' +
      '<div class="flex" style="gap:8px">' +
        (c.phone ? '<a class="btn btn-outline btn-sm" href="tel:' + U.esc(c.phone.replace(/\s+/g, '')) + '">' + U.ico('users', 'sm') + 'اتصال</a>' : '') +
        '<button class="btn btn-outline btn-sm" id="btn-statement">' + U.ico('print', 'sm') + 'كشف حساب</button>' +
      '</div>' +
    '</div></div>' +

    '<div class="grid-3" style="margin-bottom:14px">' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">إجمالي القبض منه</span><div class="kpi-value green">' + U.fmtMoney(t.receipts_lyd, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></div><span class="kpi-meta">' + t.count + ' حركة</span></div>' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">إجمالي المصروف له</span><div class="kpi-value red">' + U.fmtMoney(t.payments_lyd, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></div><span class="kpi-meta">' + t.count + ' حركة</span></div>' +
      '<div class="card" style="padding:14px 16px' + (owedLyd > 0 ? ';border-color:var(--red-100);background:var(--red-50)' : '') + '"><span class="kpi-label">المستحق عليه</span><div class="kpi-value ' + (owedLyd > 0 ? 'red' : 'muted') + '">' + U.fmtMoney(owedLyd, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></div><span class="kpi-meta">' + h.invoices.length + ' فاتورة · ' + (owedLyd > 0 ? 'يجب تحصيلها' : 'لا شيء عليه') + '</span></div>' +
    '</div>' +

    '<section class="card" style="margin-bottom:14px"><div class="card-head"><h2>حسابات العميل — حساب لكل عملة</h2>' +
      '<span class="spacer"></span><span class="small muted">' + (accAll.rows.length ? accAll.rows.length + ' حساب · الإجمالي ' + U.fmtMoney(accAll.total_lyd, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '' : 'لا حسابات') + '</span>' +
      '<button class="btn btn-outline btn-sm" id="btn-open-acc">' + U.ico('plus', 'sm') + 'فتح حساب بعملة</button></div>' +
      (accAll.rows.length
        ? '<div class="card-body"><div class="grid-3">' + accAll.rows.map((b) => {
            const neg = b.balance < 0;
            const act = (t) => '#/tx/new?type=' + t + '&customer=' + c.id + '&ccy=' + encodeURIComponent(b.currency);
            return '<div class="card" style="padding:13px 15px;border-color:' + (neg ? 'var(--red-100)' : 'var(--gold-line)') + ';background:' + (neg ? 'var(--red-50)' : 'var(--gold-50)') + '">' +
              '<div class="flex" style="justify-content:space-between;align-items:center;gap:8px">' +
                '<span class="kpi-label">' + U.esc(Store.nameOf(b.currency)) + ' <span class="vault-ccy">' + U.esc(b.currency) + '</span></span>' +
                (b.declared ? '<span class="badge gray">مفتوح</span>' : '') +
              '</div>' +
              '<div class="kpi-value ' + (neg ? 'red' : b.balance > 0 ? 'gold' : 'muted') + '">' + U.fmtMoney(b.balance, b.decimals) + '</div>' +
              '<span class="kpi-meta">' + (neg ? 'على العميل للمكتب' : b.balance > 0 ? 'عند المكتب للعميل' : 'لا رصيد بعد') + ' · ≈ ' + U.fmtMoney(b.lyd, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</span>' +
              '<div class="flex" style="gap:6px;margin-top:10px;flex-wrap:wrap">' +
                '<a class="btn btn-ghost btn-sm" href="' + act('receipt') + '">' + U.ico('plus', 'sm') + 'قبض</a>' +
                '<a class="btn btn-ghost btn-sm" href="' + act('payment') + '">' + U.ico('plus', 'sm') + 'صرف</a>' +
                (b.declared && b.balance === 0 ? '<button class="btn btn-ghost btn-sm" data-close-acc="' + U.esc(b.currency) + '">إزالة</button>' : '') +
              '</div></div>';
          }).join('') + '</div>' +
          '<div class="kv" style="margin-top:12px;border-top:1px solid var(--line);padding-top:10px"><span>إجمالي الأرصدة بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</span><b class="gold">' + U.fmtMoney(accAll.total_lyd, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b></div>' +
          '<p class="small muted" style="margin:10px 0 0">' + (owedRows.length ? 'المبلغ السالب مبلغ على العميل للمكتب (بيع آجل أو تجاوز مسجّل)، وليس نقداً في الخزنة — يُسدَّد بإيصال قبض أو بتسوية الفاتورة.' : 'كل حساب بعملته: الرصيد الموجب أمانة للعميل عند المكتب، والسالب مبلغ عليه. يُسدَّد نقداً أو يُخصم من حركة لاحقة.') + '</p></div>'
        : V.empty('users', 'لا حسابات مفتوحة', 'افتح للعميل حساباً بأي عملة، أو سجّل له إيصالاً على الحساب فيظهر هنا.',
            '<button class="btn btn-green btn-sm" id="btn-open-acc2">فتح حساب بعملة</button>')) +
    '</section>' +

    (led.rows.length
      ? '<section class="card" style="margin-bottom:14px"><div class="card-head"><h2>حركات الحساب والرصيد بعدها</h2>' +
          '<span class="spacer"></span><span class="small muted">' + led.rows.length + ' حركة</span></div>' +
          '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr>' +
          '<th>التاريخ</th><th>المستند</th><th>البيان</th><th class="num">المبلغ</th><th class="num">الرصيد بعدها</th><th class="hide-sm">ملاحظة</th></tr></thead><tbody>' +
          led.rows.map((e) => {
            const dec = e.decimals != null ? e.decimals : Store.decimalsOf(e.currency);
            const up = e.delta_minor >= 0;
            return '<tr class="is-click" data-doc="' + U.esc(e.doc_kind) + '/' + e.doc_id + '">' +
              '<td class="nowrap">' + U.fmtShortDate(e.date) + '</td>' +
              '<td class="nowrap"><a class="row-link-a" href="#/doc/' + e.doc_kind + '/' + e.doc_id + '">' + V.docNo(e.doc_label, e.doc_no) + '</a></td>' +
              '<td>' + U.esc(e.note || '—') + '</td>' +
              '<td class="num ' + (up ? 'pos' : 'neg') + '">' + (up ? '+' : '') + U.fmtMoney(e.delta_minor, dec) + ' <span class="vault-ccy">' + U.esc(e.currency) + '</span></td>' +
              '<td class="num strong">' + U.fmtMoney(e.balance_after, dec) + '</td>' +
              '<td class="hide-sm small muted">' + U.esc(e.override ? 'تجاوز مسجّل: ' + (e.override_reason || 'بلا سبب') : '—') + '</td></tr>';
          }).join('') + '</tbody></table></div></section>'
      : '') +

    (h.tx.length || h.invoices.length
      ? '<div class="grid-2" style="margin-bottom:14px">' +
          '<section class="card"><div class="card-head"><h2>إجمالي التعامل حسب العملة</h2></div>' +
            '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>العملة</th><th class="num">حركات</th><th class="num">قبض</th><th class="num">صرف</th><th class="num">الصافي</th></tr></thead><tbody>' +
            (ccyRows || '<tr class="row-empty"><td colspan="5">لا حركات</td></tr>') + '</tbody></table></div></section>' +
          '<section class="card"><div class="card-head"><h2>الفواتير</h2><span class="spacer"></span><span class="small muted">' + h.invoices.length + ' فاتورة</span></div>' +
            '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>التاريخ</th><th>المستند</th><th class="num">الإجمالي (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num hide-sm">العمولة</th><th class="hide-sm">العملات</th><th>الحالة</th><th class="num">المتبقي</th></tr></thead><tbody>' +
            (invRows || '<tr class="row-empty"><td colspan="7">لا فواتير لهذا العميل</td></tr>') + '</tbody></table></div></section>' +
        '</div>'
      : '') +

    '<section class="card"><div class="card-head"><h2>سجل الحركات</h2><span class="spacer"></span><span class="small muted">' + h.tx.length + ' حركة · الأحدث أولاً</span></div>' +
      '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)">' +
      (h.tx.length
        ? '<table class="tbl"><thead><tr><th>التاريخ</th><th>المستند</th><th>النوع</th><th class="hide-sm">العملة</th><th class="num">المبلغ</th><th class="num hide-sm">السعر</th><th class="num">بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</th><th class="num hide-sm">العمولة</th><th class="num hide-sm">الاسم</th></tr></thead><tbody>' + txRows + '</tbody></table>'
        : V.empty('file', 'لا حركات لهذا العميل', 'أصدر أول إيصال قبض أو صرف باسمه ليظهر سجله هنا.',
            '<a class="btn btn-green btn-sm" href="#/tx/new?type=receipt&customer=' + c.id + '">إيصال قبض</a>')) +
      '</div></section>' +
  '</div>';
};

Views.customer.mount = function (ctx) {
  const id = ctx.params[0];
  const edit = document.getElementById('btn-edit-cust');
  if (edit) edit.onclick = () => customerModal(id);
  const openAcc = document.getElementById('btn-open-acc');
  const openAcc2 = document.getElementById('btn-open-acc2');
  if (openAcc) openAcc.onclick = () => accountModal(id);
  if (openAcc2) openAcc2.onclick = () => accountModal(id);
  document.querySelectorAll('[data-close-acc]').forEach((el) => {
    el.addEventListener('click', async () => {
      try {
        await Store.removeCustomerAccount(id, el.dataset.closeAcc);
        U.toast('أُزيل الحساب', 'ok');
        App.rerender();
      } catch (err) { U.toast(err.message, 'bad'); }
    });
  });
  document.querySelectorAll('[data-doc]').forEach((row) => {
    row.addEventListener('click', () => {
      const [kind, docId] = row.dataset.doc.split('/');
      App.go('#/doc/' + kind + '/' + docId);
    });
  });
  const st = document.getElementById('btn-statement');
  if (st) st.onclick = () => App.go('#/statement/' + id);
};

/* فتح حساب بعملة للعميل — الحساب يُعلَن على بطاقة العميل، ورصيده يُحسب من الحركات */
function accountModal(customerId) {
  const c = Store.customer(customerId);
  if (!c) return;
  const have = Store.customerAccounts(customerId).rows.map((r) => r.currency);
  const codes = Store.d.currencies.slice().sort((a, b) => (a.sort || 99) - (b.sort || 99)).filter((x) => have.indexOf(x.code) < 0);
  if (!codes.length) { U.toast('كل العملات المضافة مفتوحة لهذا العميل بالفعل', 'warn'); return; }
  const opts = codes.map((x) => '<option value="' + U.esc(x.code) + '">' + U.esc(x.name_ar) + ' (' + x.code + ')</option>').join('') +
    '<option value="__new">عملة جديدة…</option>';
  U.modal({
    title: 'فتح حساب بعملة — ' + c.name,
    body: '<div class="form-grid">' +
      '<div class="field full"><label for="acc-ccy">العملة <span class="req">*</span></label><select class="select" id="acc-ccy">' + opts + '</select>' +
        '<span class="hint" id="acc-hint">الحساب يبدأ برصيد صفر، ورصيده يُبنى من الإيصالات التي تُسوَّى على الحساب في تلك العملة.</span></div>' +
    '</div>',
    footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="acc-save">فتح الحساب</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      const sel = el.querySelector('#acc-ccy');
      sel.addEventListener('change', () => {
        if (sel.value !== '__new') return;
        sel.value = codes[0].code;
        currencyModal(null, (rec) => {
          const o = document.createElement('option');
          o.value = rec.code;
          o.textContent = rec.name_ar + ' (' + rec.code + ')';
          sel.insertBefore(o, sel.querySelector('option[value="__new"]'));
          sel.value = rec.code;
        });
      });
      el.querySelector('#acc-save').onclick = async () => {
        try {
          await Store.openCustomerAccount(customerId, el.querySelector('#acc-ccy').value);
          close();
          U.toast('تم فتح الحساب', 'ok');
          App.rerender();
        } catch (err) { U.toast(err.message, 'bad'); }
      };
    },
  });
}

/* كشف حساب العميل — صفحة داخل التطبيق (لا نوافذ منبثقة) تُطبع أو تُحفظ PDF.
   كشف واحد لكل عملة: العميل الذي له أكثر من حساب لا تُخلط عملاته في ورقة واحدة. */
Views.customerStatement = function (ctx) {
  const h = Store.customerHistory(ctx.params[0]);
  if (!h) {
    return '<div class="view-inner">' + V.pageHead('كشف حساب عميل', '') +
      V.empty('file', 'العميل غير موجود', 'قد يكون محذوفاً أو أن الرابط غير صحيح.', '<a class="btn btn-outline" href="#/customers">العملاء</a>') + '</div>';
  }
  const s = Store.settings();
  const c = h.customer;
  const local = Store.localCode();
  const q = ctx.query || {};
  const today = U.todayISO();
  const from = q.from || (h.first || today);
  const to = q.to || today;
  const validRange = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const periodFrom = validRange ? from : (h.first || today);
  const periodTo = validRange ? to : today;
  const bal = Store.customerAccounts(c.id, periodTo);
  const openingAccounts = Store.customerAccounts(c.id, U.addDays(periodFrom, -1));
  const led = Store.customerLedger(c.id, periodTo);

  /* العملات التي للعميل فيها حساب أو حركة أو فاتورة */
  const codes = [];
  const push = (code) => { if (code && codes.indexOf(code) < 0) codes.push(code); };
  bal.rows.forEach((b) => push(b.currency));
  led.balances.forEach((b) => push(b.currency));
  h.tx.forEach((x) => push(x.currency));
  (h.invoices || []).forEach((i) => (i.lines || []).forEach((l) => push(l.currency)));
  codes.sort((a, b) => (a === local ? -1 : b === local ? 1 : String(a).localeCompare(String(b))));

  const wanted = (ctx.query && ctx.query.ccy) || '';
  const ccy = codes.indexOf(wanted) >= 0 ? wanted : (codes.indexOf(local) >= 0 ? local : (codes[0] || local));
  const dec = Store.decimalsOf(ccy);
  const sym = Store.symbolOf(ccy);

  const accRow = bal.rows.find((b) => b.currency === ccy);
  const ledRow = led.balances.find((b) => b.currency === ccy);
  const balance = accRow ? accRow.balance : (ledRow ? ledRow.balance : 0);
  const openingRow = openingAccounts.rows.find((b) => b.currency === ccy);
  const openingBalance = openingRow ? openingRow.balance : 0;
  const balanceLyd = Store.lydEquivalent(balance, ccy, periodTo);

  /* الملخص يُبنى من حركات الحساب نفسها (بعملة التسوية) لا من عملة الحركة:
     حركة بعملة أجنبية سُوّيت على حساب الدينار تظهر بالدينار هنا كما في جدول الحركات فوقه،
     وحتى لا يجمع الملخص بعملة غير عملة الصفوف. */
  const ledRows = led.rows.filter((e) => e.currency === ccy && e.date >= periodFrom && e.date <= periodTo);
  let recv = 0, pay = 0, recvLyd = 0, payLyd = 0;
  let runningBalance = openingBalance;
  ledRows.slice().reverse().forEach((e) => {
    const d0 = Number(e.delta_minor) || 0;
    const lyd = ccy === local ? d0 : Store.lydEquivalent(Math.abs(d0), ccy, e.date);
    runningBalance += d0;
    e.balance_after_period = runningBalance;
    if (d0 >= 0) { recv += d0; recvLyd += lyd; } else { pay += -d0; payLyd += lyd; }
  });
  const net = recv - pay, netLyd = recvLyd - payLyd;
  const mvCount = ledRows.length;
  /* تدقيق: صافي الحركات يجب أن يساوي رصيد الحساب — لا كشف يخرج وهو لا يتوازن */
  const balFail = openingBalance + net !== balance;
  const invCcy = (h.invoices || []).filter((i) => i.business_date >= periodFrom && i.business_date <= periodTo && (i.lines || []).some((l) => l.currency === ccy));
  const invAmount = (i) => (i.lines || []).filter((l) => l.currency === ccy).reduce((a, l) => a + (Number(l.amount_minor) || 0), 0);

  const ccyOptions = codes.length
    ? codes.map((code) => '<option value="' + U.esc(code) + '"' + (code === ccy ? ' selected' : '') + '>' +
        U.esc(Store.nameOf(code)) + ' (' + U.esc(code) + ')</option>').join('')
    : '<option value="">لا حسابات</option>';
  const ccySel = '<select class="select" id="stmt-ccy" aria-label="عملة الكشف" style="max-width:230px;min-height:34px;padding:4px 10px">' + ccyOptions + '</select>';

  const exportLedgerRows = ledRows.slice().reverse().map((e) => [e.date, e.doc_label || '', e.doc_no || '', e.note || '', e.delta_minor < 0 ? -e.delta_minor : '', e.delta_minor > 0 ? e.delta_minor : '', e.balance_after_period]);
  const ledgerRows = ledRows.map((e) => {
    const d2 = e.decimals != null ? e.decimals : dec;
    const up = e.delta_minor >= 0;
    return '<tr><td>' + U.fmtShortDate(e.date) + '</td>' +
      '<td><span class="doc-prefix">' + U.esc(e.doc_label || '') + '</span> <span class="doc-num">' + U.esc(e.doc_no) + '</span></td>' +
      '<td>' + U.esc(e.note || '—') + '</td>' +
      '<td class="num">' + (up ? '' : U.fmtMoney(-e.delta_minor, d2)) + '</td>' +
      '<td class="num">' + (up ? U.fmtMoney(e.delta_minor, d2) : '') + '</td>' +
      '<td class="num"' + (e.balance_after_period < 0 ? ' style="color:#ab2f26"' : '') + '><b>' + U.fmtMoney(e.balance_after_period, d2) + '</b></td></tr>';
  }).join('');

  const invRows = invCcy.map((i) => {
    const st = Store.invoiceStatus(i, periodTo);
    return '<tr><td>' + U.fmtShortDate(i.business_date) + '</td>' +
      '<td><span class="doc-prefix">' + U.esc(i.doc_label || '') + '</span> <span class="doc-num">' + U.esc(i.doc_no) + '</span></td>' +
      '<td>' + U.esc(Store.INVOICE_SETTLE_AR[i.settlement || 'cash'] || 'نقداً') + '</td>' +
      '<td class="num">' + U.fmtMoney(invAmount(i), dec) + '</td>' +
      '<td class="num">' + U.fmtMoney(i.total_lyd_minor, Store.decimalsOf(Store.localCode())) + '</td>' +
      '<td class="num">' + U.fmtMoney(st.paid, Store.decimalsOf(Store.localCode())) + '</td>' +
      '<td class="num"' + (st.due > 0 ? ' style="color:#ab2f26"' : '') + '><b>' + U.fmtMoney(st.due, Store.decimalsOf(Store.localCode())) + '</b></td>' +
      '<td>' + U.esc(Store.INVOICE_STATE_AR[st.state] || '') + '</td></tr>';
  }).join('');

  const sheet = '<div class="sheet a4" id="doc-sheet">' +
    '<div class="sheet-head"><div class="sheet-logo">' + (s.print_show_logo && s.logo ? '<img src="' + U.esc(s.logo) + '" alt="شعار">' : '<span class="mono">' + U.esc((s.office_name || 'ن').trim().charAt(0)) + '</span>') + '</div>' +
      '<div class="sheet-office"><h1>' + U.esc(s.office_name || 'اسم المكتب') + '</h1>' +
        (s.office_address ? '<p>' + U.esc(s.office_address) + '</p>' : '') +
        ((s.office_phone || s.office_license) ? '<p>' + (s.office_phone ? 'هاتف: ' + U.esc(s.office_phone) : '') + (s.office_license ? ' · س.ت: ' + U.esc(s.office_license) : '') + '</p>' : '') +
      '</div></div>' +
    '<div class="sheet-doc"><div class="t">كشف حساب عميل</div><div class="d">' + U.fmtDate(U.todayISO()) + '</div></div>' +
    '<div class="sheet-meta">' +
      '<div class="m"><span>العميل</span><b>' + U.esc(c.name) + '</b></div>' +
      '<div class="m"><span>رقم الهوية / السجل</span><b>' + U.esc(c.id_number || '—') + '</b></div>' +
      '<div class="m"><span>الهاتف</span><b>' + U.esc(c.phone || '—') + '</b></div>' +
      '<div class="m"><span>العملة</span><b>' + U.esc(Store.nameOf(ccy)) + ' (' + U.esc(ccy) + ')</b></div>' +
      '<div class="m"><span>الفترة</span><b>' + U.fmtShortDate(periodFrom) + ' — ' + U.fmtShortDate(periodTo) + '</b></div>' +
    '</div>' +
    '<h3 class="sheet-sec">رصيد العميل بعملة ' + U.esc(Store.nameOf(ccy)) + '</h3>' +
    '<table class="items"><thead><tr><th style="width:38%">العملة</th><th class="num">الرصيد</th><th class="num">المكافئ (' + U.esc(Store.symbolOf(local)) + ')</th><th>الوصف</th></tr></thead><tbody>' +
      '<tr><td><span class="vault-ccy">' + U.esc(ccy) + '</span> ' + U.esc(Store.nameOf(ccy)) + '</td>' +
        '<td class="num"' + (balance < 0 ? ' style="color:#ab2f26"' : '') + '><b>' + U.fmtMoney(balance, dec) + ' ' + U.esc(sym) + '</b></td>' +
        '<td class="num">' + U.fmtMoney(balanceLyd, Store.decimalsOf(Store.localCode())) + '</td>' +
        '<td>' + (balance > 0 ? 'عند المكتب للعميل' : balance < 0 ? 'على العميل للمكتب' : 'مطابق') + '</td></tr>' +
    '</tbody></table>' +
    (ledgerRows
      ? '<h3 class="sheet-sec">حركات الحساب بعملة ' + U.esc(ccy) + ' (مدين / دائن) والرصيد بعد كل حركة</h3>' +
        '<table class="items"><thead><tr><th>التاريخ</th><th>المستند</th><th>البيان</th><th class="num">مدين (عليه)</th><th class="num">دائن (له)</th><th class="num">الرصيد بعدها</th></tr></thead><tbody>' + ledgerRows + '</tbody></table>'
      : '<p class="sheet-words">لا حركات على حساب ' + U.esc(Store.nameOf(ccy)) + ' حتى الآن.</p>') +
    (invRows
      ? '<h3 class="sheet-sec">الفواتير بعملة ' + U.esc(ccy) + '</h3>' +
        '<table class="items"><thead><tr><th>التاريخ</th><th>المستند</th><th>طريقة الدفع</th><th class="num">المبلغ (' + U.esc(ccy) + ')</th><th class="num">الإجمالي (' + U.esc(Store.symbolOf(local)) + ')</th><th class="num">المسدد</th><th class="num">المتبقي</th><th>الحالة</th></tr></thead><tbody>' + invRows + '</tbody></table>'
      : '') +
    '<h3 class="sheet-sec">ملخص الحركات بعملة ' + U.esc(ccy) + '</h3>' +
    '<table class="items"><thead><tr><th>البيان</th><th class="num">المبلغ بعملة ' + U.esc(ccy) + '</th><th class="num">المكافئ (' + U.esc(Store.symbolOf(local)) + ')</th></tr></thead><tbody>' +
      '<tr><td>الرصيد الافتتاحي</td><td class="num">' + U.fmtMoney(openingBalance, dec) + '</td><td class="num">' + U.fmtMoney(Store.lydEquivalent(openingBalance, ccy, periodFrom), Store.decimalsOf(local)) + '</td></tr>' +
      '<tr><td>إجمالي القبض (دفعه العميل للمكتب)</td><td class="num">' + U.fmtMoney(recv, dec) + '</td><td class="num">' + U.fmtMoney(recvLyd, Store.decimalsOf(local)) + '</td></tr>' +
      '<tr><td>إجمالي الصرف (استلمه العميل من المكتب)</td><td class="num">' + U.fmtMoney(pay, dec) + '</td><td class="num">' + U.fmtMoney(payLyd, Store.decimalsOf(local)) + '</td></tr>' +
      '<tr><td>إجمالي التداول (القبض + الصرف) — ليس رصيداً</td><td class="num">' + U.fmtMoney(recv + pay, dec) + '</td><td class="num">' + U.fmtMoney(recvLyd + payLyd, Store.decimalsOf(local)) + '</td></tr>' +
      '<tr class="total"><td>صافي الحركة (القبض − الصرف)</td><td class="num"' + (net < 0 ? ' style="color:#ab2f26;font-weight:700"' : ' style="font-weight:700"') + '>' + U.fmtMoney(net, dec) + '</td><td class="num"' + (netLyd < 0 ? ' style="color:#ab2f26;font-weight:700"' : ' style="font-weight:700"') + '>' + U.fmtMoney(netLyd, Store.decimalsOf(local)) + '</td></tr>' +
      '<tr class="total"><td>رصيد نهاية الفترة</td><td class="num"' + (balance < 0 ? ' style="color:#ab2f26;font-weight:700"' : ' style="font-weight:700"') + '>' + U.fmtMoney(balance, dec) + '</td><td class="num">' + U.fmtMoney(balanceLyd, Store.decimalsOf(local)) + '</td></tr>' +
      '<tr><td>عدد الفواتير</td><td class="num">' + invCcy.length + '</td><td class="num">—</td></tr>' +
    '</tbody></table>' +
    '<div class="sheet-check' + (balFail ? ' bad' : '') + '">' + (balFail
      ? '⚠ الرصيد الافتتاحي + صافي الحركات لا يطابق رصيد نهاية الفترة ' + U.fmtMoney(balance, dec) + ' (فرق ' + U.fmtMoney(openingBalance + net - balance, dec) + ') — لا يُطبع هذا الكشف.'
      : 'تدقيق: الرصيد الافتتاحي ' + U.fmtMoney(openingBalance, dec) + ' + صافي الحركة ' + U.fmtMoney(net, dec) + ' = رصيد نهاية الفترة ' + U.fmtMoney(balance, dec) + ' — مطابق.') + '</div>' +
    '<div class="sheet-sign"><div>توقيع العميل</div><div>أمين الخزنة</div><div>الختم</div></div>' +
    '<div class="sheet-foot"><span>كشف حساب — ' + U.esc(c.name) + ' · ' + U.esc(ccy) + ' · ' + U.esc(s.office_name || '') + '</span><span>طُبع ' + U.fmtDateTime(new Date().toISOString()) + '</span></div>' +
  '</div>';

  return '<div class="view-inner"' + (balFail ? ' data-recon-fail="1"' : '') + '>' +
    stmtBar({ backHref: '#/customer/' + c.id, backLabel: 'رجوع لملف العميل', badge: 'كشف حساب · ' + c.name + ' · ' + ccy, extra: ccySel }) +
    '<form class="toolbar no-print" id="customer-stmt-filter" style="margin:10px 0"><label class="small muted">من</label><input class="input" type="date" name="from" value="' + U.esc(periodFrom) + '" style="width:auto"><label class="small muted">إلى</label><input class="input" type="date" name="to" value="' + U.esc(periodTo) + '" style="width:auto"><button class="btn btn-outline btn-sm" type="submit">تحديث الكشف</button><button class="btn btn-outline btn-sm" type="button" id="btn-export-customer-stmt" data-rows="' + U.esc(JSON.stringify(exportLedgerRows)) + '">تصدير CSV</button></form>' +
    '<div class="sheet-scroll">' + sheet + '</div></div>';
};

Views.customerStatement.mount = function (ctx) {
  bindStmtBar();
  if (document.querySelector('[data-recon-fail="1"]')) {
    ['btn-print', 'btn-pdf'].forEach((bid) => {
      const b = document.getElementById(bid);
      if (b) { b.disabled = true; b.setAttribute('title', 'الكشف لا يتوازن مع رصيد الحساب — لا يمكن طباعته'); }
    });
  }
  const filter = document.getElementById('customer-stmt-filter');
  if (filter) filter.onsubmit = (e) => { e.preventDefault(); const from = filter.from.value, to = filter.to.value; if (!from || !to || from > to) { U.toast('تحقق من الفترة المحددة', 'bad'); return; } App.go('#/statement/' + ctx.params[0] + '?ccy=' + encodeURIComponent((document.getElementById('stmt-ccy') || {}).value || '') + '&from=' + from + '&to=' + to); };
  const exportBtn = document.getElementById('btn-export-customer-stmt');
  if (exportBtn) exportBtn.onclick = () => { let rows = []; try { rows = JSON.parse(exportBtn.dataset.rows || '[]'); } catch (_) { U.toast('تعذر تجهيز بيانات التصدير', 'bad'); return; } Export.csv('customer-statement-' + ctx.params[0] + '-' + U.todayISO() + '.csv', ['التاريخ','نوع المستند','رقم المستند','البيان','مدين','دائن','الرصيد بعد الحركة'], rows); };
  const sel = document.getElementById('stmt-ccy');
  if (sel) sel.onchange = () => { const f = document.getElementById('customer-stmt-filter'); App.go('#/statement/' + ctx.params[0] + '?ccy=' + encodeURIComponent(sel.value) + (f ? '&from=' + f.from.value + '&to=' + f.to.value : ''), { replace: true }); };
};
