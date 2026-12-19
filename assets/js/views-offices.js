/* views-offices.js — الحركات بين المكاتب: حوالات، حساب جاري، كشف مطابقة */
window.Views = window.Views || {};

function offTransferBadges(x) {
  const fromCls = x.from_status === 'sent' ? 'green' : x.from_status === 'cancelled' ? 'gray' : 'red';
  const toCls = x.to_status === 'received' ? 'green' : x.to_status === 'pending' ? 'amber' : 'red';
  return '<span class="badge ' + fromCls + ' dot">' + (Store.OFFICE_FROM_STATUS_AR[x.from_status] || x.from_status) + '</span> ' +
    '<span class="badge ' + toCls + ' dot">' + (Store.OFFICE_TO_STATUS_AR[x.to_status] || x.to_status) + '</span>';
}

Views.officeTransfers = function () {
  const me = Store.activeOfficeId();
  const list = Store.officeTransfersFor(me);
  const balances = Store.officeAccountBalances(me);
  const pending = list.filter((x) => x.to_status === 'pending' && x.from_status === 'sent');
  const kpis = balances.length
    ? balances.map((b) => {
        const owedToUs = b.net > 0;
        return '<div class="kpi"><span class="kpi-label">الحساب الجاري — ' + U.esc(Store.nameOf(b.currency)) + '</span>' +
          '<span class="kpi-value ' + (owedToUs ? 'gold' : 'red') + '">' + U.fmtMoney(Math.abs(b.net), b.decimals) + ' <i>' + U.esc(Store.symbolOf(b.currency)) + '</i></span>' +
          '<span class="kpi-meta">' + (owedToUs ? 'لنا عند المكاتب الأخرى' : 'علينا للمكاتب الأخرى') + '</span></div>';
      }).join('')
    : '<div class="kpi"><span class="kpi-label">الحساب الجاري</span><span class="kpi-value muted">0.00 <i>' + U.esc(Store.symbolOf(Store.localCode())) + '</i></span><span class="kpi-meta">لا حركات بين المكاتب</span></div>';

  const rows = list.map((x) => {
    const mine = x.from_office_id === me;
    return '<tr class="is-click" data-go="#/offices/transfer/' + x.id + '">' +
      '<td class="nowrap">' + U.fmtShortDate(x.business_date) + '</td>' +
      '<td class="nowrap"><a class="row-link-a" href="#/offices/transfer/' + x.id + '">' + V.docNo(x.doc_label, x.doc_no) + '</a></td>' +
      '<td>' + (mine ? 'إلى ' : 'من ') + '<b>' + U.esc(mine ? x.to_office_name : x.from_office_name) + '</b>' +
        '<div class="small muted">' + (Store.OFFICE_TRANSFER_KIND_AR[x.kind] || '') + (x.ref_no ? ' · ' + U.esc(x.ref_no) : '') + '</div></td>' +
      '<td class="num strong">' + U.fmtMoney(x.amount_minor, x.decimals) + ' <span class="vault-ccy">' + U.esc(x.currency) + '</span></td>' +
      '<td class="nowrap">' + offTransferBadges(x) + '</td></tr>';
  }).join('');

  const cards = list.map((x) => {
    const mine = x.from_office_id === me;
    return '<a class="act-row" href="#/offices/transfer/' + x.id + '">' +
      '<div class="act-ic ' + (mine ? 'red' : 'green') + '">' + U.ico('swap', 'sm') + '</div>' +
      '<div class="act-main"><b>' + (mine ? 'إلى ' : 'من ') + U.esc(mine ? x.to_office_name : x.from_office_name) + '</b>' +
        '<span><span class="doc-num">' + U.esc(x.doc_no) + '</span> · ' + U.esc(Store.OFFICE_TRANSFER_KIND_AR[x.kind] || '') + '</span></div>' +
      '<div style="text-align:end"><div class="act-amt">' + U.fmtMoney(x.amount_minor, x.decimals) + ' <span class="vault-ccy">' + U.esc(x.currency) + '</span></div>' +
        '<div class="small muted">' + U.esc(Store.OFFICE_TO_STATUS_AR[x.to_status] || '') + '</div></div></a>';
  }).join('');

  return '<div class="view-inner">' +
    V.pageHead('الحوالات بين المكاتب', 'حساب جاري بين المكاتب · كل مكتب خزائنه لوحده ولا خزنة مشتركة',
      '<a class="btn btn-outline" href="#/offices/statement">كشف مطابقة</a>' +
      '<a class="btn btn-green" href="#/offices/transfer/new">' + U.ico('plus', 'sm') + 'حوالة جديدة</a>') +
    '<div class="card strip" style="margin-bottom:14px"><div class="strip-head"><h2>الرصيد مع المكاتب الأخرى</h2>' +
      '<span class="muted">' + (pending.length ? pending.length + ' حوالة بانتظار الاستلام' : 'لا حوالات معلّقة') + '</span></div>' +
      '<div class="kpi-strip">' + kpis + '</div></div>' +
    (pending.length ? '<div class="notice warn" style="margin-bottom:14px">' + U.ico('alert', 'sm') +
      '<div>' + pending.length + ' حوالة أُرسلت ولم يُؤكَّد استلامها بعد — المال خرج من خزنتك ولم يدخل خزنة المكتب الآخر، ويظهر ذلك في كشف المطابقة.</div></div>' : '') +
    '<div class="card"><div class="card-head"><h2>سجل الحوالات بين المكاتب</h2><span class="spacer"></span><span class="small muted">' + list.length + ' مستند</span></div>' +
      (list.length
        ? '<div class="table-wrap hide-table" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)"><table class="tbl"><thead><tr><th>التاريخ</th><th>المستند</th><th>الطرف الآخر</th><th class="num">المبلغ</th><th>الحالة</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
          '<div class="only-sm card-body tight"><div class="act-list">' + cards + '</div></div>'
        : V.empty('swap', 'لا حوالات بين المكاتب', 'أرسل حوالة نقدية إلى مكتب آخر أو سجّل مبلغاً على الحساب الجاري.',
            '<a class="btn btn-green" href="#/offices/transfer/new">حوالة جديدة</a>')) +
      '</div></div>';
};

Views.officeTransfers.mount = function () {
  document.querySelectorAll('[data-go]').forEach((el) => el.addEventListener('click', () => App.go(el.dataset.go)));
};

Views.officeTransferNew = function (ctx) {
  const q = ctx.query || {};
  const me = Store.activeOfficeId();
  const others = Store.officesList().filter((o) => o.id !== me);
  if (!others.length) {
    return '<div class="view-inner">' + V.pageHead('حوالة بين المكاتب', '') +
      V.empty('offices', 'لا يوجد مكتب آخر', 'أضف مكتباً ثانياً من الإعدادات أولاً، ثم ارجع لهذه الشاشة.',
        '<a class="btn btn-green" href="#/settings">الإعدادات</a>') + '</div>';
  }
  const officeOpts = others.map((o) => '<option value="' + U.esc(o.id) + '"' + (q.to === o.id ? ' selected' : '') + '>' + U.esc(o.name) + '</option>').join('');
  const codes = Store.d.currencies.map((c) => c.code);
  const ccyOpts = codes.map((c) => '<option value="' + U.esc(c) + '"' + (c === Store.localCode() ? ' selected' : '') + '>' + U.esc(Store.nameOf(c)) + ' (' + c + ')</option>').join('');
  return '<div class="view-inner">' + V.pageHead('حوالة بين المكاتب', 'نقد يخرج من خزنتك إلى خزنة المكتب الآخر، أو مبلغ على الحساب الجاري') +
    '<form class="card" id="ot-form" autocomplete="off" style="max-width:900px">' +
      '<div class="form-grid">' +
        '<div class="field"><label for="ot-to">إلى مكتب <span class="req">*</span></label><select class="select" id="ot-to">' + officeOpts + '</select></div>' +
        '<div class="field"><label for="ot-ccy">نوع الحوالة</label>' + V.seg('ot-kind', [
          { value: 'cash', label: 'نقدية — من الخزنة', icon: 'cash', tone: 'green' },
          { value: 'credit', label: 'على الحساب الجاري', icon: 'file', tone: 'blue' },
        ], 'cash') + '</div>' +
        '<div class="field"><label for="ot-ccy">العملة</label><select class="select" id="ot-ccy">' + ccyOpts + '</select></div>' +
        '<div class="field"><label for="ot-amount">المبلغ <span class="req">*</span></label><input class="input input-num" id="ot-amount" inputmode="decimal" placeholder="0.00"></div>' +
        '<div class="field" id="ot-vault-wrap"><label for="ot-vault">من خزنة</label><select class="select" id="ot-vault"></select><span class="hint" id="ot-vault-hint"></span></div>' +
        '<div class="field"><label for="ot-ref">مرجع الحوالة</label><input class="input mono" id="ot-ref" placeholder="اختياري"></div>' +
        '<div class="field"><label for="ot-date">التاريخ</label><input class="input" type="date" id="ot-date" value="' + U.esc(U.todayISO()) + '"></div>' +
        '<div class="field full"><label for="ot-note">ملاحظة</label><input class="input" id="ot-note" placeholder="مثال: تمويل خزنة الفرع قبل السوق"></div>' +
      '</div>' +
      '<div class="notice info" style="margin-top:12px">' + U.ico('info', 'sm') +
        '<div>الحوالة النقدية تخصم من خزنتك فوراً، ولا تدخل خزنة المكتب الآخر إلا بعد تأكيد الاستلام هناك. حتى ذلك الحين تظهر «بانتظار الاستلام» في كشف المطابقة. الحوالة على الحساب الجاري لا تحرّك أي نقد — تُسجّل ذمّة بين المكتبين.</div></div>' +
      '<div class="flex" style="margin-top:14px;gap:9px"><button type="submit" class="btn btn-green">حفظ الحوالة</button>' +
        '<a class="btn btn-outline" href="#/offices/transfers">إلغاء</a></div>' +
    '</form></div>';
};

Views.officeTransferNew.mount = function () {
  const form = document.getElementById('ot-form');
  if (!form) return;
  const kindSeg = document.getElementById('ot-kind');
  const ccySel = document.getElementById('ot-ccy');
  const vaultSel = document.getElementById('ot-vault');
  const hint = document.getElementById('ot-vault-hint');
  let kind = 'cash';

  const fillVaults = () => {
    const code = ccySel.value;
    const vaults = Store.d.vaults.filter((v) => v.currency === code);
    vaultSel.innerHTML = vaults.length
      ? vaults.map((v) => '<option value="' + U.esc(v.id) + '">' + U.esc(v.name) + ' — ' + U.fmtMoney(Store.vaultBalance(v.id), Store.decimalsOf(code)) + '</option>').join('')
      : '<option value="">لا توجد خزنة بهذه العملة</option>';
    const dec = Store.decimalsOf(code);
    document.getElementById('ot-amount').dataset.dec = String(dec);
    hint.textContent = vaults.length ? 'الرصيد المتاح: ' + U.fmtMoney(vaults.reduce((a, v) => a + Store.vaultBalance(v.id), 0), dec) : 'أنشئ خزنة بهذه العملة أولاً';
  };
  kindSeg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-value]');
    if (!b) return;
    kind = b.dataset.value;
    V.segSet(kindSeg, kind, kind === 'cash' ? 'green' : 'blue');
    document.getElementById('ot-vault-wrap').hidden = kind !== 'cash';
  });
  ccySel.addEventListener('change', fillVaults);
  fillVaults();

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const code = ccySel.value;
      const rec = await Store.addOfficeTransfer({
        to_office_id: document.getElementById('ot-to').value,
        kind, currency: code,
        amount_minor: U.parseAmount(document.getElementById('ot-amount').value, Store.decimalsOf(code)),
        from_vault_id: kind === 'cash' ? vaultSel.value : null,
        ref_no: document.getElementById('ot-ref').value,
        note: document.getElementById('ot-note').value,
        date: document.getElementById('ot-date').value || U.todayISO(),
      });
      U.toast('تم حفظ الحوالة — ' + rec.doc_no, 'ok');
      App.go('#/offices/transfer/' + rec.id);
    } catch (err) { U.toast(err.message || 'تعذّر الحفظ', 'bad'); btn.disabled = false; }
  });
};

Views.officeTransferDoc = function (ctx) {
  const x = Store.officeTransfer(ctx.params[0]);
  if (!x) return '<div class="view-inner">' + V.empty('file', 'الحوالة غير موجودة', 'ربما حُذفت أو أن الرابط غير صحيح.', '<a class="btn btn-outline" href="#/offices/transfers">رجوع</a>') + '</div>';
  const me = Store.activeOfficeId();
  const isSender = x.from_office_id === me;
  const isReceiver = x.to_office_id === me;
  const dec = x.decimals;
  const log = (x.status_log || []).map((l) => '<div class="small muted">' + U.fmtDateTime(l.at) + ' — ' +
    ({ created: 'إنشاء الحوالة', received: 'تأكيد الاستلام', returned: 'ارتجاع', cancelled: 'إلغاء' }[l.action] || l.action) +
    (l.by ? ' · ' + U.esc(l.by) : '') + (l.note ? ' · ' + U.esc(l.note) : '') + '</div>').join('');
  const actions = [];
  if (isReceiver && x.to_status === 'pending' && x.from_status === 'sent') {
    actions.push('<button class="btn btn-green btn-sm" id="ot-receive">تأكيد استلام الحوالة</button>');
    actions.push('<button class="btn btn-danger-ghost btn-sm" id="ot-return">ارتجاع الحوالة</button>');
  }
  if (isSender && x.to_status === 'pending' && x.from_status === 'sent') {
    actions.push('<button class="btn btn-outline btn-sm" id="ot-cancel">إلغاء الحوالة</button>');
  }
  return '<div class="view-inner">' +
    V.pageHead(x.doc_label + ' ' + x.doc_no, 'من ' + (x.from_office_name || '') + ' إلى ' + (x.to_office_name || ''),
      '<button class="btn btn-outline btn-sm" onclick="window.print()">طباعة</button>' +
      '<a class="btn btn-outline btn-sm" href="#/offices/transfers">كل الحوالات</a>') +
    '<div class="notice ' + (x.to_status === 'received' ? 'ok' : x.to_status === 'pending' ? 'warn' : 'bad') + '" style="margin-bottom:12px">' +
      U.ico(x.to_status === 'received' ? 'check' : 'alert', 'sm') +
      '<div><b>' + (Store.OFFICE_TRANSFER_KIND_AR[x.kind] || '') + ' · ' + U.fmtMoney(x.amount_minor, dec) + ' ' + U.esc(x.currency) + '</b> — ' +
        (x.to_status === 'received' ? 'استلمها المكتب الآخر وأُضيفت إلى خزنة «' + U.esc(x.to_vault_name || '') + '».'
          : x.to_status === 'pending' ? 'خرجت من خزنة «' + U.esc(x.from_vault_name || '') + '» ولم تُستلم بعد في المكتب الآخر.'
          : 'مرتجعة' + (x.return_reason ? ' — ' + U.esc(x.return_reason) : '') + '.') + '</div></div>' +
    '<div class="card" style="max-width:760px;padding:16px 18px;margin-bottom:14px">' +
      '<div class="kv"><span>المستند</span><b>' + V.docNo(x.doc_label, x.doc_no) + '</b></div>' +
      '<div class="kv"><span>من مكتب</span><b>' + U.esc(x.from_office_name || '') + ' · خزنة ' + U.esc(x.from_vault_name || '—') + '</b></div>' +
      '<div class="kv"><span>إلى مكتب</span><b>' + U.esc(x.to_office_name || '') + (x.to_vault_name ? ' · خزنة ' + U.esc(x.to_vault_name) : ' · الخزنة تُحدَّد عند الاستلام') + '</b></div>' +
      '<div class="kv"><span>المبلغ</span><b class="gold">' + U.fmtMoney(x.amount_minor, dec) + ' ' + U.esc(Store.symbolOf(x.currency)) + '</b></div>' +
      '<div class="kv"><span>النوع</span><b>' + (Store.OFFICE_TRANSFER_KIND_AR[x.kind] || '') + '</b></div>' +
      '<div class="kv"><span>الحالة</span><b>' + offTransferBadges(x) + '</b></div>' +
      '<div class="kv"><span>التاريخ</span><b>' + U.fmtDate(x.business_date) + '</b></div>' +
      (x.ref_no ? '<div class="kv"><span>المرجع</span><b class="mono">' + U.esc(x.ref_no) + '</b></div>' : '') +
      (x.note ? '<div class="kv"><span>ملاحظة</span><b>' + U.esc(x.note) + '</b></div>' : '') +
      (log ? '<div class="kv"><span>سجل الحالة</span><b>' + log + '</b></div>' : '') +
    '</div>' +
    (actions.length ? '<div class="flex no-print" style="gap:9px">' + actions.join('') + '</div>' : '') +
    '</div>';
};

Views.officeTransferDoc.mount = function (ctx) {
  const x = Store.officeTransfer(ctx.params[0]);
  if (!x) return;
  const rec = document.getElementById('ot-receive');
  if (rec) rec.onclick = () => {
    const vaults = Store.d.vaults.filter((v) => v.currency === x.currency);
    if (!vaults.length) { U.toast('لا توجد خزنة بهذه العملة في هذا المكتب — أنشئها أولاً', 'bad'); return; }
    U.modal({
      title: 'تأكيد استلام الحوالة',
      body: '<p class="small muted">سيُضاف المبلغ ' + U.fmtMoney(x.amount_minor, x.decimals) + ' ' + U.esc(x.currency) + ' إلى الخزنة المختارة، ويُسجَّل الاستلام باسمك في سجل الحالة.</p>' +
        '<div class="form-grid"><div class="field full"><label for="ot-pick">الخزنة المستلمة</label><select class="select" id="ot-pick">' +
        vaults.map((v) => '<option value="' + U.esc(v.id) + '">' + U.esc(v.name) + '</option>').join('') + '</select></div>' +
        '<div class="field full"><label for="ot-by">اسم المستلم</label><input class="input" id="ot-by" placeholder="اسم أمين الخزنة"></div></div>',
      footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="ot-pick-ok">تأكيد الاستلام</button>',
      onMount(el, close) {
        el.querySelector('[data-close]').onclick = close;
        el.querySelector('#ot-pick-ok').onclick = async () => {
          try {
            await Store.receiveOfficeTransfer(x.id, el.querySelector('#ot-pick').value, el.querySelector('#ot-by').value);
            close(); U.toast('تم تأكيد الاستلام وإضافة المبلغ إلى الخزنة', 'ok'); App.rerender();
          } catch (err) { U.toast(err.message, 'bad'); }
        };
      },
    });
  };
  const ret = document.getElementById('ot-return');
  if (ret) ret.onclick = () => {
    U.modal({
      title: 'ارتجاع الحوالة ' + x.doc_no,
      body: '<p class="small muted">الارتجاع يُرجع المبلغ إلى خزنة المكتب المرسل ويُسجّل السبب في سجل الحالة.</p>' +
        '<div class="field full"><label for="ot-why">سبب الارتجاع <span class="req">*</span></label><input class="input" id="ot-why"></div>',
      footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-danger-ghost" id="ot-ret-ok">ارتجاع</button>',
      onMount(el, close) {
        el.querySelector('[data-close]').onclick = close;
        el.querySelector('#ot-ret-ok').onclick = async () => {
          try {
            await Store.returnOfficeTransfer(x.id, el.querySelector('#ot-why').value);
            close(); U.toast('تم ارتجاع الحوالة', 'ok'); App.rerender();
          } catch (err) { U.toast(err.message, 'bad'); }
        };
      },
    });
  };
  const cancel = document.getElementById('ot-cancel');
  if (cancel) cancel.onclick = async () => {
    try { await Store.cancelOfficeTransfer(x.id, 'إلغاء من المكتب المرسل'); U.toast('تم إلغاء الحوالة وإرجاع المبلغ للخزنة', 'ok'); App.rerender(); }
    catch (err) { U.toast(err.message, 'bad'); }
  };
};

Views.officeStatement = function (ctx) {
  const q = ctx.query || {};
  const me = Store.activeOfficeId();
  const others = Store.officesList().filter((o) => o.id !== me);
  if (!others.length) return '<div class="view-inner">' + V.pageHead('كشف مطابقة بين المكتبين', '') + V.empty('offices', 'لا يوجد مكتب آخر', 'أضف مكتباً ثانياً أولاً.', '<a class="btn btn-outline" href="#/settings">الإعدادات</a>') + '</div>';
  const otherId = q.office && others.some((o) => o.id === q.office) ? q.office : others[0].id;
  const codes = Store.d.currencies.map((c) => c.code);
  const code = q.ccy && codes.indexOf(q.ccy) >= 0 ? q.ccy : Store.localCode();
  const st = Store.officeStatement(me, otherId, code);
  const dec = st.decimals;
  const other = others.find((o) => o.id === otherId);
  const rows = st.rows.map((r) => '<tr>' +
    '<td class="nowrap">' + U.fmtShortDate(r.date) + '</td>' +
    '<td class="nowrap">' + V.docNo('حوالة', r.doc_no) + '</td>' +
    '<td>' + (r.direction === 'out' ? 'إلى ' + U.esc(other.name) : 'من ' + U.esc(other.name)) +
      '<div class="small muted">' + (Store.OFFICE_TRANSFER_KIND_AR[r.kind] || '') + '</div></td>' +
    '<td class="num">' + U.fmtMoney(r.amount, dec) + '</td>' +
    '<td class="num ' + (r.delta > 0 ? 'pos' : r.delta < 0 ? 'neg' : 'muted') + '">' + (r.delta ? (r.delta > 0 ? '+' : '−') + U.fmtMoney(Math.abs(r.delta), dec) : '—') + '</td>' +
    '<td class="num strong">' + U.fmtMoney(r.running, dec) + '</td>' +
    '<td>' + (r.mismatch ? '<span class="badge amber dot">لم تُستلم بعد</span>' : r.counted ? '<span class="badge green dot">محسوبة</span>' : '<span class="badge gray dot">غير محسوبة</span>') + '</td></tr>').join('');
  return '<div class="view-inner">' +
    V.pageHead('كشف مطابقة بين المكتبين', 'الرصيد من وجهة نظر «' + U.esc(Store.office(me).name) + '»',
      '<button class="btn btn-outline btn-sm" onclick="window.print()">طباعة</button>') +
    '<form class="toolbar" id="os-filter"><div class="flex" style="gap:8px;flex-wrap:wrap">' +
      '<select class="select" name="office" style="width:auto">' + others.map((o) => '<option value="' + U.esc(o.id) + '"' + (o.id === otherId ? ' selected' : '') + '>' + U.esc(o.name) + '</option>').join('') + '</select>' +
      '<select class="select" name="ccy" style="width:auto">' + codes.map((c) => '<option value="' + U.esc(c) + '"' + (c === code ? ' selected' : '') + '>' + U.esc(Store.nameOf(c)) + '</option>').join('') + '</select>' +
      '<button class="btn btn-outline btn-sm" type="submit">عرض</button></div></form>' +
    '<div class="card strip" style="margin:12px 0 14px"><div class="strip-head"><h2>الرصيد الجاري مع ' + U.esc(other.name) + '</h2></div>' +
      '<div class="kpi-strip"><div class="kpi"><span class="kpi-label">صافي الحساب (' + U.esc(code) + ')</span>' +
        '<span class="kpi-value ' + (st.net > 0 ? 'gold' : st.net < 0 ? 'red' : 'muted') + '">' + U.fmtMoney(Math.abs(st.net), dec) + ' <i>' + U.esc(Store.symbolOf(code)) + '</i></span>' +
        '<span class="kpi-meta">' + (st.net > 0 ? 'لنا عند المكتب الآخر' : st.net < 0 ? 'علينا للمكتب الآخر' : 'الحساب متطابق') + '</span></div>' +
        '<div class="kpi"><span class="kpi-label">حوالات لم تُستلم</span><span class="kpi-value ' + (st.rows.filter((r) => r.mismatch).length ? 'red' : 'muted') + '">' + st.rows.filter((r) => r.mismatch).length + '</span><span class="kpi-meta">تحتاج متابعة</span></div></div></div>' +
    '<div class="card"><div class="card-head"><h2>الحركات بين المكتبين</h2><span class="spacer"></span><span class="small muted">' + st.rows.length + ' حركة</span></div>' +
      '<div class="table-wrap" style="border:0;border-radius:0 0 var(--r-lg) var(--r-lg)">' +
      (st.rows.length
        ? '<table class="tbl"><thead><tr><th>التاريخ</th><th>المستند</th><th>الحركة</th><th class="num">المبلغ</th><th class="num">الأثر</th><th class="num">الرصيد بعدها</th><th>الحالة</th></tr></thead><tbody>' + rows + '</tbody></table>'
        : V.empty('swap', 'لا حركات بين المكتبين', 'لم تُسجَّل أي حوالة بينهما بهذه العملة.')) +
      '</div></div></div>';
};

Views.officeStatement.mount = function () {
  const f = document.getElementById('os-filter');
  if (f) f.addEventListener('submit', (e) => {
    e.preventDefault();
    App.go('#/offices/statement?office=' + encodeURIComponent(f.office.value) + '&ccy=' + encodeURIComponent(f.ccy.value));
  });
};
