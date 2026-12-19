/* views-core.js — shared view helpers + dashboard */
window.V = (function () {
  const D = () => Store.d;

  function money(minor, code, opts) {
    const o = opts || {};
    const dec = Store.decimalsOf(code);
    const s = U.fmtMoney(minor, dec);
    if (o.bare) return s;
    return s + ' ' + (o.symbol === false ? '' : Store.symbolOf(code));
  }
  function num(minor, code) { return U.fmtMoney(minor, Store.decimalsOf(code)); }
  function badge(type) {
    if (type === 'receipt') return '<span class="badge green"><span class="dot"></span>قبض</span>';
    if (type === 'payment') return '<span class="badge red"><span class="dot"></span>صرف</span>';
    if (type === 'transfer_in') return '<span class="badge blue"><span class="dot"></span>تحويل وارد</span>';
    if (type === 'transfer_out') return '<span class="badge blue"><span class="dot"></span>تحويل صادر</span>';
    if (type === 'invoice') return '<span class="badge blue"><span class="dot"></span>فاتورة</span>';
    if (type === 'accxfer') return '<span class="badge blue"><span class="dot"></span>حوالة بين حسابين</span>';
    if (type === 'exchange') return '<span class="badge gold"><span class="dot"></span>تبديل عملة</span>';
    if (type === 'transfer') return '<span class="badge blue"><span class="dot"></span>تحويل بين خزنتين</span>';
    if (type === 'btransfer') return '<span class="badge blue"><span class="dot"></span>نقل مصرفي</span>';
    if (type === 'swap') return '<span class="badge gold"><span class="dot"></span>تبديل عملة</span>';
    if (type === 'opening') return '<span class="badge gold"><span class="dot"></span>رصيد افتتاحي</span>';
    if (type === 'leg_in' || type === 'leg_out') return '<span class="badge gray"><span class="dot"></span>مقابل محلي</span>';
    if (type === 'officetransfer_in') return '<span class="badge blue"><span class="dot"></span>حوالة مكتب واردة</span>';
    if (type === 'officetransfer_out') return '<span class="badge blue"><span class="dot"></span>حوالة مكتب صادرة</span>';
    return '<span class="badge gray">' + U.esc(type) + '</span>';
  }
  function docNo(label, no) {
    return '<span class="doc-prefix">' + U.esc(label || '') + '</span> <span class="doc-num">' + U.esc(no || '') + '</span>';
  }
  function pageHead(title, sub, actions) {
    return '<div class="page-head"><div><h1>' + title + '</h1>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + '</div>' +
      (actions ? '<div class="page-actions">' + actions + '</div>' : '') + '</div>';
  }
  function empty(icon, title, sub, action) {
    return '<div class="empty">' + U.ico(icon, 'lg') + '<b>' + U.esc(title) + '</b><span>' + U.esc(sub || '') + '</span>' + (action || '') + '</div>';
  }
  function lastMovement(vaultId) {
    const mv = Store.movementsForVault(vaultId, null, null);
    return mv.length ? mv[mv.length - 1] : null;
  }
  function vaultCard(v) {
    const bal = Store.vaultBalance(v.id);
    const dec = Store.decimalsOf(v.currency);
    const isLocal = v.currency === Store.localCode();
    const lyd = Store.lydEquivalent(bal, v.currency, U.todayISO());
    const last = lastMovement(v.id);
    return '<div class="vault-card c-' + U.esc(v.currency) + (isLocal ? ' is-local' : '') + '" data-go="#/vault/' + v.id + '">' +
      '<div class="vault-top"><span class="vault-ccy">' + U.esc(v.currency) + '</span>' +
        '<span class="vault-name"><a class="row-link-a" href="#/vault/' + v.id + '">' + U.esc(v.name) + '</a></span></div>' +
      '<div class="vault-balance"' + (bal < 0 ? ' style="color:var(--red)"' : '') + '>' + U.fmtMoney(bal, dec) + '<i>' + U.esc(Store.symbolOf(v.currency)) + '</i></div>' +
      (bal < 0 ? '<div class="small" style="color:var(--red);font-weight:600">رصيد سالب — المكتب مدين للمالك بـ ' + U.fmtMoney(-bal, dec) + ' ' + U.esc(v.currency) + '</div>' : '') +
      '<div class="vault-meta"><span>' + (isLocal ? 'العملة المحلية' : '≈ ' + U.fmtMoney(lyd, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '') + '</span>' +
        '<span>' + (last ? 'آخر حركة ' + U.relTime(last.created_at) : 'لا حركات') + '</span></div>' +
      '<div class="vault-foot">' +
        '<button class="btn btn-sm btn-outline" data-go="#/tx/new?type=receipt&vault=' + v.id + '" data-stop="1">' + U.ico('plus', 'sm') + 'قبض</button>' +
        '<button class="btn btn-sm btn-outline" data-go="#/tx/new?type=payment&vault=' + v.id + '" data-stop="1">' + U.ico('plus', 'sm') + 'صرف</button>' +
        '<button class="btn btn-sm btn-ghost" data-go="#/vault/' + v.id + '" data-stop="1">كشف الحساب' + U.ico('chev', 'sm') + '</button>' +
      '</div></div>';
  }

  /* شريط اختيار موحّد لكل شاشات التسوية (قبض، صرف، فاتورة، نافذة التسوية) */
  function seg(id, items, current) {
    return '<div class="seg" id="' + U.esc(id) + '">' + items.map((it) =>
      '<button type="button" class="' + (it.value === current ? 'on ' + (it.tone || '') : '') + '" data-value="' + U.esc(it.value) + '" aria-pressed="' + (it.value === current ? 'true' : 'false') + '">' +
      (it.icon ? U.ico(it.icon, 'sm') : '') + it.label + '</button>').join('') + '</div>';
  }
  function segSet(el, value, tone) {
    if (!el) return;
    Array.from(el.querySelectorAll('button[data-value]')).forEach((b) => {
      b.className = b.dataset.value === value ? 'on ' + (tone || '') : '';
      b.setAttribute('aria-pressed', b.dataset.value === value ? 'true' : 'false');
    });
  }

  /* حسابات الاستلام بالعملة المحلية: الخزاين والمصارف بالدينار فقط، وقائمة جاهزة للاختيار */
  function moneyAccounts(code) {
    const local = code || Store.localCode();
    const vaults = Store.d.vaults.filter((v) => v.currency === local).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const banks = Store.d.banks.filter((b) => b.currency === local);
    return {
      currency: local, vaults, banks,
      vaultOpts: vaults.map((v) => '<option value="' + U.esc(v.id) + '">' + U.esc(v.name) + '</option>').join(''),
      bankOpts: banks.length
        ? banks.map((b) => '<option value="' + U.esc(b.id) + '">' + U.esc(b.display_name) + (b.bank_name ? ' / ' + U.esc(b.bank_name) : '') + '</option>').join('')
        : '<option value="">لا يوجد حساب مصرفي بال' + U.esc(Store.nameOf(local)) + '</option>',
    };
  }

  /* بطاقة رقم مالي واحدة الشكل في كل الشاشات (الخزاين، المصارف، الأرصدة) */
  function moneyCard(label, value, meta, tone) {
    const t = tone || '';
    const style = t === 'gold' ? ';border-color:var(--gold-line);background:var(--gold-50)'
      : t === 'red' ? ';border-color:var(--red-100);background:var(--red-50)' : '';
    return '<div class="card" style="padding:14px 16px' + style + '">' +
      '<span class="kpi-label">' + label + '</span>' +
      '<div class="kpi-value ' + t + '">' + value + '</div>' +
      (meta ? '<span class="kpi-meta">' + meta + '</span>' : '') + '</div>';
  }

  return { money, num, badge, docNo, pageHead, empty, vaultCard, lastMovement, seg, segSet, moneyAccounts, moneyCard };
})();

window.Views = window.Views || {};

/* ---------------- dashboard ---------------- */
Views.dashboard = function () {
  const s = Store.settings();
  const today = U.todayISO();
  const t = Store.dayTotals(today);
  const vaults = Store.d.vaults.slice().sort((a, b) => (a.currency === Store.localCode() ? -1 : b.currency === Store.localCode() ? 1 : a.name.localeCompare(b.name, 'ar')));
  const local = Store.localCode();
  const totalLocal = vaults.filter((v) => v.currency === local).reduce((a, v) => a + Store.vaultBalance(v.id), 0);
  const totalAllLyd = vaults.reduce((a, v) => a + Store.lydEquivalent(Store.vaultBalance(v.id), v.currency, today), 0);
  const mainCodes = Store.d.currencies.filter((c) => c.code !== local && c.active).sort((a, b) => (a.sort || 99) - (b.sort || 99)).slice(0, 6);
  const recent = Store.d.tx.slice().sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 7);
  const days = Store.lastNDays(7, today);
  const maxDay = Math.max.apply(null, days.map((x) => Math.max(x.receipts, x.payments)).concat([1]));
  const settings = Store.settings();
  const lastBackup = settings.last_snapshot_at || settings.last_backup_at || null;

  const kpi = (label, value, meta, cls) =>
    '<div class="kpi"><span class="kpi-label">' + label + '</span>' +
    '<span class="kpi-value ' + (cls || '') + '">' + value + '</span>' +
    '<span class="kpi-meta">' + (meta || '') + '</span></div>';

  const rateChips = mainCodes.map((c) => {
    const r = Store.rateFor(c.code, today);
    return '<a class="rate-chip" href="#/rates/' + c.code + '" title="أسعار ' + U.esc(c.name_ar) + '">' +
      '<b><em>' + U.esc(c.code) + '</em>' + U.esc(c.name_ar) + '</b>' +
      '<span class="rr"><span class="b"><small>شراء</small>' + U.fmtRate(r.buy) + '</span>' +
      '<span class="s"><small>بيع</small>' + U.fmtRate(r.sell) + '</span></span></a>';
  }).join('');

  const vaultCards = vaults.length
    ? vaults.map(V.vaultCard).join('')
    : V.empty('safe', 'لا توجد خزاين بعد', 'أضف أول خزنة لتبدأ تسجيل الحركات.', '<a class="btn btn-green" href="#/vaults">إضافة خزنة</a>');

  const recentRows = recent.length ? recent.map((x) => {
    const v = Store.vault(x.vault_id);
    return '<tr class="row-link" data-go="#/doc/' + (x.type === 'receipt' ? 'receipt' : 'payment') + '/' + x.id + '">' +
      '<td class="nowrap"><a class="row-link-a" href="#/doc/' + (x.type === 'receipt' ? 'receipt' : 'payment') + '/' + x.id + '">' + V.docNo(x.doc_label, x.doc_no) + '</a></td>' +
      '<td>' + V.badge(x.type) + '</td>' +
      '<td>' + U.esc(x.customer_name || 'عميل نقدي') + '</td>' +
      '<td class="hide-sm"><span class="vault-ccy">' + U.esc(x.currency) + '</span></td>' +
      '<td class="num">' + V.num(x.amount_minor, x.currency) + '</td>' +
      '<td class="num strong">' + V.num(x.lyd_minor, local) + '</td>' +
      '<td class="hide-sm muted small nowrap">' + U.fmtShortDate(x.business_date) + '</td></tr>';
  }).join('') : '';

  const recentList = recent.map((x) => {
    const isR = x.type === 'receipt';
    return '<a class="act-row" href="#/doc/' + (isR ? 'receipt' : 'payment') + '/' + x.id + '">' +
      '<span class="act-ic ' + (isR ? 'green' : 'red') + '">' + U.ico('receipt', 'sm') + '</span>' +
      '<span class="act-main"><b>' + U.esc(x.customer_name || 'عميل نقدي') + '</b>' +
        '<span>' + V.docNo(x.doc_label, x.doc_no) + ' · ' + U.fmtShortDate(x.business_date) + '</span></span>' +
      '<span class="act-amt ' + (isR ? 'green' : 'red') + '">' + (isR ? '+' : '−') + V.num(x.amount_minor, x.currency) + '</span></a>';
  }).join('');

  const bars = days.map((d) => {
    const h1 = Math.round((d.receipts / maxDay) * 86), h2 = Math.round((d.payments / maxDay) * 86);
    return '<div class="bar-col"><div class="bar-pair">' +
      '<div class="bar g" style="height:' + Math.max(h1, 2) + 'px" title="قبض ' + U.fmtMoney(d.receipts, Store.decimalsOf(Store.localCode())) + '"></div>' +
      '<div class="bar r" style="height:' + Math.max(h2, 2) + 'px" title="صرف ' + U.fmtMoney(d.payments, Store.decimalsOf(Store.localCode())) + '"></div>' +
      '</div><span>' + U.dayLabel(d.date).replace('ال', '') + '</span></div>';
  }).join('');

  const low = Store.lowBalances();
  const lowBanner = low.length ? '<div class="notice bad" style="margin-bottom:14px">' + U.ico('alert', 'sm') +
    '<div><b>تنبيه رصيد منخفض:</b> ' + low.map((l) => U.esc(l.vault.name) + ' (' + U.fmtMoney(l.balance, Store.decimalsOf(l.vault.currency)) + ' ' + U.esc(l.vault.currency) + '، الحد الأدنى ' + U.fmtMoney(l.min, Store.decimalsOf(l.vault.currency)) + ')').join(' · ') +
    ' — <a href="#/vaults">إدارة الحدود</a></div></div>' : '';
  const om = Store.officeMoney(today);
  const moneyStrip = '<div class="grid-4" style="margin-bottom:14px">' +
    '<div class="card" style="padding:14px 16px"><span class="kpi-label">نقد الخزاين اليوم</span><div class="kpi-value">' + U.fmtMoney(om.cash, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></div><span class="kpi-meta">كل ما في الخزاين</span></div>' +
    '<div class="card" style="padding:14px 16px"><span class="kpi-label">منه مال العملاء</span><div class="kpi-value red">' + U.fmtMoney(om.customers, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></div><span class="kpi-meta">أرصدة محفوظة لهم عند المكتب</span></div>' +
    '<div class="card" style="padding:14px 16px"><span class="kpi-label">مال المكتب فعلياً</span><div class="kpi-value gold">' + U.fmtMoney(om.office, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></div><span class="kpi-meta">الفرق بين الاثنين</span></div>' +
    '<div class="card" style="padding:14px 16px' + (om.owed > 0 ? ';border-color:var(--red-100);background:var(--red-50)' : '') + '"><span class="kpi-label">مستحق على العملاء</span><div class="kpi-value ' + (om.owed > 0 ? 'red' : 'muted') + '">' + U.fmtMoney(om.owed, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></div><span class="kpi-meta"><a href="#/reports?tab=receivables">فواتير آجلة وأرصدة مدينة</a></span></div>' +
    '</div>';
  /* أول تشغيل: خطوات البدء تظهر فقط ما دام النظام فارغاً (لا عملاء ولا حركات) */
  const isEmpty = !Store.d.customers.length && !Store.d.tx.length && !Store.d.invoices.length;
  const stepRow = (n, title, sub, done, action) =>
    '<div class="kv" style="align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)">' +
      '<span><b>' + n + '.</b> ' + U.esc(title) + '<div class="small muted">' + U.esc(sub) + '</div></span>' +
      (done ? '<b class="badge green dot">تم</b>' : action) + '</div>';
  const onboarding = isEmpty
    ? '<section class="card" style="margin-bottom:14px;border-color:var(--gold-line)"><div class="card-head"><h2>بدء الاستخدام — أول خطوات</h2>' +
        '<span class="spacer"></span><span class="small muted">تختفي هذه البطاقة بعد أول عميل وأول حركة</span></div><div class="card-body" style="padding-top:4px">' +
        stepRow('١', 'بيانات المكتب والعملة الأساسية', U.esc(s.office_name || '') + ' · ' + U.esc(Store.nameOf(local)), true, '') +
        stepRow('٢', 'الخزنة الأولى', vaults.length ? vaults[0].name : 'لا خزنة بعد', vaults.length > 0, '<a class="btn btn-outline btn-sm" href="#/vaults">إضافة خزنة</a>') +
        stepRow('٣', 'راجع أسعار العملات', 'الأسعار محمّلة كبداية — حدّثها من الشبكة أو عدّلها يدوياً', false, '<a class="btn btn-outline btn-sm" href="#/rates">الأسعار</a>') +
        stepRow('٤', 'أضف أول عميل', 'اسم ورقم هوية وهاتف — الحساب يُفتح بعملة واحدة أو أكثر', false, '<a class="btn btn-outline btn-sm" href="#/customers">العملاء</a>') +
        stepRow('٥', 'سجّل أول عملية', 'إيصال قبض أو صرف، أو فاتورة بيع عملة', false, '<a class="btn btn-green btn-sm" href="#/tx/new?type=receipt">إيصال قبض</a>') +
        '</div></section>'
    : '';

  const actions =
    '<a class="btn btn-green" href="#/tx/new?type=receipt">' + U.ico('plus', 'sm') + 'إيصال قبض</a>' +
    '<a class="btn btn-outline" href="#/tx/new?type=payment">' + U.ico('plus', 'sm') + 'إيصال صرف</a>' +
    '<a class="btn btn-outline hide-sm" href="#/transfer/new">' + U.ico('swap', 'sm') + 'تحويل بين الخزاين</a>';

  return '<div class="view-inner">' +
    V.pageHead('الرئيسية', U.fmtDate(today, { weekday: true }) + ' · مرحباً، ' + U.esc(s.office_name || ''), actions) + lowBanner + onboarding + moneyStrip +

    /* today strip */
    '<section class="card strip">' +
      '<div class="strip-head"><h2>حركة اليوم</h2><span class="muted">' + U.fmtShortDate(today) + '</span>' +
        '<span class="spacer"></span><a class="small" href="#/reports">تقرير اليوم ' + U.ico('chev', 'sm') + '</a></div>' +
      '<div class="kpi-strip">' +
        kpi('إجمالي القبض', U.fmtMoney(t.receipts, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i>', '<b>' + t.rCount + '</b> إيصال قبض', 'green') +
        kpi('إجمالي الصرف', U.fmtMoney(t.payments, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i>', '<b>' + t.pCount + '</b> إيصال صرف', 'red') +
        kpi('الصافي اليوم', U.fmtMoney(t.net, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i>', t.net >= 0 ? 'فائض في الحركة' : 'عجز في الحركة', 'gold') +
        kpi('إجمالي أرصدة الخزاين', U.fmtMoney(totalAllLyd, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i>', 'مقوّمة بسعر اليوم', '') +
      '</div>' +
      '<div class="rates-strip">' + rateChips + '</div>' +
    '</section>' +

    /* vaults */
    '<div class="section-head"><h2>الخزاين</h2><span class="muted">' + vaults.length + ' خزنة · ' + U.fmtMoney(totalLocal, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' نقداً محلياً</span>' +
      '<span class="spacer"></span><a class="small" href="#/vaults">إدارة الخزاين ' + U.ico('chev', 'sm') + '</a></div>' +
    '<div class="vault-grid">' + vaultCards + '</div>' +

    /* bottom */
    '<div class="grid-2 mt-3">' +
      '<section class="card"><div class="card-head"><h2>آخر العمليات</h2><span class="spacer"></span><a class="small" href="#/docs">كل المستندات ' + U.ico('chev', 'sm') + '</a></div>' +
        (recentRows
          ? '<div class="table-wrap hide-table" style="border:0;border-radius:0"><table class="tbl compact"><thead><tr><th>رقم المستند</th><th>النوع</th><th>العميل</th><th class="hide-sm">العملة</th><th class="num">المبلغ</th><th class="num">بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</th><th class="hide-sm">التاريخ</th></tr></thead><tbody>' + recentRows + '</tbody></table></div>' +
            '<div class="only-sm card-body tight"><div class="act-list">' + recentList + '</div></div>'
          : V.empty('receipt', 'لا توجد عمليات بعد', 'سجّل أول إيصال قبض أو صرف من الأزرار أعلى الصفحة.')) +
      '</section>' +

      '<div style="display:flex;flex-direction:column;gap:16px">' +
        '<section class="card"><div class="card-head"><h2>حركة آخر ٧ أيام</h2><span class="spacer"></span>' +
          '<div class="legend"><span><i style="background:var(--green)"></i>قبض</span><span><i style="background:var(--red)"></i>صرف</span></div></div>' +
          '<div class="card-body"><div class="bars">' + bars + '</div></div></section>' +

        '<section class="card"><div class="card-head"><h2>حالة النظام</h2></div><div class="card-body" style="padding-top:6px">' +
          '<div class="kv"><span>تخزين البيانات</span><b>محلي على هذا الجهاز</b></div>' +
          '<div class="kv"><span>آخر تحديث للأسعار</span><b>' + (settings.rates_updated_at ? U.relTime(settings.rates_updated_at) : 'لم يتم') + '</b></div>' +
          '<div class="kv"><span>آخر نسخة احتياطية</span><b>' + (lastBackup ? U.relTime(lastBackup) : 'لا توجد') + '</b></div>' +
          '<div class="kv"><span>المزامنة</span><b><span class="badge gray">غير مفعّلة (خادم غير مربوط)</span></b></div>' +
          '<div class="mt-2"><a class="btn btn-outline btn-block btn-sm" href="#/backup">' + U.ico('db', 'sm') + 'النسخ الاحتياطي والاستعادة</a></div>' +
        '</div></section>' +
      '</div>' +
    '</div>' +
  '</div>';
};
