/* views-users.js — المستخدمون والصلاحيات وسجل التدقيق */
window.Views = window.Views || {};

const ROLE_HINT = {
  owner: 'كل شيء: الإعدادات، المستخدمون، المكاتب، الحذف، النسخ الاحتياطي.',
  manager: 'كل العمليات والتقارير والمطابقة والمكاتب، بدون إدارة المستخدمين ولا تعديل الإعدادات العامة.',
  keeper: 'إيصالات وفواتير وتحويلات وإغلاق يومي، بدون حذف مستندات ولا إعدادات.',
};

Views.users = function () {
  if (!Store.can('users.manage')) {
    return '<div class="view-inner">' + V.pageHead('المستخدمون', '') +
      V.empty('lock', 'لا تملك صلاحية إدارة المستخدمين', 'هذه الشاشة للمالك فقط.', '<a class="btn btn-outline" href="#/dashboard">الرجوع</a>') + '</div>';
  }
  const rows = Store.usersList().map((u) => {
    const offices = (u.office_ids || []).map((id) => (Store.office(id) || {}).name || '—').join(' · ') || 'كل المكاتب';
    return '<tr>' +
      '<td><b>' + U.esc(u.name) + '</b>' + (u.id === (Store.currentUser() || {}).id ? ' <span class="badge green dot">أنت</span>' : '') + '</td>' +
      '<td class="mono" dir="ltr">' + U.esc(u.username) + '</td>' +
      '<td><span class="badge ' + (u.role === 'owner' ? 'gold' : u.role === 'manager' ? 'blue' : 'gray') + ' dot">' + U.esc(Store.ROLE_AR[u.role] || u.role) + '</span></td>' +
      '<td class="small muted">' + U.esc(offices) + '</td>' +
      '<td>' + (u.active === false ? '<span class="badge red dot">موقوف</span>' : '<span class="badge green dot">نشط</span>') + '</td>' +
      '<td class="nowrap" style="width:1%"><button class="btn btn-ghost btn-sm" data-edit-user="' + U.esc(u.id) + '" aria-label="تعديل ' + U.esc(u.name) + '">' + U.ico('edit', 'sm') + '</button></td></tr>';
  }).join('');
  return '<div class="view-inner">' +
    V.pageHead('المستخدمون والصلاحيات', Store.usersList().length + ' مستخدم · كل حركة تُسجَّل باسم صاحبها في سجل التدقيق',
      '<a class="btn btn-outline" href="#/audit">سجل التدقيق</a>' +
      '<button class="btn btn-green" id="btn-new-user">' + U.ico('plus', 'sm') + 'مستخدم جديد</button>') +
    '<div class="notice info" style="margin-bottom:14px">' + U.ico('info', 'sm') +
      '<div><b>الأدوار:</b> المالك — ' + ROLE_HINT.owner + ' · المدير — ' + ROLE_HINT.manager + ' · أمين الخزنة — ' + ROLE_HINT.keeper + '</div></div>' +
    '<div class="card"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)"><table class="tbl"><thead><tr>' +
      '<th>الاسم</th><th>اسم الدخول</th><th>الدور</th><th>المكاتب</th><th>الحالة</th><th><span class="sr-only">تعديل</span></th></tr></thead><tbody>' +
      rows + '</tbody></table></div></div></div>';
};

Views.users.mount = function () {
  const nb = document.getElementById('btn-new-user');
  if (nb) nb.onclick = () => userModal(null);
  document.querySelectorAll('[data-edit-user]').forEach((el) => el.addEventListener('click', () => userModal(el.dataset.editUser)));
};

function userModal(id) {
  const u = id ? Store.user(id) : null;
  const offices = Store.officesList();
  const picked = (u && u.office_ids) || [Store.activeOfficeId()];
  U.modal({
    title: u ? 'تعديل المستخدم' : 'مستخدم جديد',
    body: '<div class="form-grid">' +
      '<div class="field"><label for="u-name">اسم الموظف <span class="req">*</span></label><input class="input" id="u-name" value="' + U.esc(u ? u.name : '') + '"></div>' +
      '<div class="field"><label for="u-username">اسم الدخول <span class="req">*</span></label><input class="input mono" id="u-username" dir="ltr" value="' + U.esc(u ? u.username : '') + '"></div>' +
      '<div class="field"><label for="u-role">الدور</label><select class="select" id="u-role">' +
        ['owner', 'manager', 'keeper'].map((r) => '<option value="' + U.esc(r) + '"' + (u && u.role === r ? ' selected' : '') + '>' + Store.ROLE_AR[r] + '</option>').join('') +
      '</select><span class="hint">' + ROLE_HINT.owner + '</span></div>' +
      '<div class="field"><label for="u-active">الحالة</label><select class="select" id="u-active">' +
        '<option value="1"' + (!u || u.active !== false ? ' selected' : '') + '>نشط</option><option value="0"' + (u && u.active === false ? ' selected' : '') + '>موقوف</option></select></div>' +
      '<div class="field full"><label>المكاتب المسموحة</label>' +
        (offices.length > 1
          ? offices.map((o) => '<label class="checkbox"><input type="checkbox" class="u-office" value="' + U.esc(o.id) + '"' + (picked.indexOf(o.id) >= 0 ? ' checked' : '') + '><span>' + U.esc(o.name) + '</span></label>').join('')
          : '<span class="small muted">مكتب واحد — يُمنح تلقائياً</span>') + '</div>' +
      '<div class="field"><label for="u-pass">كلمة المرور ' + (u ? '(اتركها فارغة للإبقاء)' : '<span class="req">*</span>') + '</label><input class="input" id="u-pass" type="password" autocomplete="new-password"></div>' +
      '<div class="field"><label for="u-pin">الرمز السري للفتح السريع (4-6 أرقام)</label><input class="input mono" id="u-pin" inputmode="numeric" maxlength="6" placeholder="' + (u && u.pin_hash ? 'مضبوط — اتركه فارغاً للإبقاء' : 'اختياري') + '"></div>' +
    '</div>',
    footer: (u && u.id !== (Store.currentUser() || {}).id ? '<button class="btn btn-danger-ghost" id="u-del">حذف</button><div class="spacer"></div>' : '<div class="spacer"></div>') +
      '<button class="btn btn-outline" data-close>إلغاء</button><button class="btn btn-green" id="u-save">حفظ</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      el.querySelector('#u-save').onclick = async () => {
        try {
          const office_ids = Array.from(el.querySelectorAll('.u-office:checked')).map((c) => c.value);
          await Store.upsertUser({
            id: u ? u.id : undefined,
            name: el.querySelector('#u-name').value.trim(),
            username: el.querySelector('#u-username').value.trim(),
            role: el.querySelector('#u-role').value,
            active: el.querySelector('#u-active').value === '1',
            office_ids: office_ids.length ? office_ids : undefined,
            password: el.querySelector('#u-pass').value || undefined,
            pin: el.querySelector('#u-pin').value || undefined,
          });
          close(); U.toast('تم حفظ المستخدم', 'ok'); App.rerender();
        } catch (err) { U.toast(err.message, 'bad'); }
      };
      const del = el.querySelector('#u-del');
      if (del) del.onclick = async () => {
        try { await Store.deleteUser(u.id); close(); U.toast('تم حذف المستخدم', 'ok'); App.rerender(); }
        catch (err) { U.toast(err.message, 'bad'); }
      };
    },
  });
}

Views.audit = function (ctx) {
  const q = ctx.query || {};
  const action = q.action || '';
  let rows = Store.auditList(400);
  if (action) rows = rows.filter((r) => r.action === action);
  const actions = Array.from(new Set(Store.auditList(400).map((r) => r.action)));
  const body = rows.map((r) => '<tr>' +
    '<td class="nowrap small">' + U.fmtDateTime(r.at) + '</td>' +
    '<td><b>' + U.esc(r.user_name || '—') + '</b>' + (r.role ? '<div class="small muted">' + U.esc(Store.ROLE_AR[r.role] || r.role) + '</div>' : '') + '</td>' +
    '<td><span class="badge blue">' + U.esc(Store.AUDIT_ACTION_AR[r.action] || r.action) + '</span></td>' +
    '<td class="nowrap mono">' + (r.doc_no ? '<span class="doc-num">' + U.esc(r.doc_no) + '</span>' : '—') + '</td>' +
    '<td class="num">' + (r.amount_minor ? U.fmtMoney(r.amount_minor, Store.decimalsOf(r.currency || Store.localCode())) + ' <span class="vault-ccy">' + U.esc(r.currency || '') + '</span>' : '—') + '</td>' +
    '<td class="small">' + U.esc(r.note || '') + '</td>' +
    '<td class="small muted">' + U.esc((Store.office(r.office_id) || {}).name || '—') + '</td></tr>').join('');
  return '<div class="view-inner">' +
    V.pageHead('سجل التدقيق', 'كل إنشاء وتعديل وحذف، ومن قام به ومتى — ' + rows.length + ' حركة',
      '<button class="btn btn-outline btn-sm" onclick="window.print()">طباعة</button>') +
    '<form class="toolbar" id="audit-filter"><div class="flex" style="gap:8px;flex-wrap:wrap">' +
      '<select class="select" name="action" aria-label="العملية" style="width:auto"><option value="">كل الأنواع</option>' +
        actions.map((a) => '<option value="' + U.esc(a) + '"' + (a === action ? ' selected' : '') + '>' + U.esc(Store.AUDIT_ACTION_AR[a] || a) + '</option>').join('') +
      '</select><button class="btn btn-outline btn-sm" type="submit">تصفية</button></div></form>' +
    '<div class="card" style="margin-top:12px"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)"><table class="tbl">' +
      '<thead><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>المستند</th><th class="num">المبلغ</th><th>التفصيل</th><th class="hide-sm">المكتب</th></tr></thead>' +
      '<tbody>' + (body || '<tr class="row-empty"><td colspan="7">لا حركات مسجّلة بعد</td></tr>') + '</tbody></table></div></div></div>';
};

Views.audit.mount = function () {
  const f = document.getElementById('audit-filter');
  if (f) f.addEventListener('submit', (e) => {
    e.preventDefault();
    App.go('#/audit' + (f.action.value ? '?action=' + encodeURIComponent(f.action.value) : ''));
  });
};
