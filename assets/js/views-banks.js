/* views-banks.js — حسابات المصارف وكشوفها */
window.Views = window.Views || {};

Views.banks = function () {
  const list = Store.d.banks.slice().sort((a, b) => a.display_name.localeCompare(b.display_name, 'ar'));
  const rows = list.map((b) => {
    const dec = Store.decimalsOf(b.currency);
    const bal = Store.bankBalance(b.id);
    const held = Store.customersHeldInBank(b.id);
    const own = bal - held;
    const mv = Store.bankMovements(b.id);
    return '<tr class="is-click" data-open="' + U.esc(b.id) + '">' +
      '<td><b><a class="row-link-a" href="#/bank/' + b.id + '">' + U.esc(b.display_name) + '</a></b>' + (b.note ? '<div class="small muted">' + U.esc(b.note) + '</div>' : '') + '</td>' +
      '<td class="hide-sm">' + U.esc(b.bank_name || '—') + '</td>' +
      '<td class="mono hide-sm" style="direction:ltr;text-align:start">' + U.esc(b.account_no || '—') + '</td>' +
      '<td><span class="vault-ccy">' + U.esc(b.currency) + '</span></td>' +
      '<td class="num strong gold">' + U.fmtMoney(own, dec) + '</td>' +
      '<td class="num">' + U.fmtMoney(bal, dec) + '</td>' +
      '<td class="num hide-sm ' + (held > 0 ? 'neg' : 'muted') + '">' + (held > 0 ? U.fmtMoney(held, dec) : '—') + '</td>' +
      '<td class="num hide-sm">' + mv.length + '</td>' +
      '<td class="nowrap" style="width:1%">' +
        '<a class="btn btn-ghost btn-sm" href="#/bank/' + b.id + '" data-tip="كشف الحساب" aria-label="كشف الحساب">' + U.ico('file', 'sm') + '</a>' +
        '<button class="btn btn-ghost btn-sm" data-edit="' + U.esc(b.id) + '" data-tip="تعديل" aria-label="تعديل ' + U.esc(b.display_name) + '">' + U.ico('edit', 'sm') + '</button>' +
      '</td></tr>';
  }).join('');

  return '<div class="view-inner">' +
    V.pageHead('المصارف', list.length + ' حساب مصرفي للمكتب · الحركات تُربط بحسابها ومرجع الحوالة',
      '<a class="btn btn-outline" href="#/bt/new">' + U.ico('swap', 'sm') + 'نقل بين المصارف والخزائن</a>' +
      '<button class="btn btn-green" id="btn-new-bank">' + U.ico('plus', 'sm') + 'حساب مصرفي</button>') +
    '<div class="notice info" style="margin-bottom:14px">' + U.ico('info', 'sm') +
      '<div>هذه حسابات المكتب في المصارف، لا حسابات العملاء. حين يودع العميل في أحدها نختار الحساب في شاشة القبض، وحين نحول له نختاره في شاشة الصرف.</div></div>' +
    '<div class="notice" style="margin-bottom:14px">' + U.ico('alert', 'sm') +
      '<div><b>ثلاثة أرقام لكل حساب:</b> <b>مال المكتب في الحساب</b> = ما يملكه المكتب فعلاً · <b>الرصيد الفعلي في المصرف</b> = ما يظهر في كشف المصرف ويُطابَق شهرياً · <b>منه مال العملاء</b> = إيداعاتهم عنده، وهي أمانة لهم لا ملك للمكتب. الفرق بين الرقمين الأول والثاني هو مال العملاء.</div></div>' +
    '<div class="card"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)">' +
      (list.length
        ? '<table class="tbl"><thead><tr><th>الحساب</th><th class="hide-sm">المصرف</th><th class="hide-sm">رقم الحساب</th><th>العملة</th><th class="num">مال المكتب في الحساب</th><th class="num">الرصيد الفعلي في المصرف</th><th class="num hide-sm">منه مال العملاء</th><th class="num hide-sm">حركات</th><th><span class="sr-only">إجراءات</span></th></tr></thead><tbody>' + rows + '</tbody></table>'
        : V.empty('db', 'لا حسابات مصرفية بعد', 'أضف حساب المكتب في المصرف لتسجيل الودائع والحوالات عليه.', '<button class="btn btn-green" id="btn-new-bank2">حساب مصرفي جديد</button>')) +
    '</div></div></div>';
};

Views.banks.mount = function () {
  const open = () => bankModal(null);
  const a = document.getElementById('btn-new-bank'); if (a) a.onclick = open;
  const b = document.getElementById('btn-new-bank2'); if (b) b.onclick = open;
  document.querySelectorAll('[data-edit]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); bankModal(el.dataset.edit); }));
  document.querySelectorAll('[data-open]').forEach((el) => el.addEventListener('click', () => App.go('#/bank/' + el.dataset.open)));
};

Views.bank = function (ctx) {
  const b = Store.bank(ctx.params[0]);
  if (!b) {
    return '<div class="view-inner">' + V.pageHead('كشف حساب مصرفي', '') +
      '<div class="err-state"><div class="err-ic">' + U.ico('db') + '</div><h3>الحساب غير موجود</h3>' +
      '<p>قد يكون محذوفاً أو أن الرابط غير صحيح.</p><a class="btn btn-outline" href="#/banks">رجوع إلى المصارف</a></div></div>';
  }
  const q = ctx.query || {};
  const dec = Store.decimalsOf(b.currency);
  const from = q.from || U.addDays(U.todayISO(), -90);
  const to = q.to || U.todayISO();
  const all = Store.bankMovements(b.id);
  const opening = Store.bankBalance(b.id, U.addDays(from, -1));
  const actual = Store.bankBalance(b.id);
  const heldInBank = Store.customersHeldInBank(b.id);
  const ownMoney = actual - heldInBank;
  const inRange = all.filter((t) => t.business_date >= from && t.business_date <= to);
  let running = opening;
  const rows = inRange.map((t) => {
    const up = t.type === 'receipt';
    const st = Store.bankStatusOf(t);
    const counts = st === 'completed';
    if (counts) running += up ? t.amount_minor : -t.amount_minor;
    const stBadge = st === 'completed' ? '<span class="badge green dot">منفّذة</span>'
      : st === 'pending' ? '<span class="badge amber dot">معلّقة</span>'
      : '<span class="badge red dot">مرتجعة</span>';
    return '<tr class="is-click' + (counts ? '' : ' is-stuck') + '" data-doc="' + U.esc((t.doc_kind || t.type)) + '/' + t.id + '">' +
      '<td class="nowrap">' + U.fmtShortDate(t.business_date) + '</td>' +
      '<td class="nowrap">' + (t.movement_kind === 'bank_transfer'
        ? V.docNo(t.doc_label || 'نقل بين الحسابات', t.doc_no || '')
        : '<a class="row-link-a" href="#/doc/' + (t.doc_kind || t.type) + '/' + t.id + '">' + V.docNo(t.doc_label, t.doc_no) + '</a>') + '</td>' +
      '<td>' + U.esc(t.customer_name || 'عميل نقدي') + '</td>' +
      '<td><span class="badge ' + (up ? 'green' : 'red') + ' dot">' + (t.invoice ? 'فاتورة' : (up ? 'إيداع' : 'حوالة صادرة')) + '</span></td>' +
      '<td class="num ' + (up ? 'pos' : 'neg') + '">' + (up ? '+' : '') + U.fmtMoney(t.amount_minor, dec) + '</td>' +
      '<td>' + stBadge + '</td>' +
      '<td class="num strong">' + (counts ? U.fmtMoney(running, dec) : '<span class="muted">خارج الرصيد</span>') + '</td>' +
      '<td class="mono hide-sm">' + U.esc(t.ref_no || '—') + '</td>' +
      '<td class="hide-sm muted nowrap">' + (t.ref_date ? U.fmtShortDate(t.ref_date) : '—') + '</td>' +
      '<td class="hide-sm small muted">' + (t.invoice ? 'فاتورة' : (Store.settlementOf(t) === 'balance' ? 'على الحساب' : 'نقداً')) + '</td>' +
      '<td class="nowrap" style="width:1%">' + (t.invoice ? '' : '<button class="btn btn-ghost btn-sm" data-status="' + U.esc(t.id) + '" data-tip="تغيير الحالة" aria-label="تغيير الحالة">' + U.ico('edit', 'sm') + '</button>') + '</td></tr>';
  }).join('');
  const ins = inRange.filter((t) => t.type === 'receipt' && Store.bankStatusOf(t) === 'completed').reduce((a, t) => a + t.amount_minor, 0);
  const outs = inRange.filter((t) => t.type === 'payment' && Store.bankStatusOf(t) === 'completed').reduce((a, t) => a + t.amount_minor, 0);
  const stuck = inRange.filter((t) => Store.bankStatusOf(t) !== 'completed');
  const recs = Store.reconciliationsFor(b.id).slice(0, 5);

  return '<div class="view-inner">' +
    '<nav class="breadcrumb"><a href="#/">الرئيسية</a><span class="sep">/</span><a href="#/banks">المصارف</a><span class="sep">/</span><span>' + U.esc(b.display_name) + '</span></nav>' +
    V.pageHead(b.display_name, (b.bank_name || '') + (b.account_no ? ' · حساب ' + b.account_no : '') + ' · ' + Store.nameOf(b.currency),
      '<a class="btn btn-green" href="#/tx/new?type=receipt&bank=' + b.id + '">' + U.ico('plus', 'sm') + 'إيداع / قبض</a>' +
      '<a class="btn btn-red" href="#/tx/new?type=payment&bank=' + b.id + '">' + U.ico('plus', 'sm') + 'حوالة صادرة</a>' +
      '<button class="btn btn-outline" id="btn-edit-bank">' + U.ico('edit', 'sm') + 'تعديل</button>' +
      '<a class="btn btn-gold" href="#/bank/' + b.id + '/reconcile">' + U.ico('check', 'sm') + 'مطابقة شهرية</a>' +
      '<button class="btn btn-outline" id="btn-print-bank">' + U.ico('print', 'sm') + 'طباعة الكشف</button>') +
    (stuck.length
      ? '<div class="notice warn" style="margin-bottom:14px">' + U.ico('alert', 'sm') +
        '<div><b>' + stuck.length + ' حوالة معلّقة أو مرتجعة في هذه الفترة</b> — لا تُحسب في رصيد الحساب. اضغط «تغيير الحالة» على الحركة لتصحيحها بعد وصول المال أو رجوعه.</div></div>'
      : '') +
    (recs.length
      ? '<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>سجل المطابقات</h2><span class="spacer"></span><span class="small muted">آخر ' + recs.length + '</span></div>' +
        '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>الفترة</th><th class="num">رصيد كشف المصرف</th><th class="num">رصيد النظام</th><th class="num">الفرق</th><th>اعتماد</th><th class="hide-sm">ملاحظة</th></tr></thead><tbody>' +
        recs.map((r) => '<tr><td class="nowrap">' + U.fmtShortDate(r.from) + ' — ' + U.fmtShortDate(r.to) + '</td>' +
          '<td class="num">' + U.fmtMoney(r.statement_balance_minor, dec) + '</td>' +
          '<td class="num">' + U.fmtMoney(r.system_balance_minor, dec) + '</td>' +
          '<td class="num ' + (r.difference_minor === 0 ? 'pos' : 'neg') + '">' + U.fmtMoney(r.difference_minor, dec) + '</td>' +
          '<td class="small">' + U.esc(r.signed_by || '—') + '</td>' +
          '<td class="hide-sm small muted">' + U.esc(r.note || '') + '</td></tr>').join('') +
        '</tbody></table></div></div>'
      : '') +
    '<div class="toolbar"><form class="flex" id="bank-filter" style="gap:8px;flex-wrap:wrap">' +
      '<input class="input" type="date" name="from" aria-label="من تاريخ" value="' + U.esc(from) + '" style="width:auto">' +
      '<input class="input" type="date" name="to" aria-label="إلى تاريخ" value="' + U.esc(to) + '" style="width:auto">' +
      '<button class="btn btn-outline btn-sm" type="submit">تحديث</button></form>' +
      '<span class="spacer"></span><span class="small muted">' + inRange.length + ' حركة في الفترة · ' + all.length + ' إجمالاً</span></div>' +
    '<div class="grid-3" style="margin-bottom:12px">' +
      V.moneyCard('مال المكتب في هذا الحساب', U.fmtMoney(ownMoney, dec), 'الرصيد الفعلي ناقص إيداعات العملاء', 'gold') +
      V.moneyCard('الرصيد الفعلي في المصرف', U.fmtMoney(actual, dec), 'هذا الرقم هو ما يجب أن يطابق كشف المصرف', '') +
      V.moneyCard('منه مال العملاء', U.fmtMoney(heldInBank, dec), 'أمانة للعملاء — ليست مال المكتب', heldInBank > 0 ? 'red' : 'muted') +
    '</div>' +
    '<div class="notice" style="margin-bottom:14px">' + U.ico('info', 'sm') +
      '<div>الرصيد الفعلي يشمل إيداعات العملاء، ولذلك يُطابَق شهرياً مع كشف المصرف؛ ومال المكتب هو الرصيد الفعلي ناقص ما للعملاء فيه. رصيد أول الفترة ' + U.fmtShortDate(from) + ': <b class="mono">' + U.fmtMoney(opening, dec) + '</b> · وارد <b class="pos mono">+' + U.fmtMoney(ins, dec) + '</b> · صادر <b class="neg mono">−' + U.fmtMoney(outs, dec) + '</b>.</div></div>' +
    '<section class="card"><div class="card-head"><h2>حركة الحساب</h2><span class="spacer"></span><span class="small muted">الرصيد بعد كل حركة</span></div>' +
      '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)">' +
      (inRange.length
        ? '<table class="tbl"><thead><tr><th>التاريخ</th><th>المستند</th><th>العميل</th><th>النوع</th><th class="num">المبلغ</th><th>الحالة</th><th class="num">الرصيد</th><th class="hide-sm">مرجع الحوالة</th><th class="hide-sm">تاريخها</th><th class="hide-sm">التسوية</th><th><span class="sr-only">تغيير الحالة</span></th></tr></thead><tbody>' + rows + '</tbody></table>'
        : V.empty('db', 'لا حركات في هذه الفترة', 'وسّع الفترة أو سجّل إيداعاً جديداً على هذا الحساب.',
            '<a class="btn btn-green btn-sm" href="#/tx/new?type=receipt&bank=' + b.id + '">إيداع جديد</a>')) +
      '</div></section></div>';
};

Views.bank.mount = function (ctx) {
  const id = ctx.params[0];
  const ed = document.getElementById('btn-edit-bank');
  if (ed) ed.onclick = () => bankModal(id);
  document.querySelectorAll('[data-doc]').forEach((row) => row.addEventListener('click', () => {
    const [kind, docId] = row.dataset.doc.split('/');
    App.go('#/doc/' + kind + '/' + docId);
  }));
  const f = document.getElementById('bank-filter');
  if (f) f.addEventListener('submit', (e) => {
    e.preventDefault();
    App.go('#/bank/' + id + '?from=' + f.from.value + '&to=' + f.to.value);
  });
  const pr = document.getElementById('btn-print-bank');
  if (pr) pr.onclick = () => App.go('#/bank/' + id + '/statement');
  document.querySelectorAll('[data-status]').forEach((btn) => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    bankStatusModal(btn.dataset.status);
  }));
};

function bankModal(id) {
  const b = id ? Store.bank(id) : null;
  const codes = Store.d.currencies.slice().sort((x, y) => (x.sort || 99) - (y.sort || 99));
  const opts = codes.map((c) => '<option value="' + U.esc(c.code) + '"' + (b && b.currency === c.code ? ' selected' : '') + '>' + U.esc(c.name_ar) + ' (' + c.code + ')</option>').join('');
  const dec = b ? Store.decimalsOf(b.currency) : 2;
  U.modal({
    title: b ? 'تعديل الحساب المصرفي' : 'حساب مصرفي جديد',
    body: '<div class="form-grid">' +
      '<div class="field full"><label for="b-name">اسم الحساب (كما تعرفه في المكتب) <span class="req">*</span></label>' +
        '<input class="input" id="b-name" value="' + U.esc(b ? b.display_name : '') + '" placeholder="مثال: واحات الجنوب للتجهيزات العامة"></div>' +
      '<div class="field"><label for="b-bank">المصرف</label><input class="input" id="b-bank" value="' + U.esc(b ? b.bank_name || '' : '') + '" placeholder="مثال: مصرف شمال أفريقيا"></div>' +
      '<div class="field"><label for="b-acc">رقم الحساب</label><input class="input mono" id="b-acc" dir="ltr" value="' + U.esc(b ? b.account_no || '' : '') + '" placeholder="0000 0000 0000"></div>' +
      '<div class="field"><label for="b-ccy">العملة</label><select class="select" id="b-ccy"' + (b ? ' disabled' : '') + '>' + opts + '</select>' +
        (b ? '<span class="hint">لا يمكن تغيير عملة حساب عليه حركات</span>' : '') + '</div>' +
      '<div class="field"><label for="b-open">الرصيد الافتتاحي</label><input class="input mono" id="b-open" inputmode="decimal" value="' + U.esc(U.fmtMoney(b ? b.opening_minor : 0, dec)) + '"></div>' +
      '<div class="field full"><label for="b-note">ملاحظة</label><input class="input" id="b-note" value="' + U.esc(b ? b.note || '' : '') + '" placeholder="مثال: حساب الشركة الثانية — فرع بنغازي"></div>' +
    '</div>',
    footer: (b ? '<button class="btn btn-danger-ghost" id="b-del">حذف</button><div class="spacer"></div>' : '') +
      '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="b-save">حفظ</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      el.querySelector('#b-save').onclick = async () => {
        try {
          await Store.upsertBank({
            id: b ? b.id : undefined,
            display_name: el.querySelector('#b-name').value.trim(),
            bank_name: el.querySelector('#b-bank').value.trim(),
            account_no: el.querySelector('#b-acc').value.trim(),
            currency: b ? b.currency : el.querySelector('#b-ccy').value,
            opening_minor: U.parseAmount(el.querySelector('#b-open').value, Store.decimalsOf(b ? b.currency : el.querySelector('#b-ccy').value)),
            note: el.querySelector('#b-note').value.trim(),
          });
          close(); U.toast('تم حفظ الحساب المصرفي', 'ok'); App.rerender();
        } catch (err) { U.toast(err.message, 'bad'); }
      };
      const del = el.querySelector('#b-del');
      if (del) del.onclick = async () => {
        const ok = await U.confirmDialog({ title: 'حذف الحساب المصرفي؟', danger: true, confirmText: 'حذف', body: 'سيُخفى الحساب من القوائم. لا يمكن حذف حساب عليه حركات.' });
        if (!ok) return;
        try { await Store.deleteBank(b.id); close(); U.toast('تم حذف الحساب', 'ok'); App.rerender(); }
        catch (err) { U.toast(err.message, 'bad'); }
      };
    },
  });
}

Views.bankStatement = function (ctx) {
  const b = Store.bank(ctx.params[0]);
  if (!b) {
    return '<div class="view-inner">' + V.pageHead('كشف حساب مصرفي', '') +
      V.empty('db', 'الحساب غير موجود', 'تحقق من الرابط أو ارجع إلى قائمة المصارف.', '<a class="btn btn-outline" href="#/banks">المصارف</a>') + '</div>';
  }
  const s = Store.settings();
  const q = ctx.query || {};
  const today = U.todayISO();
  const from = q.from || (b.opening_date && b.opening_date > U.addDays(today, -90) ? b.opening_date : U.addDays(today, -90));
  const to = q.to || today;
  const dec = Store.decimalsOf(b.currency);
  const allMovements = Store.bankMovements(b.id);
  const mv = allMovements.filter((x) => x.business_date >= from && x.business_date <= to);
  let run = Store.bankBalance(b.id, U.addDays(from, -1));
  const rows = mv.map((t) => {
    const up = t.type === 'receipt';
    const st = Store.bankStatusOf(t);
    if (st === 'completed') run += up ? t.amount_minor : -t.amount_minor;
    return '<tr' + (st === 'completed' ? '' : ' style="background:#fdf3e0"') + '>' +
      '<td>' + U.fmtShortDate(t.business_date) + '</td>' +
      '<td><span class="doc-prefix">' + U.esc(t.doc_label || '') + '</span> <span class="doc-num">' + U.esc(t.doc_no) + '</span></td>' +
      '<td>' + U.esc(t.customer_name || '') + '</td>' +
      '<td>' + (t.movement_kind === 'bank_transfer' ? (up ? 'تحويل وارد' : 'تحويل صادر') : (t.invoice ? 'فاتورة' : (up ? 'إيداع' : 'حوالة'))) + '</td>' +
      '<td>' + U.esc(Store.BANK_STATUS_AR[st]) + '</td>' +
      '<td class="num">' + (up ? '' : '−') + U.fmtMoney(t.amount_minor, dec) + '</td>' +
      '<td class="num">' + (st === 'completed' ? U.fmtMoney(run, dec) : 'خارج الرصيد') + '</td>' +
      '<td>' + U.esc(t.ref_no || '') + '</td></tr>';
  }).join('');
  const stuckCount = mv.filter((t) => Store.bankStatusOf(t) !== 'completed').length;
  const sheet = '<div class="sheet a4" id="doc-sheet">' +
    '<div class="sheet-head"><div class="sheet-logo">' + (s.print_show_logo && s.logo ? '<img src="' + U.esc(s.logo) + '" alt="شعار">' : '<span class="mono">' + U.esc((s.office_name || 'ن').trim().charAt(0)) + '</span>') + '</div>' +
      '<div class="sheet-office"><h1>' + U.esc(s.office_name || 'اسم المكتب') + '</h1>' +
        (s.office_address ? '<p>' + U.esc(s.office_address) + '</p>' : '') +
        ((s.office_phone || s.office_license) ? '<p>' + (s.office_phone ? 'هاتف: ' + U.esc(s.office_phone) : '') + (s.office_license ? ' · س.ت: ' + U.esc(s.office_license) : '') + '</p>' : '') +
      '</div></div>' +
    '<div class="sheet-doc"><div class="t">كشف حساب مصرفي</div><div class="d">' + U.fmtDate(U.todayISO()) + '</div></div>' +
    '<div class="sheet-meta">' +
      '<div class="m"><span>الحساب</span><b>' + U.esc(b.display_name) + '</b></div>' +
      '<div class="m"><span>المصرف</span><b>' + U.esc(b.bank_name || '—') + '</b></div>' +
      '<div class="m"><span>رقم الحساب</span><b class="mono" dir="ltr">' + U.esc(b.account_no || '—') + '</b></div>' +
      '<div class="m"><span>العملة</span><b>' + U.esc(Store.nameOf(b.currency)) + ' (' + U.esc(b.currency) + ')</b></div>' +
      '<div class="m"><span>الفترة</span><b>' + U.fmtShortDate(from) + ' — ' + U.fmtShortDate(to) + '</b></div>' +
      '<div class="m"><span>الرصيد الافتتاحي</span><b>' + U.fmtMoney(Store.bankBalance(b.id, U.addDays(from, -1)), dec) + '</b></div>' +
    '</div>' +
    '<table class="items"><thead><tr><th>التاريخ</th><th>المستند</th><th>العميل</th><th>النوع</th><th>الحالة</th><th class="num">المبلغ</th><th class="num">الرصيد</th><th>المرجع</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="8">لا حركات</td></tr>') + '</tbody>' +
      '<tfoot><tr class="total"><td colspan="6">الرصيد الفعلي في المصرف حتى نهاية الفترة (المنفّذ فقط)</td><td class="num">' + U.fmtMoney(Store.bankBalance(b.id, to), dec) + '</td><td></td></tr></tfoot></table>' +
    '<div class="sheet-words">منه مال العملاء: <b>' + U.fmtMoney(Store.customersHeldInBank(b.id, to), dec) + ' ' + U.esc(b.currency) + '</b> · مال المكتب في الحساب: <b>' + U.fmtMoney(Store.bankOwn(b.id, to), dec) + ' ' + U.esc(b.currency) + '</b></div>' +
    (stuckCount ? '<div class="sheet-credit">يوجد ' + stuckCount + ' حوالة معلّقة أو مرتجعة في هذا الكشف، مظللة، وغير محسوبة في الرصيد.</div>' : '') +
    '<div class="sheet-sign"><div>توقيع المسؤول</div><div>أمين الخزنة</div><div>الختم</div></div>' +
    '<div class="sheet-foot"><span>كشف حساب مصرفي — ' + U.esc(b.display_name) + ' · ' + U.esc(s.office_name || '') + '</span><span>طُبع ' + U.fmtDateTime(new Date().toISOString()) + '</span></div>' +
  '</div>';

  return '<div class="view-inner">' +
    stmtBar({ backHref: '#/bank/' + b.id, backLabel: 'رجوع لكشف الحساب', badge: 'كشف حساب مصرفي · ' + b.display_name }) +
    '<form class="toolbar no-print" id="bank-stmt-filter"><label class="small muted">من</label><input class="input" type="date" name="from" value="' + U.esc(from) + '" style="width:auto"><label class="small muted">إلى</label><input class="input" type="date" name="to" value="' + U.esc(to) + '" style="width:auto"><button class="btn btn-outline btn-sm" type="submit">تحديث الكشف</button><button class="btn btn-outline btn-sm" type="button" id="btn-export-bank-stmt">تصدير CSV</button></form>' +
    '<div class="sheet-scroll">' + sheet + '</div></div>';
};

Views.bankStatement.mount = function (ctx) {
  bindStmtBar();
  const id = ctx.params[0];
  const f = document.getElementById('bank-stmt-filter');
  if (f) f.onsubmit = (e) => { e.preventDefault(); if (!f.from.value || !f.to.value || f.from.value > f.to.value) { U.toast('تحقق من الفترة المحددة', 'bad'); return; } App.go('#/bank/' + id + '/statement?from=' + f.from.value + '&to=' + f.to.value); };
  const ex = document.getElementById('btn-export-bank-stmt');
  if (ex) ex.onclick = () => { const b = Store.bank(id); const from = f ? f.from.value : null, to = f ? f.to.value : null; let running = Store.bankBalance(id, from ? U.addDays(from, -1) : null); const rows = Store.bankMovements(id, from, to).map((t) => { const status = Store.bankStatusOf(t), up = t.type === 'receipt'; if (status === 'completed') running += up ? t.amount_minor : -t.amount_minor; return [t.business_date, t.doc_no || '', t.customer_name || '', up ? 'وارد' : 'صادر', Store.BANK_STATUS_AR[status] || '', Export.numCell(t.amount_minor, Store.decimalsOf(b.currency)), status === 'completed' ? Export.numCell(running, Store.decimalsOf(b.currency)) : 'خارج الرصيد']; }); Export.csv('bank-statement-' + id + '-' + U.todayISO() + '.csv', ['التاريخ','المستند','البيان','النوع','الحالة','المبلغ','الرصيد بعد الحركة'], rows); };
};

/* ---------------- مطابقة المصرف الشهرية ---------------- */
Views.bankReconcile = function (ctx) {
  const b = Store.bank(ctx.params[0]);
  if (!b) return '<div class="view-inner">' + V.pageHead('مطابقة مصرفية', '') +
    '<div class="err-state"><div class="err-ic">' + U.ico('db') + '</div><h3>الحساب غير موجود</h3>' +
    '<p>تحقق من الرابط أو ارجع إلى قائمة المصارف.</p><a class="btn btn-outline" href="#/banks">رجوع إلى المصارف</a></div></div>';
  const q = ctx.query || {};
  const dec = Store.decimalsOf(b.currency);
  const today = U.todayISO();
  const to = q.to || today.slice(0, 7) + '-' + String(new Date(U.parseISO(today).getFullYear(), U.parseISO(today).getMonth() + 1, 0).getDate()).padStart(2, '0');
  const from = q.from || (to.slice(0, 7) + '-01');
  const mv = Store.bankMovements(b.id, from, to);
  const sysBal = Store.bankBalance(b.id, to);
  const openBal = Store.bankBalance(b.id, U.addDays(from, -1));
  const existing = Store.reconciliationsFor(b.id).find((r) => r.from === from && r.to === to) || null;
  const matched = existing ? (existing.matched || []) : [];
  const stuck = mv.filter((t) => Store.bankStatusOf(t) !== 'completed');

  const rows = mv.map((t) => {
    const up = t.type === 'receipt';
    const st = Store.bankStatusOf(t);
    const badge = st === 'completed' ? '<span class="badge green dot">منفّذة</span>' : st === 'pending' ? '<span class="badge amber dot">معلّقة</span>' : '<span class="badge red dot">مرتجعة</span>';
    return '<tr' + (st === 'completed' ? '' : ' class="is-stuck"') + '>' +
      '<td><input type="checkbox" class="rec-check" aria-label="تحديد الحركة ' + U.esc(t.doc_no || t.id) + '" data-id="' + U.esc(t.id) + '"' + (matched.indexOf(t.id) >= 0 ? ' checked' : '') + '></td>' +
      '<td class="nowrap">' + U.fmtShortDate(t.business_date) + '</td>' +
      '<td class="nowrap">' + (t.movement_kind === 'bank_transfer'
        ? V.docNo(t.doc_label || 'نقل بين الحسابات', t.doc_no || '')
        : '<a class="row-link-a" href="#/doc/' + (t.doc_kind || t.type) + '/' + t.id + '">' + V.docNo(t.doc_label, t.doc_no) + '</a>') + '</td>' +
      '<td>' + U.esc(t.customer_name || 'عميل نقدي') + '</td>' +
      '<td><span class="badge ' + (up ? 'green' : 'red') + ' dot">' + (t.movement_kind === 'bank_transfer' ? (up ? 'تحويل وارد' : 'تحويل صادر') : (t.invoice ? 'فاتورة' : (up ? 'إيداع' : 'حوالة'))) + '</span></td>' +
      '<td>' + badge + '</td>' +
      '<td class="num ' + (up ? 'pos' : 'neg') + '">' + (up ? '+' : '−') + U.fmtMoney(t.amount_minor, dec) + '</td>' +
      '<td class="mono hide-sm">' + U.esc(t.ref_no || '—') + '</td></tr>';
  }).join('');

  return '<div class="view-inner">' +
    '<nav class="breadcrumb"><a href="#/">الرئيسية</a><span class="sep">/</span><a href="#/banks">المصارف</a><span class="sep">/</span>' +
      '<a href="#/bank/' + b.id + '">' + U.esc(b.display_name) + '</a><span class="sep">/</span><span>مطابقة</span></nav>' +
    V.pageHead('مطابقة كشف المصرف', b.display_name + (b.bank_name ? ' · ' + b.bank_name : '') + ' · ' + Store.nameOf(b.currency),
      '<a class="btn btn-outline" href="#/bank/' + b.id + '">رجوع إلى الكشف</a>') +
    '<div class="toolbar"><form class="flex" id="rec-filter" style="gap:8px;flex-wrap:wrap">' +
      '<span class="small muted">الفترة</span>' +
      '<input class="input" type="date" name="from" aria-label="من تاريخ" value="' + U.esc(from) + '" style="width:auto">' +
      '<input class="input" type="date" name="to" aria-label="إلى تاريخ" value="' + U.esc(to) + '" style="width:auto">' +
      '<button class="btn btn-outline btn-sm" type="submit">تحديث</button></form>' +
      '<span class="spacer"></span>' + (existing ? '<span class="badge green dot">مطابقة محفوظة</span>' : '<span class="badge outline">لم تُعتمد بعد</span>') + '</div>' +

    (stuck.length ? '<div class="notice warn" style="margin-bottom:14px">' + U.ico('alert', 'sm') +
      '<div><b>' + stuck.length + ' حوالة معلّقة أو مرتجعة</b> في هذه الفترة — لا تدخل في رصيد النظام، لكنها معروضة هنا لتطابقها مع كشف المصرف وتقرر مصيرها.</div></div>' : '') +

    '<div class="grid-3" style="margin-bottom:14px">' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">رصيد النظام آخر الفترة (المنفّذ فقط)</span><div class="kpi-value" id="sys-bal" data-val="' + U.esc(sysBal) + '">' + U.fmtMoney(sysBal, dec) + '</div><span class="kpi-meta">شامل إيداعات العملاء (' + U.fmtMoney(Store.customersHeldInBank(b.id), dec) + ') لأن كشف المصرف يشملها · من ' + U.fmtShortDate(from) + ' إلى ' + U.fmtShortDate(to) + '</span></div>' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">رصيد كشف المصرف (كما في الكشف)</span>' +
        '<input class="input mono" id="rec-bank-bal" inputmode="decimal" value="' + (existing ? U.fmtMoney(existing.statement_balance_minor, dec) : '') + '" placeholder="0.00" style="margin-top:4px">' +
        '<span class="kpi-meta">انسخ الرصيد الختامي من كشف المصرف</span></div>' +
      '<div class="card" style="padding:14px 16px"><span class="kpi-label">الفرق</span><div class="kpi-value" id="rec-diff">—</div><span class="kpi-meta" id="rec-diff-note">أدخل رصيد الكشف ليظهر الفرق</span></div>' +
    '</div>' +

    '<section class="card" style="margin-bottom:14px"><div class="card-head"><h2>حركات الفترة</h2>' +
      '<span class="spacer"></span><button class="btn btn-outline btn-sm" id="rec-check-all">تحديد الكل</button></div>' +
      '<div class="table-wrap" style="border:0"><table class="tbl compact"><thead><tr><th style="width:40px"><span class="sr-only">تحديد</span></th><th>التاريخ</th><th>المستند</th><th>العميل</th><th>النوع</th><th>الحالة</th><th class="num">المبلغ</th><th class="hide-sm">المرجع</th></tr></thead><tbody>' +
      (mv.length ? rows : '<tr class="row-empty"><td colspan="8">لا حركات في هذه الفترة</td></tr>') + '</tbody></table></div>' +
      '<div class="card-foot flex" style="gap:9px;flex-wrap:wrap">' +
        '<input class="input" id="rec-by" placeholder="اسم من أجرى المطابقة" style="max-width:240px" value="' + U.esc(existing ? existing.signed_by || '' : '') + '">' +
        '<input class="input" id="rec-note" placeholder="ملاحظة (اختياري)" style="max-width:320px" value="' + U.esc(existing ? existing.note || '' : '') + '">' +
        '<span class="spacer"></span><button class="btn btn-gold" id="rec-save">' + U.ico('check', 'sm') + 'اعتماد المطابقة</button>' +
      '</div></section></div>';
};

Views.bankReconcile.mount = function (ctx) {
  const id = ctx.params[0];
  const b = Store.bank(id);
  if (!b) return;   // الشاشة نفسها عرضت لوحة «الحساب غير موجود» — لا نكمل بمصرف غير موجود
  const dec = Store.decimalsOf(b.currency);
  const sysEl = document.getElementById('sys-bal');
  const bankEl = document.getElementById('rec-bank-bal');
  const diffEl = document.getElementById('rec-diff');
  const noteEl = document.getElementById('rec-diff-note');
  const recalc = () => {
    const sys = Number(sysEl.dataset.val) || 0;
    if (!bankEl.value.trim()) { diffEl.textContent = '—'; diffEl.className = 'kpi-value'; noteEl.textContent = 'أدخل رصيد الكشف ليظهر الفرق'; return; }
    const bank = U.parseAmount(bankEl.value, dec);
    const diff = bank - sys;
    diffEl.textContent = U.fmtMoney(diff, dec);
    diffEl.className = 'kpi-value ' + (diff === 0 ? '' : diff > 0 ? 'gold' : 'red');
    noteEl.textContent = diff === 0 ? 'مطابق تماماً' : diff > 0 ? 'كشف المصرف أعلى من النظام' : 'النظام أعلى من كشف المصرف';
  };
  if (bankEl) bankEl.addEventListener('input', recalc);
  recalc();
  const all = document.getElementById('rec-check-all');
  if (all) all.onclick = () => {
    const boxes = Array.from(document.querySelectorAll('.rec-check'));
    const anyUnchecked = boxes.some((c) => !c.checked);
    boxes.forEach((c) => { c.checked = anyUnchecked; });
  };
  const f = document.getElementById('rec-filter');
  if (f) f.addEventListener('submit', (e) => {
    e.preventDefault();
    App.go('#/bank/' + id + '/reconcile?from=' + f.from.value + '&to=' + f.to.value);
  });
  const save = document.getElementById('rec-save');
  if (save) save.onclick = async () => {
    if (!bankEl.value.trim()) { U.toast('أدخل رصيد كشف المصرف', 'bad'); bankEl.focus(); return; }
    const by = (document.getElementById('rec-by') || {}).value || '';
    if (!by.trim()) { U.toast('اكتب اسم من أجرى المطابقة', 'bad'); return; }
    const matched = Array.from(document.querySelectorAll('.rec-check')).filter((c) => c.checked).map((c) => c.dataset.id);
    try {
      await Store.saveReconciliation({
        bank_id: id, from: f.from.value, to: f.to.value,
        statement_balance_minor: U.parseAmount(bankEl.value, dec),
        system_balance_minor: Number(sysEl.dataset.val) || 0,
        matched, signed_by: by, note: (document.getElementById('rec-note') || {}).value || '',
      });
      U.toast('تم اعتماد المطابقة وحفظها', 'ok');
      App.go('#/bank/' + id);
    } catch (err) { U.toast(err.message || 'تعذّر الحفظ', 'bad'); }
  };
};


/* تغيير حالة التحويل مع تسجيل سبب التغيير */
function bankStatusModal(txId) {
  const t = Store.d.tx.find((x) => x.id === txId);
  if (!t) return;
  const cur = Store.bankStatusOf(t);
  const dec = Store.decimalsOf(t.currency);
  const log = (t.status_log || []).map((l) => '<div class="small muted">' + U.fmtDateTime(l.at) + ' — من «' + Store.BANK_STATUS_AR[l.from] + '» إلى «' + Store.BANK_STATUS_AR[l.to] + '»' + (l.reason ? ' · ' + U.esc(l.reason) : '') + (l.by ? ' · ' + U.esc(l.by) : '') + '</div>').join('');
  U.modal({
    title: 'حالة التحويل — ' + (t.doc_label || '') + ' ' + t.doc_no,
    body: '<div class="form-grid">' +
      '<div class="field full"><span class="hint">' + U.esc(t.customer_name || 'عميل نقدي') + ' · ' + U.fmtMoney(t.amount_minor, dec) + ' ' + U.esc(t.currency) + ' · ' + U.esc(t.ref_no || 'بلا مرجع') + '</span></div>' +
      '<div class="field full"><label for="st-val">الحالة</label><select class="select" id="st-val">' +
        ['completed', 'pending', 'returned'].map((k) => '<option value="' + U.esc(k) + '"' + (cur === k ? ' selected' : '') + '>' + Store.BANK_STATUS_AR[k] + '</option>').join('') +
      '</select><span class="hint">المعلّقة والمرتجعة لا تُحسب في رصيد الحساب.</span></div>' +
      '<div class="field full"><label for="st-reason">سبب التغيير</label><input class="input" id="st-reason" placeholder="مثال: وصل المال من المصرف اليوم"></div>' +
      '<div class="field full"><label for="st-by">اسم من غيّر الحالة</label><input class="input" id="st-by" placeholder="اسم المحاسب"></div>' +
      (log ? '<div class="field full"><label>سجل التغييرات</label>' + log + '</div>' : '') +
    '</div>',
    footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="st-save">حفظ الحالة</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      el.querySelector('#st-save').onclick = async () => {
        const val = el.querySelector('#st-val').value;
        const reason = el.querySelector('#st-reason').value.trim();
        const by = el.querySelector('#st-by').value.trim();
        if (val !== cur && !reason) { U.toast('اكتب سبب تغيير الحالة', 'bad'); return; }
        try {
          await Store.setBankStatus(txId, val, reason, by);
          close(); U.toast('تم تحديث حالة التحويل', 'ok'); App.rerender();
        } catch (err) { U.toast(err.message, 'bad'); }
      };
    },
  });
}
