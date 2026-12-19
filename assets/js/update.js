/* update.js — يفحص وجود نسخة أحدث بنفسه، ويظهر شريطاً بزر واحد للتحديث.
   لا يعتمد على المتصفح ولا على العامل المخزّن: الفحص طلب شبكة صريح لا يُخزَّن. */
window.Update = (function () {
  const CHECK_MS = 5 * 60 * 1000;   // فحص دوري كل 5 دقائق
  let found = null;                  // النسخة الأحدث إن وُجدت
  let timer = null;
  let banner = null;

  function current() { return (window.BUILD && window.BUILD.version) || ''; }

  function bannerEl() {
    if (banner && document.body.contains(banner)) return banner;
    banner = document.createElement('div');
    banner.id = 'update-banner';
    banner.className = 'no-print';
    banner.setAttribute('role', 'status');
    banner.hidden = true;
    document.body.appendChild(banner);
    return banner;
  }

  function show(next) {
    found = next;
    const el = bannerEl();
    el.innerHTML = '<span class="ub-text">صدرت نسخة أحدث من البرنامج.</span>' +
      '<button type="button" class="btn btn-sm" id="ub-go">تحديث الآن</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="ub-later" aria-label="لاحقاً">لاحقاً</button>';
    el.hidden = false;
    const go = el.querySelector('#ub-go');
    if (go) go.onclick = () => apply();
    const later = el.querySelector('#ub-later');
    if (later) later.onclick = () => { el.hidden = true; };
  }

  function hide() { if (banner) banner.hidden = true; }

  /* التحديث: إلغاء تسجيل العامل ومسح مخزّنه ثم إعادة تحميل بعنوان جديد —
     الطريقة الوحيدة المضمونة مهما كانت نسخة العامل القديمة */
  async function apply() {
    const el = bannerEl();
    el.innerHTML = '<span class="ub-text">جارٍ التحديث…</span>';
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
      }
      if (window.caches && caches.keys) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
      }
    } catch (e) { /* نكمل إلى إعادة التحميل */ }
    const url = location.pathname + '?t=' + Date.now() + (location.hash || '');
    location.replace(url);
  }

  async function check() {
    try {
      const res = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return null;
      const j = await res.json();
      const next = String(j.version || '');
      if (next && next !== current()) { show(next); return next; }
      if (found && next === current()) hide();
      return null;
    } catch (e) { return null; }
  }

  function start() {
    check();
    if (timer) clearInterval(timer);
    timer = setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    window.addEventListener('online', check);
    window.addEventListener('focus', check);
  }

  return { check, start, apply, current };
})();
