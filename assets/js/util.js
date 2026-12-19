/* util.js — formatting, dates, Arabic amount-in-words, UI helpers */
window.U = (function () {
  const AR_MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
  const AR_DAYS = ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];

  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const uid = () => (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

  const pad = (n, w = 2) => String(n).padStart(w, '0');

  function todayISO(d) {
    const x = d ? new Date(d) : new Date();
    return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
  }
  function nowIso() { return new Date().toISOString(); }
  function parseISO(s) {
    if (!s) return new Date();
    if (s instanceof Date) return s;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], 12, 0, 0);
    return new Date(s);
  }
  function addDays(iso, n) {
    const d = parseISO(iso); d.setDate(d.getDate() + n); return todayISO(d);
  }
  function fmtDate(iso, opts) {
    const d = parseISO(iso); const o = opts || {};
    const s = d.getDate() + ' ' + AR_MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    return o.weekday ? AR_DAYS[d.getDay()] + '، ' + s : s;
  }
  function fmtShortDate(iso) { const d = parseISO(iso); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function fmtTime(iso) {
    const d = new Date(iso);
    let h = d.getHours(); const m = pad(d.getMinutes());
    const ap = h < 12 ? 'ص' : 'م'; h = h % 12 || 12;
    return h + ':' + m + ' ' + ap;
  }
  function fmtDateTime(iso) { return fmtShortDate(iso) + ' · ' + fmtTime(iso); }
  function relTime(iso) {
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.round(diff / 60000);
    if (m < 1) return 'الآن';
    if (m < 60) return 'قبل ' + m + ' دقيقة';
    const h = Math.round(m / 60);
    if (h < 24) return 'قبل ' + h + ' ساعة';
    const d = Math.round(h / 24);
    if (d === 1) return 'أمس';
    if (d < 30) return 'قبل ' + d + ' يوم';
    return fmtShortDate(iso);
  }
  function dayLabel(iso) { return AR_DAYS[parseISO(iso).getDay()]; }

  /* ---------- numbers ---------- */
  function toLatinDigits(s) {
    return String(s).replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0));
  }
  function group(intStr) { return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function fmtNum(n, decimals) {
    const d = decimals == null ? 2 : decimals;
    const v = Number(n) || 0;
    const neg = v < 0; const abs = Math.abs(v);
    const fixed = abs.toFixed(d);
    const parts = fixed.split('.');
    let out = group(parts[0]);
    if (d > 0) out += '.' + parts[1];
    return (neg ? '-' : '') + out;
  }
  /* minor units -> display */
  function fmtMoney(minor, decimals) {
    const d = decimals == null ? 2 : decimals;
    return fmtNum((Number(minor) || 0) / Math.pow(10, d), d);
  }
  function fmtRate(r) {
    const v = Number(r) || 0;
    if (!v) return '—';
    const dp = v >= 100 ? 2 : (v < 0.01 ? 6 : 4);
    let s = v.toFixed(dp);
    s = s.replace(/0+$/, '').replace(/\.$/, '');
    const dec = (s.split('.')[1] || '').length;
    if (dec < 2) s = Number(s).toFixed(2);
    return group(s.split('.')[0]) + '.' + (s.split('.')[1] || '00');
  }
  function parseAmount(input, decimals) {
    const d = decimals == null ? 2 : decimals;
    let s = toLatinDigits(String(input == null ? '' : input)).replace(/[,\s]/g, '').replace(/[^\d.\-]/g, '');
    if (!s || s === '-' || s === '.') return 0;
    const v = parseFloat(s);
    if (!isFinite(v)) return 0;
    return Math.round(v * Math.pow(10, d));
  }
  function pct(n) { return fmtNum(n, 2) + '%'; }

  /* ---------- Arabic amount in words ---------- */
  const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
  const TEENS = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
  const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const HUND = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];
  function three(n) {
    const out = []; const h = Math.floor(n / 100); const r = n % 100;
    if (h) out.push(HUND[h]);
    if (r) {
      if (r < 10) out.push(ONES[r]);
      else if (r < 20) out.push(TEENS[r - 10]);
      else { const t = Math.floor(r / 10); const o = r % 10; if (o) out.push(ONES[o] + ' و' + TENS[t]); else out.push(TENS[t]); }
    }
    return out.join(' و');
  }
  function intWords(n) {
    if (!n) return 'صفر';
    const parts = [];
    const mil = Math.floor(n / 1000000), thou = Math.floor((n % 1000000) / 1000), rest = n % 1000;
    if (mil) parts.push(mil === 1 ? 'مليون' : mil === 2 ? 'مليونان' : mil <= 10 ? three(mil) + ' ملايين' : three(mil) + ' مليون');
    if (thou) parts.push(thou === 1 ? 'ألف' : thou === 2 ? 'ألفان' : thou <= 10 ? three(thou) + ' آلاف' : three(thou) + ' ألف');
    if (rest) parts.push(three(rest));
    return parts.join(' و');
  }
  function tafqeet(minor, decimals, unit, sub) {
    const d = decimals == null ? 2 : decimals;
    const div = Math.pow(10, d);
    const v = Math.abs(Number(minor) || 0);
    const whole = Math.floor(v / div); const frac = v % div;
    let s = intWords(whole) + ' ' + (unit || '');
    if (frac) s += ' و' + intWords(frac) + ' ' + (sub || '');
    return 'فقط ' + s + ' لا غير';
  }

  /* ---------- periods ---------- */
  function startOfWeek(iso) { const d = parseISO(iso); d.setDate(d.getDate() - d.getDay()); return todayISO(d); }
  function startOfMonth(iso) { const d = parseISO(iso); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01'; }
  function startOfYear(iso) { return parseISO(iso).getFullYear() + '-01-01'; }
  function endOfMonth(iso) { const d = parseISO(iso); return todayISO(new Date(d.getFullYear(), d.getMonth() + 1, 0)); }
  function periodRange(kind, anchor) {
    const a = anchor || todayISO();
    if (kind === 'day') return { from: a, to: a, label: fmtDate(a, { weekday: true }) };
    if (kind === 'week') { const f = startOfWeek(a); return { from: f, to: addDays(f, 6), label: 'أسبوع ' + fmtShortDate(f) + ' — ' + fmtShortDate(addDays(f, 6)) }; }
    if (kind === 'month') { const f = startOfMonth(a); return { from: f, to: endOfMonth(a), label: AR_MONTHS[parseISO(f).getMonth()] + ' ' + parseISO(f).getFullYear() }; }
    const f = startOfYear(a);
    return { from: f, to: f.slice(0, 4) + '-12-31', label: 'سنة ' + f.slice(0, 4) };
  }

  /* ---------- dom ---------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  function ico(name, cls) { return '<svg class="ico ' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }
  function on(root, ev, sel, fn) {
    root.addEventListener(ev, (e) => {
      const t = e.target.closest(sel);
      if (t && root.contains(t)) fn(e, t);
    });
  }
  function debounce(fn, ms) { let t; return function () { const a = arguments, c = this; clearTimeout(t); t = setTimeout(() => fn.apply(c, a), ms || 200); }; }

  /* ---------- toast ---------- */
  function toast(msg, kind, ms) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    /* G3b: errors announced assertively, everything else politely, inside the one existing live region */
    el.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
    el.innerHTML = ico(kind === 'bad' ? 'alert' : 'check', 'sm') + '<span>' + esc(msg) + '</span>';
    root.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; el.style.transition = 'all .2s'; }, (ms || 3200) - 220);
    setTimeout(() => el.remove(), ms || 3200);
  }

  /* ---------- modal ---------- */
  /* تنظيف الحقول الرقمية أثناء الكتابة واللصق: أرقام عربية أو لاتينية، فاصلة عشرية واحدة، بلا حروف ولا سالب */
  const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  function cleanNumeric(str, dec) {
    let v = String(str == null ? '' : str);
    v = v.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
    v = v.replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)));
    v = v.replace(/[٫،]/g, '.');
    v = v.replace(/[^0-9.]/g, '');
    const maxDec = dec == null ? 3 : dec;
    if (maxDec <= 0) { v = v.replace(/\./g, ''); return v; }
    const i = v.indexOf('.');
    if (i >= 0) {
      v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '');
      const parts = v.split('.');
      v = parts[0] + '.' + (parts[1] || '').slice(0, maxDec);
    }
    return v;
  }
  function sanitizeNumeric(el) {
    if (!el) return;
    const mode = el.getAttribute('inputmode') || '';
    const dec = el.dataset && el.dataset.dec != null ? Number(el.dataset.dec) : (mode === 'numeric' ? 0 : 3);
    const raw = el.value;
    const clean = cleanNumeric(raw, dec);
    if (clean === raw) return;
    const caret = el.selectionStart == null ? raw.length : el.selectionStart;
    const before = cleanNumeric(raw.slice(0, caret), dec).length;
    el.value = clean;
    try { el.setSelectionRange(before, before); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------
     الحوارات: اسم وصول من العنوان، نقل التركيز إلى الداخل، حبس Tab،
     إعادة التركيز إلى الفاتح عند الإغلاق، خلفية inert وقفل التمرير.
     الحوار يُرسم في #modal-root وهو خارج #shell، ولا نُدخل inert على أي
     أب يحتوي الحوار نفسه.
     ------------------------------------------------------------------ */
  const FOCUSABLE_SEL = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const modalStack = [];
  let scrollLockPrev = null;

  function focusables(scope) {
    if (!scope) return [];
    return Array.from(scope.querySelectorAll(FOCUSABLE_SEL)).filter((el) => {
      if (el.closest('[inert]')) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') return false;
      return el.getClientRects().length > 0;
    });
  }

  function modalTop() { return modalStack[modalStack.length - 1] || null; }

  function syncModalLayer() {
    const top = modalTop();
    modalStack.forEach((m) => {
      if (m === top) m.back.removeAttribute('inert');
      else m.back.setAttribute('inert', '');
    });
    ['shell', 'topbar'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const holdsDialog = !!(top && el.contains(top.back));
      if (top && !holdsDialog) el.setAttribute('inert', '');
      else el.removeAttribute('inert');
    });
    if (top) {
      if (scrollLockPrev === null) scrollLockPrev = document.body.style.overflow || '';
      document.body.style.overflow = 'hidden';
    } else if (scrollLockPrev !== null) {
      document.body.style.overflow = scrollLockPrev;
      scrollLockPrev = null;
    }
  }

  function focusEl(el) {
    if (!el) return;
    try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* ignore */ } }
  }

  function modal(opts) {
    const root = document.getElementById('modal-root');
    const back = document.createElement('div');
    back.className = 'modal-back';
    const title = opts.title == null ? '' : String(opts.title);
    const titleId = 'modal-title-' + uid();
    back.innerHTML =
      '<div class="modal ' + (opts.wide ? 'modal-wide' : '') + '" role="dialog" aria-modal="true" tabindex="-1"' +
        (title.trim() ? ' aria-labelledby="' + esc(titleId) + '"' : ' aria-label="نافذة حوارية"') + '>' +
        '<div class="modal-head"><h3' + (title.trim() ? ' id="' + esc(titleId) + '"' : '') + '>' + esc(title) + '</h3>' +
          '<button class="icon-btn btn-sm" data-close aria-label="إغلاق">' + ico('x', 'sm') + '</button></div>' +
        '<div class="modal-body">' + (opts.body || '') + '</div>' +
        (opts.footer ? '<div class="modal-foot">' + opts.footer + '</div>' : '') +
      '</div>';
    const dialog = back.querySelector('.modal');
    const entry = { back: back, dialog: dialog, opener: document.activeElement, closed: false };
    root.appendChild(back);
    modalStack.push(entry);
    syncModalLayer();

    const initial = focusables(dialog.querySelector('.modal-body'))[0] ||
                    focusables(dialog.querySelector('.modal-foot'))[0] || null;
    focusEl(initial || dialog);

    const close = () => {
      if (entry.closed) return;
      entry.closed = true;
      document.removeEventListener('keydown', onKey, true);
      back.remove();
      const i = modalStack.indexOf(entry);
      if (i >= 0) modalStack.splice(i, 1);
      syncModalLayer();
      const op = entry.opener;
      if (op && op.isConnected && typeof op.focus === 'function' && !op.closest('[inert]')) {
        focusEl(op);
      } else {
        const next = modalTop();
        const f = next ? focusables(next.dialog)[0] : null;
        if (f) focusEl(f);
        else focusEl(document.getElementById('view'));
      }
    };
    function onKey(e) {
      if (modalTop() !== entry) return;            // المفتاح يخص الحوار الأعلى فقط
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      const items = focusables(dialog);
      if (!items.length) { e.preventDefault(); focusEl(dialog); return; }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active)) { e.preventDefault(); focusEl(e.shiftKey ? lastEl : firstEl); return; }
      if (!e.shiftKey && active === lastEl) { e.preventDefault(); focusEl(firstEl); }
      else if (e.shiftKey && (active === firstEl || active === dialog)) { e.preventDefault(); focusEl(lastEl); }
    }
    document.addEventListener('keydown', onKey, true);
    back.addEventListener('click', (e) => { if (e.target === back || e.target.closest('[data-close]')) close(); });
    if (opts.onMount) opts.onMount(back, close);
    return { el: back, close };
  }
  function confirmDialog(opts) {
    return new Promise((resolve) => {
      const m = modal({
        title: opts.title || 'تأكيد',
        body: '<p style="font-size:13.5px;line-height:1.7;color:var(--ink-2)">' + (opts.body || '') + '</p>' +
          (opts.extra || ''),
        footer: '<button class="btn btn-outline" data-no>إلغاء</button><div class="spacer"></div>' +
          '<button class="btn ' + (opts.danger ? 'btn-red' : '') + '" data-yes>' + esc(opts.confirmText || 'تأكيد') + '</button>',
        onMount(el, close) {
          el.querySelector('[data-yes]').onclick = () => { close(); resolve(true); };
          el.querySelector('[data-no]').onclick = () => { close(); resolve(false); };
        },
      });
      m.el.addEventListener('click', (e) => { if (e.target === m.el) resolve(false); });
    });
  }

  return {
    esc, uid, pad, todayISO, nowIso, parseISO, addDays, fmtDate, fmtShortDate, fmtTime, fmtDateTime, relTime, dayLabel, cleanNumeric, sanitizeNumeric,
    AR_MONTHS, AR_DAYS, toLatinDigits, fmtNum, fmtMoney, fmtRate, parseAmount, pct, tafqeet, intWords,
    startOfWeek, startOfMonth, startOfYear, endOfMonth, periodRange,
    $, $$, ico, on, debounce, toast, modal, confirmDialog,
  };
})();
