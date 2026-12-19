/* views-invoice.js — فاتورة بأسطر متعددة + تسوية نقدية أو مصرفية أو آجلة */
window.Views = window.Views || {};

Views.invoiceNew = function (ctx) {
  const local = Store.localCode();
  const q = (ctx && ctx.query) || {};
  const pre = q.customer ? Store.customer(q.customer) : null;
  const codes = Store.d.currencies.slice().sort((a, b) => (a.sort || 99) - (b.sort || 99));
  const ccyOpts = (sel) => codes.map((c) => '<option value="' + U.esc(c.code) + '"' + (sel === c.code ? ' selected' : '') + '>' + U.esc(c.name_ar) + '</option>').join('');
  const customers = Store.d.customers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const custOpts = customers.map((c) => '<option value="' + U.esc(c.name) + '" data-num="' + U.esc(c.id_number || '') + '"></option>').join('');
  const acc = V.moneyAccounts();
  const vaultOpts = acc.vaultOpts;
  const bankOpts = acc.bankOpts;
  const line = (i, code, amount, rate) => '<tr class="inv-line">' +
    '<td><select class="select inv-ccy" aria-label="عملة السطر" data-i="' + U.esc(i) + '">' + ccyOpts(code) + '</select></td>' +
    '<td><input class="input mono inv-amt" inputmode="decimal" placeholder="0.00" value="' + (amount || '') + '"></td>' +
    '<td><input class="input mono inv-rate" inputmode="decimal" placeholder="سعر الصرف" value="' + (rate || '') + '"></td>' +
    '<td class="num inv-total">0.00</td>' +
    '<td><button type="button" class="btn btn-ghost btn-sm inv-del" aria-label="حذف السطر">' + U.ico('x', 'sm') + '</button></td></tr>';

  return '<div class="view-inner">' +
    V.pageHead('فاتورة جديدة', 'فاتورة عميل بأسطر متعددة · ترقيم متسلسل مستقل · تُسوَّى نقداً أو عبر مصرف أو آجلة',
      '<a class="btn btn-ghost" href="#/docs">' + U.ico('back', 'sm') + 'رجوع</a>') +
    '<form id="inv-form" class="card" style="max-width:980px">' +
      '<div class="card-body">' +
        '<div class="form-grid">' +
          '<div class="field"><label for="i-cust">اسم العميل</label><input class="input" id="i-cust" list="inv-cust" placeholder="عميل نقدي" value="' + U.esc(pre ? pre.name : '') + '">' +
            '<datalist id="inv-cust">' + custOpts + '</datalist></div>' +
          '<div class="field"><label for="i-idnum">رقم الهوية / السجل</label><input class="input mono" id="i-idnum" inputmode="numeric" value="' + U.esc(pre ? pre.id_number || '' : '') + '"></div>' +
          '<div class="field"><label for="i-date">التاريخ</label><input class="input" type="date" id="i-date" value="' + U.esc(U.todayISO()) + '"></div>' +
          '<div class="field"><label for="i-note">ملاحظة</label><input class="input" id="i-note" placeholder="بيان مختصر للفاتورة"></div>' +
          '<div class="field"><label for="i-comm">عمولة (' + U.esc(Store.symbolOf(Store.localCode())) + ')</label><input class="input mono" id="i-comm" inputmode="decimal" placeholder="اختياري — تُضاف على الإجمالي"></div>' +
          '<div class="field full"><label>تسوية الفاتورة</label>' +
            V.seg('inv-settle-seg', [
              { value: 'cash', label: 'نقداً الآن', icon: 'cash', tone: 'green' },
              { value: 'bank', label: 'عبر مصرف', icon: 'db', tone: 'green' },
              { value: 'credit', label: 'آجل — على الحساب', icon: 'users', tone: 'red' },
            ], 'cash') +
            '<span class="hint" id="inv-settle-hint">النقد يدخل الخزنة فوراً وتُعد الفاتورة مسددة.</span></div>' +
          '<div class="field" id="inv-cash-wrap"><label for="i-vault">الخزنة المستلمة (' + U.esc(Store.nameOf(local)) + ')</label>' +
            '<select class="select" id="i-vault">' + vaultOpts + '</select></div>' +
          '<div class="field" id="inv-bank-wrap" hidden><label for="i-bank">الحساب المصرفي (' + U.esc(Store.nameOf(local)) + ')</label>' +
            '<select class="select" id="i-bank">' + bankOpts + '</select></div>' +
          '<div class="field" id="inv-ref-wrap" hidden><label for="i-ref">مرجع الحوالة / إشعار المصرف</label>' +
            '<input class="input mono" id="i-ref" placeholder="اختياري"></div>' +
          '<div class="field" id="inv-refdate-wrap" hidden><label for="i-refdate">تاريخ الحوالة</label>' +
            '<input class="input" type="date" id="i-refdate"></div>' +
        '</div>' +
        '<div class="divider"></div>' +
        '<div class="table-wrap"><table class="tbl" id="inv-table"><thead><tr><th style="width:30%">العملة</th><th>المبلغ</th><th>سعر الصرف (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th class="num">الإجمالي (' + U.esc(Store.symbolOf(Store.localCode())) + ')</th><th><span class="sr-only">حذف السطر</span></th></tr></thead>' +
          '<tbody>' + line(0, 'USD', '', '') + '</tbody></table></div>' +
        '<button type="button" class="btn btn-outline btn-sm mt-2" id="inv-add">' + U.ico('plus', 'sm') + 'إضافة سطر</button>' +
      '</div>' +
      '<div class="card-foot" style="display:flex;flex-direction:column;gap:12px">' +
        '<div class="total-box"><span id="inv-total-label">إجمالي الفاتورة بعملة ' + U.esc(Store.nameOf(Store.localCode())) + '</span><strong id="inv-total-out">0.00<small>' + U.esc(Store.symbolOf(Store.localCode())) + '</small></strong></div>' +
        '<div class="flex" style="gap:9px"><button class="btn btn-green btn-lg" type="submit">' + U.ico('print', 'sm') + 'حفظ وطباعة</button>' +
        '<button class="btn btn-outline btn-lg" type="submit" data-plain="1">حفظ فقط</button></div>' +
      '</div>' +
    '</form></div>';
};

Views.invoiceNew.mount = function () {
  const form = document.getElementById('inv-form');
  if (!form) return;
  const tbody = form.querySelector('#inv-table tbody');
  const local = Store.localCode();
  let printAfter = true;
  let settle = 'cash';

  function recalc() {
    let total = 0;
    Array.from(tbody.querySelectorAll('tr.inv-line')).forEach((tr) => {
      const code = tr.querySelector('.inv-ccy').value;
      const dec = Store.decimalsOf(code);
      const amt = U.parseAmount(tr.querySelector('.inv-amt').value, dec);
      const rateEl = tr.querySelector('.inv-rate');
      if (code === local) { rateEl.value = '1'; rateEl.readOnly = true; }
      else rateEl.readOnly = false;
      let rate = code === local ? 1 : (parseFloat(U.toLatinDigits(rateEl.value)) || 0);
      if (code !== local && !rate) {
        const r = Store.rateFor(code);
        rate = r.sell || r.market || 0;
      }
      const lyd = code === local ? amt : Store.toLyd(amt, code, rate);
      tr.querySelector('.inv-total').textContent = U.fmtMoney(lyd, Store.decimalsOf(Store.localCode()));
      total += lyd;
    });
    const commEl = document.getElementById('i-comm');
    const comm = commEl ? U.parseAmount(commEl.value, Store.decimalsOf(Store.localCode())) : 0;
    const grand = total + comm;
    document.getElementById('inv-total-out').innerHTML = U.fmtMoney(grand, Store.decimalsOf(Store.localCode())) + '<small>' + U.esc(Store.symbolOf(Store.localCode())) + '</small>';
    const lbl = document.getElementById('inv-total-label');
    if (lbl) lbl.textContent = settle === 'credit' ? 'إجمالي الفاتورة — يُسجَّل على حساب العميل (آجل)' : 'إجمالي الفاتورة بعملة ' + U.esc(Store.nameOf(Store.localCode()));
  }

  function refreshSettle() {
    V.segSet(document.getElementById('inv-settle-seg'), settle, settle === 'credit' ? 'red' : 'green');
    const cashW = document.getElementById('inv-cash-wrap');
    const bankW = document.getElementById('inv-bank-wrap');
    const refW = document.getElementById('inv-ref-wrap');
    const refDateW = document.getElementById('inv-refdate-wrap');
    if (cashW) cashW.hidden = settle !== 'cash';
    if (bankW) bankW.hidden = settle !== 'bank';
    if (refW) refW.hidden = settle !== 'bank';
    if (refDateW) refDateW.hidden = settle !== 'bank';
    const hint = document.getElementById('inv-settle-hint');
    if (hint) {
      if (settle === 'cash') hint.textContent = 'النقد يدخل الخزنة فوراً وتُعد الفاتورة مسددة.';
      else if (settle === 'bank') hint.textContent = 'المبلغ يدخل حساب المصرف فوراً. الفاتورة بعملة ' + Store.nameOf(Store.localCode()) + '، فتظهر حسابات المصرف بهذه العملة فقط.';
      else hint.innerHTML = '<b style="color:var(--red)">آجل:</b> يُسجَّل الإجمالي كمبلغ <b>على العميل</b> في كشف حسابه، ويُسدَّد لاحقاً بإيصال قبض مرتبط بالفاتورة. اكتب اسم العميل أولاً.';
    }
    recalc();
  }

  function bindRow(tr) {
    tr.querySelectorAll('.inv-ccy,.inv-amt,.inv-rate').forEach((el) => el.addEventListener('input', recalc));
    tr.querySelector('.inv-ccy').addEventListener('change', recalc);
    tr.querySelector('.inv-del').addEventListener('click', () => {
      if (tbody.querySelectorAll('tr.inv-line').length > 1) { tr.remove(); recalc(); }
    });
  }
  Array.from(tbody.querySelectorAll('tr.inv-line')).forEach(bindRow);
  document.getElementById('inv-add').addEventListener('click', () => {
    const tmp = document.createElement('tbody');
    tmp.innerHTML = '<tr class="inv-line"><td><select class="select inv-ccy" aria-label="عملة السطر">' +
      Store.d.currencies.map((c) => '<option value="' + U.esc(c.code) + '">' + U.esc(c.name_ar) + '</option>').join('') +
      '</select></td><td><input class="input mono inv-amt" inputmode="decimal" placeholder="0.00"></td>' +
      '<td><input class="input mono inv-rate" inputmode="decimal" placeholder="سعر الصرف"></td>' +
      '<td class="num inv-total">0.00</td><td><button type="button" class="btn btn-ghost btn-sm inv-del" aria-label="حذف السطر">' + U.ico('x', 'sm') + '</button></td></tr>';
    const tr = tmp.firstElementChild;
    tbody.appendChild(tr);
    bindRow(tr);
    recalc();
  });
  const seg = document.getElementById('inv-settle-seg');
  if (seg) seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-value]');
    if (!b) return;
    settle = b.dataset.value;
    refreshSettle();
  });
  const cust = document.getElementById('i-cust');
  cust.addEventListener('change', () => {
    const o = Array.from(document.querySelectorAll('#inv-cust option')).find((x) => x.value === cust.value);
    if (o && !document.getElementById('i-idnum').value) document.getElementById('i-idnum').value = o.dataset.num || '';
  });
  Array.from(form.querySelectorAll('button[type=submit]')).forEach((b) => b.addEventListener('click', () => { printAfter = !b.dataset.plain; }));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const lines = Array.from(tbody.querySelectorAll('tr.inv-line')).map((tr) => {
      const code = tr.querySelector('.inv-ccy').value;
      return {
        currency: code,
        amount_minor: U.parseAmount(tr.querySelector('.inv-amt').value, Store.decimalsOf(code)),
        rate: code === local ? 1 : (parseFloat(U.toLatinDigits(tr.querySelector('.inv-rate').value)) || Store.rateFor(code).sell),
      };
    }).filter((l) => l.amount_minor > 0);
    if (!lines.length) { U.toast('أضف مبلغاً في سطر واحد على الأقل', 'bad'); return; }
    const custName = cust.value.trim();
    if (settle === 'credit' && !custName) { U.toast('البيع الآجل يحتاج اسم عميل', 'bad'); cust.focus(); return; }
    if (settle === 'bank' && !document.getElementById('i-bank').value) { U.toast('أضف حساباً مصرفياً بعملة ' + Store.nameOf(Store.localCode()) + ' أولاً', 'bad'); return; }
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const idNum = document.getElementById('i-idnum').value.trim();
      let custRec = custName ? (Store.d.customers.find((c) => c.name === custName) || null) : null;
      if (custName && !custRec) custRec = await Store.upsertCustomer({ name: custName, id_number: idNum });
      const rec = await Store.addInvoice({
        lines, date: document.getElementById('i-date').value || U.todayISO(),
        customer_id: custRec ? custRec.id : null,
        customer_name: custName, customer_id_number: idNum, note: document.getElementById('i-note').value,
        commission_minor: U.parseAmount(document.getElementById('i-comm').value, Store.decimalsOf(Store.localCode())),
        settlement: settle,
        vault_id: settle === 'cash' ? document.getElementById('i-vault').value : null,
        bank_id: settle === 'bank' ? document.getElementById('i-bank').value : null,
        ref_no: settle === 'bank' ? document.getElementById('i-ref').value : '',
        ref_date: settle === 'bank' ? document.getElementById('i-refdate').value : '',
      });
      await Store.maybeDailySnapshot();
      U.toast('تم حفظ الفاتورة رقم ' + rec.doc_no, 'ok');
      App.go('#/' + (printAfter ? 'print' : 'doc') + '/invoice/' + rec.id);
    } catch (err) { U.toast(err.message || 'تعذّر الحفظ', 'bad'); }
    finally { btn.disabled = false; }
  });
  refreshSettle();
};
