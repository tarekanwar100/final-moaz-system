/* views-accxfer.js — تحويل بين حسابَي عميلين (داخلي، بلا نقد) */
window.Views = window.Views || {};

Views.accTransferNew = function (ctx) {
  const q = (ctx && ctx.query) || {};
  const local = Store.localCode();
  const customers = Store.d.customers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  if (customers.length < 2) {
    return '<div class="view-inner">' + V.pageHead('تحويل بين حسابين', '') +
      V.empty('users', 'تحتاج عميلين على الأقل', 'أضف عميلاً ثانياً ليصبح التحويل بين الحسابين ممكناً.', '<a class="btn btn-green" href="#/customers">إدارة العملاء</a>') + '</div>';
  }
  const preFrom = q.from && Store.customer(q.from) ? q.from : customers[0].id;
  const preTo = q.to && Store.customer(q.to) ? q.to : (customers.find((c) => c.id !== preFrom) || customers[0]).id;
  const custOpts = customers.map((c) => '<option value="' + U.esc(c.id) + '"' + (c.id === preFrom ? ' selected' : '') + '>' + U.esc(c.name) + (c.id_number ? ' — ' + U.esc(c.id_number) : '') + '</option>').join('');
  const custOpts2 = customers.map((c) => '<option value="' + U.esc(c.id) + '"' + (c.id === preTo ? ' selected' : '') + '>' + U.esc(c.name) + (c.id_number ? ' — ' + U.esc(c.id_number) : '') + '</option>').join('');

  return '<div class="view-inner">' +
    V.pageHead('تحويل بين حسابَي عميلين', 'حركة داخلية: حساب المُحوِّل مدين وحساب المستلم دائن — لا نقد يدخل أو يخرج من الخزاين',
      '<a class="btn btn-ghost" href="#/customers">' + U.ico('back', 'sm') + 'رجوع</a>') +
    '<div class="grid-2 split-1-5">' +
      '<form id="ax-form" class="card" autocomplete="off">' +
        '<div class="card-body">' +
          '<div class="form-grid">' +
            '<div class="field"><label for="ax-from">من حساب (المُحوِّل) <span class="req">*</span></label>' +
              '<select class="select" id="ax-from">' + custOpts + '</select><span class="hint" id="ax-from-hint"></span></div>' +
            '<div class="field"><label for="ax-to">إلى حساب (المستلم) <span class="req">*</span></label>' +
              '<select class="select" id="ax-to">' + custOpts2 + '</select><span class="hint" id="ax-to-hint"></span></div>' +
            '<div class="field"><label for="ax-fccy">عملة المبلغ المُحوَّل</label>' +
              '<select class="select" id="ax-fccy"></select></div>' +
            '<div class="field"><label for="ax-amount">المبلغ <span class="req">*</span></label>' +
              '<div class="input-group"><input class="input input-num" id="ax-amount" inputmode="decimal" placeholder="0.00">' +
                '<span class="suffix" id="ax-ccy-tag">' + U.esc(local) + '</span></div></div>' +
            '<div class="field"><label for="ax-tccy">عملة المستلم</label>' +
              '<select class="select" id="ax-tccy"></select></div>' +
            '<div class="field"><label for="ax-rate">سعر التحويل</label>' +
              '<input class="input mono" id="ax-rate" inputmode="decimal" value="1.0000">' +
              '<span class="hint" id="ax-rate-hint">١٫٠٠٠٠ عندما تكون العملة نفسها</span></div>' +
            '<div class="field"><label for="ax-comm">عمولة الحوالة (' + U.esc(Store.symbolOf(Store.localCode())) + ')</label>' +
              '<input class="input mono" id="ax-comm" inputmode="decimal" placeholder="اختياري — تُخصم من حساب المُحوِّل">' +
              '<span class="hint">تُسجَّل ربحاً للمكتب في تقرير الأرباح.</span></div>' +
            '<div class="field"><label for="ax-date">التاريخ</label>' +
              '<input class="input" type="date" id="ax-date" value="' + U.esc(U.todayISO()) + '"></div>' +
            '<div class="field full"><label for="ax-note">ملاحظة (تظهر على المستند)</label>' +
              '<input class="input" id="ax-note" placeholder="مثال: تحويل بطلب العميل"></div>' +
            '<div class="field full" id="ax-override-wrap" hidden>' +
              '<label class="checkbox"><input type="checkbox" id="ax-override"><span>تجاوز قاعدة «لا رصيد سالب» — يتطلب سبباً يُسجَّل في كشف الحساب</span></label>' +
              '<input class="input" id="ax-override-reason" aria-label="سبب تجاوز الرصيد السالب (إلزامي)" placeholder="سبب التجاوز (إلزامي)" style="margin-top:8px"></div>' +
            '<div class="field full" id="ax-fx-wrap" hidden>' +
              '<label class="checkbox"><input type="checkbox" id="ax-fx-override"><span id="ax-fx-label">تجاوز مركز المكتب في العملة الأجنبية — يتطلب سبباً</span></label>' +
              '<input class="input" id="ax-fx-reason" aria-label="سبب تجاوز سعر الصرف (إلزامي)" placeholder="سبب التجاوز (إلزامي)" style="margin-top:8px"></div>' +
          '</div>' +
        '</div>' +
        '<div class="card-foot" style="display:flex;flex-direction:column;gap:12px">' +
          '<div class="notice bad" id="ax-block" hidden></div>' +
          '<div class="total-box"><span>المبلغ المستلم</span><strong id="ax-out">0.00<small>' + U.esc(Store.symbolOf(Store.localCode())) + '</small></strong></div>' +
          '<div class="flex" style="gap:9px;flex-wrap:wrap">' +
            '<button class="btn btn-green btn-lg" type="submit">' + U.ico('print', 'sm') + 'حفظ وطباعة</button>' +
            '<button class="btn btn-outline btn-lg" type="submit" data-plain="1">حفظ فقط</button>' +
          '</div>' +
        '</div>' +
      '</form>' +

      '<aside class="card" style="position:sticky;top:84px">' +
        '<div class="card-head"><h2>ملخص التحويل</h2></div>' +
        '<div class="card-body" style="padding-top:8px">' +
          '<div class="kv"><span>المُحوِّل</span><b id="ax-sum-from">—</b></div>' +
          '<div class="kv"><span>رصيده قبل</span><b class="num" id="ax-sum-fb">0.00</b></div>' +
          '<div class="kv"><span>رصيده بعد</span><b class="num" id="ax-sum-fa">0.00</b></div>' +
          '<div class="kv"><span>المستلم</span><b id="ax-sum-to">—</b></div>' +
          '<div class="kv"><span>رصيده قبل</span><b class="num" id="ax-sum-tb">0.00</b></div>' +
          '<div class="kv"><span>رصيده بعد</span><b class="num" id="ax-sum-ta">0.00</b></div>' +
          '<div class="kv"><span>المبلغ المستلم</span><b class="num" id="ax-sum-recv">0.00</b></div>' +
          '<div class="kv" id="ax-sum-comm-row" hidden><span>العمولة</span><b class="num" id="ax-sum-comm">0.00</b></div>' +
          '<div class="kv" id="ax-sum-fx-row" hidden><span>فرق العملة (مرجع السوق)</span><b class="num" id="ax-sum-fx">0.00</b></div>' +
          '<div class="notice mt-2">' + U.ico('info', 'sm') +
            '<div>الحركة لا تمسّ نقد الخزنة ولا حساب المصرف. رصيد المُحوِّل ينقص ورصيد المستلم يزيد، ويصدر لكل طرف مستند من نفس الرقم.</div></div>' +
        '</div>' +
      '</aside>' +
    '</div></div>';
};

Views.accTransferNew.mount = function () {
  const form = document.getElementById('ax-form');
  if (!form) return;
  const local = Store.localCode();
  const fFrom = document.getElementById('ax-from');
  const fTo = document.getElementById('ax-to');
  const fFccy = document.getElementById('ax-fccy');
  const fTccy = document.getElementById('ax-tccy');
  const fAmount = document.getElementById('ax-amount');
  const fRate = document.getElementById('ax-rate');
  const fComm = document.getElementById('ax-comm');
  let printAfter = true;

  /* كل حسابات العميل بعملاتها: المفتوحة برصيد صفر أيضاً، وإلا اختفت عملة أضافها المستخدم للتو */
  const balancesOf = (id) => {
    const rows = Store.customerAccounts(id).rows.map((r) => ({ currency: r.currency, decimals: r.decimals, balance: r.balance }));
    if (!rows.some((r) => r.currency === local)) rows.push({ currency: local, decimals: Store.decimalsOf(local), balance: 0 });
    return rows;
  };
  const ccyOptions = (id, sel) => balancesOf(id).map((b) =>
    '<option value="' + U.esc(b.currency) + '"' + (b.currency === sel ? ' selected' : '') + '>' +
    U.esc(Store.nameOf(b.currency)) + ' — ' + U.fmtMoney(b.balance, b.decimals) + '</option>').join('');
  /* المستلم يستطيع الاستلام بأي عملة (لو حسابه جديد في العملة يبدأ من صفر) */
  const recvOptions = (id, sel) => {
    const bal = {};
    balancesOf(id).forEach((b) => { bal[b.currency] = b.balance; });
    return Store.d.currencies.slice().sort((a, b) => (a.sort || 99) - (b.sort || 99)).map((c) =>
      '<option value="' + U.esc(c.code) + '"' + (c.code === sel ? ' selected' : '') + '>' +
      U.esc(c.name_ar) + (bal[c.code] ? ' — ' + U.fmtMoney(bal[c.code], Store.decimalsOf(c.code)) : '') + '</option>').join('');
  };

  function fillCurrencies() {
    const fromBal = balancesOf(fFrom.value);
    const curF = fromBal.some((b) => b.currency === fFccy.value) ? fFccy.value : (fromBal.find((b) => b.balance > 0) || fromBal[0]).currency;
    fFccy.innerHTML = ccyOptions(fFrom.value, curF);
    const curT = fTccy.value || fFccy.value;
    fTccy.innerHTML = recvOptions(fTo.value, curT);
    fTccy.value = curT;
    syncRate();
  }

  function marketRate(from, to) {
    if (from === to) return 1;
    const perLyd = (code) => {
      if (code === local) return 1;
      const r = Store.rateFor(code);
      return r.sell || r.market || 0;
    };
    const a = perLyd(from), b = perLyd(to);
    if (!a || !b) return 0;
    return a / b;
  }

  function syncRate() {
    const same = fFccy.value === fTccy.value;
    fRate.readOnly = same;
    if (same) { fRate.value = '1.0000'; document.getElementById('ax-rate-hint').textContent = 'العملة نفسها — لا تحويل'; }
    else {
      const r = marketRate(fFccy.value, fTccy.value);
      fRate.value = r ? r.toFixed(6) : '';
      document.getElementById('ax-rate-hint').textContent = r
        ? 'سعر مقترح من أسعار اليوم — قابل للتعديل'
        : 'لا يوجد سعر محفوظ — أدخل السعر يدوياً';
    }
    recalc();
  }

  function recalc() {
    const fromId = fFrom.value, toId = fTo.value;
    const fromC = Store.customer(fromId), toC = Store.customer(toId);
    const fc = fFccy.value, tc = fTccy.value;
    const fdec = Store.decimalsOf(fc), tdec = Store.decimalsOf(tc);
    const amount = U.parseAmount(fAmount.value, fdec);
    const rate = fc === tc ? 1 : (parseFloat(U.toLatinDigits(fRate.value)) || 0);
    const recv = fc === tc ? amount : Store.convertMinor(amount, fc, tc, rate);
    const comm = U.parseAmount(fComm.value, Store.decimalsOf(Store.localCode()));
    document.getElementById('ax-ccy-tag').textContent = fc;
    document.getElementById('ax-out').innerHTML = U.fmtMoney(recv, tdec) + '<small>' + U.esc(tc) + '</small>';
    const fb = Store.customerBalance(fromId, fc);
    const tb = Store.customerBalance(toId, tc);
    const fa = fb - amount - (fc === local ? comm : 0);
    document.getElementById('ax-sum-from').textContent = fromC ? fromC.name : '—';
    document.getElementById('ax-sum-to').textContent = toC ? toC.name : '—';
    document.getElementById('ax-sum-fb').textContent = U.fmtMoney(fb, fdec) + ' ' + fc;
    document.getElementById('ax-sum-fa').textContent = U.fmtMoney(fa, fdec) + ' ' + fc;
    document.getElementById('ax-sum-tb').textContent = U.fmtMoney(tb, tdec) + ' ' + tc;
    document.getElementById('ax-sum-ta').textContent = U.fmtMoney(tb + recv, tdec) + ' ' + tc;
    document.getElementById('ax-sum-recv').textContent = U.fmtMoney(recv, tdec) + ' ' + tc;
    const commRow = document.getElementById('ax-sum-comm-row');
    if (commRow) { commRow.hidden = !comm; document.getElementById('ax-sum-comm').textContent = U.fmtMoney(comm, Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ''; }
    document.getElementById('ax-from-hint').innerHTML = 'رصيده: <b class="mono">' + U.fmtMoney(fb, fdec) + ' ' + U.esc(fc) + '</b>';
    document.getElementById('ax-to-hint').innerHTML = 'رصيده: <b class="mono">' + U.fmtMoney(tb, tdec) + ' ' + U.esc(tc) + '</b>';
    /* فرق العملة ومركز المكتب في العملة المستلمة */
    let fx = 0, refRate = 1, posShort = false, pos = 0;
    if (fc !== tc) {
      const mFrom = Store.marketRateOf(fc), mTo = Store.marketRateOf(tc);
      if (mFrom > 0 && mTo > 0) {
        refRate = mFrom / mTo;
        fx = Store.toLyd(amount, fc, mFrom) - Store.toLyd(recv, tc, mTo);
      }
      pos = Store.officePosition(tc);
      posShort = pos < recv;
    }
    const fxRow = document.getElementById('ax-sum-fx-row');
    if (fxRow) {
      fxRow.hidden = fc === tc || !amount;
      const el = document.getElementById('ax-sum-fx');
      el.textContent = U.fmtMoney(Math.abs(fx), Store.decimalsOf(Store.localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ' ' + (fx > 0 ? '(ربح)' : fx < 0 ? '(خسارة)' : '');
      el.style.color = fx > 0 ? 'var(--green-700)' : fx < 0 ? 'var(--red)' : '';
    }
    const fxWrap = document.getElementById('ax-fx-wrap');
    if (fxWrap) {
      fxWrap.hidden = !posShort;
      const lbl = document.getElementById('ax-fx-label');
      if (lbl) lbl.textContent = 'مركز المكتب في ' + tc + ' لا يكفي (' + U.fmtMoney(pos, Store.decimalsOf(tc)) + ' ' + tc + ' من أصل ' + U.fmtMoney(recv, Store.decimalsOf(tc)) + ') — تجاوز يتطلب سبباً';
    }
    const negative = fa < 0;
    const wrap = document.getElementById('ax-override-wrap');
    if (wrap) wrap.hidden = !negative;
    document.getElementById('ax-sum-fa').style.color = negative ? 'var(--red)' : '';

    /* منع الحفظ قبل الإرسال: رصيد المُحوِّل أو مركز المكتب، إلا بتجاوز مسجّل */
    const ovBox = document.getElementById('ax-override');
    const fxBox = document.getElementById('ax-fx-override');
    const balanceBlocked = negative && !(ovBox && ovBox.checked);
    const fxBlocked = posShort && !(fxBox && fxBox.checked);
    const blocked = amount > 0 && (balanceBlocked || fxBlocked);
    Array.from(form.querySelectorAll('button[type=submit]')).forEach((b) => { b.disabled = blocked; });
    const alertEl = document.getElementById('ax-block');
    if (alertEl) {
      alertEl.hidden = !blocked;
      if (blocked) {
        alertEl.innerHTML = U.ico('alert', 'sm') + '<div>' +
          (balanceBlocked ? 'لا يمكن الحفظ: رصيد <b>' + U.esc(fromC ? fromC.name : '') + '</b> لا يكفي — فعّل «تجاوز قاعدة لا رصيد سالب» واكتب السبب.' : '') +
          (balanceBlocked && fxBlocked ? '<br>' : '') +
          (fxBlocked ? 'مركز المكتب في <b>' + U.esc(tc) + '</b> لا يكفي — فعّل تجاوز مركز العملة واكتب السبب.' : '') + '</div>';
      }
    }
  }

  fFrom.addEventListener('change', () => { fFccy.value = ''; fTccy.value = ''; fillCurrencies(); });
  fTo.addEventListener('change', () => { fTccy.value = ''; fillCurrencies(); });
  fFccy.addEventListener('change', () => { fTccy.value = fFccy.value; fillCurrencies(); });
  fTccy.addEventListener('change', syncRate);
  ['ax-override', 'ax-fx-override'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', recalc);
  });
  fAmount.addEventListener('input', recalc);
  fComm.addEventListener('input', recalc);
  fRate.addEventListener('input', recalc);
  Array.from(form.querySelectorAll('button[type=submit]')).forEach((b) => b.addEventListener('click', () => { printAfter = b.dataset.plain !== '1'; }));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (fFrom.value === fTo.value) { U.toast('اختر حسابين مختلفين', 'bad'); return; }
    const fc = fFccy.value, tc = fTccy.value;
    const amount = U.parseAmount(fAmount.value, Store.decimalsOf(fc));
    if (amount <= 0) { U.toast('أدخل مبلغاً أكبر من صفر', 'bad'); fAmount.focus(); return; }
    const rate = fc === tc ? 1 : (parseFloat(U.toLatinDigits(fRate.value)) || 0);
    if (fc !== tc && rate <= 0) { U.toast('أدخل سعر التحويل', 'bad'); fRate.focus(); return; }
    const ovEl = document.getElementById('ax-override');
    const ovReason = document.getElementById('ax-override-reason').value.trim();
    if (ovEl && ovEl.checked && !ovReason) { U.toast('اكتب سبب تجاوز الرصيد السالب', 'bad'); return; }
    const fxEl = document.getElementById('ax-fx-override');
    const fxReason = document.getElementById('ax-fx-reason').value.trim();
    const fxWrap = document.getElementById('ax-fx-wrap');
    if (fxWrap && !fxWrap.hidden && fxEl && !fxEl.checked) { U.toast('مركز المكتب في العملة المستلمة لا يكفي — فعّل التجاوز واكتب السبب', 'bad'); return; }
    if (fxEl && fxEl.checked && !fxReason) { U.toast('اكتب سبب تجاوز مركز العملة', 'bad'); return; }
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const rec = await Store.addCustomerTransfer({
        from_customer_id: fFrom.value, to_customer_id: fTo.value,
        from_currency: fc, to_currency: tc, amount_minor: amount, rate,
        commission_minor: U.parseAmount(fComm.value, Store.decimalsOf(Store.localCode())),
        date: document.getElementById('ax-date').value || U.todayISO(),
        note: document.getElementById('ax-note').value,
        override_negative: !!(ovEl && ovEl.checked), override_reason: ovReason,
        fx_override: !!(fxEl && fxEl.checked), fx_override_reason: fxReason,
      });
      await Store.maybeDailySnapshot();
      U.toast('تم حفظ الحوالة رقم ' + rec.doc_no, 'ok');
      App.go('#/' + (printAfter ? 'print' : 'doc') + '/accxfer/' + rec.id);
    } catch (err) {
      U.toast(err.message || 'تعذّر الحفظ', 'bad');
    } finally { btn.disabled = false; }
  });

  fillCurrencies();
};
