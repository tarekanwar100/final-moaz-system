/* views-vaults.js — vaults list, vault statement */
window.Views = window.Views || {};

Views.vaults = function () {
  const local = Store.localCode();
  const vaults = Store.d.vaults.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const byCcy = {};
  vaults.forEach((v) => {
    if (!byCcy[v.currency]) byCcy[v.currency] = { code: v.currency, total: 0, lyd: 0, n: 0 };
    const bal = Store.vaultBalance(v.id);
    byCcy[v.currency].total += bal;
    byCcy[v.currency].lyd += Store.lydEquivalent(bal, v.currency, U.todayISO());
    byCcy[v.currency].n++;
  });
  const chips = Object.values(byCcy).map((c) =>
    '<div class="rate-chip" style="min-width:150px"><b><em>' + U.esc(c.code) + '</em>' + U.esc(Store.nameOf(c.code)) + '</b>' +
      '<span class="rr" style="justify-content:flex-start"><span style="color:var(--navy);font-weight:700">' + U.fmtMoney(c.total, Store.decimalsOf(c.code)) + '</span></span>' +
      '<span class="small muted" style="text-align:right">' + (c.code === local ? 'العملة المحلية' : '≈ ' + U.fmtMoney(c.lyd, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '') + ' · ' + c.n + ' خزنة</span></div>').join('');

  const rows = vaults.map((v) => {
    const bal = Store.vaultBalance(v.id);
    const last = V.lastMovement(v.id);
    return '<tr class="row-link" data-go="#/vault/' + v.id + '">' +
      '<td><b><a class="row-link-a" href="#/vault/' + v.id + '">' + U.esc(v.name) + '</a></b>' + (v.note ? '<div class="small muted">' + U.esc(v.note) + '</div>' : '') + '</td>' +
      '<td><span class="vault-ccy">' + U.esc(v.currency) + '</span></td>' +
      '<td class="num strong">' + V.num(bal, v.currency) + (v.min_balance_minor && bal < v.min_balance_minor ? ' <span class="badge red">منخفض</span>' : '') + '</td>' +
      '<td class="num muted">' + V.num(Store.lydEquivalent(bal, v.currency, U.todayISO()), local) + '</td>' +
      '<td class="hide-sm muted small nowrap">' + (last ? U.fmtShortDate(last.date) : '—') + '</td>' +
      '<td class="nowrap" style="width:1%"><button class="btn btn-ghost btn-sm" data-edit="' + U.esc(v.id) + '" aria-label="تعديل ' + U.esc(v.name) + '">' + U.ico('edit', 'sm') + '</button></td>' +
    '</tr>';
  }).join('');

  const cards = vaults.map((v) => {
    const bal = Store.vaultBalance(v.id);
    const last = V.lastMovement(v.id);
    return '<a class="act-row" href="#/vault/' + v.id + '">' +
      '<div class="act-ic blue">' + U.ico('safe', 'sm') + '</div>' +
      '<div class="act-main"><b>' + U.esc(v.name) + '</b>' +
        '<span>' + U.esc(v.currency) + ' · ' + U.esc(Store.nameOf(v.currency)) + (last ? ' · آخر حركة ' + U.fmtShortDate(last.date) : '') + '</span></div>' +
      '<div style="text-align:end"><div class="act-amt">' + V.num(bal, v.currency) + '</div>' +
        '<div class="small muted">≈ ' + U.fmtMoney(Store.lydEquivalent(bal, v.currency, U.todayISO()), Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</div></div>' +
      (v.min_balance_minor && bal < v.min_balance_minor ? '<span class="badge red">منخفض</span>' : '') + '</a>';
  }).join('');

  return '<div class="view-inner">' +
    V.pageHead('الخزاين', vaults.length + ' خزنة · كل خزنة بعملة واحدة',
      '<a class="btn btn-outline" href="#/bt/new">' + U.ico('swap', 'sm') + 'نقل بين المصارف والخزائن</a>' +
      '<button class="btn btn-green" id="btn-new-vault">' + U.ico('plus', 'sm') + 'خزنة جديدة</button>') +
    '<section class="card strip" style="margin-bottom:16px"><div class="strip-head"><h2>إجمالي الأرصدة حسب العملة</h2></div>' +
      '<div class="rates-strip">' + (chips || '<span class="muted small">لا توجد خزاين</span>') + '</div></section>' +
    '<div class="card">' +
      (vaults.length ? '<div class="table-wrap hide-table" style="border:0;border-radius:var(--r-lg)"><table class="tbl"><thead><tr><th>الخزنة</th><th>العملة</th><th class="num">الرصيد</th><th class="num">مكافئ بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</th><th class="hide-sm">آخر حركة</th><th><span class="sr-only">تعديل</span></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
          '<div class="only-sm card-body tight"><div class="act-list">' + cards + '</div></div>'
        : V.empty('safe', 'لا توجد خزاين', 'أضف أول خزنة لتسجيل الحركات.', '<button class="btn btn-green" id="btn-new-vault2">إضافة خزنة</button>')) +
    '</div></div>';
};

Views.vaults.mount = function () {
  const open = () => vaultModal(null);
  const b1 = document.getElementById('btn-new-vault'); if (b1) b1.onclick = open;
  const b2 = document.getElementById('btn-new-vault2'); if (b2) b2.onclick = open;
  document.querySelectorAll('[data-edit]').forEach((el) => {
    el.addEventListener('click', (e) => { e.stopPropagation(); vaultModal(el.dataset.edit); });
  });
};

function vaultModal(id) {
  const v = id ? Store.vault(id) : null;
  const codes = Store.d.currencies.slice().sort((a, b) => (a.sort || 99) - (b.sort || 99));
  const NEW_CCY = '__new';
  const opts = codes.map((c) => '<option value="' + U.esc(c.code) + '"' + (v && v.currency === c.code ? ' selected' : '') + '>' + U.esc(c.name_ar) + ' (' + c.code + ')</option>').join('') +
    (v ? '' : '<option value="' + U.esc(NEW_CCY) + '">عملة جديدة…</option>');
  const dec = v ? Store.decimalsOf(v.currency) : 2;
  U.modal({
    title: v ? 'تعديل الخزنة' : 'خزنة جديدة',
    body: '<div class="form-grid">' +
      '<div class="field full"><label for="v-name">اسم الخزنة <span class="req">*</span></label><input class="input" id="v-name" value="' + U.esc(v ? v.name : '') + '" placeholder="مثال: الخزنة الرئيسية - دولار"></div>' +
      '<div class="field"><label for="v-ccy">العملة</label><select class="select" id="v-ccy" ' + (v ? 'disabled' : '') + '>' + opts + '</select>' +
        (v ? '<span class="hint">لا يمكن تغيير عملة خزنة قائمة (لحماية الحركات السابقة)</span>'
           : '<span class="hint" id="v-ccy-hint">لو العملة غير موجودة في القائمة اختر «عملة جديدة» وتُضاف قبل حفظ الخزنة.</span>') + '</div>' +
      '<div class="field"><label for="v-open">الرصيد الافتتاحي</label><input class="input mono" id="v-open" inputmode="decimal" value="' + (v ? U.fmtMoney(v.opening_minor, dec) : '0.00') + '"></div>' +
      '<div class="field"><label for="v-date">تاريخ الافتتاح</label><input class="input" type="date" id="v-date" value="' + U.esc(v ? v.opening_date : U.todayISO()) + '"></div>' +
      '<div class="field"><label for="v-min">حد التنبيه الأدنى</label><input class="input mono" id="v-min" inputmode="decimal" value="' + (v && v.min_balance_minor ? U.fmtMoney(v.min_balance_minor, dec) : '0.00') + '"><span class="hint">ينبّهك النظام إذا نزل الرصيد تحت هذا الحد (0 = بدون تنبيه)</span></div>' +
      '<div class="field"><label for="v-note">ملاحظة</label><input class="input" id="v-note" value="' + U.esc(v ? v.note || '' : '') + '" placeholder="موقع الخزنة أو المسؤول عنها"></div>' +
    '</div>',
    footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="v-save">حفظ</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      /* اختيار «عملة جديدة» يفتح حوار إضافة العملة ثم يعود ويحددها في القائمة */
      const ccySel = el.querySelector('#v-ccy');
      let lastCcy = ccySel.value;
      if (ccySel && !v) {
        ccySel.addEventListener('change', () => {
          if (ccySel.value !== NEW_CCY) { lastCcy = ccySel.value; return; }
          ccySel.value = lastCcy;
          currencyModal(null, (rec) => {
            const o = document.createElement('option');
            o.value = rec.code;
            o.textContent = rec.name_ar + ' (' + rec.code + ')';
            const anchor = ccySel.querySelector('option[value="' + U.esc(NEW_CCY) + '"]');
            ccySel.insertBefore(o, anchor || null);
            ccySel.value = rec.code;
            lastCcy = rec.code;
            const hint = el.querySelector('#v-ccy-hint');
            if (hint) hint.innerHTML = 'أُضيفت العملة <b>' + U.esc(rec.name_ar) + ' (' + U.esc(rec.code) + ')</b>. حدّث سعرها من صفحة الأسعار ليظهر مكافئها بعملة ' + Store.nameOf(Store.localCode()) + ' في التقارير.';
          });
        });
      }
      el.querySelector('#v-save').onclick = async () => {
        const code = el.querySelector('#v-ccy').value;
        try {
          const rec = await Store.upsertVault({
            id: v ? v.id : undefined,
            name: el.querySelector('#v-name').value.trim(),
            currency: v ? v.currency : code,
            opening_minor: U.parseAmount(el.querySelector('#v-open').value, Store.decimalsOf(v ? v.currency : code)),
            opening_date: el.querySelector('#v-date').value,
            min_balance_minor: U.parseAmount(el.querySelector('#v-min').value, Store.decimalsOf(v ? v.currency : code)),
            note: el.querySelector('#v-note').value.trim(),
          });
          close();
          U.toast('تم حفظ الخزنة', 'ok');
          App.go('#/vault/' + rec.id);
        } catch (err) { U.toast(err.message, 'bad'); }
      };
    },
  });
}

Views.vault = function (ctx) {
  const v = Store.vault(ctx.params[0]);
  if (!v) return '<div class="view-inner">' + V.empty('safe', 'الخزنة غير موجودة', '', '<a class="btn btn-outline" href="#/vaults">الخزاين</a>') + '</div>';
  const q = ctx.query || {};
  const from = q.from || U.addDays(U.todayISO(), -30);
  const to = q.to || U.todayISO();
  const dec = Store.decimalsOf(v.currency);
  const local = Store.localCode();
  const stats = Store.vaultStats(v.id, from, to);
  const mv = stats.movements;
  /* كل رقم في الكشف يُقارن برصيد الخزنة الفعلي — لا كشف يخرج وهو لا يتوازن */
  const recFail = !stats.reconcile.ok;
  const linkKind = (m) => (m.leg ? (m.parent_kind || 'receipt') : m.kind);
  let running = stats.opening;
  const rows = mv.map((m) => {
    running += m.sign * m.amount_minor;
    const go = m.ref === 'tx' ? '#/doc/' + linkKind(m) + '/' + m.id : '';
    return '<tr' + (go ? ' class="row-link" data-go="' + U.esc(go) + '"' : '') + '>' +
      '<td class="nowrap muted">' + U.fmtShortDate(m.date) + '</td>' +
      '<td class="nowrap">' + (m.kind === 'opening' ? '<span class="badge gold">رصيد افتتاحي</span>'
        : m.ref === 'tx' ? '<a class="row-link-a" href="#/doc/' + linkKind(m) + '/' + m.id + '">' + V.docNo(m.doc_label || (m.kind === 'receipt' ? 'قبض' : 'صرف'), m.doc_no) + '</a>'
        : '<span class="badge blue">تحويل</span>') + '</td>' +
      '<td>' + V.badge(m.kind) + '</td>' +
      '<td>' + U.esc(m.customer || '—') + (m.note ? '<div class="small muted">' + U.esc(m.note) + '</div>' : '') + '</td>' +
      '<td class="num ' + (m.sign > 0 ? 'pos' : 'neg') + '">' + (m.sign > 0 ? '+' : '−') + V.num(m.amount_minor, m.currency) + '</td>' +
      '<td class="num hide-sm">' + U.fmtRate(m.rate || 1) + '</td>' + 
      '<td class="num strong">' + V.num(running, v.currency) + '</td></tr>';
  }).join('');

  /* ورقة الكشف: رأس المكتب + بيانات الخزنة والفترة + جدول الحركات وإجماليه */
  const st = Store.settings();
  const sheetCls = 'sheet ' + (st.print_size === 'a5' ? 'a5' : 'a4');
  const kindAr = {
    opening: 'رصيد افتتاحي', receipt: 'قبض', payment: 'صرف', invoice: 'فاتورة',
    transfer_in: 'تحويل وارد', transfer_out: 'تحويل صادر',
    officetransfer_in: 'حوالة مكتب واردة', officetransfer_out: 'حوالة مكتب صادرة',
    leg_in: 'مقابل محلي وارد', leg_out: 'مقابل محلي صادر',
  };
  let run2 = stats.opening;
  const printRows = mv.map((m) => {
    run2 += m.sign * m.amount_minor;
    return '<tr>' +
      '<td class="nowrap">' + U.fmtShortDate(m.date) + '</td>' +
      '<td class="nowrap">' + (m.kind === 'opening' ? 'رصيد افتتاحي' : U.esc(m.doc_label || (m.kind === 'receipt' ? 'قبض' : m.kind === 'payment' ? 'صرف' : 'تحويل')) + ' ' + U.esc(m.doc_no || '')) + '</td>' +
      '<td>' + U.esc(kindAr[m.kind] || m.kind) + '</td>' +
      '<td>' + U.esc(m.customer || '—') + (m.note ? '<div class="small muted">' + U.esc(m.note) + '</div>' : '') + '</td>' +
      '<td class="num">' + (m.sign > 0 ? '+' : '−') + V.num(m.amount_minor, m.currency) + '</td>' +
      '<td class="num strong">' + V.num(run2, v.currency) + '</td></tr>';
  }).join('');
  const sheet = '<div class="' + U.esc(sheetCls) + '" id="doc-sheet">' +
    '<div class="sheet-head"><div class="sheet-logo">' + (st.print_show_logo && st.logo ? '<img src="' + U.esc(st.logo) + '" alt="شعار">' : '<span class="mono">' + U.esc((st.office_name || 'ن').trim().charAt(0)) + '</span>') + '</div>' +
      '<div class="sheet-office"><h1>' + U.esc(st.office_name || 'اسم المكتب') + '</h1>' +
        (st.office_address ? '<p>' + U.esc(st.office_address) + '</p>' : '') +
        ((st.office_phone || st.office_license) ? '<p>' + (st.office_phone ? 'هاتف: ' + U.esc(st.office_phone) : '') + (st.office_license ? ' · س.ت: ' + U.esc(st.office_license) : '') + '</p>' : '') +
      '</div></div>' +
    '<div class="sheet-doc"><div class="t">كشف حساب خزنة</div><div class="d">' + U.fmtDate(to) + '</div></div>' +
    '<div class="sheet-meta">' +
      '<div class="m"><span>الخزنة</span><b>' + U.esc(v.name) + '</b></div>' +
      '<div class="m"><span>العملة</span><b>' + U.esc(Store.nameOf(v.currency)) + ' (' + U.esc(v.currency) + ')</b></div>' +
      '<div class="m"><span>الفترة</span><b>' + U.fmtShortDate(from) + ' — ' + U.fmtShortDate(to) + '</b></div>' +
      '<div class="m"><span>الرصيد الافتتاحي</span><b' + (stats.opening < 0 ? ' style="color:#ab2f26"' : '') + '>' + U.fmtMoney(stats.opening, dec) + '</b>' +
        (stats.opening_row ? '<div class="small muted">افتُتحت داخل الفترة</div>' : '') +
      '</div>' +
    '</div>' +
    '<h3 class="sheet-sec">حركات الفترة (' + stats.count + ' حركة)</h3>' +
    (mv.length
      ? '<table class="items"><thead><tr><th>التاريخ</th><th>المستند</th><th>النوع</th><th>البيان</th><th class="num">المبلغ</th><th class="num">الرصيد بعد الحركة</th></tr></thead><tbody>' + printRows + '</tbody>' +
        '<tfoot><tr class="total"><td colspan="4">الرصيد الافتتاحي ' + U.fmtMoney(stats.opening, dec) +
        (stats.opening_in ? ' · مبلغ افتتاح الخزنة ' + U.fmtMoney(stats.opening_in, dec) : '') +
        ' · داخل ' + U.fmtMoney(stats.in_moves, dec) + ' · خارج ' + U.fmtMoney(stats.total_out, dec) + '</td>' +
        '<td class="num">' + U.fmtMoney(stats.net, dec) + '</td>' +
        '<td class="num"' + (stats.closing < 0 ? ' style="color:#ab2f26"' : '') + '>' + U.fmtMoney(stats.closing, dec) + '</td></tr></tfoot></table>'
      : '<p class="sheet-words">لا حركات في هذه الفترة.</p>') +
    '<div class="sheet-check' + (recFail ? ' bad' : '') + '">' +
      (recFail
        ? '⚠ الكشف لا يتوازن مع رصيد الخزنة: الرصيد الختامي ' + U.fmtMoney(stats.closing, dec) + ' مقابل رصيد الخزنة الفعلي ' + U.fmtMoney(stats.reconcile.truth, dec) + ' (فرق ' + U.fmtMoney(stats.reconcile.diff, dec) + ') — لا يُطبع هذا الكشف.'
        : 'تدقيق: الرصيد الافتتاحي ' + U.fmtMoney(stats.opening, dec) + ' + صافي الحركة ' + U.fmtMoney(stats.net, dec) + ' = الرصيد الختامي ' + U.fmtMoney(stats.closing, dec) + ' — مطابق لرصيد الخزنة الفعلي.') +
    '</div>' +
    '<div class="sheet-sign"><div>أمين الخزنة</div><div>المدير</div><div>الختم</div></div>' +
    '<div class="sheet-foot"><span>كشف حساب خزنة — ' + U.esc(v.name) + ' · ' + U.esc(st.office_name || '') + '</span><span>طُبع ' + U.fmtDateTime(new Date().toISOString()) + '</span></div>' +
  '</div>';

  return '<div class="view-inner"' + (recFail ? ' data-recon-fail="1"' : '') + '>' +
    stmtBar({ backHref: '#/vaults', backLabel: 'الخزاين', badge: 'كشف خزنة · ' + v.name }) +
    '<div class="no-print">' +
      V.pageHead(U.esc(v.name), 'كشف حساب الخزنة · ' + U.esc(Store.nameOf(v.currency)),
        '<button class="btn btn-outline btn-sm" id="btn-edit-vault">' + U.ico('edit', 'sm') + 'تعديل</button>' +
        '<a class="btn btn-outline btn-sm" href="#/transfer/new?from=' + v.id + '">' + U.ico('swap', 'sm') + 'تحويل</a>' +
        '<a class="btn btn-green btn-sm" href="#/tx/new?type=receipt&vault=' + v.id + '">' + U.ico('plus', 'sm') + 'قبض</a>' +
        '<a class="btn btn-red btn-sm" href="#/tx/new?type=payment&vault=' + v.id + '">' + U.ico('plus', 'sm') + 'صرف</a>') +
      '<div class="grid-3" style="margin-bottom:14px">' +
        '<div class="card" style="padding:14px 16px"><span class="kpi-label">الرصيد الحالي</span><div class="kpi-value">' + U.fmtMoney(Store.vaultBalance(v.id), dec) + ' <i>' + U.esc(Store.symbolOf(v.currency)) + '</i></div>' +
          '<span class="kpi-meta">' + (v.currency === local ? 'العملة المحلية' : '≈ ' + U.fmtMoney(Store.lydEquivalent(Store.vaultBalance(v.id), v.currency, U.todayISO()), Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '') + '</span></div>' +
        '<div class="card" style="padding:14px 16px"><span class="kpi-label">حركة الفترة</span><div class="kpi-value green">' + U.fmtMoney(stats.receipts + stats.transfers_in, dec) + '</div>' +
          '<span class="kpi-meta">قبض وتحويل وارد · <b>' + stats.count + '</b> حركة</span></div>' +
        '<div class="card" style="padding:14px 16px"><span class="kpi-label">صرف الفترة</span><div class="kpi-value red">' + U.fmtMoney(stats.payments + stats.transfers_out, dec) + '</div>' +
          '<span class="kpi-meta">صرف وتحويل صادر</span></div>' +
      '</div>' +
      (recFail
        ? '<div class="card" style="padding:12px 16px;margin-bottom:12px;border:1px solid #ab2f26;color:#ab2f26">' +
            '<b>الكشف لا يتوازن.</b> الرصيد الختامي ' + U.fmtMoney(stats.closing, dec) + ' ورصيد الخزنة الفعلي ' + U.fmtMoney(stats.reconcile.truth, dec) +
            ' — فرق ' + U.fmtMoney(stats.reconcile.diff, dec) + '. الطباعة معطّلة حتى يتوازن الكشف.' +
          '</div>'
        : '') +
      '<div class="toolbar">' +
        '<form id="v-filter" class="flex" style="gap:8px;flex-wrap:wrap">' +
          '<input class="input" type="date" name="from" aria-label="من تاريخ" value="' + U.esc(from) + '" style="width:auto">' +
          '<span class="muted small">إلى</span>' +
          '<input class="input" type="date" name="to" aria-label="إلى تاريخ" value="' + U.esc(to) + '" style="width:auto">' +
          '<button class="btn btn-outline btn-sm" type="submit">عرض</button>' +
          '<button class="btn btn-outline btn-sm" type="button" id="btn-export-vault-stmt">تصدير CSV</button>' +
        '</form>' +
        '<span class="spacer"></span>' +
        '<span class="muted small">الرصيد الافتتاحي للفترة: <b class="mono">' + U.fmtMoney(stats.opening, dec) + '</b></span>' +
      '</div>' +
    '</div>' +
    '<div class="sheet-scroll">' + sheet + '</div>' +
    '</div>';
};

Views.vault.mount = function (ctx) {
  const v = Store.vault(ctx.params[0]);
  if (!v) return;
  const f = document.getElementById('v-filter');
  if (f) f.addEventListener('submit', (e) => {
    e.preventDefault();
    App.go('#/vault/' + v.id + '?from=' + f.from.value + '&to=' + f.to.value);
  });
  const exportBtn = document.getElementById('btn-export-vault-stmt');
  if (exportBtn) exportBtn.onclick = () => { const from = f ? f.from.value : U.addDays(U.todayISO(), -30); const to = f ? f.to.value : U.todayISO(); const st = Store.vaultStats(v.id, from, to); const rows = st.movements.map((m) => [m.date, m.doc_no || '', m.customer || '', m.kind, m.sign > 0 ? Export.numCell(m.amount_minor, Store.decimalsOf(m.currency)) : -Export.numCell(m.amount_minor, Store.decimalsOf(m.currency)), Export.numCell((m.sign > 0 ? 1 : -1) * (m.amount_minor || 0), dec)]); Export.csv('vault-statement-' + v.id + '-' + from + '_' + to + '.csv', ['التاريخ','المستند','البيان','النوع','المبلغ','الأثر'], rows); };
  const ed = document.getElementById('btn-edit-vault');
  if (ed) ed.onclick = () => vaultModal(v.id);
  bindStmtBar();
  if (document.querySelector('[data-recon-fail="1"]')) {
    ['btn-print', 'btn-pdf'].forEach((bid) => {
      const b = document.getElementById(bid);
      if (b) { b.disabled = true; b.setAttribute('title', 'الكشف لا يتوازن مع رصيد الخزنة — لا يمكن طباعته'); }
    });
  }
};
