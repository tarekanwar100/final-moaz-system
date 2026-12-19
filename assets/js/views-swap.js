/* views-swap.js — تبديل عملة بين حسابَي نفس العميل: لا نقد ولا خزنة، نقل أمانة بين عملتين */
window.Views = window.Views || {};

Views.swapNew = function (ctx) {
  const q = (ctx && ctx.query) || {};
  const custs = Store.d.customers.filter((c) => !c.deleted).slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const preCust = q.customer && Store.customer(q.customer) ? q.customer : (custs[0] ? custs[0].id : '');
  const custOpts = custs.map((c) => '<option value="' + U.esc(c.id) + '"' + (c.id === preCust ? ' selected' : '') + '>' + U.esc(c.name) + '</option>').join('');
  if (!custs.length) {
    return '<div class="view-inner">' + V.pageHead('تبديل عملة بين حسابين', 'نقل أمانة بين عملتين داخل حساب العميل نفسه') +
      V.empty('swap', 'تحتاج عميلاً أولاً', 'التبديل يجري بين حسابَي عميل واحد، فابدأ بإضافة عميل وفتح حسابين له بعملتين مختلفتين.', '<a class="btn btn-green" href="#/customers">إدارة العملاء</a>') + '</div>';
  }
  return '<div class="view-inner">' +
    '<div class="print-bar no-print"><a class="btn btn-ghost btn-sm" href="#/docs">' + U.ico('back', 'sm') + 'المستندات</a>' +
      '<span class="badge gold">تبديل عملة بين حسابين</span></div>' +
    '<div class="grid-2 split-1-5">' +
      '<form id="sw-form" class="card" autocomplete="off"><div class="card-body"><div class="form-grid">' +
        '<div class="field full"><label for="sw-cust">العميل <span class="req">*</span></label><select class="select" id="sw-cust">' + custOpts + '</select>' +
          '<span class="hint" id="sw-cust-hint"></span></div>' +
        '<div class="field"><label for="sw-from">من حساب (يُخصم) <span class="req">*</span></label><select class="select" id="sw-from"></select>' +
          '<span class="hint" id="sw-from-hint"></span></div>' +
        '<div class="field"><label for="sw-to">إلى حساب (يُضاف) <span class="req">*</span></label><select class="select" id="sw-to"></select>' +
          '<span class="hint" id="sw-to-hint"></span></div>' +
        '<div class="field"><label for="sw-amount">المبلغ المخصوم <span class="req">*</span></label>' +
          '<div class="input-group"><input class="input input-num" id="sw-amount" inputmode="decimal" placeholder="0.00"><span class="suffix" id="sw-amount-ccy">—</span></div></div>' +
        '<div class="field"><label for="sw-rate">السعر (وحدة من «إلى» لكل وحدة من «من»)</label>' +
          '<input class="input mono" id="sw-rate" inputmode="decimal"><span class="hint" id="sw-rate-hint"></span></div>' +
        '<div class="field"><label for="sw-recv">المبلغ المضاف (يُحسب ويُعدَّل)</label>' +
          '<div class="input-group"><input class="input input-num" id="sw-recv" inputmode="decimal" placeholder="0.00"><span class="suffix" id="sw-recv-ccy">—</span></div>' +
          '<span class="hint" id="sw-recv-hint"></span></div>' +
        '<div class="field"><label for="sw-date">التاريخ</label><input class="input" type="date" id="sw-date" value="' + U.esc(U.todayISO()) + '"></div>' +
        '<div class="field full"><label for="sw-note">ملاحظة (تظهر على المستند)</label><input class="input" id="sw-note" placeholder="مثال: تبديل بطلب العميل"></div>' +
        '<div class="notice bad full" id="sw-err" hidden></div>' +
      '</div></div><div class="card-foot"><button class="btn btn-green btn-lg" type="submit">' + U.ico('print', 'sm') + 'حفظ وطباعة المستند</button></div></form>' +
      '<div class="card"><div class="card-head"><h2>ملخص التبديل</h2></div><div class="card-body" id="sw-sum"></div></div>' +
    '</div></div>';
};

Views.swapNew.mount = function () {
  const fCust = document.getElementById('sw-cust');
  if (!fCust) return; /* لا عملاء بعد: الشاشة تعرض حالة فارغة بلا نموذج */
  const fFrom = document.getElementById('sw-from');
  const fTo = document.getElementById('sw-to');
  const fAmt = document.getElementById('sw-amount');
  const fRate = document.getElementById('sw-rate');
  const fRecv = document.getElementById('sw-recv');
  const errEl = document.getElementById('sw-err');
  const sumEl = document.getElementById('sw-sum');
  let rateTouched = false;
  let recvTouched = false;

  const accts = () => Store.customerAccounts(fCust.value).rows;
  const dec = (code) => Store.decimalsOf(code);

  const optFor = (r) => '<option value="' + U.esc(r.currency) + '">' + U.esc(Store.nameOf(r.currency)) + ' — ' + U.fmtMoney(r.balance, r.decimals) + '</option>';
  /* قائمة «إلى» تُبنى من كل حسابات العميل ما عدا عملة «من»، مع الحفاظ على الاختيار إن ظل صالحاً */
  function fillToList(fromCcy, keepTo) {
    const toRows = accts().filter((r) => r.currency !== fromCcy);
    fTo.innerHTML = toRows.map(optFor).join('');
    if (keepTo && toRows.some((r) => r.currency === keepTo)) fTo.value = keepTo;
    else if (toRows.length) fTo.value = toRows[0].currency;
  }
  function fillAccounts(wantFrom) {
    const rows = accts();
    const keepFrom = wantFrom || fFrom.value;
    fFrom.innerHTML = rows.map(optFor).join('');
    const fromCcy = keepFrom && rows.some((r) => r.currency === keepFrom) ? keepFrom : (rows[0] ? rows[0].currency : '');
    fFrom.value = fromCcy;
    fillToList(fromCcy, fTo.value);
    document.getElementById('sw-cust-hint').textContent = !fCust.value
      ? 'اختر عميلاً لعرض حساباته.'
      : rows.length
        ? 'حسابات العميل: ' + rows.map((r) => Store.nameOf(r.currency) + ' ' + U.fmtMoney(r.balance, r.decimals)).join(' · ')
        : 'لا حسابات لهذا العميل بعد — افتح له حساباً بعملة من ملف العميل.';
    recalc(true);
  }

  function recalc(resetRate) {
    const fromCcy = fFrom.value, toCcy = fTo.value;
    document.getElementById('sw-amount-ccy').textContent = fromCcy || '—';
    document.getElementById('sw-recv-ccy').textContent = toCcy || '—';
    if (!fromCcy || !toCcy) {
      document.getElementById('sw-from-hint').textContent = '';
      sumEl.innerHTML = '<p class="muted">اختر عميلاً له حسابان بعملتين مختلفتين.</p>';
      return;
    }
    const cross = Store.swapCrossRate(fromCcy, toCcy);
    if (resetRate || !rateTouched) {
      fRate.value = cross ? Number(cross).toFixed(4) : '';
      document.getElementById('sw-rate-hint').textContent = cross
        ? 'السعر المتقاطع من جدول العملة المحلية: ' + U.fmtRate(cross)
        : 'لا سعر متاح لهذه العملة — أدخله يدوياً';
    }
    const rate = parseFloat(U.toLatinDigits(fRate.value)) || 0;
    const amount = U.parseAmount(fAmt.value, dec(fromCcy));
    const computed = Store.swapReceive(fromCcy, toCcy, amount, rate);
    if (!recvTouched || resetRate) fRecv.value = computed ? (computed / Math.pow(10, dec(toCcy))).toFixed(dec(toCcy)) : '';
    const recv = U.parseAmount(fRecv.value, dec(toCcy));
    const bal = Store.customerBalance(fCust.value, fromCcy);
    const after = bal - amount;
    document.getElementById('sw-from-hint').textContent = 'رصيده الآن: ' + U.fmtMoney(bal, dec(fromCcy)) + ' ' + fromCcy + ' — بعده: ' + U.fmtMoney(after, dec(fromCcy));
    document.getElementById('sw-to-hint').textContent = 'رصيده الآن: ' + U.fmtMoney(Store.customerBalance(fCust.value, toCcy), dec(toCcy)) + ' ' + toCcy;
    const exact = (amount / Math.pow(10, dec(fromCcy))) * rate;
    const residue = recv / Math.pow(10, dec(toCcy)) - exact;
    document.getElementById('sw-recv-hint').textContent = Math.abs(residue) > 0.0000001
      ? 'التقريب: ' + (residue > 0 ? '+' : '') + residue.toFixed(dec(toCcy) + 2) + ' ' + toCcy + ' (لأقرب مليم)'
      : 'مطابق للحساب بلا تقريب';
    sumEl.innerHTML = '<table class="tbl compact"><tbody>' +
      '<tr><td>من حساب</td><td class="num strong neg">−' + U.fmtMoney(amount, dec(fromCcy)) + ' ' + U.esc(fromCcy) + '</td></tr>' +
      '<tr><td>إلى حساب</td><td class="num strong pos">+' + U.fmtMoney(recv, dec(toCcy)) + ' ' + U.esc(toCcy) + '</td></tr>' +
      '<tr><td>السعر</td><td class="num">' + U.fmtRate(rate) + '</td></tr>' +
      '</tbody></table>' +
      '<div class="notice info" style="margin-top:10px">' + U.ico('info', 'sm') +
        '<div>لا نقد يخرج ولا يدخل، ولا خزنة تُلمس: المال أصلاً عند المكتب، والتبديل ينقل أمانة العميل من عملة إلى أخرى.</div></div>' +
      (after < 0 ? '<div class="notice bad">رصيد ' + U.esc(Store.nameOf(fromCcy)) + ' لا يكفي — التبديل مرفوض.</div>' : '');
  }

  fCust.addEventListener('change', () => { rateTouched = false; recvTouched = false; fillAccounts(); });
  fFrom.addEventListener('change', () => {
    rateTouched = false; recvTouched = false;
    fillToList(fFrom.value, null);
    recalc(true);
  });
  fTo.addEventListener('change', () => { recvTouched = false; recalc(true); });
  fAmt.addEventListener('input', () => { recvTouched = false; recalc(); });
  fRate.addEventListener('input', () => { rateTouched = true; recvTouched = false; recalc(); });
  fRecv.addEventListener('input', () => { recvTouched = true; recalc(); });
  fillAccounts();

  document.getElementById('sw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    try {
      const rec = await Store.addCurrencySwap({
        customer_id: fCust.value, from_currency: fFrom.value, to_currency: fTo.value,
        amount_minor: U.parseAmount(fAmt.value, dec(fFrom.value)),
        rate: parseFloat(U.toLatinDigits(fRate.value)) || 0,
        received_minor: U.parseAmount(fRecv.value, dec(fTo.value)),
        date: document.getElementById('sw-date').value,
        note: document.getElementById('sw-note').value,
      });
      U.toast('تم حفظ المستند ' + rec.doc_no, 'ok');
      App.refreshShell();
      App.go('#/print/swap/' + rec.id);
    } catch (err) { errEl.hidden = false; errEl.textContent = err.message || 'تعذّر الحفظ'; }
  });
};

Views.swapDoc = function (ctx) {
  const sw = Store.swap(ctx.params[0]);
  if (!sw) {
    return '<div class="view-inner">' + V.pageHead('تبديل عملة', '') +
      V.empty('swap', 'المستند غير موجود', '', '<a class="btn btn-outline" href="#/docs">المستندات</a>') + '</div>';
  }
  const s = Store.settings();
  const fdec = sw.from_decimals == null ? Store.decimalsOf(sw.from_currency) : sw.from_decimals;
  const tdec = sw.to_decimals == null ? Store.decimalsOf(sw.to_currency) : sw.to_decimals;
  const sheet = '<div class="sheet a4" id="doc-sheet">' +
    '<div class="sheet-head"><div class="sheet-logo">' + (s.print_show_logo && s.logo ? '<img src="' + U.esc(s.logo) + '" alt="شعار">' : '<span class="mono">' + U.esc((s.office_name || 'ن').trim().charAt(0)) + '</span>') + '</div>' +
      '<div class="sheet-office"><h1>' + U.esc(s.office_name || 'اسم المكتب') + '</h1>' +
        (s.office_address ? '<p>' + U.esc(s.office_address) + '</p>' : '') +
        (s.office_phone ? '<p>هاتف: ' + U.esc(s.office_phone) + '</p>' : '') + '</div></div>' +
    '<div class="sheet-doc"><div class="t">تبديل عملة</div><div class="d">' + U.esc(sw.doc_no) + ' · ' + U.fmtDate(sw.business_date) + '</div></div>' +
    '<div class="sheet-meta">' +
      '<div class="m"><span>العميل</span><b>' + U.esc(sw.customer_name || '') + '</b></div>' +
      '<div class="m"><span>رقم الهوية / السجل</span><b>' + U.esc(sw.customer_id_number || '—') + '</b></div>' +
      '<div class="m"><span>السعر</span><b>' + U.fmtRate(sw.rate) + '</b></div>' +
      '<div class="m"><span>النوع</span><b>بين حسابَي العميل — بلا نقد</b></div>' +
    '</div>' +
    '<h3 class="sheet-sec">تفاصيل التبديل</h3>' +
    '<table class="items"><thead><tr><th>البيان</th><th>الحساب</th><th class="num">المبلغ</th><th class="num">بالعملة المحلية</th></tr></thead><tbody>' +
      '<tr><td>خروج من الحساب</td><td>' + U.esc(Store.nameOf(sw.from_currency)) + ' <span class="vault-ccy">' + U.esc(sw.from_currency) + '</span></td>' +
        '<td class="num neg">−' + U.fmtMoney(sw.from_amount_minor, fdec) + '</td>' +
        '<td class="num">' + U.fmtMoney(Store.lydEquivalent(sw.from_amount_minor, sw.from_currency, sw.business_date), Store.decimalsOf(Store.localCode())) + '</td></tr>' +
      '<tr><td>دخول إلى الحساب</td><td>' + U.esc(Store.nameOf(sw.to_currency)) + ' <span class="vault-ccy">' + U.esc(sw.to_currency) + '</span></td>' +
        '<td class="num pos">+' + U.fmtMoney(sw.to_amount_minor, tdec) + '</td>' +
        '<td class="num">' + U.fmtMoney(Store.lydEquivalent(sw.to_amount_minor, sw.to_currency, sw.business_date), Store.decimalsOf(Store.localCode())) + '</td></tr>' +
    '</tbody></table>' +
    '<h3 class="sheet-sec">أرصدة العميل بعد الحركة</h3>' +
    (function () {
      const rows = Store.customerAccounts(sw.customer_id).rows.map((b) => '<tr><td>' + U.esc(Store.nameOf(b.currency)) + ' <span class="vault-ccy">' + U.esc(b.currency) + '</span></td>' +
        '<td class="num">' + U.fmtMoney(b.balance, b.decimals) + '</td><td class="num">' + U.fmtMoney(b.lyd, Store.decimalsOf(Store.localCode())) + '</td></tr>').join('');
      return rows ? '<table class="items"><thead><tr><th>الحساب</th><th class="num">الرصيد</th><th class="num">بالعملة المحلية</th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<p class="sheet-words">لا أرصدة مسجّلة.</p>';
    })() +
    (sw.note ? '<p class="sheet-words">ملاحظة: ' + U.esc(sw.note) + '</p>' : '') +
    '<div class="sheet-sign"><div>توقيع العميل</div><div>أمين الخزنة</div><div>الختم</div></div>' +
    '<div class="sheet-foot"><span>تبديل عملة · ' + U.esc(sw.customer_name || '') + ' · ' + U.esc(s.office_name || '') + '</span><span>طُبع ' + U.fmtDateTime(new Date().toISOString()) + '</span></div>' +
  '</div>';
  const cancelBanner = sw.cancelled_at
    ? '<div class="notice bad no-print" style="max-width:210mm;margin:0 auto 12px">' + U.ico('alert', 'sm') +
      '<div><b>مستند ملغى</b> — أُلغي بقيد عكسي في ' + U.fmtDateTime(sw.cancelled_at) +
      (sw.cancelled_by ? ' بواسطة ' + U.esc(sw.cancelled_by) : '') +
      (sw.cancel_reason ? ' · السبب: ' + U.esc(sw.cancel_reason) : '') +
      '. الرقم ' + U.esc(sw.doc_no) + ' محفوظ ولا يُعاد استخدامه.</div></div>'
    : '';
  return '<div class="view-inner">' +
    '<div class="print-bar no-print">' +
      '<a class="btn btn-ghost btn-sm" href="#/docs">' + U.ico('back', 'sm') + 'المستندات</a>' +
      '<span class="badge gold">تبديل عملة · ' + U.esc(sw.doc_no) + '</span>' +
      '<span class="spacer"></span>' +
      '<a class="btn btn-outline btn-sm" href="#/customer/' + U.esc(sw.customer_id || '') + '">ملف العميل</a>' +
      (!sw.cancelled_at ? DocActions.buttons('swap', { id: ctx.params[0], doc_no: sw.doc_no }) : '') +
      '<button class="btn btn-sm" id="btn-print-sw">' + U.ico('print', 'sm') + 'طباعة / حفظ PDF</button>' +
    '</div>' +
    cancelBanner + '<div class="sheet-scroll">' + sheet + '</div></div>';
};

Views.swapDoc.mount = function (ctx) {
  const b = document.getElementById('btn-print-sw');
  if (b) b.onclick = () => window.print();
  const swNow = Store.swap(ctx.params[0]);
  if (swNow && !swNow.cancelled_at) DocActions.wire('swap', { id: ctx.params[0], doc_no: swNow.doc_no }, () => App.rerender());
};
