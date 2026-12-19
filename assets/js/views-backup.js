/* views-backup.js — backup / restore / snapshots + customers */
window.Views = window.Views || {};

Views.backup = function () {
  if (!Store.can('backup.write')) {
    return '<div class="view-inner">' + V.pageHead('النسخ الاحتياطي', '') +
      V.empty('lock', 'لا تملك صلاحية النسخ الاحتياطي', 'تنزيل النسخ أو استعادتها متاح للمالك والمدير فقط.', '<a class="btn btn-outline" href="#/dashboard">الرجوع</a>') + '</div>';
  }
  const s = Store.settings();
  const counts = {
    vaults: Store.d.vaults.length, currencies: Store.d.currencies.length, customers: Store.d.customers.length,
    tx: Store.d.tx.length, invoices: Store.d.invoices.length, transfers: Store.d.transfers.length, rates: Store.d.rates.length,
  };
  return '<div class="view-inner">' +
    V.pageHead('النسخ الاحتياطي', 'كل البيانات محفوظة على هذا الجهاز — هذه الشاشة لنقلها أو استعادتها') +
    '<div class="grid-3" style="margin-bottom:16px">' +
      '<section class="card"><div class="card-head">' + U.ico('download', 'sm') + '<h2>تصدير نسخة كاملة</h2></div>' +
        '<div class="card-body"><p class="small muted" style="line-height:1.7">ملف JSON كامل يحتوي البيانات المالية وسجل التدقيق وعدادات الترقيم. لا يتضمن رموز الدخول السرية أو طوابير المزامنة المؤقتة.</p>' +
        '<div class="flex mt-2" style="gap:8px"><button class="btn btn-green" id="btn-export">' + U.ico('download', 'sm') + 'تنزيل نسخة كاملة</button>' +
        '<button class="btn btn-outline" id="btn-export-seq" title="نسخة خفيفة بدون عدادات الترقيم — لا تستخدمها للنقل إلى جهاز جديد">بدون العدادات</button></div></div></section>' +

      '<section class="card"><div class="card-head">' + U.ico('upload', 'sm') + '<h2>استيراد نسخة</h2></div>' +
        '<div class="card-body"><p class="small muted" style="line-height:1.7">اختر ملف نسخة احتياطية سابقة. «دمج» يحتفظ بالأحدث من كل سجل، و«استبدال» يستبدل البيانات داخل معاملة واحدة بعد حفظ نسخة أمان تلقائية.</p>' +
        '<input type="file" id="file-import" aria-label="ملف النسخة الاحتياطية للاستيراد" accept="application/json,.json" class="input" style="height:auto;padding:8px;font-size:12px">' +
        '<div class="flex mt-2" style="gap:8px"><button class="btn btn-outline" id="btn-import-merge" disabled>دمج</button>' +
        '<button class="btn btn-danger-ghost" id="btn-import-replace" disabled>استبدال كامل</button></div></div></section>' +

      '<section class="card"><div class="card-head">' + U.ico('db', 'sm') + '<h2>النسخ التلقائي</h2></div>' +
        '<div class="card-body"><p class="small muted" style="line-height:1.7">يحفظ النظام نسخة تلقائية داخل الجهاز مرة كل يوم عند أول فتح، ويحتفظ بآخر ١٤ نسخة.</p>' +
        '<div class="kv"><span>آخر نسخة تلقائية</span><b>' + (s.last_snapshot_at ? U.relTime(s.last_snapshot_at) : 'لا توجد') + '</b></div>' +
        '<button class="btn btn-outline btn-sm mt-2" id="btn-snapshot">' + U.ico('plus', 'sm') + 'نسخة الآن</button></div></section>' +
    '</div>' +

    '<div class="grid-2">' +
      '<section class="card"><div class="card-head"><h2>النسخ المحفوظة داخل الجهاز</h2><span class="spacer"></span><span class="small muted" id="snap-count"></span></div>' +
        '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr><th>التاريخ</th><th>النوع</th><th class="num hide-sm">الحجم</th><th>المحتوى</th><th><span class="sr-only">استعادة</span></th></tr></thead><tbody id="snap-rows"><tr><td colspan="5" class="muted">جارٍ التحميل…</td></tr></tbody></table></div></section>' +

      '<section class="card"><div class="card-head"><h2>ماذا تشمل النسخة؟</h2></div><div class="card-body">' +
        '<div class="kv"><span>الخزاين</span><b class="num">' + counts.vaults + '</b></div>' +
        '<div class="kv"><span>العملات</span><b class="num">' + counts.currencies + '</b></div>' +
        '<div class="kv"><span>العملاء</span><b class="num">' + counts.customers + '</b></div>' +
        '<div class="kv"><span>إيصالات القبض والصرف</span><b class="num">' + counts.tx + '</b></div>' +
        '<div class="kv"><span>الفواتير</span><b class="num">' + counts.invoices + '</b></div>' +
        '<div class="kv"><span>التحويلات بين الخزاين</span><b class="num">' + counts.transfers + '</b></div>' +
        '<div class="kv"><span>سجلات الأسعار</span><b class="num">' + counts.rates + '</b></div>' +
        '<div class="notice mt-2">' + U.ico('info', 'sm') + '<div><b>لا تشمل:</b> رموز دخول المالك والمستخدمين (تظل الرموز المحلية على الجهاز الحالي)، وقائمة انتظار المزامنة الداخلية، والنسخ التلقائية السابقة.</div></div>' +
        '<div class="notice warn mt-1">' + U.ico('alert', 'sm') + '<div>الملف غير مشفّر: احفظه في مكان آمن (ذاكرة خارجية أو بريدك). هذا الملف هو وسيلة نقل البيانات إلى جهاز آخر حتى يتم ربط خادم مزامنة.</div></div>' +
      '</div></section>' +
    '</div>' +
  '</div>';
};

Views.backup.mount = function () {
  const dl = (payload, name) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const name = () => 'maaz-backup-' + U.todayISO() + '.json';

  const be = document.getElementById('btn-export');
  if (be) be.onclick = async () => {
    const payload = await Store.exportBackup(true);
    dl(payload, name());
    await Store.saveSettings({ last_backup_at: U.nowIso() });
    U.toast('تم تنزيل النسخة الاحتياطية', 'ok');
  };
  const bes = document.getElementById('btn-export-seq');
  if (bes) bes.onclick = async () => {
    const payload = await Store.exportBackup(false);
    dl(payload, 'maaz-backup-without-seq-' + U.todayISO() + '.json');
    U.toast('تم تنزيل نسخة بدون عدادات الترقيم — لا تستخدمها على جهاز جديد', 'warn');
  };

  let pending = null;
  const file = document.getElementById('file-import');
  const mBtn = document.getElementById('btn-import-merge');
  const rBtn = document.getElementById('btn-import-replace');
  if (file) file.addEventListener('change', async () => {
    const f = file.files[0];
    pending = null;
    if (!f) return;
    try {
      const txt = await f.text();
      pending = JSON.parse(txt);
      if (pending.app !== 'nakhil-exchange' || Number(pending.schema || 1) !== 1) throw new Error('ملف غير متوافق أو إصدار النسخة غير مدعوم');
      Store.validateBackupData(pending.data);
      const c = pending.counts || {};
      mBtn.disabled = false; rBtn.disabled = false;
      U.toast('الملف جاهز: ' + (c.transactions || 0) + ' مستند · ' + (c.vaults || 0) + ' خزنة', 'ok', 4000);
    } catch (e) {
      U.toast('تعذّر قراءة الملف: ' + e.message, 'bad');
      mBtn.disabled = true; rBtn.disabled = true;
    }
  });
  if (mBtn) mBtn.onclick = async () => {
    if (!pending) return;
    try { await Store.importBackup(pending, 'merge'); U.toast('تم دمج النسخة', 'ok'); App.rerender(); }
    catch (e) { U.toast(e.message, 'bad'); }
  };
  if (rBtn) rBtn.onclick = async () => {
    if (!pending) return;
    const ok = await U.confirmDialog({
      title: 'استبدال كل البيانات', danger: true, confirmText: 'استبدال',
      body: 'سيتم حفظ نسخة أمان من البيانات الحالية أولاً، ثم استبدال البيانات داخل معاملة واحدة. لو فشل الاستيراد ستظل البيانات الحالية كما هي.',
    });
    if (!ok) return;
    try { await Store.importBackup(pending, 'replace'); U.toast('تم استبدال البيانات', 'ok'); App.rerender(); }
    catch (e) { U.toast(e.message, 'bad'); }
  };
  const sn = document.getElementById('btn-snapshot');
  if (sn) sn.onclick = async () => { await Store.snapshot('manual'); U.toast('تم حفظ نسخة داخلية', 'ok'); App.rerender(); };

  (async () => {
    const rows = await Store.listSnapshots();
    const body = document.getElementById('snap-rows');
    const cnt = document.getElementById('snap-count');
    if (cnt) cnt.textContent = rows.length + ' نسخة';
    if (!body) return;
    body.innerHTML = rows.length ? rows.map((r) => '<tr>' +
      '<td class="nowrap">' + U.fmtDateTime(r.created_at) + '</td>' +
      '<td>' + (r.reason === 'auto' ? '<span class="badge gray">تلقائية</span>' : r.reason === 'manual' ? '<span class="badge gold">يدوية</span>' : '<span class="badge blue">' + U.esc(r.reason) + '</span>') + '</td>' +
      '<td class="num hide-sm">' + Math.round(r.size / 1024) + ' ك.ب</td>' +
      '<td class="small muted">' + (r.counts ? (r.counts.transactions || 0) + ' مستند · ' + (r.counts.vaults || 0) + ' خزنة' : '') + '</td>' +
      '<td class="nowrap"><button class="btn btn-ghost btn-sm" data-restore="' + U.esc(r.id) + '">استعادة</button></td></tr>').join('')
      : '<tr><td colspan="5" class="muted">لا توجد نسخ داخلية بعد</td></tr>';
    body.querySelectorAll('[data-restore]').forEach((b) => {
      b.onclick = async () => {
        const ok = await U.confirmDialog({ title: 'استعادة نسخة', danger: true, confirmText: 'استعادة', body: 'سيتم استبدال البيانات الحالية بمحتوى هذه النسخة.' });
        if (!ok) return;
        await Store.restoreSnapshot(b.dataset.restore);
        U.toast('تمت الاستعادة', 'ok');
        App.rerender();
      };
    });
  })();
};

/* ---------------- customers ---------------- */
Views.customers = function (ctx) {
  const q = ctx.query || {};
  const search = (q.q || '').trim().toLowerCase();
  const local = Store.localCode();
  const from = U.addDays(U.todayISO(), -365);
  const summary = Store.customerSummary(from, U.todayISO());
  let list = Store.d.customers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  if (search) list = list.filter((c) => (c.name + ' ' + (c.id_number || '')).toLowerCase().indexOf(search) >= 0);
  const byName = {};
  summary.forEach((s) => { byName[s.name] = s; });
  const owedMap = {};
  let owedTotal = 0;
  Store.receivables().forEach((r) => {
    const key = r.customer_id || ('name:' + r.customer_name);
    owedMap[key] = (owedMap[key] || 0) + r.owed_lyd;
    owedTotal += r.owed_lyd;
  });
  const owedOf = (c) => (owedMap[c.id] || 0) + (owedMap['name:' + c.name] || 0);

  const balMap = Store.customerBalancesMap();
  const balancesOf = (c) => {
    const a = balMap['id:' + c.id] || {};
    const b = balMap['name:' + (c.name || '').trim()] || {};
    const out = {};
    Object.keys(a).forEach((k) => { out[k] = (out[k] || 0) + a[k]; });
    Object.keys(b).forEach((k) => { out[k] = (out[k] || 0) + b[k]; });
    return Object.keys(out).map((code) => ({ currency: code, decimals: Store.decimalsOf(code), balance: out[code] }))
      .filter((r) => r.balance !== 0)
      .sort((x, y) => Math.abs(Store.lydEquivalent(y.balance, y.currency)) - Math.abs(Store.lydEquivalent(x.balance, x.currency)));
  };

  const rows = list.map((c) => {
    const s = byName[c.name] || { count: 0, receipts_lyd: 0, payments_lyd: 0 };
    const owed = owedOf(c);
    const bals = balancesOf(c);
    const balsLyd = bals.reduce((a, r) => a + Store.lydEquivalent(r.balance, r.currency), 0);
    const chips = bals.length
      ? bals.map((r) => '<span class="badge ' + (r.balance < 0 ? 'red' : 'gray') + '" style="margin:1px 0;font-variant-numeric:tabular-nums">' +
          U.fmtMoney(r.balance, r.decimals) + ' ' + U.esc(r.currency) + '</span>').join(' ')
      : '<span class="muted small">لا رصيد</span>';
    return '<tr class="is-click" data-open="' + U.esc(c.id) + '">' +
      '<td><b><a class="row-link-a" href="#/customer/' + c.id + '">' + U.esc(c.name) + '</a></b>' + (c.note ? '<div class="small muted">' + U.esc(c.note) + '</div>' : '') + '</td>' +
      '<td class="mono hide-sm">' + U.esc(c.id_number || '—') + '</td>' +
      '<td class="mono hide-sm">' + U.esc(c.phone || '—') + '</td>' +
      '<td class="num hide-sm">' + s.count + '</td>' +
      '<td class="num pos">' + U.fmtMoney(s.receipts_lyd, Store.decimalsOf(Store.localCode())) + '</td>' +
      '<td class="num neg">' + U.fmtMoney(s.payments_lyd, Store.decimalsOf(Store.localCode())) + '</td>' +
      '<td class="num strong">' + U.fmtMoney(s.receipts_lyd - s.payments_lyd, Store.decimalsOf(Store.localCode())) + '</td>' +
      '<td class="num strong ' + (owed > 0 ? 'neg' : 'muted') + '">' + (owed > 0 ? U.fmtMoney(owed, Store.decimalsOf(Store.localCode())) : '—') + '</td>' +
      '<td class="hide-sm" style="min-width:150px">' + chips + '</td>' +
      '<td class="num strong ' + (balsLyd < 0 ? 'neg' : balsLyd > 0 ? 'gold' : 'muted') + '">' + (bals.length ? U.fmtMoney(balsLyd, Store.decimalsOf(Store.localCode())) : '—') + '</td>' +
      '<td class="nowrap" style="width:1%"><button class="btn btn-ghost btn-sm" data-edit="' + U.esc(c.id) + '" data-tip="تعديل" aria-label="تعديل ' + U.esc(c.name) + '">' + U.ico('edit', 'sm') + '</button>' +
      '<a class="btn btn-ghost btn-sm" href="#/customer/' + c.id + '" data-tip="ملف العميل" aria-label="ملف العميل ' + U.esc(c.name) + '">' + U.ico('file', 'sm') + '</a>' +
      '<a class="btn btn-ghost btn-sm" href="#/statement/' + c.id + '" data-tip="كشف حساب" aria-label="كشف حساب ' + U.esc(c.name) + '">' + U.ico('print', 'sm') + '</a></td></tr>';
  }).join('');

  return '<div class="view-inner">' +
    V.pageHead('العملاء', list.length + ' عميل مسجّل · ملخص آخر ١٢ شهراً' +
        (owedTotal > 0 ? ' · <b style="color:var(--red)">مستحق على العملاء ' + U.fmtMoney(owedTotal, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + '</b>' : ''),
      '<a class="btn btn-outline" href="#/accxfer/new">' + U.ico('swap', 'sm') + 'تحويل بين حسابين</a>' +
      '<button class="btn btn-green" id="btn-new-cust">' + U.ico('plus', 'sm') + 'عميل جديد</button>') +
    '<div class="toolbar"><div class="search">' + U.ico('search', 'sm') +
      '<input class="input" id="cust-search" placeholder="ابحث بالاسم أو رقم الهوية" value="' + U.esc(q.q || '') + '"></div></div>' +
    '<div class="card"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)">' +
      (list.length ? '<table class="tbl"><thead><tr><th>العميل</th><th class="hide-sm">رقم الهوية</th><th class="hide-sm">الهاتف</th><th class="num hide-sm">حركات</th><th class="num">إجمالي القبض (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">إجمالي الصرف (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">الصافي</th><th class="num">مستحق عليه</th><th class="hide-sm">أرصدة العملات</th><th class="num">إجمالي الأرصدة (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th><span class="sr-only">إجراءات</span></th></tr></thead><tbody>' + rows + '</tbody></table>'
        : V.empty('users', 'لا عملاء', 'أضف عميلاً أو سجّل عملية باسمه ليظهر هنا.', '<button class="btn btn-green" id="btn-new-cust2">عميل جديد</button>')) +
    '</div></div></div>';
};

Views.customers.mount = function (ctx) {
  const open = () => customerModal(null);
  const a = document.getElementById('btn-new-cust'); if (a) a.onclick = open;
  const b = document.getElementById('btn-new-cust2'); if (b) b.onclick = open;
  document.querySelectorAll('[data-edit]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); customerModal(el.dataset.edit); }));
  document.querySelectorAll('[data-open]').forEach((el) => el.addEventListener('click', () => App.go('#/customer/' + el.dataset.open)));
  const inp = document.getElementById('cust-search');
  if (inp) inp.addEventListener('input', U.debounce(() => App.go('#/customers?q=' + encodeURIComponent(inp.value), { replace: true }), 250));
};

function customerModal(id) {
  const c = id ? Store.customer(id) : null;
  U.modal({
    title: c ? 'تعديل العميل' : 'عميل جديد',
    body: '<div class="form-grid">' +
      '<div class="field full"><label for="cu-name">الاسم <span class="req">*</span></label><input class="input" id="cu-name" value="' + U.esc(c ? c.name : '') + '"></div>' +
      '<div class="field"><label for="cu-id">رقم الهوية / السجل</label><input class="input mono" id="cu-id" value="' + U.esc(c ? c.id_number || '' : '') + '"></div>' +
      '<div class="field"><label for="cu-phone">الهاتف</label><input class="input mono" id="cu-phone" value="' + U.esc(c ? c.phone || '' : '') + '"></div>' +
      '<div class="field full"><label for="cu-note">ملاحظة</label><input class="input" id="cu-note" value="' + U.esc(c ? c.note || '' : '') + '"></div>' +
    '</div>',
    footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="cu-save">حفظ</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      el.querySelector('#cu-save').onclick = async () => {
        try {
          await Store.upsertCustomer({
            id: c ? c.id : undefined,
            name: el.querySelector('#cu-name').value.trim(),
            id_number: el.querySelector('#cu-id').value.trim(),
            phone: el.querySelector('#cu-phone').value.trim(),
            note: el.querySelector('#cu-note').value.trim(),
          });
          close(); U.toast('تم حفظ العميل', 'ok'); App.rerender();
        } catch (err) { U.toast(err.message, 'bad'); }
      };
    },
  });
}
