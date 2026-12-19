/* views-reports.js — daily / weekly / monthly / yearly reports + per-customer summary */
window.Views = window.Views || {};

Views.reports = function (ctx) {
  const q = ctx.query || {};
  const kind = q.kind || 'month';
  const anchor = q.date || U.todayISO();
  const range = U.periodRange(kind, anchor);
  const vaultFilter = q.vault || '';
  const ccyFilter = q.ccy || '';
  const local = Store.localCode();
  const rep = Store.report({ from: range.from, to: range.to, vault_id: vaultFilter || undefined, currency: ccyFilter || undefined });
  const customers = Store.customerSummary(range.from, range.to).slice(0, 12);

  const vaultRows = rep.rows.map((r) => '<tr>' +
    '<td><b>' + U.esc(r.vault_name) + '</b></td>' +
    '<td><span class="vault-ccy">' + U.esc(r.currency) + '</span></td>' +
    '<td class="num">' + U.fmtMoney(r.opening, r.decimals) + '</td>' +
    '<td class="num pos">' + U.fmtMoney(r.receipts, r.decimals) + '</td>' +
    '<td class="num neg">' + U.fmtMoney(r.payments, r.decimals) + '</td>' +
    '<td class="num hide-sm">' + U.fmtMoney(r.transfers_in - r.transfers_out, r.decimals) + '</td>' +
    '<td class="num pos">' + U.fmtMoney(r.commission || 0, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num strong">' + U.fmtMoney(r.closing, r.decimals) + '</td>' +
    '<td class="num hide-sm">' + U.fmtMoney(r.closing_lyd, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num hide-sm neg">' + U.fmtMoney(Store.lydEquivalent(r.customers || 0, r.currency, range.to), Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num hide-sm strong">' + U.fmtMoney(Store.lydEquivalent(r.office || 0, r.currency, range.to), Store.decimalsOf(Store.localCode())) + '</td></tr>').join('');

  const ccyRows = rep.byCurrency.map((c) => '<tr>' +
    '<td><b>' + U.esc(Store.nameOf(c.currency)) + '</b> <span class="vault-ccy">' + U.esc(c.currency) + '</span></td>' +
    '<td class="num">' + U.fmtMoney(c.opening, c.decimals) + '</td>' +
    '<td class="num pos">' + U.fmtMoney(c.receipts, c.decimals) + '</td>' +
    '<td class="num neg">' + U.fmtMoney(c.payments, c.decimals) + '</td>' +
    '<td class="num strong">' + U.fmtMoney(c.closing, c.decimals) + '</td>' +
    '<td class="num">' + U.fmtMoney(c.receipts_lyd, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num">' + U.fmtMoney(c.payments_lyd, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num hide-sm">' + c.count + '</td></tr>').join('');

  const custRows = customers.map((c) => '<tr>' +
    '<td><b>' + U.esc(c.name) + '</b>' + (c.id_number ? '<div class="small muted mono">' + U.esc(c.id_number) + '</div>' : '') + '</td>' +
    '<td class="num hide-sm">' + c.count + '</td>' +
    '<td class="num pos">' + U.fmtMoney(c.receipts_lyd, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num neg">' + U.fmtMoney(c.payments_lyd, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num strong">' + U.fmtMoney(c.receipts_lyd - c.payments_lyd, Store.decimalsOf(Store.localCode())) + '</td></tr>').join('');

  const vaultOpts = '<option value="">كل الخزاين</option>' + Store.d.vaults.map((v) => '<option value="' + U.esc(v.id) + '"' + (vaultFilter === v.id ? ' selected' : '') + '>' + U.esc(v.name) + '</option>').join('');
  const ccyOpts = '<option value="">كل العملات</option>' + Store.d.currencies.map((c) => '<option value="' + U.esc(c.code) + '"' + (ccyFilter === c.code ? ' selected' : '') + '>' + U.esc(c.name_ar) + '</option>').join('');

  const integrityIssues = rep.rows.filter((r) => !r.reconcile_ok);
  const integrityNotice = integrityIssues.length
    ? '<div class="notice bad" style="margin-bottom:12px"><b>تنبيه مطابقة الأرصدة:</b> يوجد ' + integrityIssues.length + ' خزنة لا يتطابق رصيد الإغلاق المحسوب في التقرير مع رصيد الخزنة المستخرج من سجل الحركات حتى نهاية الفترة. راجع الخزائن: ' + integrityIssues.map((r) => U.esc(r.vault_name) + ' (' + U.esc(r.currency) + ': فرق ' + U.fmtMoney(r.reconcile_diff, r.decimals) + ')').join('، ') + '.</div>'
    : '';
  const tab = q.tab || 'balances';
  const tabs = '<div class="tabs">' +
    '<a class="' + (tab !== 'profit' && tab !== 'receivables' ? 'on' : '') + '" href="#/reports?kind=' + kind + '&date=' + anchor + '">الأرصدة والحركة</a>' +
    '<a class="' + (tab === 'profit' ? 'on' : '') + '" href="#/reports?kind=' + kind + '&date=' + anchor + '&tab=profit">الأرباح</a>' +
    '<a class="' + (tab === 'receivables' ? 'on' : '') + '" href="#/reports?kind=' + kind + '&date=' + anchor + '&tab=receivables">المستحقات</a>' +
    '<a class="' + (tab === 'offices' ? 'on' : '') + '" href="#/reports?kind=' + kind + '&date=' + anchor + '&tab=offices">المكاتب</a>' +
    '<a class="' + (tab === 'trial' ? 'on' : '') + '" href="#/reports?kind=' + kind + '&date=' + anchor + '&tab=trial">ميزان المراجعة</a>' +
    '<a class="' + (tab === 'vaults' ? 'on' : '') + '" href="#/reports?kind=' + kind + '&date=' + anchor + '&tab=vaults">كشوف الخزائن</a>' +
    '</div>';
  const head = V.pageHead('التقارير', range.label + ' · ' + U.fmtShortDate(range.from) + ' — ' + U.fmtShortDate(range.to),
      '<button class="btn btn-outline btn-sm" id="btn-csv-balances">' + U.ico('download', 'sm') + 'تصدير CSV</button>' +
      '<button class="btn btn-outline btn-sm" id="btn-print-report">' + U.ico('print', 'sm') + 'طباعة التقرير</button>');
  if (tab === 'receivables') {
    return '<div class="view-inner">' + head + tabs + ReceivablesView(range) + '</div>';
  }
  if (tab === 'trial') {
    return '<div class="view-inner">' + head + tabs + TrialBalanceView(range) + '</div>';
  }
  if (tab === 'vaults') {
    return '<div class="view-inner">' + head + tabs + AllVaultsView(range) + '</div>';
  }
  if (tab === 'offices') {
    return '<div class="view-inner">' + head + tabs + OfficesView(range) + '</div>';
  }
  if (tab === 'profit') {
    return '<div class="view-inner">' + head + tabs +
      '<div class="toolbar"><form class="flex" id="rep-filter2" style="gap:8px;flex-wrap:wrap">' +
        '<input class="input" type="date" name="date" aria-label="التاريخ" value="' + U.esc(anchor) + '" style="width:auto">' +
        '<select class="select" name="vault" aria-label="الخزنة" style="width:auto">' + vaultOpts + '</select>' +
        '<select class="select" name="ccy" aria-label="العملة" style="width:auto">' + ccyOpts + '</select>' +
        '<button class="btn btn-outline btn-sm" type="submit">تحديث</button></form>' +
        '<span class="spacer"></span><span class="muted small">الربح = فرق سعر الشراء/البيع عن سعر السوق + العمولة المسجّلة</span></div>' +
      ProfitView(range, { vault_id: vaultFilter, currency: ccyFilter }) + '</div>';
  }
  const cc = Store.cashCountFor(range.to, '') || null;
  const closed = Store.d.cashCounts.filter((c) => c.date >= range.from && c.date <= range.to);
  const diffLyd = closed.reduce((a, c) => a + Store.lydEquivalent(c.diff_minor, c.currency, c.date), 0);
  return '<div class="view-inner">' + head + tabs + integrityNotice +
    (closed.length
      ? '<div class="notice ' + (diffLyd === 0 ? 'ok' : diffLyd > 0 ? 'warn' : 'bad') + '" style="margin-bottom:12px">' + U.ico('alert', 'sm') +
        '<div><b>إغلاق الصندوق:</b> ' + closed.length + ' خزنة مُغلقة في الفترة · صافي الفرق ' + U.fmtMoney(diffLyd, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' ' +
        (diffLyd === 0 ? '(مطابق)' : diffLyd > 0 ? '(زيادة)' : '(عجز)') + ' — <a href="#/cash?date=' + range.to + '">فتح شاشة الإغلاق</a></div></div>'
      : '') +
    '<div class="toolbar">' +
      '<div class="chips" id="period-chips">' +
        [['day', 'يومي'], ['week', 'أسبوعي'], ['month', 'شهري'], ['year', 'سنوي']].map((k) =>
          '<button class="chip ' + (kind === k[0] ? 'on' : '') + '" data-kind="' + U.esc(k[0]) + '">' + k[1] + '</button>').join('') +
      '</div>' +
      '<form class="flex" id="rep-filter" style="gap:8px;flex-wrap:wrap">' +
        '<input class="input" type="date" name="date" aria-label="التاريخ" value="' + U.esc(anchor) + '" style="width:auto">' +
        '<select class="select" name="vault" aria-label="الخزنة" style="width:auto">' + vaultOpts + '</select>' +
        '<select class="select" name="ccy" aria-label="العملة" style="width:auto">' + ccyOpts + '</select>' +
        '<button class="btn btn-outline btn-sm" type="submit">تحديث</button>' +
      '</form>' +
      '<span class="spacer"></span>' +
      '<span class="muted small">' + rep.totals.count + ' حركة في الفترة</span>' +
    '</div>' +

    '<div class="card strip" style="margin-bottom:16px"><div class="strip-head"><h2>ملخص الفترة</h2><span class="muted">بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</span></div>' +
      '<div class="kpi-strip">' +
        '<div class="kpi"><span class="kpi-label">إجمالي القبض</span><span class="kpi-value green">' + U.fmtMoney(rep.totals.receipts_lyd, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">العملة التي دفعها العميل للمكتب</span></div>' +
        '<div class="kpi"><span class="kpi-label">إجمالي الصرف</span><span class="kpi-value red">' + U.fmtMoney(rep.totals.payments_lyd, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">العملة التي استلمها العميل من المكتب</span></div>' +
        '<div class="kpi"><span class="kpi-label">الصافي</span><span class="kpi-value gold">' + U.fmtMoney(rep.totals.receipts_lyd - rep.totals.payments_lyd, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">قبض ناقص صرف</span></div>' +
        '<div class="kpi"><span class="kpi-label">إجمالي العمولات</span><span class="kpi-value gold">' + U.fmtMoney(rep.totals.commission || 0, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">' + rep.totals.count + ' حركة في الفترة</span></div>' +
      '</div></div>' +

    '<div class="section-head"><h2>الأرصدة حسب الخزنة</h2><span class="muted">افتتاحي · قبض · صرف · إغلاق</span></div>' +
    '<div class="card" style="margin-bottom:18px"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)">' +
      (function () {
        const om = Store.officeMoney(range.to);
        return '<div class="card-foot" style="gap:18px;flex-wrap:wrap;border-bottom:1px solid var(--line)">' +
          '<span class="small">نقد الخزاين: <b class="mono">' + U.fmtMoney(om.cash, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b></span>' +
          '<span class="small">منه مال العملاء: <b class="mono" style="color:var(--red)">' + U.fmtMoney(om.customers, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b></span>' +
          '<span class="small">مال المكتب: <b class="mono" style="color:var(--gold-700)">' + U.fmtMoney(om.office, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b></span></div>';
      })() +
      (rep.rows.length ? '<table class="tbl"><thead><tr><th>الخزنة</th><th>العملة</th><th class="num">رصيد افتتاحي</th><th class="num">إجمالي القبض</th><th class="num">إجمالي الصرف</th><th class="num hide-sm">صافي التحويلات</th><th class="num">العمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">رصيد الإغلاق</th><th class="num hide-sm">الإغلاق بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</th><th class="num hide-sm">منه مال العملاء</th><th class="num hide-sm">مال المكتب</th></tr></thead><tbody>' + vaultRows + '</tbody></table>'
        : V.empty('chart', 'لا بيانات في هذه الفترة', 'جرّب فترة أخرى أو أزل الفلاتر.')) +
    '</div></div>' +

    '<div class="grid-2">' +
      '<section class="card"><div class="card-head"><h2>الإجماليات حسب العملة</h2></div>' +
        '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>العملة</th><th class="num">افتتاحي</th><th class="num">قبض</th><th class="num">صرف</th><th class="num">إغلاق</th><th class="num">قبض (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">صرف (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num hide-sm">حركات</th></tr></thead><tbody>' + (ccyRows || '<tr><td colspan="8" class="muted">لا بيانات</td></tr>') + '</tbody></table></div></section>' +
      '<section class="card"><div class="card-head"><h2>ملخص العملاء</h2><span class="spacer"></span><a class="small" href="#/customers">كل العملاء</a></div>' +
        '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>العميل</th><th class="num hide-sm">حركات</th><th class="num">قبض (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">صرف (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">الصافي</th></tr></thead><tbody>' + (custRows || '<tr><td colspan="5" class="muted">لا بيانات</td></tr>') + '</tbody></table></div></section>' +
    '</div>' +
  '</div>';
};

/* تقرير المستحقات: من عليه كم، وأي فاتورة آجلة لم تُسدد */
function ReceivablesView(range) {
  const rec = Store.receivables(range.to);
  const totalLyd = rec.reduce((a, r) => a + Store.lydEquivalent(r.owed_minor, r.currency, range.to), 0);
  const openInvoices = Store.d.invoices.filter((i) => i.settlement === 'credit' && i.business_date <= range.to && Store.isOperational(i))
    .map((i) => ({ inv: i, st: Store.invoiceStatus(i, range.to) })).filter((x) => x.st.due > 0)
    .sort((a, b) => (a.inv.business_date < b.inv.business_date ? 1 : -1));
  const custRows = rec.map((r) => '<tr>' +
    '<td>' + (r.customer_id ? '<a href="#/customer/' + r.customer_id + '"><b>' + U.esc(r.customer_name) + '</b></a>' : '<b>' + U.esc(r.customer_name) + '</b>') + '</td>' +
    '<td><span class="vault-ccy">' + U.esc(r.currency) + '</span></td>' +
    '<td class="num neg strong">' + U.fmtMoney(r.owed_minor, r.decimals) + '</td>' +
    '<td class="num">' + U.fmtMoney(Store.lydEquivalent(r.owed_minor, r.currency, range.to), Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="hide-sm muted nowrap">' + (r.last ? U.fmtShortDate(r.last) : '—') + '</td>' +
    '<td class="nowrap" style="width:1%">' + (r.customer_id ? '<a class="btn btn-ghost btn-sm" href="#/statement/' + r.customer_id + '" data-tip="كشف حساب" aria-label="كشف حساب">' + U.ico('print', 'sm') + '</a>' : '') + '</td></tr>').join('');
  const invRows = openInvoices.map((x) => '<tr class="is-click" data-doc="invoice/' + x.inv.id + '">' +
    '<td class="nowrap"><a class="row-link-a" href="#/doc/invoice/' + x.inv.id + '">' + V.docNo(x.inv.doc_label, x.inv.doc_no) + '</a></td>' +
    '<td class="nowrap hide-sm">' + U.fmtShortDate(x.inv.business_date) + '</td>' +
    '<td>' + (x.inv.customer_id ? '<a href="#/customer/' + x.inv.customer_id + '">' + U.esc(x.inv.customer_name || 'عميل نقدي') + '</a>' : U.esc(x.inv.customer_name || 'عميل نقدي')) + '</td>' +
    '<td class="num">' + U.fmtMoney(x.st.total, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num hide-sm">' + U.fmtMoney(x.st.paid, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num neg strong">' + U.fmtMoney(x.st.due, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td><span class="badge ' + (x.st.state === 'partial' || x.st.state === 'collecting' ? 'amber' : 'red') + ' dot">' + (Store.INVOICE_STATE_AR[x.st.state] || '') + '</span></td></tr>').join('');

  return '<div class="card strip" style="margin-bottom:16px"><div class="strip-head"><h2>المستحقات على العملاء</h2><span class="muted">حتى ' + U.fmtShortDate(range.to) + '</span></div>' +
      '<div class="kpi-strip">' +
        '<div class="kpi"><span class="kpi-label">إجمالي المستحق</span><span class="kpi-value red">' + U.fmtMoney(totalLyd, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">مقوّم بسعر نهاية الفترة</span></div>' +
        '<div class="kpi"><span class="kpi-label">عملاء عليهم مبالغ</span><span class="kpi-value">' + rec.length + '</span><span class="kpi-meta">' + rec.length + ' رصيد مدين</span></div>' +
        '<div class="kpi"><span class="kpi-label">فواتير آجلة غير مسددة</span><span class="kpi-value">' + openInvoices.length + '</span><span class="kpi-meta">' + U.fmtMoney(openInvoices.reduce((a, x) => a + x.st.due, 0), Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' إجمالي متبقي الفواتير</span></div>' +
      '</div></div>' +
    '<div class="section-head"><h2>المستحق حسب العميل</h2><span class="muted">رصيد سالب = مبلغ على العميل</span></div>' +
    '<div class="card" style="margin-bottom:16px"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)">' +
      (rec.length ? '<table class="tbl"><thead><tr><th>العميل</th><th>العملة</th><th class="num">المبلغ عليه</th><th class="num">بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</th><th class="hide-sm">آخر حركة</th><th><span class="sr-only">كشف حساب</span></th></tr></thead><tbody>' + custRows + '</tbody></table>'
        : V.empty('check', 'لا مستحقات', 'لا يوجد عميل عليه مبلغ عند نهاية هذه الفترة.')) +
    '</div></div>' +
    '<div class="section-head"><h2>الفواتير الآجلة المفتوحة</h2><span class="muted">' + openInvoices.length + ' فاتورة</span></div>' +
    '<div class="card"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)">' +
      (openInvoices.length ? '<table class="tbl"><thead><tr><th>المستند</th><th class="hide-sm">التاريخ</th><th>العميل</th><th class="num">الإجمالي</th><th class="num hide-sm">المسدد</th><th class="num">المتبقي</th><th>الحالة</th></tr></thead><tbody>' + invRows + '</tbody></table>'
        : V.empty('file', 'لا فواتير آجلة مفتوحة', 'كل الفواتير الآجلة مسددة، أو لا توجد فواتير آجلة بعد.')) +
    '</div></div>';
}

/* تقرير مجمّع عبر المكاتب — القراءة الوحيدة التي تعبر حدود المكتب */
function OfficesView(range) {
  const rows = Store.officeSummary(range.from, range.to);
  const active = Store.activeOfficeId();
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const body = rows.map((r) => '<tr' + (r.office.id === active ? ' style="background:var(--gold-50)"' : '') + '>' +
    '<td><b>' + U.esc(r.office.name) + '</b>' + (r.office.id === active ? ' <span class="badge green dot">الحالي</span>' : '') +
      '<div class="small muted">' + r.vaults + ' خزنة · ' + r.customers + ' عميل</div></td>' +
    '<td class="num">' + U.fmtMoney(r.cash, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num hide-sm">' + U.fmtMoney(r.banks, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num neg">' + U.fmtMoney(r.held, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num strong gold">' + U.fmtMoney(r.office_money, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num ' + (r.owed > 0 ? 'neg' : 'muted') + '">' + (r.owed > 0 ? U.fmtMoney(r.owed, Store.decimalsOf(Store.localCode())) : '—') + '</td>' +
    '<td class="num pos hide-sm">' + U.fmtMoney(r.receipts, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num neg hide-sm">' + U.fmtMoney(r.payments, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num hide-sm">' + r.docs + '</td></tr>').join('');
  const bal = Store.officeAccountBalances(active);
  const accLine = bal.length
    ? bal.map((b) => (b.net > 0 ? 'لنا عند المكاتب ' : 'علينا للمكاتب ') + U.fmtMoney(Math.abs(b.net), b.decimals) + ' ' + U.esc(b.currency)).join(' · ')
    : 'لا حساب جارٍ بين المكاتب';
  return '<div class="toolbar" style="margin-bottom:12px"><div class="flex" style="gap:8px">' +
      '<a class="btn btn-green btn-sm" href="#/offices/transfer/new">' + U.ico('plus', 'sm') + 'حوالة بين المكاتب</a>' +
      '<a class="btn btn-outline btn-sm" href="#/offices/transfers">سجل الحوالات</a>' +
      '<a class="btn btn-outline btn-sm" href="#/offices/statement">كشف مطابقة بين مكتبين</a>' +
      '<span class="small muted" style="align-self:center">' + U.esc(accLine) + '</span></div></div>' +
    '<div class="notice info" style="margin-bottom:12px">' + U.ico('info', 'sm') +
      '<div>هذا التقرير الوحيد الذي يقرأ كل المكاتب. بقية الشاشات والتقارير تعرض بيانات المكتب المختار فقط. كل الأرقام بعملة ' + U.esc(Store.nameOf(Store.localCode())) + ' مقوّمة بسعر ' + U.fmtShortDate(range.to) + '.</div></div>' +
    '<div class="card strip" style="margin-bottom:14px"><div class="strip-head"><h2>الإجمالي عبر المكاتب</h2><span class="muted">' + rows.length + ' مكتب</span></div>' +
      '<div class="kpi-strip">' +
        '<div class="kpi"><span class="kpi-label">نقد الخزاين</span><span class="kpi-value">' + U.fmtMoney(sum('cash'), Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">كل الخزاين</span></div>' +
        '<div class="kpi"><span class="kpi-label">منه مال العملاء</span><span class="kpi-value red">' + U.fmtMoney(sum('held'), Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">أمانات عند المكاتب</span></div>' +
        '<div class="kpi"><span class="kpi-label">مال المكتب</span><span class="kpi-value gold">' + U.fmtMoney(sum('office_money'), Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">النقد ناقص أمانات العملاء</span></div>' +
        '<div class="kpi"><span class="kpi-label">مستحق على العملاء</span><span class="kpi-value ' + (sum('owed') > 0 ? 'red' : 'muted') + '">' + U.fmtMoney(sum('owed'), Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">بيع آجل وأرصدة مدينة</span></div>' +
      '</div></div>' +
    '<div class="card"><div class="card-head"><h2>مكتب بمكتب</h2><span class="spacer"></span><span class="small muted">' + U.fmtShortDate(range.from) + ' — ' + U.fmtShortDate(range.to) + '</span></div>' +
      '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl"><thead><tr>' +
      '<th>المكتب</th><th class="num">نقد الخزاين</th><th class="num hide-sm">أرصدة المصارف</th><th class="num">منه مال العملاء</th><th class="num">مال المكتب</th>' +
      '<th class="num">مستحق على العملاء</th><th class="num hide-sm">قبض الفترة</th><th class="num hide-sm">صرف الفترة</th><th class="num hide-sm">مستندات</th></tr></thead><tbody>' +
      body + '</tbody></table></div></div>';
}

Views.reports.mount = function (ctx) {
  const q = ctx.query || {};
  const kind = q.kind || 'month';
  const anchor = q.date || U.todayISO();
  document.querySelectorAll('[data-doc]').forEach((row) => row.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const parts = row.dataset.doc.split('/');
    App.go('#/doc/' + parts[0] + '/' + parts[1]);
  }));
  document.querySelectorAll('#period-chips [data-kind]').forEach((b) => {
    b.addEventListener('click', () => App.go('#/reports?kind=' + b.dataset.kind + '&date=' + anchor));
  });
  const f = document.getElementById('rep-filter');
  if (f) f.addEventListener('submit', (e) => {
    e.preventDefault();
    App.go('#/reports?kind=' + kind + '&date=' + f.date.value + '&vault=' + encodeURIComponent(f.vault.value) + '&ccy=' + encodeURIComponent(f.ccy.value));
  });
  const f2 = document.getElementById('rep-filter2');
  if (f2) f2.addEventListener('submit', (e) => {
    e.preventDefault();
    App.go('#/reports?kind=' + kind + '&date=' + f2.date.value + '&tab=profit&vault=' + encodeURIComponent(f2.vault.value) + '&ccy=' + encodeURIComponent(f2.ccy.value));
  });
  const csvBtn = document.getElementById('btn-csv-balances');
  if (csvBtn) csvBtn.addEventListener('click', () => {
    if (q.tab === 'receivables') {
      const range = U.periodRange(kind, anchor);
      const rec = Store.receivables(range.to);
      Export.csv('receivables-' + range.to + '.csv',
        ['العميل', 'العملة', 'المبلغ عليه', 'بعملة ' + Store.nameOf(Store.localCode()), 'آخر حركة'],
        rec.map((r) => [r.customer_name, r.currency, Export.numCell(r.owed_minor, r.decimals), Export.numCell(Store.lydEquivalent(r.owed_minor, r.currency, range.to), 2), r.last]));
      U.toast('تم تصدير المستحقات كملف CSV', 'ok');
      return;
    }
    const range = U.periodRange(kind, anchor);
    const rep = Store.report({ from: range.from, to: range.to });
    Export.csv('report-' + range.from + '_' + range.to + '.csv',
      ['الخزنة', 'العملة', 'رصيد افتتاحي', 'إجمالي القبض', 'إجمالي الصرف', 'صافي التحويلات', 'العمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'رصيد الإغلاق', 'الإغلاق بعملة ' + Store.nameOf(Store.localCode())],
      rep.rows.map((r) => [r.vault_name, r.currency,
        Export.numCell(r.opening, r.decimals), Export.numCell(r.receipts, r.decimals), Export.numCell(r.payments, r.decimals),
        Export.numCell(r.transfers_in - r.transfers_out, r.decimals), Export.numCell(r.commission || 0, 2),
        Export.numCell(r.closing, r.decimals), Export.numCell(r.closing_lyd, 2)]));
    U.toast('تم تصدير التقرير كملف CSV يفتح في Excel', 'ok');
  });
  const p = document.getElementById('btn-print-report');
  if (p) p.addEventListener('click', () => { U.toast('اختر «حفظ كـ PDF» أو الطابعة في نافذة الطباعة', 'ok', 4000); setTimeout(() => window.print(), 300); });
};

/* ===== ميزان المراجعة: من له مال عند المكتب ومن عليه مال، لكل عملة ===== */
function TrialBalanceView(range) {
  const custs = Store.d.customers.filter((c) => !c.deleted);
  const byCcy = {};
  custs.forEach((c) => {
    Store.customerAccounts(c.id, range.to).rows.forEach((r) => {
      if (!r.balance) return;
      const b = byCcy[r.currency] || (byCcy[r.currency] = { credit: [], debit: [] });
      (r.balance > 0 ? b.credit : b.debit).push({ id: c.id, name: c.name, balance: r.balance, decimals: r.decimals });
    });
  });
  const local = Store.localCode();
  const codes = Object.keys(byCcy).sort((a, b) => (a === local ? -1 : b === local ? 1 : a.localeCompare(b)));
  const sum = (arr) => arr.reduce((a, x) => a + x.balance, 0);
  let creditLyd = 0, debitLyd = 0, peopleCredit = 0, peopleDebit = 0;
  codes.forEach((code) => {
    const b = byCcy[code];
    creditLyd += Store.lydEquivalent(sum(b.credit), code, range.to);
    debitLyd += Store.lydEquivalent(-sum(b.debit), code, range.to);
    peopleCredit += b.credit.length;
    peopleDebit += b.debit.length;
  });
  const localSym = U.esc(Store.symbolOf(local));

  const sideTable = (list, cls, label) => {
    if (!list.length) return '<div class="card-body tight"><span class="muted">' + label + ' — لا أحد</span></div>';
    return '<div class="table-wrap" style="border:0;border-radius:0">' +
      '<table class="tbl compact"><thead><tr><th>العميل</th><th class="num">المبلغ</th></tr></thead><tbody>' +
      list.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance)).map((x) =>
        '<tr><td>' + (x.id ? '<a href="#/customer/' + x.id + '">' + U.esc(x.name) + '</a>' : U.esc(x.name)) + '</td>' +
        '<td class="num ' + cls + ' strong">' + U.fmtMoney(Math.abs(x.balance), x.decimals) + '</td></tr>').join('') +
      '<tr class="row-total"><td><b>الإجمالي</b></td><td class="num strong ' + cls + '">' + U.fmtMoney(Math.abs(sum(list)), list[0].decimals) + '</td></tr>' +
      '</tbody></table></div>';
  };

  const cards = codes.map((code) => {
    const b = byCcy[code];
    const net = sum(b.credit) + sum(b.debit);
    return '<div class="card" style="margin-bottom:16px">' +
      '<div class="card-head"><h2>' + U.esc(Store.nameOf(code)) + ' <span class="vault-ccy">' + U.esc(code) + '</span></h2>' +
        '<span class="spacer"></span><span class="small muted">الصافي: <b class="' + (net >= 0 ? 'pos' : 'neg') + '">' +
        U.fmtMoney(net, Store.decimalsOf(code)) + ' ' + U.esc(Store.symbolOf(code)) + '</b></span></div>' +
      '<div class="grid-2" style="gap:0">' +
        '<div><div class="card-head" style="border:0"><h2 class="small">لهم مال عند المكتب (دائن)</h2><span class="spacer"></span>' +
          '<span class="badge green">' + b.credit.length + '</span></div>' + sideTable(b.credit, 'pos', 'لهم مال عند المكتب') + '</div>' +
        '<div style="border-inline-start:1px solid var(--line)"><div class="card-head" style="border:0"><h2 class="small">عليهم مال للمكتب (مدين)</h2><span class="spacer"></span>' +
          '<span class="badge red">' + b.debit.length + '</span></div>' + sideTable(b.debit, 'neg', 'عليهم مال للمكتب') + '</div>' +
      '</div></div>';
  }).join('');

  return '<div class="card strip" style="margin-bottom:16px"><div class="strip-head"><h2>ميزان المراجعة</h2>' +
      '<span class="muted">حتى ' + U.fmtShortDate(range.to) + '</span></div><div class="kpi-strip">' +
      '<div class="kpi"><span class="kpi-label">لهم مال عند المكتب</span><span class="kpi-value green">' + U.fmtMoney(creditLyd, Store.decimalsOf(Store.localCode())) + ' <i>' + localSym + '</i></span><span class="kpi-meta">' + peopleCredit + ' رصيد دائن</span></div>' +
      '<div class="kpi"><span class="kpi-label">عليهم مال للمكتب</span><span class="kpi-value red">' + U.fmtMoney(debitLyd, Store.decimalsOf(Store.localCode())) + ' <i>' + localSym + '</i></span><span class="kpi-meta">' + peopleDebit + ' رصيد مدين</span></div>' +
      '<div class="kpi"><span class="kpi-label">الصافي</span><span class="kpi-value ' + (creditLyd - debitLyd >= 0 ? 'gold' : 'red') + '">' + U.fmtMoney(creditLyd - debitLyd, Store.decimalsOf(Store.localCode())) + ' <i>' + localSym + '</i></span><span class="kpi-meta">مقوّم بسعر نهاية الفترة</span></div>' +
    '</div></div>' +
    (codes.length ? cards : V.empty('check', 'لا أرصدة عملاء', 'كل حسابات العملاء صفر عند نهاية هذه الفترة.'));
}

/* ===== كشوف الخزائن: كل خزنة على حدة، ومجموع كل خزائن العملة ===== */
function AllVaultsView(range) {
  const vaults = Store.d.vaults.filter((v) => !v.deleted);
  const stats = vaults.map((v) => Store.vaultStats(v.id, range.from, range.to)).filter(Boolean);
  const byCcy = {};
  stats.forEach((s) => { (byCcy[s.currency] = byCcy[s.currency] || []).push(s); });
  const local = Store.localCode();
  const codes = Object.keys(byCcy).sort((a, b) => (a === local ? -1 : b === local ? 1 : a.localeCompare(b)));

  const integrityIssues = stats.filter((s) => !s.reconcile.ok);
  const integrityNotice = integrityIssues.length
    ? '<div class="notice bad" style="margin-bottom:12px"><b>تنبيه مطابقة الخزائن:</b> ' + integrityIssues.length + ' خزنة بها فرق بين رصيد الحركة ورصيد السجل حتى نهاية الفترة: ' + integrityIssues.map((s) => U.esc(s.vault.name) + ' (' + U.fmtMoney(s.reconcile.diff, Store.decimalsOf(s.currency)) + ' ' + U.esc(s.currency) + ')').join('، ') + '.</div>'
    : '';
  const blocks = codes.map((code) => {
    const list = byCcy[code];
    const tot = list.reduce((a, s) => ({
      opening: a.opening + s.opening, in: a.in + s.receipts + s.transfers_in + s.lyd_leg_in,
      out: a.out + s.payments + s.transfers_out + s.lyd_leg_out, closing: a.closing + s.closing,
    }), { opening: 0, in: 0, out: 0, closing: 0 });
    const rows = list.map((s) => '<tr>' +
      '<td><a href="#/vault/' + s.vault.id + '"><b>' + U.esc(s.vault.name) + '</b></a></td>' +
      '<td class="num">' + U.fmtMoney(s.opening, Store.decimalsOf(code)) + '</td>' +
      '<td class="num pos">' + U.fmtMoney(s.receipts + s.transfers_in + s.lyd_leg_in, Store.decimalsOf(code)) + '</td>' +
      '<td class="num neg">' + U.fmtMoney(s.payments + s.transfers_out + s.lyd_leg_out, Store.decimalsOf(code)) + '</td>' +
      '<td class="num strong"' + (s.closing < 0 ? ' style="color:var(--red)"' : '') + '>' + U.fmtMoney(s.closing, Store.decimalsOf(code)) + '</td>' +
      '<td class="num hide-sm muted">' + s.count + '</td></tr>').join('');
    const dec = Store.decimalsOf(code);
    return '<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>' + U.esc(Store.nameOf(code)) +
      ' <span class="vault-ccy">' + U.esc(code) + '</span></h2><span class="spacer"></span>' +
      '<span class="small muted">' + list.length + ' خزنة · إجمالي الحركة ' + U.fmtMoney(tot.in + tot.out, dec) + '</span></div>' +
      '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl"><thead><tr>' +
      '<th>الخزنة</th><th class="num">أول الفترة</th><th class="num">داخل</th><th class="num">خارج</th><th class="num">آخر الفترة</th><th class="num hide-sm">حركات</th>' +
      '</tr></thead><tbody>' + rows +
      '<tr class="row-total"><td><b>إجمالي ' + U.esc(code) + '</b></td>' +
      '<td class="num strong">' + U.fmtMoney(tot.opening, dec) + '</td>' +
      '<td class="num strong pos">' + U.fmtMoney(tot.in, dec) + '</td>' +
      '<td class="num strong neg">' + U.fmtMoney(tot.out, dec) + '</td>' +
      '<td class="num strong">' + U.fmtMoney(tot.closing, dec) + '</td><td></td></tr>' +
      '</tbody></table></div></div>';
  }).join('');

  const mainVault = vaults.find((v) => v.currency === local) || vaults[0];
  const moves = mainVault ? Store.movementsForVault(mainVault.id, range.from, range.to) : [];
  const moveRows = moves.map((m) => '<tr class="is-click" data-doc="' + (m.kind === 'invoice' ? 'invoice' : m.type || m.kind) + '/' + m.id + '">' +
    '<td class="nowrap">' + U.fmtShortDate(m.date) + '</td>' +
    '<td><a class="row-link-a" href="#/doc/' + (m.kind === 'invoice' ? 'invoice' : (m.type || m.kind)) + '/' + m.id + '">' + V.docNo(m.doc_label, m.doc_no) + '</a></td>' +
    '<td class="hide-sm">' + U.esc(m.customer || '—') + '</td>' +
    '<td class="num pos">' + (m.sign > 0 ? U.fmtMoney(m.amount_minor, Store.decimalsOf(m.currency)) : '—') + '</td>' +
    '<td class="num neg">' + (m.sign < 0 ? U.fmtMoney(m.amount_minor, Store.decimalsOf(m.currency)) : '—') + '</td>' +
    '<td class="num hide-sm muted">' + U.esc(Store.nameOf(m.currency)) + '</td></tr>').join('');

  return integrityNotice + (codes.length ? blocks : V.empty('safe', 'لا خزاين', 'أضف خزنة أولاً.')) +
    (mainVault ? '<div class="section-head"><h2>حركة الخزنة الرئيسية — ' + U.esc(mainVault.name) + '</h2>' +
      '<span class="muted">' + moves.length + ' حركة في الفترة · الرصيد الآن ' +
      U.fmtMoney(Store.vaultBalance(mainVault.id), Store.decimalsOf(mainVault.currency)) + '</span></div>' +
      '<div class="card"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)">' +
      (moves.length ? '<table class="tbl"><thead><tr><th>التاريخ</th><th>المستند</th><th class="hide-sm">العميل</th><th class="num">داخل</th><th class="num">خارج</th><th class="num hide-sm">العملة</th></tr></thead><tbody>' + moveRows + '</tbody></table>'
        : V.empty('file', 'لا حركة في الفترة', 'الخزنة الرئيسية لم تتحرك في هذه الفترة.')) +
      '</div></div>' : '');
}
