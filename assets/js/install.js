/* install.js — تثبيت التطبيق كتطبيق مستقل على الجهاز (PWA)
   يعتمد على manifest.webmanifest و sw.js الموجودين في نفس المجلد.
   الزر يظهر تلقائياً حين يسمح المتصفح بالتثبيت (beforeinstallprompt)،
   وعلى الآيفون يشرح الخطوات لأن سفاري لا يطلق أي حدث تثبيت. */
window.Install = (function () {
  let deferred = null;        /* حدث beforeinstallprompt المحفوظ ليُستخدم عند الطلب */
  let justInstalled = false;  /* تم التثبيت في هذه الجلسة */
  let workerReady = false;    /* سجّل التطبيق عامل خدمة (شرط التثبيت في كروم) */
  let manifestInfo = null;    /* نتيجة فحص manifest.webmanifest من الخادم */
  const subs = [];

  const mm = (q) => (window.matchMedia ? window.matchMedia(q).matches : false);

  function isStandalone() {
    return mm('(display-mode: standalone)') || mm('(display-mode: fullscreen)') ||
      mm('(display-mode: minimal-ui)') || window.navigator.standalone === true;
  }
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isAndroid() { return /Android/i.test(navigator.userAgent); }
  function isSecure() {
    return location.protocol === 'https:' || location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1' || location.hostname === '[::1]';
  }
  function isFile() { return location.protocol === 'file:'; }

  function state() {
    const installed = isStandalone() || justInstalled;
    return {
      installed,
      canPrompt: !!deferred && !installed,
      ios: isIOS(),
      android: isAndroid(),
      secure: isSecure(),
      file: isFile(),
      worker: workerReady,
      manifest: manifestInfo,
    };
  }

  function notify() {
    const st = state();
    subs.forEach((fn) => { try { fn(st); } catch (e) { /* لا نُسقط الواجهة بسبب مستمع */ } });
  }

  function onChange(fn) { if (typeof fn === 'function') subs.push(fn); }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();       /* نؤجل ظهور الشريط التلقائي ونعرض زرّنا بدلاً منه */
    deferred = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    justInstalled = true;
    notify();
  });
  if (window.matchMedia) {
    const q = window.matchMedia('(display-mode: standalone)');
    if (q.addEventListener) q.addEventListener('change', notify);
  }

  function markWorker() { workerReady = true; notify(); }

  /* فحص المانيفست بنفسنا: بعض الاستضافات المجانية ترد صفحة تحقق HTML بدل الملف،
     أو تخدمه بلا نوع محتوى، فيفشل التثبيت التلقائي بصمت. هنا نُظهر السبب. */
  async function checkManifest(url) {
    const target = url || 'manifest.webmanifest';
    try {
      const res = await fetch(target, { cache: 'no-store' });
      const type = res.headers.get('content-type') || '';
      const text = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
      const looksHtml = /^\s*<(!doctype|html)/i.test(text);
      manifestInfo = { ok: !!parsed && !looksHtml, type: type, html: looksHtml, status: res.status, target: target };
    } catch (e) {
      manifestInfo = { ok: false, type: '', html: false, status: 0, target: target, error: String((e && e.message) || e) };
    }
    notify();
    return manifestInfo;
  }

  async function promptInstall() {
    if (!deferred) return { outcome: 'unavailable' };
    const ev = deferred;
    deferred = null;          /* الحدث يُستخدم مرة واحدة فقط */
    try { ev.prompt(); } catch (e) { return { outcome: 'unavailable' }; }
    let outcome = 'dismissed';
    try {
      const r = await ev.userChoice;
      if (r && r.outcome) outcome = r.outcome;
    } catch (e) { /* المستخدم أغلق دون اختيار */ }
    if (outcome === 'accepted') justInstalled = true;
    notify();
    return { outcome };
  }

  function stepsHtml() {
    const st = state();
    const head = (n, text) => '<li><b>' + n + '</b> ' + text + '</li>';
    if (st.installed) {
      return '<div class="notice ok">' + U.ico('check', 'sm') + '<div><b>التطبيق مثبّت على هذا الجهاز.</b> يفتح في نافذة مستقلة بدون شريط المتصفح، وبياناته هي نفسها المحفوظة في هذا المتصفح.</div></div>';
    }
    if (st.file) {
      return '<div class="notice bad">' + U.ico('alert', 'sm') + '<div><b>أنت تفتح التطبيق من ملف على الجهاز (file://).</b> التثبيت لا يعمل بهذه الطريقة. ارفع المجلد على موقعك عبر HTTPS (أو شغّله على localhost) ثم افتح الرابط من المتصفح.</div></div>';
    }
    if (!st.secure) {
      return '<div class="notice bad">' + U.ico('alert', 'sm') + '<div><b>الرابط ليس HTTPS.</b> المتصفح لا يسمح بتثبيت التطبيقات ولا بعامل الخدمة على http عادي. ارفع المجلد على HTTPS، أو افتحه على localhost للتجربة.</div></div>';
    }
    if (st.canPrompt) {
      return '<div class="notice ok">' + U.ico('check', 'sm') + '<div><b>المتصفح جاهز لتثبيت التطبيق الآن.</b> اضغط الزر أدناه، ثم «تثبيت» في نافذة المتصفح.</div></div>';
    }
    if (st.ios) {
      return '<div class="notice">' + U.ico('info', 'sm') + '<div>على الآيفون والآيباد لا يظهر زر تثبيت تلقائي، والتثبيت يكون من سفاري نفسه:</div></div>' +
        '<ol class="install-steps">' +
        head('1)', 'افتح الرابط في متصفح <b>سفاري</b> (كروم على الآيفون لا يضيف للشاشة الرئيسية).') +
        head('2)', 'اضغط زر المشاركة (المربع الذي يخرج منه سهم لأعلى) في شريط سفاري.') +
        head('3)', 'اختر <b>«إضافة إلى الشاشة الرئيسية»</b>.') +
        head('4)', 'اضغط <b>«إضافة»</b>، ستجد أيقونة التطبيق على الشاشة الرئيسية.') +
        '</ol>' +
        '<p class="small muted" style="margin:10px 0 0">بعد الإضافة يفتح التطبيق بملء الشاشة بدون شريط سفاري، وبياناته هي نفسها المحفوظة في المتصفح.</p>';
    }
    const menuName = st.android ? 'قائمة المتصفح ⋮' : 'قائمة المتصفح ⋮';
    return '<div class="notice">' + U.ico('info', 'sm') + '<div>المتصفح لم يعرض زر التثبيت الآن. تقدر تثبّت التطبيق من قائمته:</div></div>' +
      '<ol class="install-steps">' +
      head('1)', 'من ' + menuName + ' اختر <b>«تثبيت التطبيق»</b> أو <b>«تثبيت هذا الموقع كتطبيق»</b> (في كروم وإيدج).') +
      head('2)', 'أو من أيقونة التثبيت الصغيرة في شريط العنوان إن ظهرت.') +
      head('3)', 'في فايرفوكس لا يوجد تثبيت تطبيق من المتصفح؛ افتح الرابط في كروم أو إيدج للتثبيت.') +
      '</ol>' +
      '<p class="small muted" style="margin:10px 0 0">قد يحتاج المتصفح زيارتين أو لحظة بعد أول فتح قبل أن يظهر خيار التثبيت.</p>';
  }

  function cardHtml() {
    const st = state();
    const badge = st.installed
      ? '<span class="badge green dot">مثبَّت</span>'
      : st.canPrompt ? '<span class="badge gold">جاهز للتثبيت</span>'
        : st.ios ? '<span class="badge blue">آيفون / آيباد</span>'
          : '<span class="badge gray">من قائمة المتصفح</span>';
    const btn = st.installed
      ? ''
      : st.canPrompt
        ? '<button class="btn btn-green mt-1" id="btn-install-now">' + U.ico('download', 'sm') + 'تثبيت التطبيق الآن</button>'
        : '<button class="btn btn-outline mt-1" id="btn-install-help">' + U.ico('info', 'sm') + 'خطوات التثبيت</button>';
    return '<section class="card" id="install-card"><div class="card-head"><h2>تثبيت التطبيق على الجهاز</h2>' +
      '<span class="spacer"></span>' + badge + '</div><div class="card-body">' +
      '<p class="small muted" style="line-height:1.7;margin:0 0 10px">التطبيق يصلح للتثبيت كتطبيق مستقل على الآيفون والآندرويد وسطح المكتب، ويفتح بعدها بدون شريط المتصفح. يحتاج أن يكون مرفوعاً على HTTPS (أو localhost).</p>' +
      stepsHtml() + btn +
      (st.manifest && !st.manifest.ok
        ? '<div class="notice bad mt-2">' + U.ico('alert', 'sm') + '<div><b>الخادم لم يُرجع ملف المانيفست بشكل صحيح.</b> ' +
          (st.manifest.html ? 'الطلب رجع صفحة HTML بدل الملف (غالباً صفحة تحقق من الاستضافة عند أول زيارة). ' : '') +
          (st.manifest.type ? 'نوع المحتوى: <span class="mono">' + U.esc(st.manifest.type) + '</span>. ' : 'بلا نوع محتوى (Content-Type). ') +
          'المطلوب <span class="mono">application/manifest+json</span>؛ ملف <span class="mono">.htaccess</span> الموجود في الحزمة يضبطه على أباتشي. حتى يُصلح، التثبيت التلقائي من المتصفح لن يعمل، وزر التثبيت أعلاه يظل يعرض الخطوات.</div></div>'
        : '') +
      '<div class="kv mt-2"><span>عامل الخدمة (للعمل دون إنترنت)</span><b>' + (st.worker ? 'مسجَّل' : 'غير مسجَّل') + '</b></div>' +
      '<div class="kv"><span>وضع العرض</span><b>' + (st.installed ? 'تطبيق مستقل' : 'داخل المتصفح') + '</b></div>' +
      '</div></section>';
  }

  function mountCard(root) {
    const scope = root || document;
    const now = scope.querySelector('#btn-install-now');
    if (now) now.onclick = async () => {
      const r = await promptInstall();
      if (r.outcome === 'accepted') U.toast('جارٍ تثبيت التطبيق على جهازك', 'ok');
      else if (r.outcome === 'dismissed') U.toast('لم يكتمل التثبيت — جرّب من نفس الزر مرة أخرى', 'warn');
      else U.toast('المتصفح لم يسمح بفتح نافذة التثبيت الآن', 'warn');
    };
    const help = scope.querySelector('#btn-install-help');
    if (help) help.onclick = () => open();
  }

  async function open() {
    const st = state();
    if (st.installed) { U.toast('التطبيق مثبّت بالفعل على هذا الجهاز', 'ok'); return; }
    if (st.canPrompt) {
      const r = await promptInstall();
      if (r.outcome === 'accepted') U.toast('جارٍ تثبيت التطبيق على جهازك', 'ok');
      else if (r.outcome === 'dismissed') U.toast('لم يكتمل التثبيت — جرّب من نفس الزر مرة أخرى', 'warn');
      return;
    }
    U.modal({
      title: 'تثبيت التطبيق على الجهاز',
      body: stepsHtml(),
      footer: '<button class="btn btn-outline" data-close>إغلاق</button>',
      onMount(el, close) { el.querySelector('[data-close]').onclick = close; },
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('load', () => { setTimeout(() => { checkManifest(); }, 900); });
  }

  return { state, onChange, open, promptInstall, markWorker, checkManifest, cardHtml, mountCard, isStandalone };
})();
