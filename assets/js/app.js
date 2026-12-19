/* app.js — shell, router, PIN gate, boot */
window.App = (function () {
  const NAV = [
    { group: 'الرئيسية', items: [{ href: '#/dashboard', icon: 'home', label: 'الرئيسية' }] },
    {
      group: 'العمل اليومي', items: [
        { href: '#/vaults', icon: 'safe', label: 'الخزاين' },
        { href: '#/docs', icon: 'receipt', label: 'العمليات والمستندات' },
        { href: '#/cash', icon: 'bell', label: 'الإغلاق اليومي' },
        { href: '#/customers', icon: 'users', label: 'العملاء' },
        { href: '#/banks', icon: 'db', label: 'المصارف' },
      ],
    },
    {
      group: 'الإدارة', items: [
        { href: '#/rates', icon: 'tag', label: 'الأسعار' },
        { href: '#/reports', icon: 'chart', label: 'التقارير' },
        { href: '#/backup', icon: 'db', label: 'النسخ الاحتياطي' },
        { href: '#/settings', icon: 'gear', label: 'الإعدادات' },
      ],
    },
  ];
  const TITLES = {
    dashboard: 'الرئيسية', vaults: 'الخزاين', vault: 'كشف حساب الخزنة', docs: 'العمليات والمستندات', exchangeNew: 'بيع وشراء العملة',
    docView: 'عرض المستند', printDoc: 'طباعة المستند', txNew: 'عملية جديدة', transferNew: 'تحويل بين الخزاين',
    invoiceNew: 'فاتورة جديدة', rates: 'أسعار الصرف', rateDetail: 'سعر العملة', reports: 'التقارير',
    accTransferNew: 'تحويل بين حسابَي عميلين', swapNew: 'تبديل عملة بين حسابين', swapDoc: 'تبديل عملة',
    customers: 'العملاء', customer: 'ملف العميل', customerStatement: 'كشف حساب عميل', banks: 'المصارف', bank: 'كشف حساب مصرفي', bankReconcile: 'مطابقة كشف المصرف', bankStatement: 'كشف حساب مصرفي مطبوع', backup: 'النسخ الاحتياطي', settings: 'الإعدادات', cash: 'الإغلاق اليومي ومطابقة النقد', bankTransferNew: 'نقل بين المصارف والخزائن',
    audit: 'سجل التدقيق', users: 'المستخدمون',
    officeTransfers: 'الحوالات بين المكاتب', officeTransferNew: 'حوالة بين المكاتب', officeTransferDoc: 'حوالة بين المكاتب', officeStatement: 'كشف مطابقة بين المكتبين',
  };
  const ROUTES = [
    { re: /^$/, view: 'dashboard' },
    { re: /^dashboard$/, view: 'dashboard' },
    { re: /^vaults$/, view: 'vaults' },
    { re: /^vault\/([^/]+)$/, view: 'vault', params: 1 },
    { re: /^tx\/new$/, view: 'txNew' },
    { re: /^transfer\/new$/, view: 'transferNew' },
    { re: /^invoice\/new$/, view: 'invoiceNew' },
    { re: /^exchange\/new$/, view: 'exchangeNew' },
    { re: /^swap\/new$/, view: 'swapNew' },
    { re: /^doc\/swap\/([^/]+)$/, view: 'swapDoc', params: 1 },
    { re: /^print\/swap\/([^/]+)$/, view: 'swapDoc', params: 1 },
    { re: /^accxfer\/new$/, view: 'accTransferNew' },
    { re: /^docs$/, view: 'docs' },
    { re: /^doc\/exchange\/([^/]+)$/, view: 'exchangeDoc', params: 1 },
    { re: /^print\/exchange\/([^/]+)$/, view: 'exchangeDoc', params: 1 },
    { re: /^doc\/([^/]+)\/([^/]+)$/, view: 'docView', params: 2 },
    { re: /^print\/([^/]+)\/([^/]+)$/, view: 'printDoc', params: 2 },
    { re: /^rates$/, view: 'rates' },
    { re: /^rates\/([^/]+)$/, view: 'rateDetail', params: 1 },
    { re: /^reports$/, view: 'reports' },
    { re: /^customers$/, view: 'customers' },
    { re: /^customer\/([^/]+)$/, view: 'customer', params: 1 },
    { re: /^statement\/([^/]+)$/, view: 'customerStatement', params: 1 },
    { re: /^banks$/, view: 'banks' },
    { re: /^bank\/([^/]+)$/, view: 'bank', params: 1 },
    { re: /^bank\/([^/]+)\/reconcile$/, view: 'bankReconcile', params: 1 },
    { re: /^bank\/([^/]+)\/statement$/, view: 'bankStatement', params: 1 },
    { re: /^cash$/, view: 'cash' },
    { re: /^bt\/new$/, view: 'bankTransferNew' },
    { re: /^backup$/, view: 'backup' },
    { re: /^audit$/, view: 'audit' },
    { re: /^users$/, view: 'users' },
    { re: /^offices\/transfers$/, view: 'officeTransfers' },
    { re: /^offices\/transfer\/new$/, view: 'officeTransferNew' },
    { re: /^offices\/transfer\/([^/]+)$/, view: 'officeTransferDoc', params: 1 },
    { re: /^offices\/statement$/, view: 'officeStatement' },
    { re: /^settings$/, view: 'settings' },
  ];

  let unlocked = false;
  let currentRoute = { path: 'dashboard', query: {}, params: [] };
  let lastActivity = Date.now();
  let booted = false;

  /* ---------------- crypto ---------------- */
  const enc = new TextEncoder();
  function hex(buf) { return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join(''); }
  function requireWebCrypto() {
    const c = window.crypto;
    if (!c || !c.subtle || typeof c.getRandomValues !== 'function') {
      throw new Error('يلزم فتح النظام عبر HTTPS أو localhost لتفعيل التشفير الآمن على هذا المتصفح.');
    }
    return c;
  }
  async function hashPin(pin, saltHex) {
    const c = requireWebCrypto();
    const key = await c.subtle.importKey('raw', enc.encode(saltHex + ':' + pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await c.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(saltHex), iterations: 60000, hash: 'SHA-256' }, key, 256);
    return hex(bits);
  }
  const newSalt = () => {
    const c = requireWebCrypto();
    return hex(c.getRandomValues(new Uint8Array(16)));
  };

  /* ---------------- shell ---------------- */
  function navHtml() {
    const s = Store.settings();
    return '<button class="icon-btn drawer-close" id="btn-drawer-close" type="button" aria-label="إغلاق القائمة" title="إغلاق القائمة">' + U.ico('x', 'sm') + '</button>' +
      '<div class="brand"><div class="brand-mark">' + U.esc((s.office_name || 'ن').trim().charAt(0)) + '</div>' +
      '<div class="brand-text"><div class="brand-name">' + U.esc(s.office_name || 'نظام الصرافة') + '</div>' +
      '<div class="brand-sub">نظام إدارة الصرافة والتحويلات</div></div></div>' +
      '<nav class="nav">' + NAV.map((g) =>
        '<div class="nav-group">' + g.group + '</div>' + g.items.map((it) =>
          '<a class="nav-item" href="' + U.esc(it.href) + '" data-nav="' + U.esc(it.href) + '">' + U.ico(it.icon) + '<span>' + it.label + '</span>' +
          (it.href === '#/docs' ? '<span class="nav-badge" id="nav-docs-count">' + (Store.d.tx.length + Store.d.invoices.length) + '</span>' : '') +
          '</a>').join('')).join('') +
      '</nav>' +
      '<div class="sidebar-foot">' +
        '<button class="sync-mini" id="sync-mini"><span class="dot"></span><span><strong id="sync-mini-title">التخزين المحلي</strong><span id="sync-mini-sub">المزامنة غير مفعّلة</span></span></button>' +
      '</div>';
  }

  function topbarHtml() {
    return '<button class="icon-btn hamburger" id="btn-menu" aria-label="القائمة" aria-controls="sidebar" aria-expanded="false">' + U.ico('menu') + '</button>' +
      '<div class="topbar-title"><span id="tb-title">الرئيسية</span></div>' +
      '<div class="topbar-spacer"></div>' +
      '<button class="btn btn-outline btn-sm" id="office-chip" title="تبديل المكتب" style="gap:6px;max-width:230px">' +
        U.ico('db', 'sm') + '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + U.esc((Store.office() || {}).name || 'المكتب') + '</span>' + U.ico('chev', 'sm') +
      '</button>' +
      '<button class="btn btn-outline btn-sm" id="user-chip" title="المستخدم الحالي" style="gap:6px;max-width:180px">' +
        U.ico('users', 'sm') + '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + U.esc((Store.currentUser() || {}).name || 'مستخدم') + '</span>' +
        '<span class="small muted">' + U.esc(Store.ROLE_AR[(Store.currentUser() || {}).role] || '') + '</span></button>' +
      '<div class="topbar-date">' + U.ico('cal', 'sm') + '<span>' + U.fmtDate(U.todayISO(), { weekday: true }) + '</span></div>' +
      '<button class="icon-btn" id="btn-install" title="تثبيت التطبيق" aria-label="تثبيت التطبيق على الجهاز" hidden>' + U.ico('download') + '</button>' +
      '<button class="badge gray" id="sync-chip" style="height:34px;padding:0 11px;cursor:pointer;font-weight:600">' +
        '<span class="dot" style="background:#b9c2c9"></span><span id="sync-chip-text">محلي فقط</span></button>' +
      '<button class="icon-btn" id="btn-lock" title="قفل النظام" aria-label="قفل">' + U.ico('lock') + '</button>';
  }

  function tabbarHtml() {
    const tabs = [
      { href: '#/dashboard', icon: 'home', label: 'الرئيسية' },
      { href: '#/vaults', icon: 'safe', label: 'الخزاين' },
      { href: '#/docs', icon: 'receipt', label: 'العمليات' },
      { href: '#/rates', icon: 'tag', label: 'الأسعار' },
    ];
    return tabs.map((t) => '<button class="tab" data-go="' + U.esc(t.href) + '">' + U.ico(t.icon, 'sm') + '<span>' + t.label + '</span></button>').join('') +
      '<button class="tab" id="tab-more">' + U.ico('menu', 'sm') + '<span>المزيد</span></button>';
  }

  function paintShell() {
    document.getElementById('sidebar').innerHTML = navHtml();
    document.getElementById('topbar').innerHTML = topbarHtml();
    document.getElementById('tabbar').innerHTML = tabbarHtml();
    document.getElementById('shell').hidden = false;
    document.getElementById('btn-lock').addEventListener('click', lock);
    const uchip = document.getElementById('user-chip');
    if (uchip) uchip.addEventListener('click', userMenu);
    if (!window.__numGuard) {
      window.__numGuard = true;
      document.addEventListener('input', (e) => {
        const el = e.target;
        if (el && el.matches && el.matches('input[inputmode="decimal"], input[inputmode="numeric"]')) U.sanitizeNumeric(el);
      }, true);
      document.addEventListener('paste', () => {
        setTimeout(() => {
          const el = document.activeElement;
          if (el && el.matches && el.matches('input[inputmode="decimal"], input[inputmode="numeric"]')) {
            U.sanitizeNumeric(el);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }, 0);
      }, true);
    }
    const chip = document.getElementById('office-chip');
    if (chip) chip.addEventListener('click', () => { if (window.officeSwitcher) window.officeSwitcher(); });
    const shellEl = document.getElementById('shell');
    const setDrawer = (open) => {
      shellEl.classList.toggle('drawer-open', !!open);
      const mb = document.getElementById('btn-menu');
      if (mb) mb.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    document.getElementById('btn-menu').addEventListener('click', () => setDrawer(!shellEl.classList.contains('drawer-open')));
    document.getElementById('tab-more').addEventListener('click', () => setDrawer(true));
    const drawerClose = document.getElementById('btn-drawer-close');
    if (drawerClose) drawerClose.addEventListener('click', () => setDrawer(false));
    if (!window.__drawerGuard) {
      window.__drawerGuard = true;
      /* أي نقرة خارج القائمة تغلقها — والقائمة نفسها لا تُغلق بنقرة داخلها */
      document.addEventListener('click', (e) => {
        const sh = document.getElementById('shell');
        if (!sh || !sh.classList.contains('drawer-open')) return;
        const t = e.target;
        if (t && t.closest && (t.closest('#sidebar') || t.closest('#btn-menu') || t.closest('#tab-more'))) return;
        setDrawer(false);
      });
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const sh = document.getElementById('shell');
        if (!sh || !sh.classList.contains('drawer-open')) return;
        if (document.querySelector('.modal-back')) return; /* الحوار المفتوح يتولى Escape */
        setDrawer(false);
      });
    }
    const installBtn = document.getElementById('btn-install');
    if (installBtn) {
      installBtn.addEventListener('click', () => { if (window.Install) window.Install.open(); });
    }
    syncInstallUi();
    document.getElementById('sync-chip').addEventListener('click', showSyncInfo);
    document.getElementById('sync-mini').addEventListener('click', showSyncInfo);
    updateSyncUi();
  }

  /* زر التثبيت يظهر فقط حين يكون التثبيت ممكناً فعلاً (حدث المتصفح) أو على آيفون */
  function syncInstallUi() {
    const b = document.getElementById('btn-install');
    if (!b || !window.Install) return;
    const st = window.Install.state();
    const show = !st.installed && (st.canPrompt || st.ios);
    b.hidden = !show;
  }
  if (window.Install) {
    window.Install.onChange(() => {
      syncInstallUi();
      if (currentRoute && currentRoute.view === 'settings') { try { render(); } catch (e) { /* الشاشة ليست جاهزة */ } }
    });
  }

  function updateSyncUi() {
    const online = navigator.onLine;
    const pending = Sync.pending;
    const chipText = document.getElementById('sync-chip-text');
    if (chipText) chipText.textContent = online ? 'محلي · ' + pending + ' بانتظار المزامنة' : 'بدون إنترنت · محلي';
    const dot = document.querySelector('#sync-chip .dot');
    if (dot) dot.style.background = online ? '#c9a227' : '#b9c2c9';
    const mini = document.getElementById('sync-mini');
    if (mini) {
      mini.classList.toggle('online', online);
      mini.classList.toggle('offline', !online);
      const sub = document.getElementById('sync-mini-sub');
      if (sub) sub.textContent = (online ? 'متصل بالإنترنت' : 'بدون إنترنت') + ' · المزامنة غير مفعّلة';
    }
    const c = document.getElementById('nav-docs-count');
    if (c) c.textContent = Store.d.tx.length + Store.d.invoices.length;
  }

  function showSyncInfo() {
    const pending = Sync.pending;
    U.modal({
      title: 'حالة المزامنة والتخزين',
      body: '<div class="kv"><span>التخزين</span><b>محلي بالكامل (IndexedDB على هذا الجهاز)</b></div>' +
        '<div class="kv"><span>الاتصال بالإنترنت</span><b>' + (navigator.onLine ? 'متصل' : 'غير متصل') + '</b></div>' +
        '<div class="kv"><span>خادم المزامنة</span><b><span class="badge gray">غير مربوط — نسخة تجريبية</span></b></div>' +
        '<div class="kv"><span>تغييرات بانتظار المزامنة</span><b class="mono">' + pending + '</b></div>' +
        '<div class="notice mt-2">' + U.ico('info', 'sm') +
        '<div>كل عملية تُسجَّل الآن في قائمة انتظار المزامنة داخل الجهاز، لكن <b>لا يوجد خادم مربوط في هذه النسخة</b>، فلا يتم إرسال أي شيء إلى أي مكان. طبقة المزامنة جاهزة في الملف <span class="mono">assets/js/sync.js</span> لتوصيلها بخادم لاحقاً دون تغيير بقية النظام.</div></div>' +
        '<div class="notice warn mt-1">' + U.ico('alert', 'sm') + '<div>حتى يتم ربط الخادم، النسخ الاحتياطي اليدوي هو وسيلة نقل البيانات بين الأجهزة.</div></div>',
      footer: '<a class="btn btn-outline" href="#/backup" data-close>النسخ الاحتياطي</a><div class="spacer"></div><button class="btn" data-close>حسناً</button>',
      onMount(el, close) { el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close)); },
    });
  }

  /* ---------------- routing ---------------- */
  function parseHash() {
    let h = location.hash.replace(/^#/, '');
    if (!h || h === '/') h = '/dashboard';
    const [pathPart, queryPart] = h.split('?');
    const path = pathPart.replace(/^\//, '');
    const query = {};
    (queryPart || '').split('&').filter(Boolean).forEach((kv) => {
      const [k, v] = kv.split('=');
      const safeDecode = (value) => { try { return decodeURIComponent(value); } catch (_) { return value; } };
      query[safeDecode(k)] = safeDecode(v || '');
    });
    return { path, query };
  }

  function match(path) {
    for (const r of ROUTES) {
      const m = r.re.exec(path);
      if (m) return { view: r.view, params: m.slice(1) };
    }
    return { view: 'notFound', params: [] };
  }

  /* شبكة أمان: أي شاشة تفشل تُظهر رسالة عربية واضحة وزر رجوع، لا صفحة بيضاء */
  /* رمز مرجعي قصير للخطأ — التفاصيل التقنية لا تُعرض للمستخدم */
  function failureCode(info) {
    const letters = String((info && info.view) || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 12);
    return 'E-' + (letters || 'APP');
  }

  function renderFailure(err, info) {
    const code = failureCode(info);
    const route = (info && info.route) || (location.hash || '#/');
    console.error('[renderFailure ' + code + ']', err, info || {});
    const viewEl = document.getElementById('view');
    const html = '<div class="view-inner"><div class="err-state" style="max-width:760px;margin:40px auto">' +
      '<div class="err-ic">' + U.ico('alert') + '</div>' +
      '<h3>تعذّر عرض هذه الشاشة</h3>' +
      '<p>حدث خطأ أثناء تجهيز الصفحة، ولم يُفقد أي شيء من بياناتك — كل البيانات محفوظة على هذا الجهاز كما هي.</p>' +
      '<div class="notice bad" style="text-align:start;margin:14px 0"><div>' +
        'لم نتمكن من إكمال العملية. جرّب إعادة المحاولة، وإذا تكرر الخطأ فأبلغ الدعم مع رمز المرجع أدناه.' +
        '<br><span class="small">رمز المرجع: <b class="mono">' + U.esc(code) + '</b></span>' +
        '<br><span class="small">الصفحة: ' + U.esc(route) + '</span></div></div>' +
      '<div class="flex" style="justify-content:center;gap:9px;flex-wrap:wrap">' +
        '<a class="btn btn-green" href="#/dashboard">رجوع للرئيسية</a>' +
        '<button class="btn btn-outline" id="err-retry">إعادة المحاولة</button>' +
        '<a class="btn btn-outline" href="#/backup">النسخ الاحتياطي</a>' +
      '</div></div></div>';
    try {
      viewEl.innerHTML = html;
      const r = document.getElementById('err-retry');
      if (r) r.onclick = () => { location.reload(); };
    } catch (e) {
      viewEl.textContent = 'تعذّر عرض الشاشة. رمز المرجع: ' + code;
    }
    const tb = document.getElementById('tb-title');
    if (tb) tb.textContent = 'تعذّر عرض الشاشة';
  }

  function render() {
    syncInstallUi();
    const { path, query } = parseHash();
    const m = match(path);
    const viewFn = Views[m.view];
    const ctx = { path, query, params: m.params };
    currentRoute = { path, query, params: m.params, view: m.view };
    const viewEl = document.getElementById('view');
    if (!viewFn) {
      viewEl.innerHTML = V.empty('alert', 'الصفحة غير موجودة', 'الرابط غير معروف أو لم يعد متاحاً: ' + path, '<a class="btn btn-outline" href="#/dashboard">العودة للرئيسية</a>');
      const tb = document.getElementById('tb-title');
      if (tb) tb.textContent = 'الصفحة غير موجودة';
      document.title = 'الصفحة غير موجودة · ' + (Store.settings().office_name || 'نظام الصرف');
      return;
    }
    let html = '';
    try {
      html = viewFn(ctx) || '';
    } catch (err) {
      console.error(err);
      renderFailure(err, { where: 'بناء الشاشة', route: '#' + path, view: m.view });
      return;
    }
    try {
      viewEl.innerHTML = html;
    } catch (err) {
      console.error(err);
      renderFailure(err, { where: 'عرض الشاشة', route: '#' + path, view: m.view });
      return;
    }
    if (viewFn.mount) {
      try { viewFn.mount(ctx); }
      catch (err) {
        console.error(err);
        renderFailure(err, { where: 'تشغيل الشاشة', route: '#' + path, view: m.view });
        return;
      }
    }
    if (m.view === 'reports' && (query.tab || '') === 'profit' && Views.cash && Views.cash.afterProfit) {
      try { Views.cash.afterProfit(); } catch (err) { console.error(err); }
    }
    // title + nav highlight
    const tb = document.getElementById('tb-title');
    if (tb) tb.textContent = TITLES[m.view] || 'الرئيسية';
    const root = '#/' + path.split('/')[0];
    document.querySelectorAll('[data-nav]').forEach((a) => {
      const href = a.getAttribute('data-nav');
      a.classList.toggle('active', href === root || (href === '#/dashboard' && (root === '#/dashboard' || root === '#/')));
    });
    document.querySelectorAll('#tabbar .tab').forEach((t) => {
      t.classList.toggle('active', t.getAttribute('data-go') === root);
    });
    document.getElementById('shell').classList.remove('drawer-open');
    document.title = (TITLES[m.view] || 'الرئيسية') + ' · ' + (Store.settings().office_name || 'نظام الصرف');
    applyPageStyle();
    window.scrollTo(0, 0);
    updateSyncUi();
  }

  function applyPageStyle() {
    let st = document.getElementById('page-style');
    if (!st) { st = document.createElement('style'); st.id = 'page-style'; document.head.appendChild(st); }
    const ps = Store.settings().print_size;
    const size = ps === 'a5' ? 'A5' : ps === '80' ? '80mm auto' : 'A4';
    /* هوامش الصفحة تأتي من @page لا من حشو الورقة، فتتكرر على كل صفحة من الكشف الطويل */
    const margin = ps === 'a5' ? '8mm 9mm' : ps === '80' ? '3mm' : '12mm 13mm';
    st.textContent = '@page{size:' + size + ';margin:' + margin + '}';
  }

  function go(hash, opts) {
    const o = opts || {};
    const target = hash.startsWith('#') ? hash : '#' + hash;
    if (location.hash === target) { render(); return; }
    if (o.replace) {
      history.replaceState(null, '', target);
      render();
    } else {
      location.hash = target;
    }
  }

  /* ---------------- auth ---------------- */
  function showBoot(show) {
    const b = document.getElementById('boot');
    if (b) b.hidden = !show;
  }

  function authEl() { return document.getElementById('auth'); }

  function setupScreen() {
    const el = authEl();
    el.hidden = false;
    const ccyOpts = Seed.CURRENCIES.map((c) => '<option value="' + U.esc(c.code) + '"' + (c.is_local ? ' selected' : '') + '>' + U.esc(c.name_ar) + ' (' + c.code + ')</option>').join('');
    el.style.alignItems = 'start';
    el.style.paddingTop = '18px';
    el.innerHTML = '<div class="auth-card auth-wide auth-setup">' +
      '<div class="auth-logo">ن</div>' +
      '<h1 style="text-align:center">إعداد النظام لأول مرة</h1>' +
      '<p style="text-align:center">أربع خطوات قصيرة: المكتب، العملة الأساسية، الخزنة الأولى، ثم حساب المالك. بقية الخزاين والعملاء والمصارف تضيفها بعد الدخول.</p>' +
      '<form id="setup-form" style="margin-top:18px">' +
        '<h3 class="sheet-sec" style="margin-top:2px">١) المكتب</h3>' +
        '<div class="form-grid">' +
          '<div class="field full"><label for="s-name">اسم المكتب / الشركة <span class="req">*</span></label>' +
            '<input class="input" id="s-name" placeholder="مثال: مكتب معاذ للصرف وتحويل العملات" required></div>' +
          '<div class="field"><label for="s-phone">رقم الهاتف</label><input class="input mono" id="s-phone" placeholder="091 000 0000"></div>' +
          '<div class="field"><label for="s-license">السجل التجاري (اختياري)</label><input class="input mono" id="s-license" placeholder=""></div>' +
          '<div class="field full"><label for="s-addr">العنوان</label><input class="input" id="s-addr" placeholder="المدينة، الشارع"></div>' +
        '</div>' +
        '<h3 class="sheet-sec">٢) العملة الأساسية</h3>' +
        '<div class="form-grid">' +
          '<div class="field full"><label for="s-ccy">العملة التي تتعامل بها أكثر <span class="req">*</span></label>' +
            '<select class="select" id="s-ccy">' + ccyOpts + '</select>' +
            '<span class="hint">التقارير والأرباح والإغلاق تُحسب عليها. الست عشرة عملة وأسعار بدايتها محمّلة مسبقاً، وتقدر تحدّث الأسعار من صفحة «الأسعار» بعد الدخول. تُثبَّت مع أول مستند.</span></div>' +
        '</div>' +
        '<h3 class="sheet-sec">٣) الخزنة الأولى</h3>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="s-vault">اسم الخزنة</label><input class="input" id="s-vault" placeholder="الخزنة الرئيسية"></div>' +
          '<div class="field"><label for="s-vault-open">الرصيد الافتتاحي (اختياري)</label><input class="input mono" id="s-vault-open" inputmode="decimal" placeholder="0.00">' +
            '<span class="hint">ما في الصندوق الآن. تتركه صفراً وتضيف الخزاين والحركات لاحقاً.</span></div>' +
        '</div>' +
        '<h3 class="sheet-sec">٤) حساب المالك والرمز السري</h3>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="s-manager">اسم المالك</label><input class="input" id="s-manager" placeholder="اسم صاحب المكتب"></div>' +
          '<div class="field"><label for="s-user">اسم المستخدم للدخول</label><input class="input mono" id="s-user" dir="ltr" value="owner" placeholder="owner"></div>' +
          '<div class="field"><label for="s-pass">كلمة مرور الدخول</label><input class="input" id="s-pass" type="password" placeholder="اتركها فارغة لاستخدام الرمز السري نفسه"><span class="hint">الدخول باسم المستخدم وكلمة المرور، والرمز السري للفتح السريع بعد ذلك.</span></div>' +
          '<div class="field"><label for="s-pin">الرمز السري (4 إلى 6 أرقام) <span class="req">*</span></label>' +
            '<input class="input mono" id="s-pin" type="password" inputmode="numeric" maxlength="6" placeholder="••••"></div>' +
          '<div class="field"><label for="s-pin2">تأكيد الرمز السري <span class="req">*</span></label>' +
            '<input class="input mono" id="s-pin2" type="password" inputmode="numeric" maxlength="6" placeholder="••••"></div>' +
        '</div>' +
        '<div class="auth-err" id="s-err" role="alert"></div>' +
        '<button class="btn btn-green btn-lg btn-block" type="submit">بدء الاستخدام</button>' +
      '</form>' +
      '<div class="auth-lock-note">' + U.ico('lock', 'sm') + ' الرمز السري يُخزَّن مشفّراً على هذا الجهاز فقط، ويُطلب عند كل فتح للنظام. لا يوجد استرداد عبر الإنترنت، لذلك احتفظ به في مكان آمن.</div>' +
    '</div>';
    document.getElementById('setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = document.getElementById('s-err');
      const name = document.getElementById('s-name').value.trim();
      const pin = U.toLatinDigits(document.getElementById('s-pin').value.trim());
      const pin2 = U.toLatinDigits(document.getElementById('s-pin2').value.trim());
      const localCode = document.getElementById('s-ccy').value;
      if (!name) { err.textContent = 'اسم المكتب مطلوب'; return; }
      if (!/^\d{4,6}$/.test(pin)) { err.textContent = 'الرمز السري يجب أن يكون من 4 إلى 6 أرقام'; return; }
      if (pin !== pin2) { err.textContent = 'الرمز السري وتأكيده غير متطابقين'; return; }
      const btn = e.target.querySelector('button[type=submit]');
      const val = (id) => { const n = document.getElementById(id); return n ? n.value.trim() : ''; };
      const officePhone = val('s-phone');
      const officeLicense = val('s-license');
      const officeAddr = val('s-addr');
      const vaultName = val('s-vault');
      const vaultOpen = val('s-vault-open');
      const ownerName = val('s-manager');
      const ownerUser = val('s-user') || 'owner';
      const ownerPass = val('s-pass');
      const salt = newSalt();
      const h = await hashPin(pin, salt);
      btn.disabled = true;
      el.innerHTML = '<div class="auth-card"><div class="auth-logo">ن</div><h1>جارٍ تجهيز النظام…</h1><p>لحظات</p></div>';
      await Store.saveSettings({
        office_name: name, office_phone: officePhone, office_license: officeLicense, office_address: officeAddr,
        pin_salt: salt, pin_hash: h, setup_done: true, local_currency: localCode,
      });
      const existingUsers = Store.usersList();
      const owner = await Store.upsertUser(Object.assign({
        name: ownerName || name, username: ownerUser, role: 'owner',
        password: ownerPass || pin, pin: pin,
      }, existingUsers.length ? { id: existingUsers[0].id } : {}));
      Store.setCurrentUser(owner.id);
      await Seed.bootstrap(localCode);
      await Store.upsertVault({
        name: vaultName || ('الخزنة الرئيسية - ' + Store.nameOf(localCode)),
        currency: localCode,
        opening_minor: U.parseAmount(vaultOpen, Store.decimalsOf(localCode)) || 0,
        opening_date: U.todayISO(),
      });
      await Store.reload();
      unlocked = true;
      sessionStorage.setItem('nakhil.session', String(Date.now()));
      el.hidden = true;
      enterApp();
    });
  }

  function lockScreen() {
    const el = authEl();
    el.style.alignItems = '';
    el.style.paddingTop = '';
    const s = Store.settings();
    el.hidden = false;
    el.innerHTML = '<div class="auth-card">' +
      '<div class="auth-logo">' + U.esc((s.office_name || 'ن').trim().charAt(0)) + '</div>' +
      '<h1>' + U.esc(s.office_name || 'نظام الصرف') + '</h1>' +
      '<p>أدخل الرمز السري للمتابعة</p>' +
      '<div class="pin-dots" id="pin-dots"><span class="pin-dot"></span><span class="pin-dot"></span><span class="pin-dot"></span><span class="pin-dot"></span></div>' +
      '<input class="pin-input" id="pin-input" type="password" inputmode="numeric" maxlength="6" autocomplete="off" aria-label="الرمز السري">' +
      '<div class="auth-err" id="pin-err" role="alert"></div>' +
      '<div class="keypad" id="keypad">' +
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => '<button class="key" data-k="' + U.esc(n) + '">' + n + '</button>').join('') +
        '<button class="key ghost" data-k="clear">مسح</button><button class="key" data-k="0">0</button><button class="key ghost" data-k="back">⌫</button>' +
      '</div>' +
      '<div class="auth-foot">البيانات محفوظة محلياً على هذا الجهاز · ' + U.esc(navigator.onLine ? 'متصل بالإنترنت' : 'بدون إنترنت') + '</div>' +
    '</div>';
    const input = document.getElementById('pin-input');
    const err = document.getElementById('pin-err');
    let attempts = 0, lockedUntil = 0;
    const dots = document.querySelectorAll('#pin-dots .pin-dot');
    function paint() {
      const n = input.value.length;
      dots.forEach((d, i) => d.classList.toggle('on', i < Math.min(n, 4)));
      if (n > 4) dots.forEach((d) => d.classList.add('on'));
    }
    async function submit() {
      if (Date.now() < lockedUntil) { err.textContent = 'محاولات كثيرة — انتظر قليلاً'; return; }
      const pin = U.toLatinDigits(input.value.trim());
      if (!pin) return;
      const h = await hashPin(pin, s.pin_salt);
      if (h === s.pin_hash) {
        unlocked = true;
        sessionStorage.setItem('nakhil.session', String(Date.now()));
        el.hidden = true;
        enterApp();
      } else {
        attempts++;
        input.value = ''; paint();
        err.textContent = attempts >= 5 ? 'توقف مؤقت 30 ثانية' : 'الرمز غير صحيح (' + attempts + ')';
        if (attempts >= 5) { lockedUntil = Date.now() + 30000; attempts = 0; }
        el.querySelector('.auth-card').animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(7px)' }, { transform: 'translateX(0)' }], { duration: 220 });
      }
    }
    input.addEventListener('input', paint);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    document.getElementById('keypad').addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      const k = b.dataset.k;
      if (k === 'clear') input.value = '';
      else if (k === 'back') input.value = input.value.slice(0, -1);
      else if (input.value.length < 6) input.value += k;
      paint();
      if (input.value.length >= 4) setTimeout(submit, 120);
    });
    setTimeout(() => input.focus(), 150);
  }

  function userMenu() {
    const u = Store.currentUser();
    U.modal({
      title: 'المستخدم الحالي',
      body: '<div class="kv"><span>الاسم</span><b>' + U.esc(u ? u.name : '—') + '</b></div>' +
        '<div class="kv"><span>اسم الدخول</span><b class="mono">' + U.esc(u ? u.username : '—') + '</b></div>' +
        '<div class="kv"><span>الدور</span><b>' + U.esc(Store.ROLE_AR[u ? u.role : ''] || '—') + '</b></div>' +
        '<div class="kv"><span>المكاتب المسموحة</span><b>' + U.esc(((u && u.office_ids) || []).map((id) => (Store.office(id) || {}).name || '').filter(Boolean).join(' · ') || 'كل المكاتب') + '</b></div>' +
        '<p class="small muted" style="margin-top:10px">كل حركة تُسجَّل باسمك في سجل التدقيق. القفل السريع يطلب رمزك الخاص.</p>',
      footer: '<button class="btn btn-outline" data-close>إغلاق</button><div class="spacer"></div>' +
        (Store.can('users.manage') ? '<a class="btn btn-outline" href="#/users" data-close>إدارة المستخدمين</a>' : '') +
        '<a class="btn btn-outline" href="#/audit" data-close>سجل التدقيق</a>' +
        '<button class="btn btn-danger-ghost" id="u-logout">تسجيل الخروج</button>',
      onMount(el, close) {
        el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
        el.querySelector('#u-logout').onclick = () => { close(); logout(); };
      },
    });
  }

  function logout() {
    Store.setCurrentUser(null);
    sessionStorage.removeItem('nakhil.session');
    unlocked = false;
    document.getElementById('shell').hidden = true;
    loginScreen();
  }

  function loginScreen(message) {
    const el = authEl();
    el.hidden = false;
    const users = Store.usersList();
    el.innerHTML = '<div class="auth-card">' +
      '<div class="auth-logo">' + U.esc((Store.settings().office_name || 'ن').trim().charAt(0)) + '</div>' +
      '<h1 style="text-align:center">' + U.esc(Store.settings().office_name || 'نظام الصرف') + '</h1>' +
      '<p style="text-align:center">سجّل الدخول باسم المستخدم وكلمة المرور</p>' +
      '<form id="login-form" style="margin-top:16px">' +
        '<div class="field full"><label for="lg-user">اسم المستخدم</label><input class="input mono" id="lg-user" dir="ltr" autocomplete="username" value="' + U.esc(users.length === 1 ? users[0].username : '') + '"></div>' +
        '<div class="field full" style="margin-top:10px"><label for="lg-pass">كلمة المرور</label><input class="input" id="lg-pass" type="password" autocomplete="current-password"></div>' +
        '<div class="auth-err" id="lg-err" role="alert">' + U.esc(message || '') + '</div>' +
        '<button class="btn btn-green btn-lg btn-block" type="submit">دخول</button>' +
      '</form>' +
      '<div class="auth-lock-note">' + U.ico('lock', 'sm') + ' البيانات محفوظة على هذا الجهاز فقط. بعد الدخول يمكنك القفل السريع برمزك الشخصي.</div>' +
    '</div>';
    const form = document.getElementById('login-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = document.getElementById('lg-err');
      err.textContent = '';
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const u = await Store.verifyLogin(document.getElementById('lg-user').value, document.getElementById('lg-pass').value);
        Store.setCurrentUser(u.id);
        await Store.recoverPendingDocumentEdits();
        unlocked = true;
        sessionStorage.setItem('nakhil.session', String(Date.now()));
        el.hidden = true;
        enterApp();
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    setTimeout(() => { const p = document.getElementById('lg-pass'); if (p) p.focus(); }, 150);
  }

  function lock() {
    unlocked = false;
    sessionStorage.removeItem('nakhil.session');
    document.getElementById('shell').hidden = true;
    lockScreen();
  }

  function enterApp() {
    authEl().hidden = true;
    if (!booted) { paintShell(); booted = true; }
    else { document.getElementById('shell').hidden = false; }
    render();
  }

  /* ---------------- events ---------------- */
  /* G4: رابط الهوية يتصرّف وحده — يمنع التنقّل المزدوج حين يُنقر رابط أو زر داخل صف */
  document.addEventListener('click', (e) => {
    const own = e.target.closest('a.row-link-a');
    if (own) e.stopPropagation();
  }, true);

  document.addEventListener('click', (e) => {
    const goEl = e.target.closest('[data-go]');
    if (goEl) {
      const href = goEl.getAttribute('data-go');
      if (href) { e.preventDefault(); go(href); return; }
    }
    const link = e.target.closest('a[href^="#/"]');
    if (link && !link.hasAttribute('data-go')) {
      // let the hash change do the work, but close the drawer
      document.getElementById('shell').classList.remove('drawer-open');
    }
  });
  window.addEventListener('hashchange', render);
  window.addEventListener('error', (ev) => {
    const el = document.getElementById('view');
    if (!el) return;
    if (el.children.length) {                        // الشاشة سليمة: لا نغطّي عليها، لكن لا نصمت
      U.toast('تعذّر إكمال العملية', 'bad');
      return;
    }
    renderFailure(ev.error || new Error(ev.message || 'خطأ'), { where: 'خطأ عام في الصفحة', route: location.hash || '#/', view: (currentRoute && currentRoute.view) || '' });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const el = document.getElementById('view');
    if (!el) return;
    if (el.children.length) {                        // نفس السلوك: تنبيه بدون محو الشاشة
      U.toast('تعذّر إكمال العملية', 'bad');
      return;
    }
    const reason = ev.reason && (ev.reason.message || ev.reason);
    renderFailure(new Error(reason || 'وعد مرفوض'), { where: 'عملية غير متزامنة', route: location.hash || '#/', view: (currentRoute && currentRoute.view) || '' });
  });
  ['click', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true }));
  setInterval(() => {
    const s = Store.settings();
    const limit = Number(s.auto_lock_min || 10) * 60000;
    if (unlocked && limit > 0 && Date.now() - lastActivity > limit) lock();
  }, 30000);

  /* ---------------- boot ---------------- */
  function registerWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return; // file:// cannot register a worker
    /* نسخة الكاش تتغيّر مع كل بناء؛ وعندما يتولّى عامل جديد نعيد تحميل الصفحة مرة واحدة
       حتى لا يظل الزائر يرى ملفات النسخة القديمة بعد رفع نسخة جديدة */
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
    const tryRegister = (attempt) => navigator.serviceWorker.register('./sw.js').then((reg) => {
      console.log('sw registered', reg.scope, 'cache ' + (window.__SW_CACHE__ || ''));
      if (window.Install) window.Install.markWorker();
      /* فحص تحديث فوري عند كل فتح، بدل انتظار دورة المتصفح */
      if (reg.update) reg.update().catch(() => {});
    }).catch((e) => {
      console.warn('sw registration failed', e);
      /* بعض الاستضافات ترد صفحة تحقق عند أول زيارة؛ نحاول مرة ثانية بعد لحظات */
      if (attempt < 2) setTimeout(() => tryRegister(attempt + 1), 4000);
    });
    tryRegister(1);
  }

  async function boot() {
    // Central PostgreSQL mode is the default. The legacy IndexedDB app is
    // available only as an explicitly selected local demo, never as fallback.
    if (new URLSearchParams(location.search).get('mode') !== 'local-demo') {
      if (window.CloudApp) return CloudApp.boot();
      const el = authEl();
      el.hidden = false;
      el.innerHTML = '<div class="auth-card"><h1>تعذّر تحميل الواجهة المركزية</h1><p style="color:var(--red);font-size:12.5px;margin-top:10px">تأكد من اتصالك بالسيرفر ثم أعد المحاولة. لم يتم فتح قاعدة البيانات المحلية.</p></div>';
      return;
    }
    showBoot(true);
    registerWorker();
    if (window.Update) Update.start();
    try {
      await Store.init();
      await Sync.init();
      const s = Store.settings();
      showBoot(false);
      if (!s.setup_done) { setupScreen(); return; }
      const ses = Number(sessionStorage.getItem('nakhil.session') || 0);
      const limit = Number(s.auto_lock_min || 10) * 60000;
      if (ses && Date.now() - ses < limit && Store.currentUser()) {
        try {
          await Store.recoverPendingDocumentEdits();
          unlocked = true;
          enterApp();
        } catch (recoveryError) {
          unlocked = false;
          loginScreen(recoveryError.message);
        }
      } else {
        sessionStorage.removeItem('nakhil.session');
        Store.setCurrentUser(null);
        loginScreen();
      }
      Store.maybeDailySnapshot().catch((e) => console.warn('snapshot', e));
      applyPageStyle();
    } catch (err) {
      console.error(err);
      showBoot(false);
      const el = authEl();
      el.hidden = false;
      el.innerHTML = '<div class="auth-card"><h1>تعذّر فتح قاعدة البيانات المحلية</h1><p style="color:var(--red);font-size:12.5px;margin-top:10px">' + U.esc(err.message) + '</p>' +
        '<p style="margin-top:10px">جرّب فتح الملف في Chrome أو Edge، أو تأكد من أن التصفح الخاص (Incognito) غير مفعّل.</p></div>';
    }
  }

  async function verifyPin(pin) {
    const u = Store.currentUser();
    if (u && u.pin_hash) return Store.verifyUserPin(u.id, pin);
    const s = Store.settings();
    if (!s.pin_hash) return true;
    const h = await hashPin(U.toLatinDigits(String(pin)), s.pin_salt);
    return h === s.pin_hash;
  }
  async function setPin(pin) {
    const salt = newSalt();
    const h = await hashPin(U.toLatinDigits(String(pin)), salt);
    await Store.saveSettings({ pin_salt: salt, pin_hash: h });
  }

  return {
    boot, go, render, rerender: render, refreshShell: () => { paintShell(); render(); }, lock, updateSyncUi, verifyPin, setPin,
    get route() { return currentRoute; },
    get unlocked() { return unlocked; },
  };
})();

document.addEventListener('DOMContentLoaded', () => App.boot());
if (document.readyState === 'interactive' || document.readyState === 'complete') App.boot();

/* طباعة الصفحة: الأزرار تحمل سمة data-print-page بدلا من معالج onclick داخل الصفحة (تتوافق مع سياسة CSP) */
document.addEventListener('click', (e) => {
  const t = e.target;
  if (!t || !t.closest) return;
  if (t.closest('[data-print-page]')) window.print();
});
