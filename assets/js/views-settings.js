/* views-settings.js — office info, PIN, print defaults, danger zone */
window.Views = window.Views || {};

Views.settings = function () {
  const s = Store.settings();
  const local = Store.localCode();
  const currencies = Store.d.currencies.slice().sort((a, b) => (a.sort || 99) - (b.sort || 99));
  const vaults = Store.d.vaults.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  return '<div class="view-inner">' +
    V.pageHead('الإعدادات', 'بيانات المكتب، الأمان، الطباعة، وإعادة التعيين') +
    (function () {
      const active = Store.activeOfficeId();
      const offices = Store.officesList();
      const rows = offices.map((o) => {
        const c = Store.officeCounts(o.id);
        const cur = o.id === active;
        return '<tr><td><b>' + U.esc(o.name) + '</b>' + (cur ? ' <span class="badge green dot">المكتب الحالي</span>' : '') +
            (o.address ? '<div class="small muted">' + U.esc(o.address) + '</div>' : '') + '</td>' +
          '<td class="mono hide-sm">' + U.esc(o.phone || '—') + '</td>' +
          '<td class="num hide-sm">' + c.vaults + '</td><td class="num hide-sm">' + c.customers + '</td><td class="num">' + c.documents + '</td>' +
          '<td class="nowrap" style="width:1%">' +
            (cur ? '' : '<button class="btn btn-ghost btn-sm" data-switch="' + U.esc(o.id) + '">تبديل</button>') +
            '<button class="btn btn-ghost btn-sm" data-edit-office="' + U.esc(o.id) + '" data-tip="تعديل" aria-label="تعديل ' + U.esc(o.name) + '">' + U.ico('edit', 'sm') + '</button>' +
          '</td></tr>';
      }).join('');
      return '<section class="card" style="margin-bottom:16px"><div class="card-head"><h2>المكاتب</h2>' +
        '<span class="spacer"></span><span class="small muted">' + offices.length + ' مكتب · البيانات والأرقام والتقارير لكل مكتب على حدة</span>' +
        '<button class="btn btn-outline btn-sm" id="btn-office-new" style="margin-inline-start:10px">' + U.ico('plus', 'sm') + 'مكتب جديد</button></div>' +
        '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl compact"><thead><tr>' +
        '<th>المكتب</th><th class="hide-sm">الهاتف</th><th class="num hide-sm">خزاين</th><th class="num hide-sm">عملاء</th><th class="num">مستندات</th><th><span class="sr-only">إجراءات</span></th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<div class="card-foot small muted">كل مكتب له خزائنه ومصرفه وعملاؤه ومستنداته وترقيمه المستقل، والأرقام في كل شاشة تخص المكتب المختار فقط.</div>' +
        '</section>';
    })() +
    '<div class="grid-2">' +
      '<div style="display:flex;flex-direction:column;gap:16px">' +
        (window.Install ? window.Install.cardHtml() : '') +
        '<form class="card" id="office-form"><div class="card-head"><h2>بيانات المكتب</h2><span class="spacer"></span><span class="small muted">تظهر على كل مستند</span></div>' +
          '<div class="card-body"><div class="form-grid">' +
            '<div class="field full"><label for="o-name">اسم المكتب / الشركة</label><input class="input" id="o-name" value="' + U.esc(s.office_name || '') + '"></div>' +
            '<div class="field"><label for="o-phone">الهاتف</label><input class="input mono" id="o-phone" value="' + U.esc(s.office_phone || '') + '"></div>' +
            '<div class="field"><label for="o-license">السجل التجاري</label><input class="input mono" id="o-license" value="' + U.esc(s.office_license || '') + '"></div>' +
            '<div class="field full"><label for="o-addr">العنوان</label><input class="input" id="o-addr" value="' + U.esc(s.office_address || '') + '"></div>' +
            '<div class="field"><label for="o-logo">الشعار</label><div class="flex" style="gap:8px"><input type="file" id="o-logo" accept="image/*" class="input" style="height:auto;padding:7px;font-size:11.5px">' +
              (s.logo ? '<button type="button" class="btn btn-danger-ghost btn-sm" id="o-logo-clear">حذف</button>' : '') + '</div>' +
              '<span class="hint">صورة صغيرة (PNG/JPG). تُحفظ داخل الجهاز وتظهر في ترويسة المستندات.</span></div>' +
            '<div class="field"><label for="o-size">مقاس الطباعة الافتراضي</label><select class="select" id="o-size">' +
              '<option value="a4"' + (s.print_size !== 'a5' ? ' selected' : '') + '>A4 — ورقة كاملة</option>' +
              '<option value="a5"' + (s.print_size === 'a5' ? ' selected' : '') + '>A5 — نصف ورقة</option></select></div>' +
            '<div class="field"><label>إصدار البرنامج</label>' +
              '<div class="input" style="display:flex;align-items:center;gap:8px;background:#f7f9fa">' +
                '<b class="mono" id="app-version">' + U.esc('نسخة ' + ((window.BUILD && window.BUILD.version) || '—')) + '</b>' +
                (window.BUILD && window.BUILD.built ? '<span class="small muted">' + U.esc(window.BUILD.built) + '</span>' : '') +
                '<span class="spacer"></span>' +
                '<button type="button" class="btn btn-ghost btn-sm" id="btn-check-update">' + U.ico('refresh', 'sm') + 'فحص التحديث</button>' +
              '</div>' +
              '<span class="hint">اقرأ هذا الرقم لأي مساعدة. عند وجود نسخة أحدث يظهر شريط أسفل الشاشة بزر «تحديث الآن».</span></div>' +
          '</div></div>' +
          '<div class="card-foot"><button class="btn btn-green" type="submit">' + U.ico('check', 'sm') + 'حفظ البيانات</button></div>' +
        '</form>' +

        '<section class="card"><div class="card-head"><h2>العملات</h2><span class="spacer"></span><button class="btn btn-outline btn-sm" id="btn-add-ccy2">' + U.ico('plus', 'sm') + 'إضافة عملة</button></div>' +
          '<div class="table-wrap" style="border:0"><table class="tbl compact"><thead><tr><th>العملة</th><th>الرمز</th><th class="num">الخانات</th><th class="num hide-sm">الهامش</th><th><span class="sr-only">تعديل</span></th></tr></thead><tbody>' +
          currencies.map((c) => '<tr><td><b>' + U.esc(c.name_ar) + '</b>' + (c.code === local ? ' <span class="badge gold">محلية</span>' : '') + '</td>' +
            '<td class="mono">' + U.esc(c.code) + '</td><td class="num">' + c.decimals + '</td>' +
            '<td class="num hide-sm">' + (c.code === local ? '—' : U.fmtNum(c.margin_buy_pct, 2) + ' / ' + U.fmtNum(c.margin_sell_pct, 2)) + '</td>' +
            '<td class="nowrap"><a class="btn btn-ghost btn-sm" href="#/rates/' + c.code + '" aria-label="تعديل ' + U.esc(c.name_ar) + '">' + U.ico('edit', 'sm') + '</a></td></tr>').join('') +
          '</tbody></table></div></section>' +
      '</div>' +

      '<div style="display:flex;flex-direction:column;gap:16px">' +
        '<form class="card" id="pin-form"><div class="card-head"><h2>الأمان</h2></div><div class="card-body">' +
          '<div class="form-grid">' +
            '<div class="field full"><label for="p-old">الرمز السري الحالي</label><input class="input mono" type="password" id="p-old" maxlength="6" inputmode="numeric"></div>' +
            '<div class="field"><label for="p-new">الرمز الجديد</label><input class="input mono" type="password" id="p-new" maxlength="6" inputmode="numeric"></div>' +
            '<div class="field"><label for="p-new2">تأكيد الرمز</label><input class="input mono" type="password" id="p-new2" maxlength="6" inputmode="numeric"></div>' +
            '<div class="field full"><label for="p-lock">القفل التلقائي بعد (دقائق)</label><input class="input mono" type="number" id="p-lock" min="0" max="120" value="' + U.esc((s.auto_lock_min || 10)) + '"><span class="hint">0 = بدون قفل تلقائي</span></div>' +
          '</div>' +
          '<div class="auth-err" id="p-err"></div>' +
          '<div class="flex mt-2" style="gap:8px"><button class="btn btn-green" type="submit">تغيير الرمز</button>' +
          '<button class="btn btn-outline" type="button" id="btn-lock-now">' + U.ico('lock', 'sm') + 'قفل الآن</button></div>' +
        '</div></form>' +

        '<section class="card"><div class="card-head"><h2>الخزاين</h2><span class="spacer"></span><button class="btn btn-outline btn-sm" id="btn-add-vault3">' + U.ico('plus', 'sm') + 'خزنة</button></div>' +
          '<div class="card-body" style="padding-top:8px">' +
          vaults.map((v) => '<div class="kv"><span>' + U.esc(v.name) + ' <span class="vault-ccy">' + U.esc(v.currency) + '</span></span>' +
            '<b class="num">' + U.fmtMoney(Store.vaultBalance(v.id), Store.decimalsOf(v.currency)) + '</b></div>').join('') +
          '</div></section>' +

        '<section class="card"><div class="card-head"><h2>إعادة التعيين</h2></div><div class="card-body">' +
          '<p class="small muted" style="line-height:1.7">النظام يبدأ فارغاً: لا خزاين ولا عملاء ولا مستندات جاهزة. كل ما تراه هو ما أدخلته بنفسك.</p>' +
          '<div class="divider"></div>' +
          '<p class="small muted" style="line-height:1.7">إعادة تعيين كاملة: تمسح كل شيء وتعيد النظام لحالة أول تشغيل (بما فيها الرمز السري).</p>' +
          '<button class="btn btn-danger-ghost mt-1" id="btn-reset-all">' + U.ico('trash', 'sm') + 'مسح كل البيانات</button>' +
        '</div></section>' +

        '<section class="card"><div class="card-head"><h2>عن النظام</h2></div><div class="card-body">' +
          '<div class="kv"><span>الإصدار</span><b>2.1.1 — نسخة تجريبية</b></div>' +
          '<div class="kv"><span>التخزين</span><b>IndexedDB محلي</b></div>' +
          '<div class="kv"><span>المزامنة</span><b><span class="badge gray">غير مفعّلة</span></b></div>' +
          '<div class="kv"><span>معرّف الجهاز</span><b class="mono small">' + U.esc(String(Store.deviceId || '').slice(0, 8)) + '</b></div>' +
          '<div class="notice mt-2">' + U.ico('info', 'sm') + '<div>هذه نسخة تعمل دون إنترنت بالكامل. لا يوجد خادم مربوط؛ طبقة المزامنة موجودة كقالب جاهز في <span class="mono">assets/js/sync.js</span>.</div></div>' +
        '</div></section>' +
      '</div>' +
    '</div></div>';
};

Views.settings.mount = function () {
  const chk = document.getElementById('btn-check-update');
  if (chk) chk.onclick = async () => {
    const next = window.Update ? await Update.check() : null;
    if (next) U.toast('صدرت نسخة أحدث — اضغط «تحديث الآن» في الشريط الأسفل', 'ok', 4000);
    else U.toast('أنت على أحدث نسخة', 'ok');
  };

  const s = Store.settings();
  if (window.Install) window.Install.mountCard(document);
  const newBtn = document.getElementById('btn-office-new');
  if (newBtn) newBtn.onclick = () => window.officeModal(null);
  document.querySelectorAll('[data-edit-office]').forEach((el) => el.addEventListener('click', () => window.officeModal(el.dataset.editOffice)));
  document.querySelectorAll('[data-switch]').forEach((el) => el.addEventListener('click', async () => {
    await Store.setActiveOffice(el.dataset.switch);
    U.toast('تم التبديل إلى ' + (Store.office() || {}).name, 'ok');
    App.refreshShell();
  }));
  const office = document.getElementById('office-form');
  if (office) office.addEventListener('submit', async (e) => {
    e.preventDefault();
    await Store.saveSettings({
      office_name: document.getElementById('o-name').value.trim(),
      office_phone: document.getElementById('o-phone').value.trim(),
      office_license: document.getElementById('o-license').value.trim(),
      office_address: document.getElementById('o-addr').value.trim(),
      print_size: document.getElementById('o-size').value,
    });
    U.toast('تم حفظ بيانات المكتب', 'ok');
    App.rerender();
  });
  const logo = document.getElementById('o-logo');
  if (logo) logo.addEventListener('change', () => {
    const f = logo.files[0];
    if (!f) return;
    if (f.size > 400 * 1024) { U.toast('حجم الشعار كبير — اختر صورة أصغر من ٤٠٠ ك.ب', 'bad'); return; }
    const r = new FileReader();
    r.onload = async () => { await Store.saveSettings({ logo: r.result }); U.toast('تم حفظ الشعار', 'ok'); App.rerender(); };
    r.readAsDataURL(f);
  });
  const lc = document.getElementById('o-logo-clear');
  if (lc) lc.onclick = async () => { await Store.saveSettings({ logo: null }); App.rerender(); };

  const pin = document.getElementById('pin-form');
  if (pin) pin.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('p-err');
    err.textContent = '';
    const oldPin = U.toLatinDigits(document.getElementById('p-old').value.trim());
    const n1 = U.toLatinDigits(document.getElementById('p-new').value.trim());
    const n2 = U.toLatinDigits(document.getElementById('p-new2').value.trim());
    if (App.hashPinForTest) { /* noop */ }
    const ok = await window.App.verifyPin(oldPin);
    if (!ok) { err.textContent = 'الرمز الحالي غير صحيح'; return; }
    if (!/^\d{4,6}$/.test(n1)) { err.textContent = 'الرمز الجديد من 4 إلى 6 أرقام'; return; }
    if (n1 !== n2) { err.textContent = 'الرمز الجديد وتأكيده غير متطابقين'; return; }
    await window.App.setPin(n1);
    await Store.saveSettings({ auto_lock_min: Number(document.getElementById('p-lock').value) || 0 });
    U.toast('تم تحديث الرمز السري', 'ok');
    App.rerender();
  });
  const lockNow = document.getElementById('btn-lock-now');
  if (lockNow) lockNow.onclick = () => App.lock();

  const addCcy = document.getElementById('btn-add-ccy2');
  if (addCcy) addCcy.onclick = () => currencyModal(null);
  const addV = document.getElementById('btn-add-vault3');
  if (addV) addV.onclick = () => vaultModal(null);

  const reset = document.getElementById('btn-reset-all');
  if (reset) reset.onclick = async () => {
    const ok = await U.confirmDialog({
      title: 'مسح كل البيانات', danger: true, confirmText: 'مسح كل شيء',
      body: 'سيتم حذف كل الخزاين والمستندات والعملاء والأسعار والإعدادات، وسيعود النظام لشاشة الإعداد الأولى. لا يمكن التراجع.',
    });
    if (!ok) return;
    await Store.clearAll();
    location.hash = '';
    location.reload();
  };
};

/* ---------------- المكاتب: إضافة وتعديل وتبديل ---------------- */
window.officeModal = function (id) {
  const o = id ? Store.office(id) : null;
  U.modal({
    title: o ? 'تعديل المكتب' : 'مكتب جديد',
    body: '<div class="form-grid">' +
      '<div class="field full"><label for="of-name">اسم المكتب / الفرع <span class="req">*</span></label>' +
        '<input class="input" id="of-name" value="' + U.esc(o ? o.name : '') + '" placeholder="مثال: مكتب معاذ — فرع بنغازي"></div>' +
      '<div class="field"><label for="of-phone">الهاتف</label><input class="input mono" id="of-phone" value="' + U.esc(o ? o.phone || '' : '') + '"></div>' +
      '<div class="field"><label for="of-license">السجل التجاري</label><input class="input mono" id="of-license" value="' + U.esc(o ? o.license || '' : '') + '"></div>' +
      '<div class="field full"><label for="of-addr">العنوان</label><input class="input" id="of-addr" value="' + U.esc(o ? o.address || '' : '') + '"></div>' +
      '</div>' +
      (o ? '<p class="small muted" style="margin:10px 0 0">تغيير الاسم لا يمسّ أي مستند أو رصيد — الأرقام تبقى كما هي.</p>'
        : '<div class="notice mt-2">' + U.ico('info', 'sm') + '<div>المكتب الجديد يبدأ بخزائن وعملاء ومستندات فارغة وترقيم مستقل. البيانات الحالية تبقى لمكتبها.</div></div>'),
    footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="of-save">حفظ</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      el.querySelector('#of-save').onclick = async () => {
        try {
          const rec = await Store.upsertOffice({
            id: o ? o.id : undefined,
            name: el.querySelector('#of-name').value,
            phone: el.querySelector('#of-phone').value.trim(),
            license: el.querySelector('#of-license').value.trim(),
            address: el.querySelector('#of-addr').value.trim(),
          });
          close();
          U.toast('تم حفظ المكتب', 'ok');
          if (!o) await Store.setActiveOffice(rec.id);
          App.refreshShell();
        } catch (err) { U.toast(err.message || 'تعذّر الحفظ', 'bad'); }
      };
    },
  });
};

window.officeSwitcher = function () {
  const list = Store.officesList();
  const active = Store.activeOfficeId();
  const rows = list.map((o) => {
    const c = Store.officeCounts(o.id);
    const cur = o.id === active;
    return '<button type="button" class="act-row" data-switch="' + U.esc(o.id) + '" style="width:100%;text-align:start;border:1px solid ' + (cur ? 'var(--gold)' : 'var(--line)') + ';border-radius:10px;padding:11px 13px;margin-bottom:8px;background:' + (cur ? 'var(--gold-50)' : '#fff') + ';cursor:pointer;display:flex;align-items:center;gap:10px">' +
      '<span style="flex:1"><b style="display:block">' + U.esc(o.name) + '</b>' +
      '<span class="small muted">' + c.vaults + ' خزنة · ' + c.customers + ' عميل · ' + c.documents + ' مستند</span></span>' +
      (cur ? '<span class="badge green dot">الحالي</span>' : '<span class="badge outline">تبديل</span>') + '</button>';
  }).join('');
  const me = Store.office() || {};
  const myLocal = me.local_currency || Store.localCode();
  const myDocs = Store.officeDocCount(me.id);
  const ccyOpts = Store.d.currencies.map((c) =>
    '<option value="' + U.esc(c.code) + '"' + (c.code === myLocal ? ' selected' : '') + '>' +
      U.esc(c.name_ar || c.code) + ' (' + U.esc(c.symbol || c.code) + ')</option>').join('');
  const localBox = '<div class="card" style="margin-bottom:12px"><div class="card-body tight">' +
    '<div class="field" style="margin:0"><label for="off-local">العملة المحلية لهذا المكتب</label>' +
    '<select id="off-local"' + (myDocs > 0 ? ' disabled' : '') + '>' + ccyOpts + '</select>' +
    '<div class="hint">' + (myDocs > 0
      ? 'مقفلة: على هذا المكتب ' + myDocs + ' مستند. العملة المحلية تُثبَّت مع أول مستند حتى لا تُعاد تسمية الأرصدة والحركات القديمة. المكتب الجديد يبدأ بالعملة التي تختارها.'
      : 'لا مستندات على هذا المكتب بعد، فتقدر تختار عملته المحلية الآن. بعد أول مستند تُقفل.') + '</div></div></div></div>';

  U.modal({
    title: 'المكاتب',
    body: '<div class="notice info" style="margin-bottom:12px">' + U.ico('info', 'sm') +
      '<div>التبديل يغيّر كل ما تراه: الخزاين والمصارف والعملاء والمستندات والأسعار والأرقام والتقارير تخص المكتب المختار فقط.</div></div>' + localBox + rows,
    footer: '<button class="btn btn-outline" data-close>إغلاق</button><div class="spacer"></div><button class="btn btn-green" id="sw-new">' + U.ico('plus', 'sm') + 'مكتب جديد</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      el.querySelectorAll('[data-switch]').forEach((b) => {
        b.onclick = async () => {
          if (b.dataset.switch === Store.activeOfficeId()) { close(); return; }
          await Store.setActiveOffice(b.dataset.switch);
          close();
          U.toast('تم التبديل إلى ' + ((Store.office() || {}).name || ''), 'ok');
          App.refreshShell();
          App.go('#/dashboard');
        };
      });
      const sel = el.querySelector('#off-local');
      if (sel && !sel.disabled) {
        sel.onchange = async () => {
          try {
            await Store.setOfficeLocalCurrency(Store.activeOfficeId(), sel.value);
            close();
            U.toast('تم ضبط العملة المحلية على ' + U.esc(Store.nameOf(sel.value)), 'ok');
            App.refreshShell();
            App.go('#/dashboard');
          } catch (err) { U.toast(err.message || 'تعذّر الحفظ', 'bad'); }
        };
      }
      el.querySelector('#sw-new').onclick = () => { close(); window.officeModal(null); };
    },
  });
};
