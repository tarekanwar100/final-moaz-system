/* views-btransfer.js — نقل النقد بين المصارف والخزائن (مصرف↔مصرف، مصرف↔خزنة) */
window.Views = window.Views || {};

Views.bankTransferNew = function (ctx) {
  const q = (ctx && ctx.query) || {};
  const srcs = Store.bankTransferSources();
  /* الاسم ثم الرصيد ثم العملة: أقصر ما يمكن، والنوع في مجموعة اختيار منفصلة
     حتى لا يتكرر «خزنة —» في كل سطر فيُقطع النص في القوائم الضيقة */
  const opt = (x) => '<option value="' + U.esc(x.kind) + ':' + x.id + '">' +
    U.esc(x.name) + ' · ' + U.fmtMoney(x.balance, Store.decimalsOf(x.currency)) + ' ' + U.esc(x.currency) + '</option>';
  const group = (kind, label) => {
    const list = srcs.filter((x) => x.kind === kind);
    return list.length ? '<optgroup label="' + U.esc(label) + '">' + list.map(opt).join('') + '</optgroup>' : '';
  };
  const allOpts = group('cash', 'خزائن') + group('bank', 'مصارف');
  const fromSel = allOpts;
  const toSel = allOpts;
  const recent = Store.bankTransfersFor(U.addDays(U.todayISO(), -30), U.todayISO());
  const rows = recent.map((x) => '<tr>' +
    '<td class="nowrap">' + U.fmtShortDate(x.business_date) + '</td>' +
    '<td class="nowrap"><span class="doc-num">' + U.esc(x.doc_no) + '</span></td>' +
    '<td>' + U.esc(x.from_name) + ' <span class="muted">←</span> ' + U.esc(x.to_name) + '</td>' +
    '<td class="num strong">' + U.fmtMoney(x.amount_minor, Store.decimalsOf(x.currency)) + ' <span class="vault-ccy">' + U.esc(x.currency) + '</span></td>' +
    '<td class="hide-sm muted">' + U.esc(x.note || '') + '</td></tr>').join('');

  return '<div class="view-inner">' +
    V.pageHead('نقل بين المصارف والخزائن', 'نقل نقد من مصرف إلى مصرف، أو بين مصرف وخزنة — بنفس العملة',
      '<a class="btn btn-outline" href="#/vaults">الخزاين</a>') +
    '<div class="grid-2 split-1-5">' +
      '<form id="bt-form" class="card" autocomplete="off"><div class="card-body"><div class="form-grid">' +
        '<div class="field full"><label for="bt-from">من <span class="req">*</span></label><select class="select" id="bt-from">' + fromSel + '</select><span class="hint" id="bt-from-hint"></span></div>' +
        '<div class="field full"><label for="bt-to">إلى <span class="req">*</span></label><select class="select" id="bt-to">' + toSel + '</select><span class="hint" id="bt-to-hint"></span></div>' +
        '<div class="field"><label for="bt-amount">المبلغ <span class="req">*</span></label>' +
          '<div class="input-group"><input class="input input-num" id="bt-amount" inputmode="decimal" placeholder="0.00"><span class="suffix" id="bt-ccy">—</span></div></div>' +
        '<div class="field"><label for="bt-date">التاريخ</label><input class="input" type="date" id="bt-date" value="' + U.esc(U.todayISO()) + '"></div>' +
        '<div class="field full"><label for="bt-note">ملاحظة</label><input class="input" id="bt-note" placeholder="مثال: إيداع نقد الخزنة في المصرف"></div>' +
        '<div class="field full" id="bt-override-wrap" hidden>' +
          '<label class="checkbox"><input type="checkbox" id="bt-override"><span id="bt-override-label">تجاوز الرصيد — يتطلب سبباً يُسجَّل باسمك</span></label>' +
          '<input class="input" id="bt-override-reason" placeholder="سبب التجاوز (إلزامي)" style="margin-top:8px"></div>' +
        '<div class="notice bad full" id="bt-err" hidden></div>' +
      '</div></div><div class="card-foot"><button class="btn btn-green btn-lg" type="submit">' + U.ico('swap', 'sm') + 'تنفيذ النقل</button></div></form>' +
      '<div class="card"><div class="card-head"><h2>آخر عمليات النقل</h2><span class="spacer"></span><span class="small muted">' + recent.length + '</span></div>' +
        (recent.length ? '<div class="table-wrap" style="border:0"><table class="tbl compact"><thead><tr><th>التاريخ</th><th>المستند</th><th>من ← إلى</th><th class="num">المبلغ</th><th class="hide-sm">ملاحظة</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : V.empty('swap', 'لا عمليات نقل بعد', 'أول نقل بين مصرف وخزنة يظهر هنا.')) +
      '</div></div></div>';
};

Views.bankTransferNew.mount = function () {
  const fFrom = document.getElementById('bt-from');
  const fTo = document.getElementById('bt-to');
  const fAmt = document.getElementById('bt-amount');
  const errEl = document.getElementById('bt-err');
  const srcs = Store.bankTransferSources();
  const pick = (v) => srcs.find((x) => x.kind + ':' + x.id === v);
  const sync = () => {
    const a = pick(fFrom.value), b = pick(fTo.value);
    document.getElementById('bt-ccy').textContent = a ? a.currency : '—';
    document.getElementById('bt-from-hint').textContent = a
      ? 'الرصيد: ' + U.fmtMoney(a.balance, Store.decimalsOf(a.currency)) + ' ' + a.currency + (a.bank_name ? ' · ' + a.bank_name : '')
      : '';
    document.getElementById('bt-to-hint').textContent = b
      ? 'الرصيد الحالي: ' + U.fmtMoney(b.balance, Store.decimalsOf(b.currency)) + ' ' + b.currency + (b.bank_name ? ' · ' + b.bank_name : '')
      : '';
    if (a && b && a.currency !== b.currency) {
      errEl.hidden = false;
      errEl.textContent = 'العملتان مختلفتان (' + a.currency + ' ≠ ' + b.currency + ') — استخدم تحويل الخزنتين بسعر صرف.';
    } else errEl.hidden = true;
    /* الرصيد لا يكفي: نفس قاعدة الإيصال — تجاوز صريح بسبب مكتوب */
    const oWrap = document.getElementById('bt-override-wrap');
    const oLbl = document.getElementById('bt-override-label');
    if (oWrap) {
      const dec = a ? Store.decimalsOf(a.currency) : 2;
      const amt = a ? U.parseAmount(fAmt.value, dec) : 0;
      const short = (a && amt > a.balance) ? amt - a.balance : 0;
      oWrap.hidden = short <= 0;
      if (short > 0 && oLbl) {
        const w = a.kind === 'bank' ? 'الحساب' : 'الخزنة';
        oLbl.textContent = 'تجاوز رصيد ' + w + ' (' + U.fmtMoney(short, dec) + ' ' + a.currency + ' زيادة) — يصبح الرصيد سالباً، أي أن المكتب مدين لك بالفرق. يتطلب سبباً يُسجَّل باسمك';
      }
    }
  };
  /* افتراضياً: من أول خزنة إلى مصرف بنفس عملتها — فلا تظهر رسالة اختلاف العملة عند الفتح */
  const firstVault = srcs.find((x) => x.kind === 'cash');
  if (firstVault) {
    fFrom.value = 'cash:' + firstVault.id;
    const partner = srcs.find((x) => x.kind === 'bank' && x.currency === firstVault.currency) || srcs.find((x) => x.kind === 'bank');
    if (partner) fTo.value = 'bank:' + partner.id;
  }
  fFrom.addEventListener('change', sync);
  fTo.addEventListener('change', sync);
  fAmt.addEventListener('input', sync);
  sync();
  document.getElementById('bt-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = pick(fFrom.value), b = pick(fTo.value);
    if (!a || !b) return;
    try {
      const amount = U.parseAmount(fAmt.value, Store.decimalsOf(a.currency));
      const oEl = document.getElementById('bt-override');
      const oReason = (document.getElementById('bt-override-reason') || {}).value || '';
      const short = amount > a.balance;
      const w = a.kind === 'bank' ? 'الحساب' : 'الخزنة';
      if (short && !(oEl && oEl.checked)) {
        errEl.hidden = false;
        errEl.textContent = 'رصيد ' + a.name + ' لا يكفي — لو دفعت الفرق من جيبك، فعّل «تجاوز رصيد ' + w + '» واكتب السبب.';
        return;
      }
      if (short && !String(oReason).trim()) {
        errEl.hidden = false;
        errEl.textContent = 'سبب تجاوز رصيد ' + w + ' مطلوب — لا يصبح الرصيد سالباً بلا سبب مكتوب';
        return;
      }
      await Store.addBankTransfer({
        from_kind: a.kind, from_id: a.id, to_kind: b.kind, to_id: b.id,
        amount_minor: amount, date: document.getElementById('bt-date').value,
        note: document.getElementById('bt-note').value,
        override_negative: !!(oEl && oEl.checked), override_reason: oReason,
      });
      U.toast('تم النقل', 'ok');
      App.refreshShell();
      App.go('#/bt/new');
    } catch (err) { errEl.hidden = false; errEl.textContent = err.message || 'تعذّر النقل'; }
  });
};
