/* views-tx.js — new receipt/payment, transfer between vaults */
window.Views = window.Views || {};

Views.txNew = function (ctx) {
  const q = ctx.query || {};
  const type = q.type === 'payment' ? 'payment' : 'receipt';
  const isPay = type === 'payment';
  const local = Store.localCode();
  const vaults = Store.d.vaults.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  if (!vaults.length) {
    return '<div class="view-inner">' + V.pageHead('عملية جديدة') +
      V.empty('safe', 'لا توجد خزاين', 'أضف خزنة أولاً حتى تستطيع تسجيل إيصال.', '<a class="btn btn-green" href="#/vaults">إضافة خزنة</a>') + '</div>';
  }
  const ccyWanted = String(q.ccy || '').toUpperCase();
  const selected = Store.vault(q.vault) || vaults.find((v) => v.currency === ccyWanted) || vaults[0];
  const rate = Store.rateFor(selected.currency);
  const useRate = selected.currency === local ? 1 : (isPay ? rate.sell : rate.buy);
  const today = U.todayISO();

  const banks = Store.d.banks.slice();
  const vaultOptions = vaults.map((v) =>
    '<option value="' + U.esc(v.id) + '"' + (v.id === selected.id ? ' selected' : '') + '>' +
      U.esc(v.name) + ' — ' + U.fmtMoney(Store.vaultBalance(v.id), Store.decimalsOf(v.currency)) + ' ' + U.esc(Store.symbolOf(v.currency)) +
    '</option>').join('');

  const customers = Store.d.customers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const custOptions = customers.map((c) => '<option value="' + U.esc(c.name) + '" data-id="' + U.esc(c.id) + '" data-num="' + U.esc(c.id_number || '') + '"></option>').join('');

  const rateHint = selected.currency === local
    ? 'العملة المحلية — سعر الصرف ١٫٠٠٠٠ تلقائياً'
    : (useRate
      ? 'سعر ' + (isPay ? 'البيع' : 'الشراء') + ' المُقترح: <b class="mono">' + U.fmtRate(useRate) + '</b> · المرجع: ' + (rate.market ? U.fmtRate(rate.market) : 'غير متاح') +
        (rate.override ? ' (تجاوز يدوي)' : '') + (rate.date ? ' · تحديث ' + U.fmtShortDate(rate.date) : '')
      : 'لا يوجد سعر محفوظ لهذه العملة — أدخل السعر يدوياً أو حدّث الأسعار.');

  return '<div class="view-inner">' +
    V.pageHead((isPay ? 'إيصال صرف جديد' : 'إيصال قبض جديد'),
      'سيتم إصدار رقم متسلسل تلقائياً عند الحفظ · ' + U.fmtDate(today),
      '<a class="btn btn-ghost" href="#/docs">' + U.ico('back', 'sm') + 'رجوع للمستندات</a>') +

    '<div class="grid-2 split-1-5">' +
      '<form id="tx-form" class="card" autocomplete="off">' +
        '<div class="card-body">' +
          '<div class="flex" style="justify-content:space-between;flex-wrap:wrap;gap:10px">' +
            '<div class="seg" id="type-seg">' +
              '<button type="button" class="' + (isPay ? '' : 'on green') + '" data-type="receipt" aria-pressed="' + (isPay ? 'false' : 'true') + '">' + U.ico('receipt', 'sm') + 'قبض</button>' +
              '<button type="button" class="' + (isPay ? 'on red' : '') + '" data-type="payment" aria-pressed="' + (isPay ? 'true' : 'false') + '">' + U.ico('receipt', 'sm') + 'صرف</button>' +
            '</div>' +
            '<span class="badge ' + (isPay ? 'red' : 'green') + '">' + (isPay ? 'دفع من الخزنة للعميل' : 'استلام نقد في الخزنة') + '</span>' +
          '</div>' +
          '<div class="divider"></div>' +
          '<div class="form-grid">' +
            '<div class="field"><label for="f-source">مصدر / وجهة المبلغ <span class="req">*</span></label>' +
              '<select class="select" id="f-source" name="source">' +
                '<option value="cash">' + (isPay ? 'نقداً — من الخزنة' : 'نقداً — إلى الخزنة') + '</option>' +
                banks.map((b) => '<option value="bank:' + b.id + '"' + (q.bank === b.id ? ' selected' : '') + '>' + U.esc(b.display_name) + ' · ' + U.esc(b.currency) + (b.bank_name ? ' · ' + U.esc(b.bank_name) : '') + '</option>').join('') +
              '</select>' +
              '<span class="hint" id="vault-hint"></span></div>' +
            '<div class="field"><label for="f-vault">الخزنة <span class="req">*</span></label>' +
              '<select class="select" id="f-vault" name="vault_id">' + vaultOptions + '</select>' +
              '<span class="hint" id="vault-hint2"></span></div>' +
            '<div class="field"><label for="f-ref">رقم حوالة / إشعار المصرف</label>' +
              '<input class="input mono" id="f-ref" placeholder="مرجع الحوالة (اختياري)"></div>' +
            '<div class="field"><label for="f-refdate">تاريخ الحوالة</label>' +
              '<input class="input" type="date" id="f-refdate"></div>' +
            '<div class="field" id="status-wrap" hidden><label for="f-bstatus">حالة التحويل</label>' +
              '<select class="select" id="f-bstatus">' +
                '<option value="completed">منفّذة — وصل المال</option>' +
                '<option value="pending">معلّقة — لم تصل بعد</option>' +
                '<option value="returned">مرتجعة — رجعت للمكتب</option>' +
              '</select><span class="hint">المعلّقة والمرتجعة لا تُحسب في رصيد الحساب، لكنها تظهر في الكشف والمطابقة.</span></div>' +
            '<div class="field"><label for="f-date">التاريخ</label>' +
              '<input class="input" type="date" id="f-date" name="date" value="' + U.esc(today) + '"></div>' +
            '<div class="field"><label for="f-cust">اسم العميل</label>' +
              '<input class="input" id="f-cust" name="customer_name" list="cust-list" placeholder="عميل نقدي">' +
              '<datalist id="cust-list">' + custOptions + '</datalist></div>' +
            '<div class="field"><label for="f-idnum">رقم الهوية / السجل</label>' +
              '<input class="input mono" id="f-idnum" name="customer_id_number" inputmode="numeric" placeholder="000000000000"></div>' +
            '<div class="field"><label for="f-amount">المبلغ <span class="req">*</span></label>' +
              '<div class="input-group"><input class="input input-num" id="f-amount" name="amount" inputmode="decimal" placeholder="0.00">' +
                '<span class="suffix" id="amt-ccy">' + U.esc(selected.currency) + '</span></div>' +
              '<span class="hint" id="amt-hint"></span></div>' +
            '<div class="field"><label for="f-rate">سعر الصرف (لكل وحدة بعملة ' + U.esc(Store.nameOf(Store.localCode())) + ')</label>' +
              '<input class="input mono" id="f-rate" name="rate" inputmode="decimal" value="' + (useRate ? Number(useRate).toFixed(4) : '') + '"' + (selected.currency === local ? ' readonly' : '') + '>' +
              '<span class="hint" id="rate-hint">' + rateHint + '</span></div>' +
            '<div class="field"><label for="f-comm">العمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')</label>' +
              '<input class="input mono" id="f-comm" name="commission" inputmode="decimal" placeholder="اتركه فارغاً إن لم توجد عمولة">' +
              '<span class="hint">تُضاف على إجمالي العميل عند الصرف، وتُخصم من مستحقه عند القبض.</span></div>' +
            '<div class="field full"><label>تسوية المبلغ</label>' +
              V.seg('settle-seg', [
                { value: 'cash', label: 'نقداً الآن', icon: 'cash' },
                { value: 'balance', label: 'على حساب العميل', icon: 'users' },
              ], 'cash') +
              '<span class="hint" id="settle-hint">النقد يخرج أو يدخل الخزنة فوراً.</span></div>' +
            '<div class="field full" id="settle-ccy-wrap" hidden><label for="f-settle-ccy">عملة القيد على حساب العميل</label>' +
              '<select class="select" id="f-settle-ccy">' +
                '<option value="' + U.esc(local) + '">' + U.esc(Store.nameOf(local)) + '</option>' +
              '</select><span class="hint" id="settle-ccy-hint">كل حسابات العميل معروضة هنا، فيُنسب المبلغ إلى الحساب الذي تختاره بعملته.</span></div>' +
            '<div class="notice full" id="tx-purpose-note">' + U.ico('info', 'sm') +
              '<div><b>الإيصال حركة على رصيد العميل</b> — قبض يعني أن العميل أودع مالاً عند المكتب فصار له رصيد، وصرف يعني أنه سحب من رصيده. ' +
              'ولو كان المقصود <b>تبديل عملة</b> (يبيعك عملة أجنبية ويأخذ ' + U.esc(Store.nameOf(local)) + ' أو العكس) فسجّله من <a href="#/exchange/new">بيع/شراء العملة</a>؛ الإيصال في هذه الحالة يقيّد المبلغ على حسابه بلا داعٍ.</div></div>' +
            '<div class="field full" id="override-wrap" hidden>' +
              '<label class="checkbox"><input type="checkbox" id="f-override"><span id="override-label">تجاوز قاعدة «لا رصيد سالب» — يتطلب سبباً يُسجَّل في كشف الحساب</span></label>' +
              '<input class="input" id="f-override-reason" placeholder="سبب التجاوز (إلزامي)" style="margin-top:8px"></div>' +
            '<div class="field full"><label for="f-note">ملاحظة (تظهر على الإيصال)</label>' +
              '<textarea class="textarea" id="f-note" name="note" placeholder="مثال: دفعة مقدمة على حوالة، أو بيان سبب العملية"></textarea></div>' +
          '</div>' +
        '</div>' +
        '<div class="card-foot" style="display:flex;flex-direction:column;gap:12px">' +
          '<div class="total-box"><span id="total-label">الإجمالي بالعملة المحلية</span><strong id="total-out">0.00<small>' + U.esc(Store.symbolOf(Store.localCode())) + '</small></strong></div>' +
          '<div class="flex" style="gap:9px;flex-wrap:wrap">' +
            '<button class="btn ' + (isPay ? 'btn-red' : 'btn-green') + ' btn-lg" type="submit" data-print="1">' + U.ico('print', 'sm') + 'حفظ وطباعة الإيصال</button>' +
            '<button class="btn btn-outline btn-lg" type="submit" data-print="0">حفظ فقط</button>' +
          '</div>' +
        '</div>' +
      '</form>' +

      '<aside class="card" style="position:sticky;top:84px">' +
        '<div class="card-head"><h2>ملخص العملية</h2></div>' +
        '<div class="card-body" style="padding-top:8px">' +
          '<div class="kv"><span>نوع المستند</span><b>' + (isPay ? 'إيصال صرف' : 'إيصال قبض') + '</b></div>' +
          '<div class="kv"><span>الخزنة</span><b id="sum-vault">' + U.esc(selected.name) + '</b></div>' +
          '<div class="kv"><span>العملة</span><b id="sum-ccy">' + U.esc(Store.nameOf(selected.currency)) + '</b></div>' +
          '<div class="kv"><span>المبلغ</span><b class="num" id="sum-amount">0.00</b></div>' +
          '<div class="kv"><span>سعر الصرف</span><b class="num" id="sum-rate">' + (useRate ? U.fmtRate(useRate) : '—') + '</b></div>' +
          '<div class="kv" id="sum-comm-row" hidden><span>العمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')</span><b class="num" id="sum-comm">0.00</b></div>' +
          '<div class="kv"><span>الصافي بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</span><b class="num" id="sum-total">0.00</b></div>' +
          '<div class="notice mt-2">' + U.ico('info', 'sm') +
            '<div>الرقم التسلسلي يُصدر عند الحفظ فقط. لا يمكن تعديل الرقم أو حذفه بعد الطباعة، والحذف يكون بإلغاء موثّق.</div></div>' +
          '<div class="notice warn mt-1">' + U.ico('cloud-off', 'sm') +
            '<div>العملية تُحفظ على هذا الجهاز فقط. المزامنة مع خادم غير مفعّلة في هذه النسخة.</div></div>' +
        '</div>' +
      '</aside>' +
    '</div>' +
  '</div>';
};

Views.txNew.mount = function (ctx) {
  const form = document.getElementById('tx-form');
  if (!form) return;
  /* G3b: field-level error — inline message, aria-invalid, aria-describedby */
  function markField(el, msg) {
    if (!el) return;
    const wrap = el.closest('.field') || el.parentElement;
    if (!wrap) return;
    wrap.classList.add('has-error');
    el.setAttribute('aria-invalid', 'true');
    let e = wrap.querySelector('.err');
    if (!e) { e = document.createElement('div'); e.className = 'err'; wrap.appendChild(e); }
    if (!e.id) e.id = (el.id || 'fld') + '-err';
    e.textContent = msg;
    el.setAttribute('aria-describedby', e.id);
  }
  function clearField(el) {
    if (!el) return;
    const wrap = el.closest('.field') || el.parentElement;
    if (!wrap) return;
    wrap.classList.remove('has-error');
    const e = wrap.querySelector('.err');
    if (e) e.remove();
    el.removeAttribute('aria-invalid');
    el.removeAttribute('aria-describedby');
  }
  const q = ctx.query || {};
  const type = q.type === 'payment' ? 'payment' : 'receipt';
  const local = Store.localCode();
  const fVault = document.getElementById('f-vault');
  const fAmount = document.getElementById('f-amount');
  const fRate = document.getElementById('f-rate');
  const fCust = document.getElementById('f-cust');
  const fId = document.getElementById('f-idnum');
  let printAfter = true;
  let settleCcyTouched = false;

  let settle = 'cash';

  function vault() { return Store.vault(fVault.value); }

  function acct() {
    const sel = document.getElementById('f-source');
    const val = sel ? sel.value : '';
    if (val.indexOf('bank:') === 0) {
      const b = Store.bank(val.slice(5));
      if (b) return { kind: 'bank', id: b.id, currency: b.currency, name: b.display_name, rec: b };
    }
    const v = vault();
    return { kind: 'cash', id: v.id, currency: v.currency, name: v.name, rec: v };
  }

  function currentCustomer() {
    const name = fCust.value.trim();
    if (!name) return null;
    return Store.d.customers.find((c) => c.name === name) || null;
  }

  /* عملة القيد على حساب العميل: عملة الحركة أو العملة المحلية.
     الافتراضي عملة الحركة، فيُنسب المبلغ إلى حساب العميل بيعملتها حتى لو كان مفتوحاً برصيد صفر. */
  function fillSettleCcys(c, movementCode) {
    const sel = document.getElementById('f-settle-ccy');
    if (!sel) return;
    const keep = settleCcyTouched ? sel.value : null;
    const codes = [movementCode, local].filter((code, i, arr) => code && arr.indexOf(code) === i && Store.currency(code));
    const balOf = (code) => (c ? Store.customerBalance(c.id, code) : 0);
    sel.innerHTML = codes.map((code) =>
      '<option value="' + U.esc(code) + '">' + U.esc(Store.nameOf(code)) +
      (c ? ' — رصيده ' + U.fmtMoney(balOf(code), Store.decimalsOf(code)) : '') + '</option>').join('');
    if (keep && codes.indexOf(keep) >= 0) sel.value = keep;
    else sel.value = codes[0];
    const hintEl = document.getElementById('settle-ccy-hint');
    const others = c ? Store.customerAccounts(c.id).rows.filter((r) => codes.indexOf(r.currency) < 0) : [];
    if (hintEl) {
      hintEl.textContent = 'المبلغ يُقيَّد على حساب العميل بعملة القيد المختارة. عملة الحركة هي الافتراضية حتى لا يُحوَّل المبلغ بغير طلبه.'
        + (others.length ? ' حساباته الأخرى: ' + others.map((r) => Store.nameOf(r.currency) + ' ' + U.fmtMoney(r.balance, r.decimals)).join(' · ') : '');
    }
  }

  function refreshSettle() {
    V.segSet(document.getElementById('settle-seg'), settle, type === 'payment' ? 'red' : 'green');
    const wrap = document.getElementById('override-wrap');
    const hint = document.getElementById('settle-hint');
    const c = currentCustomer();
    const ccWrap = document.getElementById('settle-ccy-wrap');
    fillSettleCcys(c, acct().currency);
    if (ccWrap) ccWrap.hidden = !c;
    if (settle === 'cash') {
      /* صرف نقدي أكبر من الرصيد (خزنة أو حساب مصرفي): التجاوز لازم يظهر هنا، لأن هذا هو المسار الشائع */
      const va = acct();
      const vdec = Store.decimalsOf(va.currency);
      const vamount = U.parseAmount(fAmount.value, vdec);
      const vbalNow = va.kind === 'bank' ? Store.bankBalance(va.id) : Store.vaultBalance(va.id);
      const vShort = type === 'payment' ? Math.max(0, vamount - vbalNow) : 0;
      const vWord = va.kind === 'bank' ? 'الحساب' : 'الخزنة';
      if (wrap) {
        wrap.hidden = vShort <= 0;
        const lbl = document.getElementById('override-label');
        if (lbl) lbl.textContent = 'تجاوز رصيد ' + vWord + ' (' + U.fmtMoney(vShort, vdec) + ' ' + va.currency + ' زيادة) — يصبح الرصيد سالباً، أي أن المكتب مدين لك بالفرق. يتطلب سبباً يُسجَّل باسمك';
      }
      if (hint) {
        hint.innerHTML = vShort > 0
          ? '<b style="color:var(--red)">رصيد ' + U.esc(va.name) + ' لا يكفي (' + U.fmtMoney(vbalNow, vdec) + ' ' + U.esc(va.currency) + ')</b> — فعّل التجاوز واكتب السبب ليصبح الرصيد سالباً.'
          : (type === 'payment' ? 'النقد يُسلَّم للعميل من ' + vWord + ' فوراً.' : 'النقد يدخل ' + vWord + ' فوراً.');
      }
      return;
    }
    const v = acct();
    const code = v.currency;
    const dec = Store.decimalsOf(code);
    const amount = U.parseAmount(fAmount.value, dec);
    const rate = code === local ? 1 : (parseFloat(U.toLatinDigits(fRate.value)) || 0);
    const lyd = code === local ? amount : Store.toLyd(amount, code, rate);
    const comm = U.parseAmount((document.getElementById('f-comm') || {}).value || '', Store.decimalsOf(Store.localCode()));
    const net = lyd + (type === 'payment' ? comm : -comm);
    /* رصيد الخزنة: صرف نقدي أكبر من الرصيد يحتاج تجاوزاً بالسبب حتى لو لم يُذكر عميل */
    const va = acct();
    const vShort = (type === 'payment' && va.kind === 'cash' && settle === 'cash')
      ? Math.max(0, amount - Store.vaultBalance(va.id)) : 0;
    if (!c) {
      if (wrap) wrap.hidden = vShort <= 0;
      if (wrap && vShort > 0) {
        const lbl = document.getElementById('override-label');
        if (lbl) lbl.textContent = 'تجاوز رصيد الخزنة — يصبح الرصيد سالباً (المكتب مدين لك بالفرق). يتطلب سبباً يُسجَّل باسمك';
      }
      if (hint) hint.innerHTML = vShort > 0
        ? '<b style="color:var(--red)">رصيد ' + U.esc(va.name) + ' لا يكفي (' + U.fmtMoney(Store.vaultBalance(va.id), dec) + ' ' + U.esc(va.currency) + ')</b> — فعّل التجاوز واكتب السبب، أو اكتب اسم العميل ليُقيَّد المبلغ على حسابه.'
        : '<b style="color:var(--red)">اكتب اسم العميل أولاً</b> ليُسجَّل المبلغ على حسابه.';
      return;
    }
    /* الحساب المقصود هو حساب العميل بعملة التسوية، لا حساب الدينار دائماً */
    const settleSel = document.getElementById('f-settle-ccy');
    const settleCcy = (settleSel && settleSel.value) ? settleSel.value : local;
    const sdec = Store.decimalsOf(settleCcy);
    const bal = Store.customerBalance(c.id, settleCcy);
    const delta = settleCcy === local ? net : amount;
    const after = bal + (type === 'receipt' ? delta : -delta);
    const negative = after < 0;
    const others = Store.customerAccounts(c.id).rows
      .filter((r) => r.currency !== settleCcy && r.balance !== 0)
      .map((r) => U.fmtMoney(r.balance, r.decimals) + ' ' + U.esc(r.currency)).join(' · ');
    if (wrap) {
      wrap.hidden = !(negative || vShort > 0);
      const lbl = document.getElementById('override-label');
      if (lbl) {
        lbl.textContent = vShort > 0
          ? 'تجاوز رصيد الخزنة (' + U.fmtMoney(vShort, dec) + ' ' + code + ' زيادة) — يصبح الرصيد سالباً ويتطلب سبباً يُسجَّل باسمك'
          : 'تجاوز قاعدة «لا رصيد سالب» — يتطلب سبباً يُسجَّل في كشف الحساب';
      }
    }
    if (hint) hint.innerHTML = 'حساب ' + U.esc(c.name) + ' (<b>' + U.esc(Store.nameOf(settleCcy)) + '</b>): <b class="mono">' +
      U.fmtMoney(bal, sdec) + ' ' + U.esc(settleCcy) + '</b> — بعد هذه العملية: <b class="mono" style="color:' +
      (negative ? 'var(--red)' : 'var(--green-700)') + '">' + U.fmtMoney(after, sdec) + ' ' + U.esc(settleCcy) + '</b>' +
      (negative ? ' — رصيد سالب يحتاج تجاوزاً بالسبب' : '') +
      (others ? '<br><span class="small muted">حساباته الأخرى: ' + others + '</span>' : '');
  }

  function refreshVaultUi() {
    syncSource();
    const v = acct();
    const code = v.currency;
    document.getElementById('amt-ccy').textContent = code;
    document.getElementById('sum-vault').textContent = v.name;
    document.getElementById('sum-ccy').textContent = Store.nameOf(code);
    const bal = v.kind === 'bank' ? Store.bankBalance(v.id) : Store.vaultBalance(v.id);
    document.getElementById('vault-hint').innerHTML = (v.kind === 'bank' ? 'رصيد الحساب في المصرف: ' : 'الرصيد الحالي: ') +
      '<b class="mono">' + U.fmtMoney(bal, Store.decimalsOf(code)) + ' ' + U.esc(Store.symbolOf(code)) + '</b>';
    const r = Store.rateFor(code);
    if (code === local) {
      fRate.value = '1.0000'; fRate.readOnly = true;
      document.getElementById('rate-hint').textContent = 'العملة المحلية — سعر الصرف ١٫٠٠٠٠ تلقائياً';
    } else {
      fRate.readOnly = false;
      const suggested = type === 'payment' ? r.sell : r.buy;
      if (!fRate.value || fRate.dataset.auto !== '0') {
        fRate.value = suggested ? Number(suggested).toFixed(4) : '';
        fRate.dataset.auto = '1';
      }
      document.getElementById('rate-hint').innerHTML = suggested
        ? 'سعر ' + (type === 'payment' ? 'البيع' : 'الشراء') + ' المقترح: <b class="mono">' + U.fmtRate(suggested) + '</b> · المرجع: ' + (r.market ? U.fmtRate(r.market) : '—') + (r.override ? ' (تجاوز يدوي)' : '')
        : 'لا يوجد سعر محفوظ — أدخل السعر يدوياً.';
    }
    recalc();
  }

  function recalc() {
    const v = acct();
    const code = v.currency;
    const dec = Store.decimalsOf(code);
    const amount = U.parseAmount(fAmount.value, dec);
    const rate = code === local ? 1 : (parseFloat(U.toLatinDigits(fRate.value)) || 0);
    const lyd = code === local ? amount : Store.toLyd(amount, code, rate);
    const commEl = document.getElementById('f-comm');
    const comm = commEl ? U.parseAmount(commEl.value, Store.decimalsOf(Store.localCode())) : 0;
    const net = lyd + (type === 'payment' ? comm : -comm);
    document.getElementById('total-label').textContent = type === 'payment' ? 'الصافي المستحق على العميل' : 'الصافي المستلم من العميل';
    document.getElementById('total-out').innerHTML = U.fmtMoney(net, Store.decimalsOf(Store.localCode())) + '<small>' + U.esc(Store.symbolOf(Store.localCode())) + '</small>';
    document.getElementById('sum-amount').textContent = U.fmtMoney(amount, dec);
    document.getElementById('sum-rate').textContent = code === local ? '1.00' : U.fmtRate(rate);
    document.getElementById('sum-total').textContent = U.fmtMoney(net, Store.decimalsOf(Store.localCode()));
    const commRow = document.getElementById('sum-comm-row');
    if (commRow) { commRow.hidden = !comm; document.getElementById('sum-comm').textContent = U.fmtMoney(comm, Store.decimalsOf(Store.localCode())); }
    const bal = v.kind === 'bank' ? Store.bankBalance(v.id) : Store.vaultBalance(v.id);
    const after = type === 'receipt' ? bal + amount : bal - amount;
    document.getElementById('amt-hint').innerHTML = amount
      ? 'الرصيد بعد العملية: <b class="mono">' + U.fmtMoney(after, dec) + ' ' + U.esc(Store.symbolOf(code)) + '</b>' + (after < 0 ? ' — <span style="color:var(--red)">رصيد سالب</span>' : '')
      : '';
    refreshSettle();
  }

  fVault.addEventListener('change', () => { fRate.value = ''; fRate.dataset.auto = '1'; refreshVaultUi(); });
  const fSource = document.getElementById('f-source');
  function syncSource() {
    if (!fSource) return;
    const isBank = fSource.value.indexOf('bank:') === 0;
    fVault.disabled = isBank;
    const h2 = document.getElementById('vault-hint2');
    if (h2) h2.textContent = isBank ? 'الحركة على حساب المصرف — لا تُخصم من نقد الخزنة' : '';
    const sw = document.getElementById('status-wrap');
    if (sw) sw.hidden = !isBank;
  }
  if (fSource) fSource.addEventListener('change', () => {
    const isBank = fSource.value.indexOf('bank:') === 0;
    fVault.disabled = isBank;
    const h2 = document.getElementById('vault-hint2');
    if (h2) h2.textContent = isBank ? 'الحركة على حساب المصرف — لا تُخصم من نقد الخزنة' : '';
    fRate.value = ''; fRate.dataset.auto = '1';
    refreshVaultUi();
  });
  fAmount.addEventListener('input', recalc);
  const fComm = document.getElementById('f-comm');
  if (fComm) fComm.addEventListener('input', recalc);
  fRate.addEventListener('input', () => { fRate.dataset.auto = '0'; recalc(); });
  /* G3b: an inline field error clears as soon as the user corrects that field */
  form.addEventListener('input', (e) => {
    const el = e.target;
    if (el && el.getAttribute && el.getAttribute('aria-invalid') === 'true') clearField(el);
  });
  const seg = document.getElementById('settle-seg');
  if (seg) seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-value]');
    if (!b) return;
    settle = b.dataset.value;
    refreshSettle();
  });
  fCust.addEventListener('input', () => { settleCcyTouched = false; refreshSettle(); });
  const fSettleCcy = document.getElementById('f-settle-ccy');
  if (fSettleCcy) fSettleCcy.addEventListener('change', () => { settleCcyTouched = true; refreshSettle(); });
  fCust.addEventListener('change', () => {
    const opt = Array.from(document.querySelectorAll('#cust-list option')).find((o) => o.value === fCust.value);
    if (opt && !fId.value) fId.value = opt.dataset.num || '';
  });
  Array.from(document.querySelectorAll('#type-seg button')).forEach((b) => {
    b.addEventListener('click', () => {
      const cur = acct();
      const sel = document.getElementById('f-source');
      const q = cur.kind === 'bank' ? '&bank=' + cur.id : '&vault=' + cur.id;
      App.go('#/tx/new?type=' + b.dataset.type + q);
      if (sel) sel.value = sel.value;
    });
  });
  Array.from(form.querySelectorAll('button[type=submit]')).forEach((b) => {
    b.addEventListener('click', () => { printAfter = b.dataset.print === '1'; });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = acct();
    const dec = Store.decimalsOf(v.currency);
    const amount = U.parseAmount(fAmount.value, dec);
    const rate = v.currency === local ? 1 : (parseFloat(U.toLatinDigits(fRate.value)) || 0);
    if (amount <= 0) { markField(fAmount, 'أدخل مبلغاً أكبر من صفر'); U.toast('أدخل مبلغاً أكبر من صفر', 'bad'); fAmount.focus(); return; }
    if (v.currency !== local && rate <= 0) { markField(fRate, 'أدخل سعر الصرف'); U.toast('أدخل سعر الصرف', 'bad'); fRate.focus(); return; }
    const custName = fCust.value.trim();
    const idNum = fId.value.trim();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      let cust = custName ? Store.d.customers.find((c) => c.name === custName) : null;
      if (custName && !cust) {
        cust = await Store.upsertCustomer({ name: custName, id_number: idNum, demo: false });
      }
      const ovEl = document.getElementById('f-override');
      const ovReason = (document.getElementById('f-override-reason') || {}).value || '';
      if (settle === 'balance' && ovEl && ovEl.checked && !ovReason.trim()) {
        markField(document.getElementById('f-override-reason'), 'اكتب سبب تجاوز الرصيد السالب');
        U.toast('اكتب سبب تجاوز الرصيد السالب', 'bad');
        document.getElementById('f-override-reason').focus();
        btn.disabled = false;
        return;
      }
      const rec = await Store.addTransaction({
        type, vault_id: v.kind === 'cash' ? v.id : null, bank_id: v.kind === 'bank' ? v.id : null,
        source_kind: v.kind, amount_minor: amount, rate,
        ref_no: (document.getElementById('f-ref') || {}).value || '',
        ref_date: (document.getElementById('f-refdate') || {}).value || '',
        bank_status: v.kind === 'bank' ? ((document.getElementById('f-bstatus') || {}).value || 'completed') : null,
        commission_minor: U.parseAmount(document.getElementById('f-comm').value, Store.decimalsOf(Store.localCode())),
        date: document.getElementById('f-date').value || U.todayISO(),
        customer_id: cust ? cust.id : null,
        customer_name: custName, customer_id_number: idNum,
        settlement: settle,
        settle_currency: (document.getElementById('f-settle-ccy') || {}).value || local,
        override_negative: !!(ovEl && ovEl.checked), override_reason: ovReason,
        note: document.getElementById('f-note').value,
      });
      await Store.maybeDailySnapshot();
      U.toast('تم حفظ الإيصال رقم ' + rec.doc_no, 'ok');
      App.go('#/' + (printAfter ? 'print' : 'doc') + '/' + rec.type + '/' + rec.id);
    } catch (err) {
      console.error(err);
      U.toast(err.message || 'تعذّر الحفظ', 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  refreshVaultUi();
};

/* ---------------- transfer ---------------- */
Views.transferNew = function (ctx) {
  const vaults = Store.d.vaults.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const q = (ctx && ctx.query) || {};
  const from = Store.vault(q.from) || vaults[0];
  const to = Store.vault(q.to) || vaults.find((v) => v && from && v.id !== from.id) || vaults[0];
  if (vaults.length < 2) {
    return '<div class="view-inner">' + V.pageHead('تحويل بين الخزاين') +
      V.empty('swap', 'تحتاج خزنتين على الأقل', 'أضف خزنة أخرى لتستطيع تحويل النقد بين الخزاين.', '<a class="btn btn-green" href="#/vaults">إضافة خزنة</a>') + '</div>';
  }
  const opts = (sel) => vaults.map((v) => '<option value="' + U.esc(v.id) + '"' + (sel && v.id === sel.id ? ' selected' : '') + '>' + U.esc(v.name) + ' — ' + U.esc(v.currency) + '</option>').join('');
  return '<div class="view-inner">' + V.pageHead('تحويل بين الخزاين', 'نقل نقد من خزنة إلى أخرى، مع تحويل العملة عند الاختلاف') +
    '<form id="tr-form" class="card" style="max-width:720px"><div class="card-body"><div class="form-grid">' +
      '<div class="field"><label for="t-from">من خزنة</label><select class="select" id="t-from">' + opts(from) + '</select><span class="hint" id="t-from-hint"></span></div>' +
      '<div class="field"><label for="t-to">إلى خزنة</label><select class="select" id="t-to">' + opts(to) + '</select><span class="hint" id="t-to-hint"></span></div>' +
      '<div class="field"><label for="t-amount">المبلغ المحوّل</label><div class="input-group"><input class="input input-num" id="t-amount" inputmode="decimal" placeholder="0.00"><span class="suffix" id="t-ccy">—</span></div></div>' +
      '<div class="field"><label for="t-rate">سعر التحويل (' + U.esc(Store.symbolOf(Store.localCode())) + ' لكل وحدة)</label><input class="input mono" id="t-rate" inputmode="decimal"><span class="hint" id="t-rate-hint"></span></div>' +
      '<div class="field"><label for="t-date">التاريخ</label><input class="input" type="date" id="t-date" value="' + U.esc(U.todayISO()) + '"></div>' +
      '<div class="field"><label for="t-note">ملاحظة</label><input class="input" id="t-note" placeholder="سبب التحويل"></div>' +
    '</div></div>' +
    '<div class="card-foot" style="display:flex;flex-direction:column;gap:12px">' +
      '<div class="total-box"><span>المبلغ المستلم في الخزنة الثانية</span><strong id="t-out">0.00</strong></div>' +
      '<div><button class="btn btn-green btn-lg" type="submit">' + U.ico('check', 'sm') + 'تنفيذ التحويل</button></div>' +
    '</div></form></div>';
};

Views.transferNew.mount = function () {
  const form = document.getElementById('tr-form');
  if (!form) return;
  const fFrom = document.getElementById('t-from'), fTo = document.getElementById('t-to');
  const fAmount = document.getElementById('t-amount'), fRate = document.getElementById('t-rate');
  const local = Store.localCode();

  function refresh() {
    const a = Store.vault(fFrom.value), b = Store.vault(fTo.value);
    if (!a || !b) return;
    document.getElementById('t-ccy').textContent = a.currency;
    document.getElementById('t-from-hint').innerHTML = 'الرصيد: <b class="mono">' + U.fmtMoney(Store.vaultBalance(a.id), Store.decimalsOf(a.currency)) + ' ' + U.esc(Store.symbolOf(a.currency)) + '</b>';
    document.getElementById('t-to-hint').innerHTML = 'الرصيد: <b class="mono">' + U.fmtMoney(Store.vaultBalance(b.id), Store.decimalsOf(b.currency)) + ' ' + U.esc(Store.symbolOf(b.currency)) + '</b>';
    if (a.currency === b.currency) {
      fRate.value = '1'; fRate.readOnly = true;
      document.getElementById('t-rate-hint').textContent = 'نفس العملة — بدون تحويل';
    } else {
      fRate.readOnly = false;
      const r = Store.rateFor(a.currency);
      if (!fRate.value || fRate.dataset.auto !== '0') { fRate.value = (r.sell || r.market || '').toFixed ? Number(r.sell || r.market || 0).toFixed(4) : ''; fRate.dataset.auto = '1'; }
      document.getElementById('t-rate-hint').innerHTML = 'سعر ' + U.esc(a.currency) + ' بعملة ' + U.esc(Store.nameOf(Store.localCode())) + ': <b class="mono">' + U.fmtRate(r.sell || r.market) + '</b>';
    }
    recalc();
  }
  function recalc() {
    const a = Store.vault(fFrom.value), b = Store.vault(fTo.value);
    if (!a || !b) return;
    const amount = U.parseAmount(fAmount.value, Store.decimalsOf(a.currency));
    const rate = a.currency === b.currency ? 1 : (parseFloat(U.toLatinDigits(fRate.value)) || 0);
    const received = a.currency === b.currency ? amount : Store.convertMinor(amount, a.currency, b.currency, rate);
    document.getElementById('t-out').innerHTML = U.fmtMoney(received, Store.decimalsOf(b.currency)) + '<small>' + U.esc(Store.symbolOf(b.currency)) + '</small>';
  }
  fFrom.addEventListener('change', () => { fRate.value = ''; refresh(); });
  fTo.addEventListener('change', refresh);
  fAmount.addEventListener('input', recalc);
  const fComm = document.getElementById('f-comm');
  if (fComm) fComm.addEventListener('input', recalc);
  fRate.addEventListener('input', () => { fRate.dataset.auto = '0'; recalc(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = Store.vault(fFrom.value), b = Store.vault(fTo.value);
    const amount = U.parseAmount(fAmount.value, Store.decimalsOf(a.currency));
    const rate = a.currency === b.currency ? 1 : (parseFloat(U.toLatinDigits(fRate.value)) || 0);
    try {
      await Store.addTransfer({ from_vault: a.id, to_vault: b.id, amount_minor: amount, rate, to_rate: 1, date: document.getElementById('t-date').value, note: document.getElementById('t-note').value });
      U.toast('تم تنفيذ التحويل', 'ok');
      App.go('#/vault/' + b.id);
    } catch (err) { U.toast(err.message || 'تعذّر التحويل', 'bad'); }
  });
  refresh();
};
