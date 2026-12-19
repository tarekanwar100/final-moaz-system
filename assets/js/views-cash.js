/* views-cash.js — end-of-day cash count, profit report, file exports */
window.Views = window.Views || {};

/* ---------- exports ---------- */
window.Export = (function () {
  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function cell(v) {
    let s = v == null ? '' : String(v);
    /* Prevent spreadsheet formula execution for untrusted text cells; numeric values remain numeric. */
    if (typeof v === 'string' && /^[\s]*[=+@]/.test(s)) s = "\'" + s;
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /* CSV with a UTF-8 BOM so Excel shows Arabic correctly. Numbers are written
     as plain digits with a dot decimal separator (no thousands separators). */
  function csv(name, header, rows) {
    const lines = [header.map(cell).join(',')];
    rows.forEach((r) => lines.push(r.map(cell).join(',')));
    download(name, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  }
  function numCell(minor, decimals) {
    const d = decimals == null ? 2 : decimals;
    return (Number(minor) || 0) / Math.pow(10, d);
  }
  return { download, csv, numCell };
})();

/* ---------- end of day cash count ---------- */
Views.cash = function (ctx) {
  const q = ctx.query || {};
  const date = q.date || U.todayISO();
  const local = Store.localCode();
  const rows = Store.cashCountsForDate(date);
  const closed = rows.filter((r) => r.record).length;
  const totalDiffLyd = rows.reduce((a, r) => a + (r.diff ? Store.lydEquivalent(r.diff, r.currency, date) : 0), 0);
  const totalExpectedLyd = rows.reduce((a, r) => a + Store.lydEquivalent(r.expected, r.currency, date), 0);

  const body = rows.map((r) => {
    const dec = Store.decimalsOf(r.currency);
    const diff = r.diff;
    const cls = diff == null ? '' : diff === 0 ? 'badge green' : diff > 0 ? 'badge gold' : 'badge red';
    const label = diff == null ? 'لم يُغلق' : diff === 0 ? 'مطابق' : diff > 0 ? 'زيادة' : 'عجز';
    /* الرصيد السالب ليس فرق جرد: هو مال دفعه المكتب من جيبه. يُعرض بلون ووصف مختلفين */
    const negative = r.expected < 0;
    return '<tr data-vault="' + U.esc(r.vault.id) + '">' +
      '<td><b>' + U.esc(r.vault.name) + '</b><div class="small muted">' + U.esc(Store.nameOf(r.currency)) + '</div>' +
        (negative ? '<div class="small" style="color:var(--red);font-weight:600">رصيد سالب — المكتب مدين للمالك بـ ' + U.fmtMoney(-r.expected, dec) + '</div>' : '') + '</td>' +
      '<td class="num"' + (negative ? ' style="color:var(--red);font-weight:700"' : '') + '>' + U.fmtMoney(r.expected, dec) + '</td>' +
      '<td class="num" style="width:170px">' + (r.record
        ? '<b>' + U.fmtMoney(r.counted, dec) + '</b>'
        : '<input class="input mono cash-input" inputmode="decimal" placeholder="أدخل المبلغ المعدود" data-vault="' + U.esc(r.vault.id) + '" data-dec="' + U.esc(dec) + '">') + '</td>' +
      '<td class="num">' + (diff == null ? '—' : (diff > 0 ? '+' : '') + U.fmtMoney(diff, dec)) + '</td>' +
      '<td>' + (negative
        ? '<span class="badge red">رصيد سالب</span><div class="small muted">' + (diff == null ? 'لم يُغلق' : diff === 0 ? 'العدّ مطابق للرصيد السالب' : diff > 0 ? 'زيادة على الرصيد' : 'عجز على الرصيد السالب') + '</div>'
        : '<span class="' + U.esc(cls) + '">' + label + '</span>') + '</td>' +
      '<td class="hide-sm small muted">' + (r.record ? U.esc(r.record.signed_by || '—') : '') + '</td>' +
      '<td class="nowrap">' + (r.record
        ? '<button class="btn btn-ghost btn-sm" data-reopen="' + U.esc(r.record.id) + '">إعادة فتح</button>'
        : '') + '</td></tr>';
  }).join('');

  const history = Store.d.cashCounts.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 8).map((c) => {
    const v = Store.vault(c.vault_id);
    const dec = Store.decimalsOf(c.currency);
    return '<tr><td class="nowrap">' + U.fmtShortDate(c.date) + '</td><td>' + U.esc(v ? v.name : '—') + '</td>' +
      '<td class="num">' + U.fmtMoney(c.expected_minor, dec) + '</td><td class="num">' + U.fmtMoney(c.counted_minor, dec) + '</td>' +
      '<td class="num ' + (c.diff_minor === 0 ? 'pos' : 'neg') + '">' + (c.diff_minor > 0 ? '+' : '') + U.fmtMoney(c.diff_minor, dec) + '</td>' +
      '<td class="small muted">' + U.esc(c.note || '') + '</td></tr>';
  }).join('');

  return '<div class="view-inner">' +
    V.pageHead('الإغلاق اليومي ومطابقة النقد', 'عدّ النقد فعلياً في كل خزنة ومقارنته برصيد النظام',
      '<input class="input" type="date" id="cash-date" aria-label="تاريخ الإغلاق" value="' + U.esc(date) + '" style="width:auto">' +
      '<button class="btn btn-green" id="btn-close-day">' + U.ico('check', 'sm') + 'إغلاق اليوم</button>') +

    (rows.some((r) => r.expected < 0)
      ? '<div class="notice warn" style="margin-bottom:14px;font-size:13.5px">' + U.ico('info', 'sm') +
        '<div><b>فيه ' + rows.filter((r) => r.expected < 0).length + ' خزنة رصيدها سالب.</b> ده مش فرق جرد — معناه إن المكتب دفع من جيب صاحب المكتب أكثر من نقد الخزنة، والخزنة مدينة له بالفرق. العدّ بيقارن بالرصيد السالب، والفرق الحقيقي هو الفرق بين المعدود والرصيد.</div></div>'
      : '') +
    (Math.abs(totalDiffLyd) > 0
      ? '<div class="notice ' + (totalDiffLyd > 0 ? 'warn' : 'bad') + '" style="margin-bottom:14px;font-size:13.5px">' + U.ico('alert', 'sm') +
        '<div><b>فرق في الصندوق بمقدار ' + U.fmtMoney(Math.abs(totalDiffLyd), Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' ' + (totalDiffLyd > 0 ? '(زيادة)' : '(عجز)') + '.</b> راجع الخزاين المعلّمة أدناه.</div></div>'
      : '<div class="notice ok" style="margin-bottom:14px">' + U.ico('check', 'sm') +
        '<div>' + (closed === rows.length && rows.length ? 'كل الخزاين مطابقة لرصيد النظام.' : 'أدخل المبلغ المعدود في كل خزنة ثم اضغط «إغلاق اليوم».') + '</div></div>') +

    '<div class="grid-3" style="margin-bottom:14px">' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">الرصيد المتوقع بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</span><div class="kpi-value">' + U.fmtMoney(totalExpectedLyd, Store.decimalsOf(Store.localCode())) + '</div><span class="kpi-meta">' + rows.length + ' خزنة</span></div>' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">الخزاين المُغلقة</span><div class="kpi-value">' + closed + ' / ' + rows.length + '</div><span class="kpi-meta">' + U.fmtShortDate(date) + '</span></div>' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">صافي الفرق</span><div class="kpi-value ' + (totalDiffLyd === 0 ? '' : totalDiffLyd > 0 ? 'gold' : 'red') + '">' + U.fmtMoney(totalDiffLyd, Store.decimalsOf(Store.localCode())) + '</div><span class="kpi-meta">' + (totalDiffLyd === 0 ? 'مطابق' : totalDiffLyd > 0 ? 'زيادة في الصندوق' : 'عجز في الصندوق') + '</span></div>' +
    '</div>' +

    '<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>مطابقة الخزاين — ' + U.fmtDate(date) + '</h2></div>' +
      '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl"><thead><tr><th>الخزنة</th><th class="num">رصيد النظام</th><th class="num">المعدود فعلياً</th><th class="num">الفرق</th><th>الحالة</th><th class="hide-sm">اعتماد</th><th><span class="sr-only">إعادة فتح</span></th></tr></thead><tbody>' +
      (rows.length ? body : '<tr><td colspan="7" class="muted">لا خزاين</td></tr>') + '</tbody></table></div>' +
      '<div class="card-foot flex" style="gap:9px;flex-wrap:wrap"><input class="input" id="cash-signed" placeholder="اسم أمين الخزنة المعتمد" style="max-width:260px">' +
      '<input class="input" id="cash-note" placeholder="ملاحظة على الإغلاق (اختياري)" style="max-width:320px">' +
      '<span class="spacer"></span><button class="btn btn-green" id="btn-close-day2">' + U.ico('check', 'sm') + 'اعتماد الإغلاق</button></div>' +
    '</div>' +

    '<div class="card"><div class="card-head"><h2>سجل الإغلاقات</h2><span class="spacer"></span><span class="small muted">آخر 8 عمليات</span></div>' +
      '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>التاريخ</th><th>الخزنة</th><th class="num">رصيد النظام</th><th class="num">المعدود</th><th class="num">الفرق</th><th>ملاحظة</th></tr></thead><tbody>' +
      (history || '<tr><td colspan="6" class="muted">لا إغلاقات بعد</td></tr>') + '</tbody></table></div></div>' +
  '</div>';
};

Views.cash.mount = function (ctx) {
  const dateInput = document.getElementById('cash-date');
  if (dateInput) dateInput.addEventListener('change', () => App.go('#/cash?date=' + dateInput.value));

  const save = async () => {
    const inputs = Array.from(document.querySelectorAll('.cash-input'));
    const signed = (document.getElementById('cash-signed') || {}).value || '';
    const note = (document.getElementById('cash-note') || {}).value || '';
    const date = (document.getElementById('cash-date') || {}).value || U.todayISO();
    const items = inputs.filter((inp) => inp.value.trim()).map((inp) => ({
      date, vault_id: inp.dataset.vault,
      counted_minor: U.parseAmount(inp.value, Number(inp.dataset.dec)),
      signed_by: signed, note,
    }));
    if (!items.length) { U.toast('أدخل المبلغ المعدود في خزنة واحدة على الأقل', 'bad'); return; }
    const saved = await Store.saveCashCounts(items);
    U.toast('تم اعتماد إغلاق اليوم لكل الخزائن (' + saved.length + ' خزنة)', 'ok');
    App.rerender();
  };
  const b1 = document.getElementById('btn-close-day'); if (b1) b1.onclick = save;
  const b2 = document.getElementById('btn-close-day2'); if (b2) b2.onclick = save;
  document.querySelectorAll('[data-reopen]').forEach((b) => {
    b.onclick = async () => {
      await Store.reopenCashCount(b.dataset.reopen);
      U.toast('تم إعادة فتح الإغلاق', 'ok');
      App.rerender();
    };
  });
};

/* ---------- profit report ---------- */
window.ProfitView = function (range, filters) {
  const rep = Store.profitReport({ from: range.from, to: range.to, vault_id: (filters || {}).vault_id, currency: (filters || {}).currency });
  const ccyRows = rep.byCurrency.map((c) => '<tr><td><b>' + U.esc(Store.nameOf(c.currency)) + '</b> <span class="vault-ccy">' + U.esc(c.currency) + '</span></td>' +
    '<td class="num">' + c.count + '</td>' +
    '<td class="num">' + U.fmtMoney(c.spread, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num">' + U.fmtMoney(c.commission, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num strong">' + U.fmtMoney(c.profit, Store.decimalsOf(Store.localCode())) + '</td></tr>').join('');
  const dayRows = rep.byDay.slice(0, 15).map((d) => '<tr><td class="nowrap">' + U.fmtShortDate(d.date) + '</td><td class="num">' + d.count + '</td>' +
    '<td class="num">' + U.fmtMoney(d.spread, Store.decimalsOf(Store.localCode())) + '</td><td class="num">' + U.fmtMoney(d.commission, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num strong">' + U.fmtMoney(d.profit, Store.decimalsOf(Store.localCode())) + '</td></tr>').join('');
  const txRows = rep.rows.slice(0, 25).map((r) => '<tr><td class="nowrap muted">' + U.fmtShortDate(r.date) + '</td>' +
    '<td class="nowrap">' + V.docNo(r.doc_label, r.doc_no) + '</td>' +
    '<td class="hide-sm">' + U.esc(r.customer || 'عميل نقدي') + '</td>' +
    '<td class="num hide-sm">' + U.fmtRate(r.rate) + '</td>' +
    '<td class="num">' + U.fmtMoney(r.spread, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num">' + U.fmtMoney(r.commission, Store.decimalsOf(Store.localCode())) + '</td>' +
    '<td class="num strong">' + U.fmtMoney(r.profit, Store.decimalsOf(Store.localCode())) +
    (r.missing_manual_rate ? ' <span class="badge warn" title="لا يوجد سعر شراء وبيع يدوي محفوظان في تاريخ الحركة؛ فرق السعر غير محسوب">سعر تاريخي غير متاح</span>' : '') + '</td></tr>').join('');

  const localSym = U.esc(Store.symbolOf(Store.localCode()));
  return (rep.totals.missing_manual_rate_count
      ? '<div class="notice warn" style="margin-bottom:12px"><b>تنبيه:</b> ' + rep.totals.missing_manual_rate_count + ' حركة بعملة أجنبية لا يوجد لها سعر سوق محفوظ في تاريخها. لم نستخدم سعراً لاحقاً أو حالياً لتقدير ربح تاريخي؛ فرق السعر لهذه الحركات غير محسوب، والعمولة المسجلة فقط داخلة في الإجمالي.</div>'
      : '') +
    '<div class="grid-3" style="margin-bottom:14px">' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">إجمالي الربح</span><div class="kpi-value gold">' + U.fmtMoney(rep.totals.profit, Store.decimalsOf(Store.localCode())) + ' <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></div><span class="kpi-meta">' + rep.totals.count + ' حركة</span></div>' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">فرق سعر الشراء والبيع</span><div class="kpi-value">' + U.fmtMoney(rep.totals.spread, Store.decimalsOf(Store.localCode())) + '</div><span class="kpi-meta">محسوب من فرق سعري الشراء والبيع اليدويين</span></div>' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">العمولات</span><div class="kpi-value">' + U.fmtMoney(rep.totals.commission, Store.decimalsOf(Store.localCode())) + '</div><span class="kpi-meta">مسجّلة يدوياً على المستندات</span></div>' +
    '</div>' +

    '<div class="grid-2">' +
      '<section class="card"><div class="card-head"><h2>الربح حسب العملة</h2><span class="spacer"></span><button class="btn btn-outline btn-sm" id="btn-csv-profit-ccy">' + U.ico('download', 'sm') + 'CSV</button></div>' +
        '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>العملة</th><th class="num">حركات</th><th class="num">الفرق (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">العمولة</th><th class="num">الربح</th></tr></thead><tbody>' +
        (ccyRows || '<tr><td colspan="5" class="muted">لا بيانات</td></tr>') + '</tbody></table></div></section>' +
      '<section class="card"><div class="card-head"><h2>الربح اليومي</h2><span class="spacer"></span><button class="btn btn-outline btn-sm" id="btn-csv-profit-day">' + U.ico('download', 'sm') + 'CSV</button></div>' +
        '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>اليوم</th><th class="num">حركات</th><th class="num">الفرق</th><th class="num">العمولة</th><th class="num">الربح</th></tr></thead><tbody>' +
        (dayRows || '<tr><td colspan="5" class="muted">لا بيانات</td></tr>') + '</tbody></table></div></section>' +
    '</div>' +
    '<section class="card mt-2"><div class="card-head"><h2>تفصيل لكل حركة</h2><span class="spacer"></span><button class="btn btn-outline btn-sm" id="btn-csv-profit-tx">' + U.ico('download', 'sm') + 'CSV</button></div>' +
      '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>التاريخ</th><th>المستند</th><th class="hide-sm">العميل</th><th class="num hide-sm">السعر</th><th class="num">الفرق (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">العمولة</th><th class="num">الربح</th></tr></thead><tbody>' +
      (txRows || '<tr><td colspan="7" class="muted">لا بيانات</td></tr>') + '</tbody></table></div></section>' +
    '<script type="application/json" id="profit-data">' + JSON.stringify({ ccy: rep.byCurrency, day: rep.byDay, tx: rep.rows.map((r) => ({ date: r.date, doc: (r.doc_label || '') + ' ' + r.doc_no, customer: r.customer, rate: r.rate, spread: r.spread / 100, commission: r.commission / 100, profit: r.profit / 100 })) }).replace(/</g, '\\u003c') + '</script>';
};

Views.cash.afterProfit = function () {
  const el = document.getElementById('profit-data');
  if (!el) return;
  const data = JSON.parse(el.textContent);
  const bind = (id, header, rows) => {
    const b = document.getElementById(id);
    if (b) b.onclick = () => Export.csv('profit-' + id.replace('btn-csv-profit-', '') + '-' + U.todayISO() + '.csv', header, rows);
  };
  bind('btn-csv-profit-ccy', ['العملة', 'عدد الحركات', 'فرق السعر (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'العمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'الربح (' + U.esc(Store.symbolOf(Store.localCode())) + ')'],
    data.ccy.map((c) => [Store.nameOf(c.currency) + ' ' + c.currency, c.count, c.spread / 100, c.commission / 100, c.profit / 100]));
  bind('btn-csv-profit-day', ['اليوم', 'عدد الحركات', 'فرق السعر (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'العمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'الربح (' + U.esc(Store.symbolOf(Store.localCode())) + ')'],
    data.day.map((d) => [d.date, d.count, d.spread / 100, d.commission / 100, d.profit / 100]));
  bind('btn-csv-profit-tx', ['التاريخ', 'المستند', 'العميل', 'سعر الصرف', 'فرق السعر (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'العمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')', 'الربح (' + U.esc(Store.symbolOf(Store.localCode())) + ')'],
    data.tx.map((t) => [t.date, t.doc, t.customer || '', t.rate, t.spread, t.commission, t.profit]));
};
