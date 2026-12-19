/* views-rates.js — manually managed buy/sell rates only */
window.Views = window.Views || {};

Views.rates = function () {
  const local = Store.localCode();
  const list = Store.d.currencies.slice().filter((c) => c.active !== false)
    .sort((a, b) => (a.sort || 99) - (b.sort || 99));
  const rows = list.map((c) => {
    const r = Store.rateFor(c.code);
    const isLocal = c.code === local;
    return '<tr>' +
      '<td><b>' + U.esc(c.name_ar) + '</b> <span class="vault-ccy">' + U.esc(c.code) + '</span></td>' +
      '<td class="num pos">' + (isLocal ? '1.00' : (r.buy ? U.fmtRate(r.buy) : '—')) + '</td>' +
      '<td class="num neg">' + (isLocal ? '1.00' : (r.sell ? U.fmtRate(r.sell) : '—')) + '</td>' +
      '<td>' + (isLocal ? '<span class="badge gray">عملة محلية</span>' : (r.date ? '<span class="badge green">يدوي · ' + U.fmtShortDate(r.date) + '</span>' : '<span class="badge warn">لم يُحدد السعر</span>')) + '</td>' +
      '<td><a class="btn btn-ghost btn-sm" href="#/rates/' + encodeURIComponent(c.code) + '">' + U.ico('edit', 'sm') + 'تحديد السعرين</a></td></tr>';
  }).join('');
  return '<div class="view-inner">' +
    V.pageHead('أسعار الصرف', 'إدارة يدوية — المحاسب يحدد سعر الشراء وسعر البيع لكل عملة',
      '<button class="btn btn-outline" id="btn-add-ccy">' + U.ico('plus', 'sm') + 'عملة جديدة</button>') +
    '<div class="notice" style="margin-bottom:14px">' + U.ico('info', 'sm') + '<div><b>الأسعار يدوية بالكامل.</b> لا يوجد تحديث من الإنترنت أو سعر سوق تلقائي. لن تُستخدم العملة في عملية صرف أو قبض بسعر صرف قبل تسجيل السعرين.</div></div>' +
    '<div class="card"><div class="table-wrap" style="border:0;border-radius:var(--r-lg)"><table class="tbl"><thead><tr><th>العملة</th><th class="num">سعر الشراء</th><th class="num">سعر البيع</th><th>الحالة</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
  '</div>';
};

Views.rates.mount = function () {
  const add = document.getElementById('btn-add-ccy');
  if (add) add.addEventListener('click', () => currencyModal(null));
};

function currencyModal(code, onSaved) {
  const c = code ? Store.currency(code) : null;
  U.modal({
    title: c ? 'تعديل العملة' : 'إضافة عملة',
    body: '<div class="form-grid">' +
      '<div class="field"><label for="c-code">الرمز (3 أحرف) *</label><input class="input mono" id="c-code" maxlength="4" value="' + U.esc(c ? c.code : '') + '" placeholder="USD"></div>' +
      '<div class="field"><label for="c-name">الاسم بالعربية *</label><input class="input" id="c-name" value="' + U.esc(c ? c.name_ar : '') + '" placeholder="دولار أمريكي"></div>' +
      '<div class="field"><label for="c-sym">الرمز المختصر</label><input class="input" id="c-sym" value="' + U.esc(c ? c.symbol : '') + '" placeholder="$"></div>' +
      '<div class="field"><label for="c-dec">الخانات العشرية</label><select class="select" id="c-dec">' + [0,2,3].map((n) => '<option value="' + U.esc(n) + '"' + (c && Number(c.decimals) === n ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div>' +
      '<div class="field full"><label for="c-words">اسم الوحدة كتابةً</label><input class="input" id="c-words" value="' + U.esc(c && c.words ? c.words.one : '') + '"></div>' +
      '</div>',
    footer: '<button class="btn btn-outline" data-close>إلغاء</button><div class="spacer"></div><button class="btn btn-green" id="c-save">حفظ</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = close;
      el.querySelector('#c-save').onclick = async () => {
        try {
          const saved = await Store.upsertCurrency({ id: c ? c.id : undefined,
            code: el.querySelector('#c-code').value.trim().toUpperCase(), name_ar: el.querySelector('#c-name').value.trim(),
            symbol: el.querySelector('#c-sym').value.trim(), decimals: Number(el.querySelector('#c-dec').value),
            margin_buy_pct: 0, margin_sell_pct: 0, override_enabled: false, override_buy: null, override_sell: null,
            words: { one: el.querySelector('#c-words').value.trim() || el.querySelector('#c-name').value.trim(), sub: c && c.words ? c.words.sub : '' } });
          close(); U.toast('تم حفظ العملة', 'ok'); if (onSaved) onSaved(saved); else App.rerender();
        } catch (err) { U.toast(err.message, 'bad'); }
      };
    },
  });
}

Views.rateDetail = function (ctx) {
  const c = Store.currency(ctx.params[0]);
  if (!c) return '<div class="view-inner">' + V.empty('tag', 'العملة غير موجودة', '', '<a class="btn btn-outline" href="#/rates">الأسعار</a>') + '</div>';
  const r = Store.rateFor(c.code);
  const local = c.code === Store.localCode();
  const hist = Store.rateHistory(c.code, 20);
  const histRows = hist.map((h) => '<tr><td>' + U.fmtShortDate(h.date) + '</td><td class="num pos">' + U.fmtRate(h.buy) + '</td><td class="num neg">' + U.fmtRate(h.sell) + '</td></tr>').join('');
  return '<div class="view-inner">' + V.pageHead(U.esc(c.name_ar) + ' <span class="vault-ccy">' + U.esc(c.code) + '</span>', 'إدخال يدوي لسعري الشراء والبيع', '<a class="btn btn-outline btn-sm" href="#/rates">رجوع للأسعار</a>') +
    (local ? '<div class="notice">العملة المحلية ثابتة عند 1.00.</div>' :
    '<div class="grid-2"><form class="card" id="manual-rate-form"><div class="card-body"><div class="form-grid">' +
      '<div class="field"><label for="manual-buy">سعر الشراء</label><input class="input mono" id="manual-buy" inputmode="decimal" required min="0.000001" type="number" step="0.000001" value="' + (r.buy || '') + '" placeholder="مثال: 30.50"></div>' +
      '<div class="field"><label for="manual-sell">سعر البيع</label><input class="input mono" id="manual-sell" inputmode="decimal" required min="0.000001" type="number" step="0.000001" value="' + (r.sell || '') + '" placeholder="مثال: 30.75"></div></div>' +
      '<p class="small muted">سعر البيع يجب ألا يقل عن سعر الشراء. الحفظ ينشئ سجلاً تاريخياً جديداً بتاريخ اليوم ولا يغيّر أسعار العمليات السابقة.</p>' +
      '<button class="btn btn-green" type="submit">حفظ السعرين اليدويين</button></div></form>' +
      '<section class="card"><div class="card-head"><h2>سجل الأسعار اليدوية</h2></div><div class="table-wrap"><table class="tbl compact"><thead><tr><th>التاريخ</th><th class="num">الشراء</th><th class="num">البيع</th></tr></thead><tbody>' + (histRows || '<tr><td colspan="3" class="muted">لا توجد أسعار محفوظة</td></tr>') + '</tbody></table></div></section></div>') + '</div>';
};
Views.rateDetail.mount = function (ctx) {
  const c = Store.currency(ctx.params[0]);
  const form = document.getElementById('manual-rate-form');
  if (!c || !form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await Store.saveManualRates(c.code, document.getElementById('manual-buy').value, document.getElementById('manual-sell').value);
      U.toast('تم حفظ سعري الشراء والبيع يدوياً', 'ok'); App.rerender();
    } catch (err) { U.toast(err.message || 'تعذر حفظ السعرين', 'bad'); }
  });
};
