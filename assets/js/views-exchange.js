/* views-exchange.js — بيع وشراء العملة: مستند واحد برجلين (قبض ما دفعه العميل، صرف ما استلمه) */
window.Views = window.Views || {};

Views.exchangeNew = function (ctx) {
  const q = ctx.query || {};
  const local = Store.localCode();
  const today = U.todayISO();
  const codes = Store.d.currencies.slice().sort((a, b) => (a.sort || 99) - (b.sort || 99));
  if (codes.length < 2) {
    return '<div class="view-inner">' + V.pageHead('بيع وشراء العملة') +
      V.empty('swap', 'لا توجد عملتان', 'أضف عملة ثانية أولاً من صفحة الأسعار.', '<a class="btn btn-outline" href="#/rates">الأسعار</a>') + '</div>';
  }
  const dir = q.dir === 'buy' ? 'buy' : 'sell';
  const fxDefault = (codes.find((c) => c.code !== local) || codes[0]).code;
  const payDefault = dir === 'sell' ? local : fxDefault;
  const takeDefault = dir === 'sell' ? fxDefault : local;
  const custOptions = Store.d.customers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'))
    .map((c) => '<option value="' + U.esc(c.name) + '" data-id="' + U.esc(c.id) + '" data-num="' + U.esc(c.id_number || '') + '"></option>').join('');
  const ccyOpts = (sel) => codes.map((c) => '<option value="' + U.esc(c.code) + '"' + (c.code === sel ? ' selected' : '') + '>' + U.esc(c.name_ar) + ' (' + c.code + ')</option>').join('');

  return '<div class="view-inner">' +
    V.pageHead('بيع وشراء العملة', 'مستند واحد: ما دفعه العميل وما استلمه، على خزنتين وحسابين', '<a class="btn btn-ghost" href="#/docs">' + U.ico('back', 'sm') + 'رجوع للمستندات</a>') +
    '<div class="grid-2 split-1-5">' +
      '<form id="ex-form" class="card" autocomplete="off"><div class="card-body">' +
        '<div class="seg" id="ex-dir">' +
          '<button type="button" class="' + (dir === 'sell' ? 'on green' : '') + '" data-value="sell">' + U.ico('swap', 'sm') + 'العميل يشتري عملة من المكتب</button>' +
          '<button type="button" class="' + (dir === 'buy' ? 'on red' : '') + '" data-value="buy">' + U.ico('swap', 'sm') + 'العميل يبيع عملة للمكتب</button>' +
        '</div>' +
        '<div class="seg" id="ex-settle" style="margin-top:8px">' +
          '<button type="button" class="on green" data-value="cash">نقداً — على الخزنتين</button>' +
          '<button type="button" data-value="balance">على حساب العميل</button>' +
          '<button type="button" data-value="mixed">دفع نقدي + إضافة المستلم لحساب العميل</button>' +
        '</div>' +
        '<div class="divider"></div>' +
        '<div class="form-grid">' +
          '<div class="field full"><label for="ex-cust">العميل <span class="req">*</span></label>' +
            '<input class="input" id="ex-cust" list="ex-cust-list" placeholder="اسم العميل المسجّل" value="' + U.esc(q.customer_name || '') + '">' +
            '<datalist id="ex-cust-list">' + custOptions + '</datalist>' +
            '<span class="hint">العميل لازم يكون مسجّلاً. حسب طريقة التسوية، قد تُقيَّد حركة على حسابه.</span></div>' +
          '<div class="field"><label for="ex-pay-ccy">العملة التي يدفعها العميل</label><select class="select" id="ex-pay-ccy">' + ccyOpts(payDefault) + '</select></div>' +
          '<div class="field"><label for="ex-pay">المبلغ المدفوع <span class="req">*</span></label>' +
            '<div class="input-group"><input class="input input-num" id="ex-pay" inputmode="decimal" placeholder="0.00"><span class="suffix" id="ex-pay-suf">' + U.esc(payDefault) + '</span></div>' +
            '<span class="hint" id="ex-pay-hint"></span></div>' +
          '<div class="field"><label for="ex-take-ccy">العملة التي يستلمها العميل</label><select class="select" id="ex-take-ccy">' + ccyOpts(takeDefault) + '</select></div>' +
          '<div class="field"><label for="ex-take">المبلغ المستلم</label>' +
            '<div class="input-group"><input class="input input-num" id="ex-take" inputmode="decimal" placeholder="0.00"><span class="suffix" id="ex-take-suf">' + U.esc(takeDefault) + '</span></div>' +
            '<span class="hint">يُحسب من السعر، وتقدر تعدّله يدوياً فيُعتمد رقمك.</span></div>' +
          '<div class="field"><label for="ex-rate">سعر الصرف (' + U.esc(Store.nameOf(local)) + ' لكل وحدة من العملة الأجنبية)</label>' +
            '<input class="input mono" id="ex-rate" inputmode="decimal"><span class="hint" id="ex-rate-hint"></span></div>' +
          '<div class="field"><label for="ex-date">التاريخ</label><input class="input" type="date" id="ex-date" value="' + U.esc(today) + '"></div>' +
          '<div class="field full"><label for="ex-note">ملاحظة (تظهر على المستند)</label>' +
            '<input class="input" id="ex-note" placeholder="اختياري"></div>' +
        '</div>' +
        '<div class="notice" id="ex-warn" hidden style="margin-top:12px"></div>' +
      '</div>' +
      '<div class="card-foot" style="display:flex;flex-direction:column;gap:12px">' +
        '<div class="total-box"><span id="ex-total-label">المبلغ المستلم</span><strong id="ex-total-out">0.00</strong></div>' +
        '<div class="flex" style="gap:9px;flex-wrap:wrap">' +
          '<button class="btn btn-green btn-lg" type="submit" data-print="1">' + U.ico('print', 'sm') + 'حفظ وطباعة</button>' +
          '<button class="btn btn-outline btn-lg" type="submit" data-print="0">حفظ فقط</button>' +
        '</div>' +
      '</div></form>' +

      '<div class="card"><div class="card-head"><h2>ملخص الحركة</h2></div><div class="card-body">' +
        '<div class="kv"><span>الاتجاه</span><b id="ex-sum-dir">' + (dir === 'sell' ? 'العميل يشتري عملة من المكتب' : 'العميل يبيع عملة للمكتب') + '</b></div>' +
        '<div class="kv"><span>يدفع العميل</span><b class="mono" id="ex-sum-pay">—</b></div>' +
        '<div class="kv"><span>يستلم العميل</span><b class="mono" id="ex-sum-take">—</b></div>' +
        '<div class="kv"><span>سعر الصرف</span><b class="mono" id="ex-sum-rate">—</b></div>' +
        '<div class="kv"><span id="ex-sum-lpay">خزنة القبض</span><b id="ex-sum-vpay">—</b></div>' +
        '<div class="kv"><span id="ex-sum-ltake">خزنة الصرف</span><b id="ex-sum-vtake">—</b></div>' +
        '<div class="notice mt-2" id="ex-sum-rule">' + U.ico('info', 'sm') + '<div id="ex-sum-rule-txt">نقداً: العملة التي يدفعها العميل تدخل خزنتها، والعملة التي يستلمها تخرج من خزنتها. حساب العميل لا يتحرك.</div></div>' +
      '</div></div>' +
    '</div></div>';
};

Views.exchangeNew.mount = function (ctx) {
  const q = ctx.query || {};
  const local = Store.localCode();
  const form = document.getElementById('ex-form');
  if (!form) return;
  let dir = q.dir === 'buy' ? 'buy' : 'sell';
  let settlement = ['balance', 'mixed'].includes(q.settlement) ? q.settlement : 'cash';
  let printAfter = true;

  const el = (id) => document.getElementById(id);
  const paySel = el('ex-pay-ccy'), takeSel = el('ex-take-ccy');
  const payIn = el('ex-pay'), takeIn = el('ex-take'), rateIn = el('ex-rate');
  const custIn = el('ex-cust');

  const fxOf = () => (paySel.value === local ? takeSel.value : paySel.value);
  const currentCustomer = () => Store.d.customers.find((c) => c.name === custIn.value.trim()) || null;

  function setDir(d) {
    dir = d;
    Array.from(document.querySelectorAll('#ex-dir button')).forEach((b) => {
      b.className = b.dataset.value === d ? 'on ' + (d === 'sell' ? 'green' : 'red') : '';
      b.setAttribute('aria-pressed', b.dataset.value === d ? 'true' : 'false');
    });
    el('ex-sum-dir').textContent = d === 'sell' ? 'العميل يشتري عملة من المكتب' : 'العميل يبيع عملة للمكتب';
    /* في البيع: العميل يدفع المحلية ويستلم الأجنبية. في الشراء: العكس. */
    const fx = fxOf();
    if (paySel.value === takeSel.value) { /* لا شيء */ }
    if (d === 'sell' && paySel.value !== local) { paySel.value = local; takeSel.value = fx === local ? (takeSel.value === local ? paySel.value : takeSel.value) : fx; }
    if (d === 'buy' && takeSel.value !== local) { takeSel.value = local; }
    if (paySel.value === takeSel.value) takeSel.value = (paySel.value === local) ? Store.d.currencies.find((c) => c.code !== local).code : local;
    refresh();
  }

  function setSettle(v) {
    settlement = ['balance', 'mixed'].includes(v) ? v : 'cash';
    Array.from(document.querySelectorAll('#ex-settle button')).forEach((b) => {
      b.className = b.dataset.value === settlement ? 'on ' + (settlement === 'cash' ? 'green' : '') : '';
      b.setAttribute('aria-pressed', b.dataset.value === settlement ? 'true' : 'false');
    });
    const cash = settlement === 'cash';
    const mixed = settlement === 'mixed';
    el('ex-sum-lpay').textContent = cash || mixed ? 'خزنة القبض' : 'حساب العميل — خصم';
    el('ex-sum-ltake').textContent = cash ? 'خزنة الصرف' : 'حساب العميل — إضافة';
    el('ex-sum-rule-txt').innerHTML = cash
      ? 'نقداً: المبلغ المدفوع يدخل الخزنة، والمبلغ المستلم يخرج من الخزنة الأخرى. حساب العميل لا يتحرك.'
      : (mixed ? 'تسوية مختلطة: المبلغ الذي يدفعه العميل يدخل الخزنة نقداً، والمبلغ الذي يستلمه يُضاف إلى حسابه. لا يخرج نقد من خزنة العملة المستلمة.'
        : 'على الحساب: تُخصم العملة التي يدفعها العميل من حسابه، وتُضاف إليه العملة التي يستلمها. لا تتحرك أي خزنة.');
    refresh();
  }

  function suggestedRate() {
    const fx = fxOf();
    if (fx === local) return 0;
    const r = Store.rateFor(fx);
    const v = dir === 'sell' ? r.sell : r.buy;
    return v || r.market || 0;
  }

  function refresh() {
    const payCcy = paySel.value, takeCcy = takeSel.value;
    const payDec = Store.decimalsOf(payCcy), takeDec = Store.decimalsOf(takeCcy);
    el('ex-pay-suf').textContent = payCcy;
    el('ex-take-suf').textContent = takeCcy;
    const rate = parseFloat(U.toLatinDigits(rateIn.value)) || 0;
    const pay = U.parseAmount(payIn.value, payDec);
    let take = U.parseAmount(takeIn.value, takeDec);
    const fx = fxOf();
    if (!rateIn.value) { const s = suggestedRate(); if (s) rateIn.value = Number(s).toFixed(4); }
    const rateNow = parseFloat(U.toLatinDigits(rateIn.value)) || 0;
    if (rateNow > 0 && pay > 0) {
      take = payCcy === local ? Math.round(pay / rateNow) : Math.round(pay * rateNow);
      takeIn.value = U.fmtMoney(take, takeDec);
    }
    el('ex-total-out').innerHTML = U.fmtMoney(take, takeDec) + ' <small>' + U.esc(takeCcy) + '</small>';
    el('ex-sum-pay').textContent = U.fmtMoney(pay, payDec) + ' ' + payCcy;
    el('ex-sum-take').textContent = U.fmtMoney(take, takeDec) + ' ' + takeCcy;
    el('ex-sum-rate').textContent = rateNow ? U.fmtRate(rateNow) : '—';
    const vPay = Store.d.vaults.find((v) => v.currency === payCcy && !v.deleted);
    const vTake = Store.d.vaults.find((v) => v.currency === takeCcy && !v.deleted);
    const cu = currentCustomer();
    if (settlement === 'cash' || settlement === 'mixed') {
      el('ex-sum-vpay').textContent = vPay ? vPay.name : 'لا توجد خزنة';
      el('ex-sum-vtake').textContent = settlement === 'mixed' ? 'حساب العميل — إضافة' : (vTake ? vTake.name : 'لا توجد خزنة');
    } else {
      const accOf = (code) => {
        const row = cu ? Store.customerAccounts(cu.id).rows.find((r) => r.currency === code) : null;
        return row ? U.fmtMoney(row.balance, row.decimals) + ' ' + code : 'لا حساب';
      };
      el('ex-sum-vpay').textContent = accOf(payCcy);
      el('ex-sum-vtake').textContent = accOf(takeCcy);
    }
    el('ex-rate-hint').innerHTML = fx === local ? 'اختر عملتين مختلفتين' :
      ('سعر ' + (dir === 'sell' ? 'البيع' : 'الشراء') + ' المقترح: <b class="mono">' + U.fmtRate(suggestedRate() || 0) + '</b>');
    const warn = el('ex-warn');
    const problems = [];
    if (payCcy === takeCcy) problems.push('العملتان متطابقتان');
    if (payCcy !== local && takeCcy !== local) problems.push('التبديل بين عملتين أجنبيتين غير مدعوم في هذا المستند');
    if (settlement === 'cash' || settlement === 'mixed') {
      if (!vPay) problems.push('لا توجد خزنة بعملة ' + Store.nameOf(payCcy));
      if (settlement === 'cash' && !vTake) problems.push('لا توجد خزنة بعملة ' + Store.nameOf(takeCcy));
      if (settlement === 'cash' && takeIn.value && U.parseAmount(takeIn.value, takeDec) > 0 && vTake) {
        const bal = Store.vaultBalance(vTake.id);
        const out = U.parseAmount(takeIn.value, takeDec);
        if (out > bal) problems.push('رصيد خزنة ' + vTake.name + ' لا يكفي (' + U.fmtMoney(bal, takeDec) + ')');
      }
    } else if (settlement === 'balance' && cu) {
      const acc = Store.customerAccounts(cu.id).rows.find((r) => r.currency === payCcy);
      const bal = acc ? acc.balance : 0;
      if (pay > bal) problems.push('رصيد العميل بعملة ' + Store.nameOf(payCcy) + ' لا يكفي (' + U.fmtMoney(bal, payDec) + ')');
      if (!acc) problems.push('لا حساب للعميل بعملة ' + Store.nameOf(payCcy));
    }
    if (problems.length) { warn.hidden = false; warn.className = 'notice bad'; warn.innerHTML = U.ico('alert', 'sm') + '<div>' + problems.map(U.esc).join(' · ') + '</div>'; }
    else { warn.hidden = true; warn.className = 'notice'; }
  }

  document.querySelectorAll('#ex-dir button').forEach((b) => b.addEventListener('click', () => setDir(b.dataset.value)));
  document.querySelectorAll('#ex-settle button').forEach((b) => b.addEventListener('click', () => setSettle(b.dataset.value)));
  [paySel, takeSel, payIn, takeIn, rateIn].forEach((x) => x.addEventListener('input', refresh));
  [paySel, takeSel].forEach((x) => x.addEventListener('change', () => {
    if (paySel.value === takeSel.value) {
      takeSel.value = (paySel.value === local) ? (Store.d.currencies.find((c) => c.code !== local) || {}).code : local;
    }
    rateIn.value = '';
    refresh();
  }));
  custIn.addEventListener('change', () => {
    const c = currentCustomer();
    if (c) el('ex-note').placeholder = 'مثال: ' + (dir === 'sell' ? 'العميل يشتري عملة من المكتب' : 'العميل يبيع عملة للمكتب') + ' ' + c.name;
  });

  Array.from(form.querySelectorAll('button[type=submit]')).forEach((b) => b.addEventListener('click', () => { printAfter = b.dataset.print === '1'; }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = currentCustomer();
    if (!c) { U.toast('اكتب اسم عميل مسجّل — الحركة تُقيَّد على حسابه', 'bad'); custIn.focus(); return; }
    const payCcy = paySel.value, takeCcy = takeSel.value;
    const payDec = Store.decimalsOf(payCcy), takeDec = Store.decimalsOf(takeCcy);
    const rate = parseFloat(U.toLatinDigits(rateIn.value)) || 0;
    const pay = U.parseAmount(payIn.value, payDec);
    const take = U.parseAmount(takeIn.value, takeDec);
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const out = await Store.addExchange({
        direction: dir, customer_id: c.id, pay_currency: payCcy, take_currency: takeCcy,
        pay_amount_minor: pay, take_amount_minor: take, rate, date: el('ex-date').value, note: el('ex-note').value.trim(),
        settlement,
      });
      U.toast('تم تسجيل ' + (dir === 'sell' ? 'بيع العملة للعميل' : 'شراء العملة من العميل'), 'ok');
      if (printAfter) App.go('#/print/exchange/' + out.id);
      else App.go('#/doc/exchange/' + out.id);
    } catch (err) { U.toast(err.message, 'bad'); btn.disabled = false; }
  });

  setDir(dir);
  setSettle(settlement);
  refresh();
};

/* ---------- مستند بيع/شراء العملة: ورقة واحدة بالرجلين ---------- */
Views.exchangeDoc = function (ctx) {
  const ex = Store.exchangeLegs(ctx.params[0]);
  if (!ex || !ex.legs.length) {
    return '<div class="view-inner">' + V.pageHead('مستند تبديل', '') +
      V.empty('swap', 'المستند غير موجود', '', '<a class="btn btn-outline" href="#/docs">المستندات</a>') + '</div>';
  }
  const s = Store.settings();
  const pay = ex.legs.find((t) => t.exchange_side === 'pay') || ex.legs[0];
  const take = ex.legs.find((t) => t.exchange_side === 'take') || ex.legs[1];
  const label = ex.dir === 'buy' ? 'العميل يبيع عملة للمكتب' : 'العميل يشتري عملة من المكتب';
  const payDec = Store.decimalsOf(pay.currency), takeDec = Store.decimalsOf(take.currency);
  const cust = Store.customer(pay.customer_id) || {};
  const sheet = '<div class="sheet a4" id="doc-sheet">' +
    '<div class="sheet-head"><div class="sheet-logo">' + (s.print_show_logo && s.logo ? '<img src="' + U.esc(s.logo) + '" alt="شعار">' : '<span class="mono">' + U.esc((s.office_name || 'ن').trim().charAt(0)) + '</span>') + '</div>' +
      '<div class="sheet-office"><h1>' + U.esc(s.office_name || 'اسم المكتب') + '</h1>' +
        (s.office_address ? '<p>' + U.esc(s.office_address) + '</p>' : '') +
        (s.office_phone ? '<p>هاتف: ' + U.esc(s.office_phone) + '</p>' : '') + '</div></div>' +
    '<div class="sheet-doc"><div class="t">' + label + '</div><div class="d">' + U.esc(ex.no) + ' · ' + U.fmtDate(pay.business_date) + '</div></div>' +
    '<div class="sheet-meta">' +
      '<div class="m"><span>العميل</span><b>' + U.esc(pay.customer_name || 'عميل نقدي') + '</b></div>' +
      '<div class="m"><span>رقم الهوية / السجل</span><b>' + U.esc(pay.customer_id_number || '—') + '</b></div>' +
      '<div class="m"><span>سعر الصرف</span><b>' + U.fmtRate(ex.rate || pay.rate || take.rate) + '</b></div>' +
      '<div class="m"><span>الاتجاه</span><b>' + (ex.dir === 'buy' ? 'العميل يبيع عملة للمكتب' : 'العميل يشتري عملة من المكتب') + '</b></div>' +
    '</div>' +
    '<h3 class="sheet-sec">تفاصيل التبديل</h3>' +
    '<table class="items"><thead><tr><th>البيان</th><th>العملة</th><th class="num">المبلغ</th><th class="num">بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</th></tr></thead><tbody>' +
      '<tr><td>' + ((pay.settlement || 'cash') === 'balance' ? 'خصم من حساب العميل' : 'دفعه العميل نقداً (دخل الخزنة)') + '</td><td>' + U.esc(Store.nameOf(pay.currency)) + ' <span class="vault-ccy">' + U.esc(pay.currency) + '</span></td>' +
        '<td class="num">' + U.fmtMoney(pay.amount_minor, payDec) + '</td><td class="num">' + U.fmtMoney(pay.lyd_minor, Store.decimalsOf(Store.localCode())) + '</td></tr>' +
      '<tr><td>' + ((take.settlement || 'cash') === 'balance' ? 'إضافة إلى حساب العميل' : 'استلمه العميل نقداً (خرج من الخزنة)') + '</td><td>' + U.esc(Store.nameOf(take.currency)) + ' <span class="vault-ccy">' + U.esc(take.currency) + '</span></td>' +
        '<td class="num">' + U.fmtMoney(take.amount_minor, takeDec) + '</td><td class="num">' + U.fmtMoney(take.lyd_minor, Store.decimalsOf(Store.localCode())) + '</td></tr>' +
    '</tbody></table>' +
    (ex.settlement === 'mixed'
      ? '<p class="sheet-words">حركة مختلطة: المبلغ المدفوع دخل الخزنة نقداً، والمبلغ المستلم أُضيف إلى حساب العميل.</p>'
      : (ex.settlement === 'balance'
        ? '<p class="sheet-words">الحركة على الحساب: لم يدخل أو يخرج نقد من أي خزنة.</p>'
        : '<p class="sheet-words">الحركة نقداً: النقد تحرّك بين الخزنتين، وحساب العميل لم يتغيّر بهذه الحركة.</p>')) +
    '<h3 class="sheet-sec">أرصدة العميل بعد الحركة</h3>' +
    (function () {
      const rows = Store.customerAccounts(pay.customer_id).rows.map((b) => '<tr><td>' + U.esc(Store.nameOf(b.currency)) + ' <span class="vault-ccy">' + U.esc(b.currency) + '</span></td>' +
        '<td class="num">' + U.fmtMoney(b.balance, b.decimals) + '</td><td class="num">' + U.fmtMoney(b.lyd, Store.decimalsOf(Store.localCode())) + '</td></tr>').join('');
      return rows ? '<table class="items"><thead><tr><th>الحساب</th><th class="num">الرصيد</th><th class="num">بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<p class="sheet-words">لا أرصدة مسجّلة.</p>';
    })() +
    (pay.note ? '<p class="sheet-words">ملاحظة: ' + U.esc(pay.note) + '</p>' : '') +
    '<div class="sheet-sign"><div>توقيع العميل</div><div>أمين الخزنة</div><div>الختم</div></div>' +
    '<div class="sheet-foot"><span>' + label + ' · ' + U.esc(pay.customer_name || '') + ' · ' + U.esc(s.office_name || '') + '</span><span>طُبع ' + U.fmtDateTime(new Date().toISOString()) + '</span></div>' +
  '</div>';
  const cancelBanner = ex.legs.some((l) => l.cancelled_at)
    ? '<div class="notice bad no-print" style="max-width:210mm;margin:0 auto 12px">' + U.ico('alert', 'sm') +
      '<div><b>مستند ملغى</b> — أُلغي بقيد عكسي في ' + U.fmtDateTime(ex.legs.find((l) => l.cancelled_at).cancelled_at) +
      (ex.legs[0].cancelled_by ? ' بواسطة ' + U.esc(ex.legs[0].cancelled_by) : '') +
      (ex.legs[0].cancel_reason ? ' · السبب: ' + U.esc(ex.legs[0].cancel_reason) : '') +
      '. الرقم ' + U.esc(ex.no) + ' محفوظ ولا يُعاد استخدامه.</div></div>'
    : '';
  return '<div class="view-inner">' +
    '<div class="print-bar no-print">' +
      '<a class="btn btn-ghost btn-sm" href="#/docs">' + U.ico('back', 'sm') + 'المستندات</a>' +
      '<span class="badge gold">' + label + ' · ' + U.esc(ex.no) + '</span>' +
      '<span class="spacer"></span>' +
      '<a class="btn btn-outline btn-sm" href="#/customer/' + U.esc(pay.customer_id || '') + '">ملف العميل</a>' +
      (!ex.legs.some((l) => l.cancelled_at) ? DocActions.buttons('exchange', { id: ctx.params[0], doc_no: ex.no }) : '') +
      '<button class="btn btn-sm" id="btn-print-ex">' + U.ico('print', 'sm') + 'طباعة / حفظ PDF</button>' +
    '</div>' +
    cancelBanner + '<div class="sheet-scroll">' + sheet + '</div></div>';
};

Views.exchangeDoc.mount = function (ctx) {
  const b = document.getElementById('btn-print-ex');
  if (b) b.onclick = () => window.print();
  const exNow = Store.exchangeLegs(ctx.params[0]);
  if (exNow && !exNow.legs.some((l) => l.cancelled_at)) DocActions.wire('exchange', { id: ctx.params[0], doc_no: exNow.no }, () => App.rerender());
};
