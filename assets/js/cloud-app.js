/* Cloud UI bridge — isolated from the legacy IndexedDB application. */
(function () {
  'use strict';
  const root = document.getElementById('auth');
  const state = { user: null, offices: [], officeId: '', view: 'home', loading: false, booted: false };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const csrf = () => {
    const item = document.cookie.split(';').map(x => x.trim()).find(x => x.startsWith('maadh_csrf='));
    return item ? decodeURIComponent(item.slice('maadh_csrf='.length)) : '';
  };
  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    if (options.body) headers.set('Content-Type', 'application/json');
    if (state.officeId) headers.set('X-Office-Id', state.officeId);
    if (options.method && options.method !== 'GET') headers.set('X-CSRF-Token', csrf());
    const response = await fetch(path, { ...options, headers, credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data?.error?.message || `تعذر تنفيذ الطلب (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return data;
  }
  function frame(content) {
    root.hidden = false;
    root.innerHTML = `<main class="cloud-wrap"><section class="cloud-card">${content}</section></main>`;
  }
  function login(message = '') {
    state.user = null; state.offices = []; state.officeId = '';
    frame(`<div class="cloud-brand">م</div><h1>مكتب معاذ للصرافة</h1><p class="cloud-muted">تسجيل الدخول إلى النظام المركزي</p>
      <form id="cloud-login" class="cloud-form"><label>اسم المستخدم<input name="username" autocomplete="username" required maxlength="120" dir="ltr"></label>
      <label>كلمة المرور<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label>
      <p class="cloud-error" role="alert">${esc(message)}</p><button class="cloud-primary">دخول</button></form>
      <p class="cloud-foot">تأكد من استخدام اتصال آمن HTTPS. لا توجد بيانات محلية أو وضع Offline في هذا الإصدار.</p>`);
    document.getElementById('cloud-login').addEventListener('submit', async (e) => {
      e.preventDefault(); const form = e.currentTarget; const button = form.querySelector('button'); button.disabled = true;
      try {
        await api('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ username: form.username.value.trim(), password: form.password.value }) });
        await loadSession();
      } catch (err) { login(err.message); }
      finally { if (button.isConnected) button.disabled = false; }
    });
  }
  async function loadSession() {
    const data = await api('/api/v1/auth/me');
    state.user = data.user; state.offices = data.offices || [];
    if (state.user.mustChangePassword) return changePassword();
    if (!state.offices.length) return login('حسابك غير مرتبط بمكتب نشط. تواصل مع مدير النظام.');
    state.officeId = state.offices.some(o => o.id === state.officeId) ? state.officeId : state.offices[0].id;
    home();
  }
  function changePassword(message = '') {
    frame(`<div class="cloud-brand">م</div><h1>تغيير كلمة المرور</h1><p class="cloud-muted">يجب تعيين كلمة مرور جديدة قبل استخدام النظام.</p>
      <form id="cloud-password" class="cloud-form"><label>كلمة المرور الحالية<input name="currentPassword" type="password" required autocomplete="current-password"></label>
      <label>كلمة المرور الجديدة<input name="newPassword" type="password" minlength="12" maxlength="256" required autocomplete="new-password"></label>
      <p class="cloud-error" role="alert">${esc(message)}</p><button class="cloud-primary">حفظ ومتابعة</button></form>`);
    document.getElementById('cloud-password').addEventListener('submit', async (e) => {
      e.preventDefault(); const f=e.currentTarget; const b=f.querySelector('button'); b.disabled=true;
      try { await api('/api/v1/auth/change-password',{method:'POST',body:JSON.stringify({currentPassword:f.currentPassword.value,newPassword:f.newPassword.value})}); await loadSession(); }
      catch(err){ changePassword(err.message); } finally { if(b.isConnected)b.disabled=false; }
    });
  }
  function can(permission) { const office=state.offices.find(o=>o.id===state.officeId); return Boolean(office?.permissions?.includes(permission)); }
  function shell(content, active = 'home') {
    const office = state.offices.find(o => o.id === state.officeId);
    frame(`<header class="cloud-head"><div><strong>مكتب معاذ</strong><small>${esc(state.user.displayName)} · ${esc(office?.name || '')}</small></div><div class="cloud-head-actions"><button id="cloud-refresh" class="cloud-quiet">تحديث</button><button id="cloud-logout" class="cloud-quiet">خروج</button></div></header>
      <nav class="cloud-nav"><button data-view="home" class="${active==='home'?'active':''}">الرئيسية</button><button data-view="vaults" class="${active==='vaults'?'active':''}">الخزائن</button><button data-view="transactions" class="${active==='transactions'?'active':''}">العمليات</button>${can('customers.read')?`<button data-view="customers" class="${active==='customers'?'active':''}">العملاء</button>`:''}${can('banks.read')?`<button data-view="banks" class="${active==='banks'?'active':''}">البنوك</button>`:''}${can('rates.read')?`<button data-view="rates" class="${active==='rates'?'active':''}">أسعار الصرف</button>`:''}${can('reports.read')?`<button data-view="reports" class="${active==='reports'?'active':''}">التقارير</button>`:''}${can('cash_closing.read')?`<button data-view="closings" class="${active==='closings'?'active':''}">الإغلاقات</button>`:''}${can('users.read')?`<button data-view="users" class="${active==='users'?'active':''}">المستخدمون</button>`:''}${can('vaults.manage')?`<button data-view="vault-management" class="${active==='vault-management'?'active':''}">إدارة الخزائن</button>`:''}${(can('vaults.transfer')||can('banks.transfer'))?`<button data-view="transfers" class="${active==='transfers'?'active':''}">التحويلات الداخلية</button>`:''}${can('currency_exchange.read')||can('currency_exchange.create')?`<button data-view="exchanges" class="${active==='exchanges'?'active':''}">بيع وشراء العملات</button>`:''}${can('customer_transfers.read')||can('transactions.create')?`<button data-view="customer-transfers" class="${active==='customer-transfers'?'active':''}">حوالات العملاء</button>`:''}${can('inter_office_transfers.read')||can('inter_office_transfers.send')||can('inter_office_transfers.receive')?`<button data-view="inter-office" class="${active==='inter-office'?'active':''}">تحويلات المكاتب</button>`:''}${can('transactions.create')?`<button data-view="cash" class="${active==='cash'?'active':''}">قبض / صرف</button>`:''}${can('invoices.create')?`<button data-view="invoice" class="${active==='invoice'?'active':''}">فاتورة جديدة</button>`:''}${can('transactions.create')?`<button data-view="receivables" class="${active==='receivables'?'active':''}">تحصيل الآجل</button>`:''}${can('transactions.reverse')?`<button data-view="reversals" class="${active==='reversals'?'active':''}">عكس المستندات</button>`:''}${can('banks.reconcile')?`<button data-view="reconciliation" class="${active==='reconciliation'?'active':''}">المطابقة البنكية</button>`:''}</nav>
      ${state.offices.length>1?`<label class="cloud-office">المكتب<select id="cloud-office">${state.offices.map(o=>`<option value="${esc(o.id)}" ${o.id===state.officeId?'selected':''}>${esc(o.name)} — ${esc(o.role)}</option>`).join('')}</select></label>`:''}
      <section class="cloud-content">${content}</section><footer class="cloud-foot">بيانات مركزية · تحديث من السيرفر · ${esc(new Date().toLocaleString('ar-EG'))}</footer>`);
    document.getElementById('cloud-logout').onclick = logout;
    document.getElementById('cloud-refresh').onclick = () => ({home, vaults, transactions, cash, invoice, customers, banks, rates, reports, closings, users, 'vault-management':vaultManagement, transfers, exchanges, 'customer-transfers':customerTransfers, 'inter-office':interOffice, receivables, reversals, reconciliation}[state.view] || home)();
    root.querySelectorAll('[data-view]').forEach(b => b.onclick = () => openView(b.dataset.view));
    const officeSelect=document.getElementById('cloud-office'); if(officeSelect) officeSelect.onchange=async()=>{state.officeId=officeSelect.value;home();};
  }
  function home() {
    state.view='home';
    const office=state.offices.find(o=>o.id===state.officeId);
    shell(`<h2>أهلاً ${esc(state.user.displayName)}</h2><p class="cloud-muted">${esc(office?.name)} · ${esc(office?.role)}</p>
      <div class="cloud-grid"><button data-view="vaults"><b>الخزائن</b><span>عرض الأرصدة الدفترية</span></button><button data-view="transactions"><b>العمليات</b><span>البحث في المستندات</span></button>${can('transactions.create')?'<button data-view="cash"><b>قبض / صرف</b><span>تسجيل حركة نقدية دفترية</span></button>':''}${can('invoices.create')?'<button data-view="invoice"><b>فاتورة جديدة</b><span>إنشاء فاتورة وترحيلها محاسبياً</span></button>':''}${can('customers.read')?'<button data-view="customers"><b>العملاء</b><span>قائمة العملاء وكشوف الحساب</span></button>':''}${can('banks.read')?'<button data-view="banks"><b>الحسابات البنكية</b><span>الأرصدة البنكية المركزية</span></button>':''}${can('rates.read')?'<button data-view="rates"><b>أسعار الصرف</b><span>آخر الأسعار المعتمدة</span></button>':''}${can('reports.read')?'<button data-view="reports"><b>التقارير</b><span>مؤشرات وأرصدة حسب العملة</span></button>':''}${can('cash_closing.read')?'<button data-view="closings"><b>الإغلاقات اليومية</b><span>سجل الجرد والفروق</span></button>':''}${can('users.read')?'<button data-view="users"><b>المستخدمون</b><span>إدارة حسابات فريق المكتب</span></button>':''}${can('vaults.manage')?'<button data-view="vault-management"><b>إدارة الخزائن</b><span>إضافة وتعديل وإيقاف الخزائن</span></button>':''}${(can('vaults.transfer')||can('banks.transfer'))?'<button data-view="transfers"><b>التحويلات الداخلية</b><span>تحويل بين الخزائن والبنوك</span></button>':''}${can('currency_exchange.read')||can('currency_exchange.create')?'<button data-view="exchanges"><b>بيع وشراء العملات</b><span>تسجيل ومراجعة عمليات الصرف</span></button>':''}${can('customer_transfers.read')||can('transactions.create')?'<button data-view="customer-transfers"><b>حوالات العملاء</b><span>تحويل بين حسابات العملاء</span></button>':''}${can('inter_office_transfers.read')||can('inter_office_transfers.send')||can('inter_office_transfers.receive')?'<button data-view="inter-office"><b>تحويلات المكاتب</b><span>إرسال واستلام ومتابعة التحويلات</span></button>':''}</div>
      <div class="cloud-note">أنت متصل بقاعدة البيانات المركزية. أي بيانات معروضة هنا يتم جلبها من السيرفر عند الطلب. الواجهة المركزية هي الوضع الافتراضي؛ وسيتم توسيع شاشات العمليات والإدارة تدريجيًا قبل اعتماد التشغيل الكامل.</div>`);
  }
  async function vaults() {
    state.view='vaults';
    shell('<h2>الخزائن</h2><p class="cloud-muted">جارٍ تحميل الأرصدة…</p>','vaults');
    try {
      const data=await api('/api/v1/vaults');
      const rows=(data.vaults||[]).map(v=>`<tr><td>${esc(v.code)}<small>${esc(v.name)}</small></td><td>${esc(v.currencyCode)}</td><td class="num">${esc(formatMinor(v.balanceMinor,v.currencyCode))}</td></tr>`).join('');
      shell(`<h2>الخزائن</h2><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>الخزنة</th><th>العملة</th><th>الرصيد الدفتري</th></tr></thead><tbody>${rows||'<tr><td colspan="3">لا توجد خزائن مفعلة</td></tr>'}</tbody></table></div>`,'vaults');
    } catch(err) { shell(`<h2>الخزائن</h2><p class="cloud-error">${esc(err.message)}</p>`,'vaults'); }
  }
  function formatMinor(value, code) { const digits=code==='TND'||code==='LYD'?3:2; try { const n=BigInt(value); const negative=n<0n; const abs=negative?-n:n; const scale=10n**BigInt(digits); const whole=abs/scale; const fraction=String(abs%scale).padStart(digits,'0'); return `${negative?'−':''}${new Intl.NumberFormat('ar-EG').format(whole)}.${fraction}`; } catch { return String(value); } }
  async function transactions(filters = {}) {
    state.view='transactions';
    const from=filters.from||'', to=filters.to||'', type=filters.type||'';
    shell(`<h2>سجل العمليات</h2>
      <form id="cloud-tx-filter" class="cloud-filter">
        <label>من تاريخ<input name="from" type="date" value="${esc(from)}"></label>
        <label>إلى تاريخ<input name="to" type="date" value="${esc(to)}"></label>
        <label>نوع العملية<select name="type"><option value="">كل العمليات</option><option value="cash_receipt" ${type==='cash_receipt'?'selected':''}>قبض نقدي</option><option value="cash_payment" ${type==='cash_payment'?'selected':''}>صرف نقدي</option><option value="invoice" ${type==='invoice'?'selected':''}>فاتورة</option><option value="vault_transfer" ${type==='vault_transfer'?'selected':''}>تحويل بين الخزائن</option><option value="bank_transfer" ${type==='bank_transfer'?'selected':''}>تحويل مصرفي / خزنة</option></select></label>
        <button class="cloud-primary">بحث</button>
      </form><p class="cloud-muted" id="cloud-tx-status">جارٍ تحميل المستندات…</p>`,'transactions');
    const filterForm=document.getElementById('cloud-tx-filter');
    filterForm.addEventListener('submit',e=>{e.preventDefault();transactions({from:filterForm.elements.from.value,to:filterForm.elements.to.value,type:filterForm.elements.type.value});});
    try {
      const params=new URLSearchParams({limit:'50',offset:'0'});
      if(from)params.set('from',from);if(to)params.set('to',to);if(type)params.set('type',type);
      const data=await api(`/api/v1/transactions?${params.toString()}`);
      const rows=(data.transactions||[]).map(t=>`<tr><td>${esc(t.documentNo)}<small>${esc(t.businessDate)}</small></td><td>${esc(({cash_receipt:'إيصال قبض',cash_payment:'إيصال صرف',invoice:'فاتورة',vault_transfer:'تحويل بين الخزائن',bank_transfer:'تحويل مصرفي / خزنة',receipt:'قبض',payment:'صرف'})[t.type]||t.type)}</td><td>${esc(t.status==='posted'?'معتمد':t.status)}</td><td>${esc(t.description||'—')}</td><td><button class="cloud-quiet cloud-tx-detail" data-id="${esc(t.id)}">التفاصيل</button></td></tr>`).join('');
      shell(`<h2>سجل العمليات</h2>
        <form id="cloud-tx-filter" class="cloud-filter">
          <label>من تاريخ<input name="from" type="date" value="${esc(from)}"></label>
          <label>إلى تاريخ<input name="to" type="date" value="${esc(to)}"></label>
          <label>نوع العملية<select name="type"><option value="">كل العمليات</option><option value="cash_receipt" ${type==='cash_receipt'?'selected':''}>قبض نقدي</option><option value="cash_payment" ${type==='cash_payment'?'selected':''}>صرف نقدي</option><option value="invoice" ${type==='invoice'?'selected':''}>فاتورة</option><option value="vault_transfer" ${type==='vault_transfer'?'selected':''}>تحويل بين الخزائن</option><option value="bank_transfer" ${type==='bank_transfer'?'selected':''}>تحويل مصرفي / خزنة</option></select></label>
          <button class="cloud-primary">بحث</button>
        </form>
        <div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>المستند</th><th>النوع</th><th>الحالة</th><th>البيان</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="5">لا توجد عمليات مطابقة</td></tr>'}</tbody></table></div><p class="cloud-muted">تم عرض ${data.pagination?.returned||0} مستنداً (حد أقصى 50).</p>`,'transactions');
      const f=document.getElementById('cloud-tx-filter');
      f.addEventListener('submit',e=>{e.preventDefault();transactions({from:f.elements.from.value,to:f.elements.to.value,type:f.elements.type.value});});
      root.querySelectorAll('.cloud-tx-detail').forEach(button=>button.addEventListener('click',()=>transactionDetail(button.dataset.id,{from,to,type})));
    } catch(err) { shell(`<h2>سجل العمليات</h2><p class="cloud-error">${esc(err.message)}</p>`,'transactions'); }
  }
  async function transactionDetail(id, filters = {}) {
    state.view='transactions';
    shell('<h2>تفاصيل المستند</h2><p class="cloud-muted">جارٍ تحميل التفاصيل…</p>','transactions');
    try {
      const data=await api(`/api/v1/transactions/${encodeURIComponent(id)}`);
      const d=data.document||{}, movements=data.movements||[];
      const typeLabel=({cash_receipt:'إيصال قبض نقدي',cash_payment:'إيصال صرف نقدي',invoice:'فاتورة',vault_transfer:'تحويل بين الخزائن',bank_transfer:'تحويل مصرفي / خزنة'})[d.document_type]||d.document_type||'مستند';
      const amount=d.amount_minor==null?'—':formatMinor(d.amount_minor,d.currency_code||'TND');
      const invoiceLines=(data.invoiceLines||[]).map(line=>`<tr><td>${esc(line.line_no)}</td><td>${esc(line.currency_code)}</td><td>${esc(formatMinor(line.amount_minor,line.currency_code))}</td><td>${esc(line.rate_to_local)}</td><td>${esc(formatMinor(line.local_amount_minor,'TND'))}</td></tr>`).join('');
      const invoiceAllocations=(data.invoiceVaultAllocations||[]).map(a=>`<tr><td>${esc(a.line_no)}</td><td>${esc(a.vault_code)} — ${esc(a.vault_name)}</td><td>${esc(a.currency_code)}</td><td>${esc(formatMinor(a.amount_minor,a.currency_code))}</td></tr>`).join('');
      const extraDetails=d.document_type==='invoice'?`<h3>تفاصيل الفاتورة</h3><div class="cloud-detail-grid"><div><small>العميل</small><strong>${esc(d.invoice_customer_name||'—')}</strong></div><div><small>طريقة التسوية</small><strong>${esc(d.invoice_settlement_method||'—')}</strong></div><div><small>الإجمالي بالعملة المحلية</small><strong>${d.invoice_total_local_minor==null?'—':esc(formatMinor(d.invoice_total_local_minor,'TND'))} TND</strong></div></div><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>البند</th><th>العملة</th><th>المبلغ</th><th>السعر</th><th>المحلي</th></tr></thead><tbody>${invoiceLines||'<tr><td colspan="5">لا توجد بنود فاتورة</td></tr>'}</tbody></table></div><h4>توزيع الخزائن</h4><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>البند</th><th>الخزنة</th><th>العملة</th><th>الكمية الخارجة</th></tr></thead><tbody>${invoiceAllocations||'<tr><td colspan="4">لا يوجد توزيع خزائن مسجل</td></tr>'}</tbody></table></div>`:d.document_type==='vault_transfer'?`<h3>تفاصيل التحويل بين الخزائن</h3><div class="cloud-detail-grid"><div><small>من خزنة</small><strong>${esc(d.from_vault_name||'—')}</strong></div><div><small>إلى خزنة</small><strong>${esc(d.to_vault_name||'—')}</strong></div><div><small>المبلغ المحول</small><strong>${d.vault_transfer_from_amount==null?'—':esc(formatMinor(d.vault_transfer_from_amount,d.vault_transfer_from_currency))} ${esc(d.vault_transfer_from_currency||'')}</strong></div><div><small>المبلغ المستلم دفترياً</small><strong>${d.vault_transfer_to_amount==null?'—':esc(formatMinor(d.vault_transfer_to_amount,d.vault_transfer_to_currency))} ${esc(d.vault_transfer_to_currency||'')}</strong></div><div><small>سعر التحويل</small><strong>${esc(d.vault_transfer_rate||'—')}</strong></div></div>`:d.document_type==='bank_transfer'?`<h3>تفاصيل التحويل المصرفي / الخزنة</h3><div class="cloud-detail-grid"><div><small>المبلغ</small><strong>${d.bank_transfer_amount==null?'—':esc(formatMinor(d.bank_transfer_amount,d.bank_transfer_currency))} ${esc(d.bank_transfer_currency||'')}</strong></div><div><small>المرجع</small><strong>${esc(d.bank_transfer_reference||'—')}</strong></div></div><p class="cloud-note">${esc(d.bank_transfer_note||'')}</p>`:'';
      const rows=movements.map(m=>`<tr><td>${esc(m.account_kind)}</td><td>${esc(m.currency_code)}</td><td class="num">${esc(formatMinor(m.amount_minor,m.currency_code))}</td><td>${esc(m.movement_kind)}</td></tr>`).join('');
      shell(`<h2>${esc(typeLabel)}</h2><div class="cloud-detail-grid">
        <div><small>رقم المستند</small><strong>${esc(d.document_no||'—')}</strong></div>
        <div><small>التاريخ</small><strong>${esc(d.business_date||'—')}</strong></div>
        <div><small>الحالة</small><strong>${esc(d.status==='posted'?'معتمد':d.status||'—')}</strong></div>
        <div><small>المستخدم</small><strong>${esc(d.created_by_name||'—')}</strong></div>
        <div><small>الخزنة</small><strong>${esc(d.vault_name||'—')}</strong></div>
        <div><small>المبلغ</small><strong>${esc(amount)} ${esc(d.currency_code||'')}</strong></div>
        <div><small>سعر الصرف إلى العملة المحلية</small><strong>${esc(d.rate_to_local||'—')}</strong></div>
        <div><small>المقابل بالعملة المحلية (TND)</small><strong>${d.local_amount_minor==null?'—':esc(formatMinor(d.local_amount_minor,'TND'))}</strong></div>
      </div><p class="cloud-note">${esc(d.note||d.description||'لا يوجد بيان إضافي.')}</p>
      ${extraDetails}
      <h3>الحركات الدفترية المرتبطة</h3><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>الحساب</th><th>العملة</th><th>المبلغ</th><th>نوع الحركة</th></tr></thead><tbody>${rows||'<tr><td colspan="4">لا توجد تفاصيل حركات</td></tr>'}</tbody></table></div>
      <button id="cloud-back-tx" class="cloud-primary">العودة إلى سجل العمليات</button>`,'transactions');
      document.getElementById('cloud-back-tx').onclick=()=>transactions(filters);
    } catch(err) { shell(`<h2>تفاصيل المستند</h2><p class="cloud-error">${esc(err.message)}</p><button id="cloud-back-tx" class="cloud-quiet">العودة</button>`,'transactions');document.getElementById('cloud-back-tx').onclick=()=>transactions(filters); }
  }

  function newIdempotencyKey() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    const bytes=new Uint8Array(24); globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  }
  function amountToMinor(value, code, allowZero = false) {
    const digits=(code==='TND'||code==='LYD')?3:2;
    const raw=String(value||'').trim().replace(/,/g,'.');
    if(!new RegExp('^\\d+(?:\\.\\d{1,'+digits+'})?$').test(raw)) throw new Error(`أدخل مبلغاً صحيحاً بحد أقصى ${digits} منازل عشرية`);
    const [whole, fraction='']=raw.split('.');
    const minor=BigInt(whole)*10n**BigInt(digits)+BigInt((fraction+'0'.repeat(digits)).slice(0,digits)||'0');
    if((allowZero?minor<0n:minor<=0n) || minor>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('المبلغ خارج النطاق المسموح');
    return Number(minor);
  }
  function localDateInput() { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
  async function cash() {
    state.view='cash';
    if(!can('transactions.create')) { shell('<h2>غير مسموح</h2><p class="cloud-error">ليس لديك صلاحية تسجيل العمليات.</p>','cash'); return; }
    shell('<h2>قبض / صرف نقدي</h2><p class="cloud-muted">جارٍ تحميل الخزائن…</p>','cash');
    try {
      const data=await api('/api/v1/vaults'); const vaults=data.vaults||[];
      if(!vaults.length) { shell('<h2>قبض / صرف</h2><p class="cloud-note">لا توجد خزائن مفعلة في هذا المكتب. أضف خزنة قبل التسجيل.</p>','cash'); return; }
      const options=vaults.map(v=>`<option value="${esc(v.id)}" data-currency="${esc(v.currencyCode)}">${esc(v.code)} — ${esc(v.name)} (${esc(v.currencyCode)})</option>`).join('');
      shell(`<h2>تسجيل حركة نقدية</h2><p class="cloud-muted">تسجيل دفتري فقط؛ لا ينفذ أي حركة أموال خارج النظام.</p>
        <form id="cloud-cash-form" class="cloud-form">
          <label>نوع العملية<select name="type"><option value="receipt">قبض</option><option value="payment">صرف</option></select></label>
          <label>الخزنة<select name="vaultId" required>${options}</select></label>
          <label>العملة<input name="currencyCode" readonly></label>
          <label>المبلغ (بالوحدة الكبرى للعملة، مثل 12.500)<input name="amount" inputmode="decimal" autocomplete="off" placeholder="0.000" required></label>
          <label>تاريخ العملية<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label>
          <label>البيان<textarea name="note" maxlength="1000" rows="3"></textarea></label>
          <label id="cloud-override-wrap" class="cloud-check"><input name="overrideNegative" type="checkbox"> اعتماد صرف يتجاوز الرصيد الدفتري</label>
          <label id="cloud-override-reason-wrap" hidden>سبب التجاوز<input name="overrideReason" maxlength="500"></label>
          <p class="cloud-error" id="cloud-cash-error" role="alert"></p><button class="cloud-primary">حفظ العملية</button>
        </form>`, 'cash');
      const form=document.getElementById('cloud-cash-form');
      const vaultSelect=form.elements.vaultId;
      const updateCurrency=()=>{const opt=vaultSelect.selectedOptions[0];form.elements.currencyCode.value=opt?.dataset.currency||'';};
      updateCurrency(); vaultSelect.addEventListener('change',updateCurrency);
      const type=form.elements.type, override=form.elements.overrideNegative, reasonWrap=document.getElementById('cloud-override-reason-wrap');
      const updateOverride=()=>{const show=type.value==='payment';if(!show){override.checked=false;form.elements.overrideReason.value='';}document.getElementById('cloud-override-wrap').hidden=!show;reasonWrap.hidden=!(show&&override.checked);};
      type.addEventListener('change',updateOverride); override.addEventListener('change',updateOverride); updateOverride();
      let idemKey=newIdempotencyKey();
      form.addEventListener('input',()=>{idemKey=newIdempotencyKey();});
      form.addEventListener('change',()=>{idemKey=newIdempotencyKey();});
      form.addEventListener('submit',async e=>{
        e.preventDefault(); const button=form.querySelector('button[type="submit"],button:not([type])'); const error=document.getElementById('cloud-cash-error');
        error.textContent=''; button.disabled=true;
        try {
          const currencyCode=form.elements.currencyCode.value;
          const payload={type:form.elements.type.value,vaultId:form.elements.vaultId.value,currencyCode,amountMinor:amountToMinor(form.elements.amount.value,currencyCode),businessDate:form.elements.businessDate.value,note:form.elements.note.value.trim(),overrideNegative:form.elements.type.value==='payment'&&form.elements.overrideNegative.checked,overrideReason:form.elements.type.value==='payment'&&form.elements.overrideNegative.checked?form.elements.overrideReason.value.trim():''};
          const result=await api('/api/v1/transactions/cash',{method:'POST',headers:{'Idempotency-Key':idemKey},body:JSON.stringify(payload)});
          shell(`<h2>تم تسجيل العملية</h2><div class="cloud-success"><strong>${esc(result.document.documentNo)}</strong><p>المبلغ: ${esc(formatMinor(result.document.amountMinor,currencyCode))} ${esc(currencyCode)}</p><p>الرصيد بعد العملية: ${esc(formatMinor(result.vault.balanceAfterMinor,currencyCode))} ${esc(currencyCode)}</p></div><button id="cloud-new-cash" class="cloud-primary">تسجيل عملية أخرى</button><button id="cloud-view-transactions" class="cloud-quiet">عرض سجل العمليات</button>`, 'cash');
          document.getElementById('cloud-new-cash').onclick=cash; document.getElementById('cloud-view-transactions').onclick=transactions;
        } catch(err) { error.textContent=err.message; button.disabled=false; }
      });
    } catch(err) { shell(`<h2>قبض / صرف</h2><p class="cloud-error">${esc(err.message)}</p>`,'cash'); }
  }
  async function invoice() {
    state.view='invoice';
    if(!can('invoices.create')) { shell('<h2>غير مسموح</h2><p class="cloud-error">ليس لديك صلاحية إنشاء الفواتير.</p>','invoice'); return; }
    shell('<h2>فاتورة جديدة</h2><p class="cloud-muted">جارٍ تحميل بيانات المكتب…</p>','invoice');
    try {
      const lookups=await api('/api/v1/invoice-lookups');
      const currencies=(lookups.currencies||[]).filter(c=>c.code==='TND'||c.code==='USD');
      const vaults=(lookups.vaults||[]);
      const banks=(lookups.bankAccounts||[]).filter(b=>b.currencyCode==='TND');
      const customers=lookups.customers||[];
      const currencyOptions=currencies.map(c=>`<option value="${esc(c.code)}">${esc(c.code)}</option>`).join('');
      const vaultOptions=vaults.filter(v=>v.currencyCode==='TND').map(v=>`<option value="${esc(v.id)}">${esc(v.code)} — ${esc(v.name)}</option>`).join('');
      const bankOptions=banks.map(b=>`<option value="${esc(b.id)}">${esc(b.bankName)} — ${esc(b.accountLabel)}</option>`).join('');
      const customerOptions=customers.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}${c.customerNo?' — '+esc(c.customerNo):''}</option>`).join('');
      shell(`<h2>إنشاء فاتورة</h2><p class="cloud-muted">الفاتورة الآجلة تخصم العملات من الخزائن حسب التوزيع اليدوي قبل الترحيل.</p>
        <form id="cloud-invoice-form" class="cloud-form">
          <label>تاريخ الفاتورة<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label>
          <label>طريقة التسوية<select name="settlementMethod"><option value="cash">نقدي — خزنة</option><option value="bank">مصرفي — حساب بنكي</option><option value="credit">آجل — على العميل</option></select></label>
          <label id="invoice-vault-wrap">خزنة التسوية<select name="vaultId" ${vaultOptions?'':'disabled'}>${vaultOptions}</select></label>
          <label id="invoice-bank-wrap" hidden>الحساب المصرفي<select name="bankAccountId" ${bankOptions?'':'disabled'}>${bankOptions}</select></label>
          <label id="invoice-customer-wrap" hidden>العميل<select name="customerId"><option value="">اختر العميل</option>${customerOptions}</select></label>
          <label>اسم العميل (اختياري للتسويات النقدية/المصرفية)<input name="customerName" maxlength="160"></label>
          <label>رقم هوية العميل<input name="customerIdNumber" maxlength="80"></label>
          <h3>بنود الفاتورة</h3>
          <div id="cloud-invoice-lines"><div class="cloud-invoice-line"><label>العملة<select name="currencyCode">${currencyOptions}</select></label><label>المبلغ (بالوحدة الكبرى للعملة، مثل 12.500)<input name="amount" inputmode="decimal" placeholder="0.000" required></label><label>سعر الصرف إلى TND<input name="rateToLocal" inputmode="decimal" value="1" required></label><div class="invoice-allocation-wrap" hidden><strong>توزيع الكمية على الخزائن</strong><div class="invoice-allocation-rows"></div><button type="button" class="cloud-quiet invoice-add-allocation">＋ إضافة خزنة</button></div></div></div>
          <button id="cloud-add-invoice-line" type="button" class="cloud-quiet">＋ إضافة بند عملة</button>
          <label>العمولة (TND)<input name="commission" inputmode="decimal" value="0"></label>
          <label>رقم المرجع<input name="referenceNo" maxlength="120"></label>
          <label>تاريخ المرجع<input name="referenceDate" type="date"></label>
          <label>البيان<textarea name="note" rows="3" maxlength="1000"></textarea></label>
          <p class="cloud-error" id="cloud-invoice-error" role="alert"></p>
          <button class="cloud-primary" type="submit" ${(!vaultOptions&&!bankOptions&&!customers.length)?'disabled':''}>حفظ وترحيل الفاتورة</button>
        </form>`, 'invoice');
      const form=document.getElementById('cloud-invoice-form');
      const allocationRowHtml=(code)=>{const opts=vaults.filter(v=>v.currencyCode===code).map(v=>`<option value="${esc(v.id)}">${esc(v.code)} — ${esc(v.name)}</option>`).join('');return `<div class="invoice-allocation-row"><label>الخزنة<select name="allocVault">${opts}</select></label><label>الكمية الخارجة<input name="allocAmount" inputmode="decimal" placeholder="0.000"></label><button type="button" class="cloud-quiet invoice-remove-allocation">حذف</button></div>`;};
      const bindAllocationButtons=(rows,row)=>{rows.querySelectorAll('.invoice-remove-allocation').forEach(btn=>btn.onclick=()=>btn.closest('.invoice-allocation-row').remove());const add=row.querySelector('.invoice-add-allocation');add.onclick=()=>{rows.insertAdjacentHTML('beforeend',allocationRowHtml(row.querySelector('[name="currencyCode"]').value));bindAllocationButtons(rows,row);};};
      const wireAllocationRow=(row)=>{const wrap=row.querySelector('.invoice-allocation-wrap');if(!wrap)return;const rows=wrap.querySelector('.invoice-allocation-rows');if(!rows.children.length)rows.insertAdjacentHTML('beforeend',allocationRowHtml(row.querySelector('[name="currencyCode"]').value));bindAllocationButtons(rows,row);row.querySelector('[name="currencyCode"]').addEventListener('change',()=>{rows.innerHTML=allocationRowHtml(row.querySelector('[name="currencyCode"]').value);bindAllocationButtons(rows,row);});};
      document.querySelectorAll('.cloud-invoice-line').forEach(wireAllocationRow);
      const method=form.elements.settlementMethod;
      const updateMethod=()=>{
        const m=method.value;
        document.getElementById('invoice-vault-wrap').hidden=m!=='cash';
        document.getElementById('invoice-bank-wrap').hidden=m!=='bank';
        document.getElementById('invoice-customer-wrap').hidden=m!=='credit';
        form.querySelectorAll('.invoice-allocation-wrap').forEach(w=>w.hidden=m!=='credit');
      };
      method.addEventListener('change',updateMethod); updateMethod();
      document.getElementById('cloud-add-invoice-line').onclick=()=>{
        const wrap=document.createElement('div'); wrap.className='cloud-invoice-line';
        wrap.innerHTML=`<label>العملة<select name="currencyCode">${currencyOptions}</select></label><label>المبلغ (بالوحدة الكبرى للعملة، مثل 12.500)<input name="amount" inputmode="decimal" placeholder="0.000" required></label><label>سعر الصرف إلى TND<input name="rateToLocal" inputmode="decimal" value="1" required></label><div class="invoice-allocation-wrap" hidden><strong>توزيع الكمية على الخزائن</strong><div class="invoice-allocation-rows"></div><button type="button" class="cloud-quiet invoice-add-allocation">＋ إضافة خزنة</button></div><button type="button" class="cloud-quiet cloud-remove-line">حذف البند</button>`;
        document.getElementById('cloud-invoice-lines').appendChild(wrap);
        wireAllocationRow(wrap);
        wrap.querySelector('.cloud-remove-line').onclick=()=>wrap.remove();
      };
      let idemKey=newIdempotencyKey();
      form.addEventListener('input',()=>{idemKey=newIdempotencyKey();});
      form.addEventListener('change',()=>{idemKey=newIdempotencyKey();});
      form.addEventListener('submit',async e=>{
        e.preventDefault(); const button=form.querySelector('button[type="submit"]'); const error=document.getElementById('cloud-invoice-error');
        error.textContent=''; button.disabled=true;
        try {
          const currencyCode=form.elements.currencyCode.value;
          const lineRows=Array.from(form.querySelectorAll('.cloud-invoice-line')).map(row=>{
            const code=row.querySelector('[name="currencyCode"]').value;
            const line={currencyCode:code,amountMinor:amountToMinor(row.querySelector('[name="amount"]').value,code),rateToLocal:code==='TND'?'1':String(row.querySelector('[name="rateToLocal"]').value).trim()};if(method.value==='credit'){line.vaultAllocations=Array.from(row.querySelectorAll('.invoice-allocation-row')).map(a=>({vaultId:a.querySelector('[name="allocVault"]').value,amountMinor:amountToMinor(a.querySelector('[name="allocAmount"]').value,code)}));if(!line.vaultAllocations.length)throw new Error('وزّع كمية كل بند على خزنة واحدة على الأقل');}return line;
          });
          if(!lineRows.length||lineRows.length>30) throw new Error('الفاتورة يجب أن تحتوي من بند واحد إلى 30 بنداً');
          const payload={businessDate:form.elements.businessDate.value,settlementMethod:method.value,customerName:form.elements.customerName.value.trim(),customerIdNumber:form.elements.customerIdNumber.value.trim(),commissionMinor:amountToMinor(form.elements.commission.value||'0.000','TND',true),note:form.elements.note.value.trim(),referenceNo:form.elements.referenceNo.value.trim(),lines:lineRows};
          if(method.value==='cash') payload.vaultId=form.elements.vaultId.value;
          if(method.value==='bank') payload.bankAccountId=form.elements.bankAccountId.value;
          if(method.value==='credit') payload.customerId=form.elements.customerId.value;
          if(form.elements.referenceDate.value) payload.referenceDate=form.elements.referenceDate.value;
          if(method.value==='credit'&&!payload.customerId) throw new Error('اختر العميل للفاتورة الآجلة');
          if(method.value==='cash'&&!payload.vaultId) throw new Error('لا توجد خزنة محلية نشطة للتسوية');
          if(method.value==='bank'&&!payload.bankAccountId) throw new Error('لا يوجد حساب مصرفي محلي نشط للتسوية');
          const result=await api('/api/v1/invoices',{method:'POST',headers:{'Idempotency-Key':idemKey},body:JSON.stringify(payload)});
          shell(`<h2>تم ترحيل الفاتورة</h2><div class="cloud-success"><strong>${esc(result.document.documentNo)}</strong><p>الإجمالي: ${esc(formatMinor(result.document.totalLocalMinor,'TND'))} TND</p><p>طريقة التسوية: ${esc(({cash:'نقدي',bank:'مصرفي',credit:'آجل'})[result.document.settlementMethod]||'')}</p><p>رقم المستند: ${esc(result.document.id)}</p></div><button id="cloud-new-invoice" class="cloud-primary">إنشاء فاتورة أخرى</button><button id="cloud-view-transactions" class="cloud-quiet">عرض سجل العمليات</button>`,'invoice');
          document.getElementById('cloud-new-invoice').onclick=invoice; document.getElementById('cloud-view-transactions').onclick=transactions;
        } catch(err) { error.textContent=err.message; button.disabled=false; }
      });
    } catch(err) { shell(`<h2>إنشاء فاتورة</h2><p class="cloud-error">${esc(err.message)}</p>`,'invoice'); }
  }

  async function receivables() {
    state.view='receivables';
    if(!can('transactions.create')) { shell('<h2>تحصيل الآجل</h2><p class="cloud-error">ليس لديك صلاحية التحصيل.</p>','receivables'); return; }
    shell('<h2>تحصيل الفواتير الآجلة</h2><p class="cloud-muted">جارٍ تحميل العملاء والخزائن…</p>','receivables');
    try {
      const [customersData,vaultData]=await Promise.all([api('/api/v1/customers?limit=100&offset=0'),api('/api/v1/vaults')]);
      const customersList=customersData.customers||[], vaults=vaultData.vaults||[];
      const localCode=vaults[0]?.localCurrencyCode||'TND';
      const localVaults=vaults.filter(v=>v.currencyCode===localCode);
      shell(`<h2>تحصيل الفواتير الآجلة</h2><p class="cloud-muted">التحصيل الحالي بالعملة المحلية فقط، ويمكن تسجيل دفعة جزئية أو تسوية كامل المتبقي.</p>
        <form id="cloud-receipt-form" class="cloud-form">
          <label>العميل<select name="customerId" required><option value="">اختر العميل</option>${customersList.map(c=>`<option value="${esc(c.id)}">${esc(c.customerNo)} — ${esc(c.name)}</option>`).join('')}</select></label>
          <label>الفاتورة الآجلة<select name="invoiceId" required disabled><option value="">اختر العميل أولاً</option></select></label>
          <label>خزنة استلام العملة المحلية<select name="vaultId" required>${localVaults.map(v=>`<option value="${esc(v.id)}">${esc(v.code)} — ${esc(v.name)} (${esc(v.currencyCode)})</option>`).join('')}</select></label>
          <label>مبلغ التحصيل<input name="amount" inputmode="decimal" placeholder="0.000" required></label>
          <label>تاريخ التحصيل<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label>
          <label>البيان<textarea name="note" maxlength="1000" rows="2"></textarea></label>
          <p class="cloud-note" id="cloud-receipt-outstanding">اختر العميل ثم الفاتورة لعرض الحركات.</p><p class="cloud-error" role="alert"></p><button class="cloud-primary">تسجيل التحصيل</button>
        </form>`,'receivables');
      const form=document.getElementById('cloud-receipt-form'), invoiceSelect=form.elements.invoiceId, outstandingNode=document.getElementById('cloud-receipt-outstanding');
      let currentCustomer=null, currentInvoices=[];
      form.elements.customerId.onchange=async()=>{
        const customerId=form.elements.customerId.value; invoiceSelect.disabled=true; invoiceSelect.innerHTML='<option value="">جارٍ تحميل الفواتير…</option>';
        if(!customerId){invoiceSelect.innerHTML='<option value="">اختر العميل أولاً</option>';return;}
        try {
          const statement=await api(`/api/v1/customers/${encodeURIComponent(customerId)}/statement?limit=100&offset=0`); currentCustomer=customerId;
          const invoiceRows=(statement.statement||[]).filter(m=>m.documentType==='invoice' && m.currencyCode===localCode && Number(m.amountMinor)<0);
          const seen=new Set(); currentInvoices=invoiceRows.filter(m=>{if(seen.has(m.documentId))return false;seen.add(m.documentId);return true;});
          invoiceSelect.innerHTML='<option value="">اختر الفاتورة الآجلة</option>'+currentInvoices.map(m=>`<option value="${esc(m.documentId)}">${esc(m.documentNo)} — ${esc(m.businessDate)} — ${esc(m.currencyCode)}</option>`).join(''); invoiceSelect.disabled=false;
          outstandingNode.textContent=currentInvoices.length?'اختر الفاتورة. سيتحقق الخادم من المبلغ المتبقي قبل التسجيل.':'لا توجد فواتير آجلة ظاهرة بالعملة المحلية لهذا العميل.';
        } catch(err){invoiceSelect.innerHTML='<option value="">تعذر تحميل الفواتير</option>';outstandingNode.textContent=err.message;}
      };
      invoiceSelect.onchange=()=>{const selected=currentInvoices.find(x=>x.documentId===invoiceSelect.value);outstandingNode.textContent=selected?`الفاتورة ${selected.documentNo} — ${selected.businessDate}. أدخل مبلغ التحصيل؛ وسيعيد الخادم المتبقي الفعلي بعد الترحيل.`:'اختر الفاتورة.';};
      form.onsubmit=async e=>{
        e.preventDefault(); const button=form.querySelector('button:not([type])'), error=form.querySelector('[role="alert"]'); error.textContent=''; button.disabled=true;
        try {
          if(!form.elements.invoiceId.value) throw new Error('اختر الفاتورة الآجلة');
          const currency=localVaults.find(v=>v.id===form.elements.vaultId.value)?.currencyCode||'TND';
          const payload={invoiceId:form.elements.invoiceId.value,vaultId:form.elements.vaultId.value,amountMinor:amountToMinor(form.elements.amount.value,currency),businessDate:form.elements.businessDate.value,note:form.elements.note.value.trim()};
          const result=await api(`/api/v1/customers/${encodeURIComponent(currentCustomer)}/receipts`,{method:'POST',headers:{'Idempotency-Key':newIdempotencyKey()},body:JSON.stringify(payload)});
          shell(`<h2>تم تسجيل التحصيل</h2><div class="cloud-success"><strong>${esc(result.document.documentNo)}</strong><p>المبلغ: ${esc(formatMinor(result.document.amountMinor,result.document.currencyCode))} ${esc(result.document.currencyCode)}</p><p>المتبقي على الفاتورة: ${esc(formatMinor(result.invoice.outstandingMinor,result.document.currencyCode))} ${esc(result.document.currencyCode)}</p></div><button id="cloud-receipt-again" class="cloud-primary">تحصيل آخر</button>`,'receivables'); document.getElementById('cloud-receipt-again').onclick=receivables;
        } catch(err){error.textContent=err.message;button.disabled=false;}
      };
    } catch(err){shell(`<h2>تحصيل الفواتير الآجلة</h2><p class="cloud-error">${esc(err.message)}</p>`,'receivables');}
  }

  async function reversals() {
    state.view='reversals';
    if(!can('transactions.reverse')) { shell('<h2>عكس المستندات</h2><p class="cloud-error">ليس لديك صلاحية عكس المستندات.</p>','reversals'); return; }
    shell('<h2>عكس المستندات المالية</h2><p class="cloud-muted">جارٍ تحميل المستندات…</p>','reversals');
    try {
      const data=await api('/api/v1/transactions?limit=100&offset=0'), docs=(data.transactions||[]).filter(t=>t.status==='posted');
      shell(`<h2>عكس المستندات المالية</h2><p class="cloud-muted">العكس ينشئ مستندًا وحركات مقابلة، ولا يحذف المستند الأصلي. يلزم سبب موثق.</p>
        <form id="cloud-reversal-form" class="cloud-form"><label>المستند المراد عكسه<select name="documentId" required><option value="">اختر المستند</option>${docs.map(d=>`<option value="${esc(d.id)}">${esc(d.documentNo)} — ${esc(d.type)} — ${esc(d.businessDate)}</option>`).join('')}</select></label>
        <label>تاريخ العكس<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label><label>سبب العكس<textarea name="reason" minlength="5" maxlength="500" required></textarea></label><p class="cloud-error" role="alert"></p><button class="cloud-primary">إنشاء مستند عكسي</button></form>`,'reversals');
      const form=document.getElementById('cloud-reversal-form'); form.onsubmit=async e=>{
        e.preventDefault(); const button=form.querySelector('button:not([type])'),error=form.querySelector('[role="alert"]'); error.textContent='';button.disabled=true;
        try { const result=await api('/api/v1/transactions/reverse',{method:'POST',headers:{'Idempotency-Key':newIdempotencyKey()},body:JSON.stringify({documentId:form.elements.documentId.value,businessDate:form.elements.businessDate.value,reason:form.elements.reason.value.trim()})});
          shell(`<h2>تم إنشاء المستند العكسي</h2><div class="cloud-success"><strong>${esc(result.reversal.documentNo)}</strong><p>المستند الأصلي: ${esc(result.reversal.sourceDocumentNo)}</p><p>عدد الحركات المعكوسة: ${esc(result.reversal.movementsReversed)}</p></div><button id="cloud-reversal-again" class="cloud-primary">عكس مستند آخر</button>`,'reversals');document.getElementById('cloud-reversal-again').onclick=reversals;
        } catch(err){error.textContent=err.message;button.disabled=false;}
      };
    } catch(err){shell(`<h2>عكس المستندات</h2><p class="cloud-error">${esc(err.message)}</p>`,'reversals');}
  }

  async function reconciliation() {
    state.view='reconciliation';
    if(!can('banks.reconcile')) { shell('<h2>المطابقة البنكية</h2><p class="cloud-error">ليس لديك صلاحية المطابقة البنكية.</p>','reconciliation'); return; }
    shell('<h2>المطابقة البنكية</h2><p class="cloud-muted">جارٍ تحميل الحسابات البنكية والمستندات…</p>','reconciliation');
    try {
      const [bankData,txData]=await Promise.all([api('/api/v1/bank-accounts/managed'),api('/api/v1/transactions?limit=100&offset=0')]);
      const accounts=(bankData.bankAccounts||[]).filter(a=>a.isActive), docs=(txData.transactions||[]).filter(t=>t.status==='posted');
      shell(`<h2>مطابقة كشف البنك</h2><p class="cloud-muted">أدخل رصيد الافتتاح والإقفال وبنود الكشف. يجب ربط كل بند بمستند بنكي مطابق قبل إكمال المطابقة.</p>
        <form id="cloud-recon-form" class="cloud-form"><label>الحساب البنكي<select name="bankAccountId" required><option value="">اختر الحساب</option>${accounts.map(a=>`<option value="${esc(a.id)}">${esc(a.bankName)} — ${esc(a.accountLabel)} (${esc(a.currencyCode)})</option>`).join('')}</select></label>
        <label>من تاريخ<input name="statementFrom" type="date" required></label><label>إلى تاريخ<input name="statementTo" type="date" required></label>
        <label>رصيد الافتتاح (بوحدات صغرى)<input name="openingBalanceMinor" type="number" step="1" required></label><label>رصيد الإقفال (بوحدات صغرى)<input name="closingBalanceMinor" type="number" step="1" required></label>
        <div id="cloud-recon-lines"><h3>بنود كشف البنك</h3><div class="cloud-recon-line"><label>تاريخ البند<input name="lineDate" type="date" required></label><label>الوصف<input name="lineDescription" maxlength="500"></label><label>المبلغ بوحدات صغرى (+ إيداع / − سحب)<input name="lineAmount" type="number" step="1" required></label><label>المستند البنكي المطابق<select name="lineDocument"><option value="">اختر المستند</option>${docs.map(d=>`<option value="${esc(d.id)}">${esc(d.documentNo)} — ${esc(d.type)} — ${esc(d.businessDate)}</option>`).join('')}</select></label></div></div>
        <button type="button" id="cloud-recon-add-line" class="cloud-quiet">إضافة بند آخر</button><p class="cloud-note">تُدخل المبالغ بوحدات العملة الصغرى كما تظهر في كشف البنك؛ مثال: 125000 يعني 1,250.00 عند عملة منزلتين عشريتين.</p><p class="cloud-error" role="alert"></p><button class="cloud-primary">إنشاء المطابقة وإكمالها</button></form>`,'reconciliation');
      const form=document.getElementById('cloud-recon-form'), linesRoot=document.getElementById('cloud-recon-lines');
      document.getElementById('cloud-recon-add-line').onclick=()=>{
        const wrapper=document.createElement('div');wrapper.className='cloud-recon-line';wrapper.innerHTML=`<hr><label>تاريخ البند<input name="lineDate" type="date" required></label><label>الوصف<input name="lineDescription" maxlength="500"></label><label>المبلغ بوحدات صغرى (+ إيداع / − سحب)<input name="lineAmount" type="number" step="1" required></label><label>المستند البنكي المطابق<select name="lineDocument"><option value="">اختر المستند</option>${docs.map(d=>`<option value="${esc(d.id)}">${esc(d.documentNo)} — ${esc(d.type)} — ${esc(d.businessDate)}</option>`).join('')}</select></label><button type="button" class="cloud-quiet cloud-recon-remove">حذف البند</button>`;
        linesRoot.appendChild(wrapper);wrapper.querySelector('.cloud-recon-remove').onclick=()=>wrapper.remove();
      };
      form.onsubmit=async e=>{
        e.preventDefault();const button=form.querySelector('button:not([type="button"])'),error=form.querySelector('[role="alert"]');error.textContent='';button.disabled=true;
        try {
          const lines=[...linesRoot.querySelectorAll('.cloud-recon-line')].map(node=>({statementDate:node.querySelector('[name="lineDate"]').value,description:node.querySelector('[name="lineDescription"]').value.trim(),amountMinor:Number(node.querySelector('[name="lineAmount"]').value),transactionDocumentId:node.querySelector('[name="lineDocument"]').value||undefined}));
          if(!lines.length||lines.some(l=>!l.transactionDocumentId))throw new Error('اربط كل بند بمستند بنكي مطابق قبل إنشاء المطابقة.');
          if(lines.some(l=>!Number.isSafeInteger(l.amountMinor)||l.amountMinor===0))throw new Error('قيمة كل بند يجب أن تكون عددًا صحيحًا غير صفر.');
          const payload={statementFrom:form.elements.statementFrom.value,statementTo:form.elements.statementTo.value,openingBalanceMinor:Number(form.elements.openingBalanceMinor.value),closingBalanceMinor:Number(form.elements.closingBalanceMinor.value),lines};
          if(!Number.isSafeInteger(payload.openingBalanceMinor)||!Number.isSafeInteger(payload.closingBalanceMinor))throw new Error('أرصدة الكشف يجب أن تكون أعدادًا صحيحة بوحدات صغرى.');
          const uniqueDocs=new Set(lines.map(line=>line.transactionDocumentId));
          if(uniqueDocs.size!==lines.length)throw new Error('لا يمكن ربط المستند البنكي نفسه بأكثر من بند.');
          const net=lines.reduce((sum,line)=>sum+BigInt(line.amountMinor),0n);
          if(BigInt(payload.openingBalanceMinor)+net!==BigInt(payload.closingBalanceMinor))throw new Error('رصيد الإقفال يجب أن يساوي رصيد الافتتاح مضافًا إليه صافي بنود الكشف.');
          const created=await api(`/api/v1/banks/${encodeURIComponent(form.elements.bankAccountId.value)}/reconciliations`,{method:'POST',body:JSON.stringify(payload)});
          try {
            const completed=await api(`/api/v1/banks/reconciliations/${encodeURIComponent(created.reconciliation.id)}/complete`,{method:'POST'});
            shell(`<h2>اكتملت المطابقة البنكية</h2><div class="cloud-success"><strong>${esc(created.reconciliation.id)}</strong><p>عدد البنود: ${esc(completed.reconciliation.lineCount)}</p><p>صافي حركة الكشف: ${esc(completed.reconciliation.statementNetMinor)} وحدة صغرى</p></div><button id="cloud-recon-again" class="cloud-primary">مطابقة جديدة</button>`,'reconciliation');document.getElementById('cloud-recon-again').onclick=reconciliation;
          } catch(completeError) { throw new Error(`تم إنشاء مسودة المطابقة ${created.reconciliation.id} لكن تعذر إكمالها: ${completeError.message}. احتفظ برقم المسودة للمراجعة.`); }
        } catch(err){error.textContent=err.message;button.disabled=false;}
      };
    } catch(err){shell(`<h2>المطابقة البنكية</h2><p class="cloud-error">${esc(err.message)}</p>`,'reconciliation');}
  }

  function openView(name) {
    const views={home,vaults,transactions,cash,invoice,customers,banks,rates,reports,closings,users,'vault-management':vaultManagement,transfers,exchanges,'customer-transfers':customerTransfers,'inter-office':interOffice,receivables,reversals,reconciliation};
    const view=views[name]; if(view) view();
  }
  async function customers(query='') {
    state.view='customers'; shell('<h2>العملاء</h2><p class="cloud-muted">جارٍ تحميل العملاء…</p>','customers');
    try {
      const data=await api(`/api/v1/customers?${new URLSearchParams({q:query,limit:'100',offset:'0'})}`);
      const rows=(data.customers||[]).map(c=>`<tr><td>${esc(c.customerNo)}</td><td><button class="cloud-quiet cloud-customer-open" data-id="${esc(c.id)}">${esc(c.name)}</button></td><td>${esc(c.phone||'—')}</td><td>${c.isActive?'نشط':'موقوف'}</td><td>${(c.balances||[]).map(b=>`${esc(b.currencyCode)}: ${esc(formatMinor(b.balanceMinor,b.currencyCode))}`).join('<br>')||'—'}</td></tr>`).join('');
      shell(`<h2>العملاء</h2>${can('customers.write')?'<button id="cloud-customer-new" class="cloud-primary">إضافة عميل</button><form id="cloud-customer-create" class="cloud-form" hidden><label>اسم العميل<input name="name" required minlength="2" maxlength="160"></label><label>الهاتف<input name="phone" maxlength="40"></label><label>رقم الهوية<input name="idNumber" maxlength="80"></label><label>ملاحظات<textarea name="notes" maxlength="1000"></textarea></label><button class="cloud-primary">حفظ العميل</button><button type="button" id="cloud-customer-cancel" class="cloud-quiet">إلغاء</button><p class="cloud-error" role="alert"></p></form>':''}<form id="cloud-customer-search" class="cloud-filter"><label>بحث بالاسم أو الرقم أو الهاتف<input name="q" value="${esc(query)}" maxlength="160"></label><button class="cloud-primary">بحث</button></form><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>رقم العميل</th><th>الاسم</th><th>الهاتف</th><th>الحالة</th><th>الأرصدة حسب العملة</th></tr></thead><tbody>${rows||'<tr><td colspan="5">لا يوجد عملاء</td></tr>'}</tbody></table></div>`,'customers');
      document.getElementById('cloud-customer-search').onsubmit=e=>{e.preventDefault();customers(e.currentTarget.elements.q.value.trim());};
      const newCustomer=document.getElementById('cloud-customer-new');
      if(newCustomer){const form=document.getElementById('cloud-customer-create');newCustomer.onclick=()=>{form.hidden=!form.hidden;};document.getElementById('cloud-customer-cancel').onclick=()=>form.hidden=true;form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button[type="submit"],button:not([type])');b.disabled=true;try{await api('/api/v1/customers',{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({name:form.elements.name.value,phone:form.elements.phone.value,idNumber:form.elements.idNumber.value,notes:form.elements.notes.value})});customers(query);}catch(err){form.querySelector('[role="alert"]').textContent=err.message;}finally{b.disabled=false;}};}
      root.querySelectorAll('.cloud-customer-open').forEach(b=>b.onclick=()=>customerStatement(b.dataset.id));
    } catch(err){shell(`<h2>العملاء</h2><p class="cloud-error">${esc(err.message)}</p>`,'customers');}
  }
  async function customerStatement(id) {
    state.view='customers'; shell('<h2>كشف حساب العميل</h2><p class="cloud-muted">جارٍ تحميل الكشف…</p>','customers');
    try {
      const data=await api(`/api/v1/customers/${encodeURIComponent(id)}/statement?limit=100&offset=0`), c=data.customer||{};
      const rows=(data.statement||[]).map(m=>`<tr><td>${esc(m.businessDate)}</td><td>${esc(m.documentNo||'—')}</td><td>${esc(m.currencyCode)}</td><td class="num">${esc(formatMinor(m.amountMinor,m.currencyCode))}</td><td>${esc(m.movementKind)}</td></tr>`).join('');
      const balances=(data.balances||[]).map(b=>`<span class="cloud-pill">${esc(b.currencyCode)}: ${esc(formatMinor(b.balanceMinor,b.currencyCode))}</span>`).join(' ');
      shell(`<h2>كشف حساب: ${esc(c.name||'العميل')}</h2><p class="cloud-muted">${esc(c.customer_no||'')}</p><div class="cloud-note">الأرصدة: ${balances||'لا توجد أرصدة حالية'}</div><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>التاريخ</th><th>المستند</th><th>العملة</th><th>قيمة الحركة</th><th>نوع الحركة</th></tr></thead><tbody>${rows||'<tr><td colspan="5">لا توجد حركات</td></tr>'}</tbody></table></div><button id="cloud-customer-back" class="cloud-primary">العودة للعملاء</button>`,'customers');
      document.getElementById('cloud-customer-back').onclick=()=>customers();
    } catch(err){shell(`<h2>كشف حساب العميل</h2><p class="cloud-error">${esc(err.message)}</p><button id="cloud-customer-back" class="cloud-quiet">العودة</button>`,'customers');document.getElementById('cloud-customer-back').onclick=()=>customers();}
  }
  async function banks() {
    state.view='banks'; shell('<h2>الحسابات البنكية</h2><p class="cloud-muted">جارٍ تحميل الحسابات…</p>','banks');
    try {
      const data=await api('/api/v1/bank-accounts/managed');
      const rows=(data.bankAccounts||[]).map(b=>`<tr><td>${esc(b.code)}</td><td>${esc(b.bankName)}</td><td>${esc(b.accountLabel)}</td><td>${esc(b.currencyCode)}</td><td class="num">${esc(formatMinor(b.balanceMinor,b.currencyCode))}</td><td>${b.isActive?'نشط':'موقوف'}</td></tr>`).join('');
      shell(`<h2>الحسابات البنكية</h2>${can('banks.manage')?'<button id="cloud-bank-new" class="cloud-primary">إضافة حساب بنكي</button><form id="cloud-bank-create" class="cloud-form" hidden><label>كود الحساب<input name="code" required maxlength="30"></label><label>اسم البنك<input name="bankName" required minlength="2" maxlength="100"></label><label>اسم الحساب<input name="accountLabel" required minlength="2" maxlength="100"></label><label>العملة<input name="currencyCode" required pattern="[A-Z]{3}" maxlength="3" placeholder="USD"></label><label>الرصيد الافتتاحي (بوحدات صغرى، مثل 1250500 لـ 1250.500 TND)<input name="openingBalanceMinor" inputmode="numeric" value="0" required></label><label>سبب الرصيد الافتتاحي (إذا كان غير صفر)<input name="openingBalanceReason" maxlength="300"></label><button class="cloud-primary">حفظ الحساب</button><button type="button" id="cloud-bank-cancel" class="cloud-quiet">إلغاء</button><p class="cloud-error" role="alert"></p></form>':''}<div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>الكود</th><th>البنك</th><th>الحساب</th><th>العملة</th><th>الرصيد الدفتري</th><th>الحالة</th></tr></thead><tbody>${rows||'<tr><td colspan="6">لا توجد حسابات بنكية</td></tr>'}</tbody></table></div>`,'banks');
      const add=document.getElementById('cloud-bank-new');if(add){const form=document.getElementById('cloud-bank-create');add.onclick=()=>form.hidden=!form.hidden;document.getElementById('cloud-bank-cancel').onclick=()=>form.hidden=true;form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button:not([type])');b.disabled=true;try{await api('/api/v1/bank-accounts',{method:'POST',body:JSON.stringify({code:form.elements.code.value.trim(),bankName:form.elements.bankName.value.trim(),accountLabel:form.elements.accountLabel.value.trim(),currencyCode:form.elements.currencyCode.value.trim().toUpperCase(),openingBalanceMinor:form.elements.openingBalanceMinor.value.trim(),openingBalanceReason:form.elements.openingBalanceReason.value.trim()})});banks();}catch(err){form.querySelector('[role="alert"]').textContent=err.message;}finally{b.disabled=false;}};}
    } catch(err){shell(`<h2>الحسابات البنكية</h2><p class="cloud-error">${esc(err.message)}</p>`,'banks');}
  }
  async function rates() {
    state.view='rates'; shell('<h2>أسعار الصرف</h2><p class="cloud-muted">جارٍ تحميل الأسعار…</p>','rates');
    try {
      const data=await api('/api/v1/rates');
      const rows=(data.rates||[]).map(r=>`<tr><td>${esc(r.baseCurrency)} / ${esc(r.quoteCurrency)}</td><td class="num">${esc(r.buyRate)}</td><td class="num">${esc(r.sellRate)}</td><td>${esc(new Date(r.effectiveAt).toLocaleString('ar-EG'))}</td></tr>`).join('');
      shell(`<h2>أسعار الصرف</h2>${can('rates.write')?'<button id="cloud-rate-new" class="cloud-primary">تسجيل سعر جديد</button><form id="cloud-rate-create" class="cloud-form" hidden><label>العملة الأساسية<input name="baseCurrency" required pattern="[A-Z]{3}" maxlength="3" placeholder="USD"></label><label>العملة المقابلة<input name="quoteCurrency" required pattern="[A-Z]{3}" maxlength="3" placeholder="EGP"></label><label>سعر الشراء<input name="buyRate" required inputmode="decimal"></label><label>سعر البيع<input name="sellRate" required inputmode="decimal"></label><label>ساري من<input name="effectiveAt" type="datetime-local" required></label><button class="cloud-primary">حفظ السعر</button><button type="button" id="cloud-rate-cancel" class="cloud-quiet">إلغاء</button><p class="cloud-error" role="alert"></p></form>':''}<div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>زوج العملات</th><th>شراء</th><th>بيع</th><th>ساري منذ</th></tr></thead><tbody>${rows||'<tr><td colspan="4">لا توجد أسعار مسجلة</td></tr>'}</tbody></table></div><p class="cloud-note">تسجيل سعر جديد يضيف سجلًا تاريخيًا ولا يعدّل الأسعار السابقة.</p>`,'rates');
      const add=document.getElementById('cloud-rate-new');if(add){const form=document.getElementById('cloud-rate-create');add.onclick=()=>form.hidden=!form.hidden;document.getElementById('cloud-rate-cancel').onclick=()=>form.hidden=true;form.elements.effectiveAt.value=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button:not([type])');b.disabled=true;try{await api('/api/v1/rates',{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({baseCurrency:form.elements.baseCurrency.value.trim().toUpperCase(),quoteCurrency:form.elements.quoteCurrency.value.trim().toUpperCase(),buyRate:form.elements.buyRate.value.trim(),sellRate:form.elements.sellRate.value.trim(),effectiveAt:new Date(form.elements.effectiveAt.value).toISOString()})});rates();}catch(err){form.querySelector('[role="alert"]').textContent=err.message;}finally{b.disabled=false;}};}
    } catch(err){shell(`<h2>أسعار الصرف</h2><p class="cloud-error">${esc(err.message)}</p>`,'rates');}
  }
  async function reports() {
    state.view='reports'; shell('<h2>التقارير ولوحة المؤشرات</h2><p class="cloud-muted">جارٍ تحميل المؤشرات…</p>','reports');
    try {
      const [summary,balances]=await Promise.all([api('/api/v1/dashboard/summary'),api('/api/v1/reports/account-balances')]);
      const d=summary.documents||{}, c=summary.customers||{};
      const balanceRows=(summary.balancesByCurrency||[]).map(b=>`<tr><td>${esc(b.currencyCode)}</td><td class="num">${esc(formatMinor(b.vaultBalanceMinor,b.currencyCode))}</td><td class="num">${esc(formatMinor(b.bankBalanceMinor,b.currencyCode))}</td><td class="num">${esc(formatMinor(b.customerNetBalanceMinor,b.currencyCode))}</td></tr>`).join('');
      shell(`<h2>التقارير ولوحة المؤشرات</h2><div class="cloud-actions"><button id="cloud-report-print" class="cloud-quiet">طباعة التقرير</button></div><form id="cloud-report-export-form" class="cloud-form"><label>من تاريخ<input name="from" type="date"></label><label>إلى تاريخ<input name="to" type="date"></label><label>نوع الحساب<select name="accountKind"><option value="">كل الحسابات</option><option value="vault">الخزائن</option><option value="bank">البنوك</option><option value="customer">العملاء</option></select></label><label>معرّف الحساب (اختياري)<input name="accountId" placeholder="UUID"></label><label>العملة (اختياري)<input name="currencyCode" maxlength="3" pattern="[A-Za-z]{3}" placeholder="USD"></label><button class="cloud-primary" type="submit">تصدير كشف الحركات CSV</button><small class="cloud-muted">يدعم التصدير حتى 50000 حركة. حدّد حسابًا أو فترة عند الحاجة.</small><p class="cloud-error" role="alert"></p></form><div class="cloud-grid"><div class="cloud-stat"><b>مستندات اليوم</b><strong>${esc(d.today_documents??0)}</strong></div><div class="cloud-stat"><b>المستندات المعتمدة اليوم</b><strong>${esc(d.today_posted??0)}</strong></div><div class="cloud-stat"><b>العملاء النشطون</b><strong>${esc(c.active_customers??0)}</strong></div><div class="cloud-stat"><b>تحويلات بنكية معلقة</b><strong>${esc(summary.pendingBankTransfers??0)}</strong></div></div><h3>الأرصدة حسب العملة</h3><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>العملة</th><th>الخزائن</th><th>البنوك</th><th>صافي حسابات العملاء</th></tr></thead><tbody>${balanceRows||'<tr><td colspan="4">لا توجد أرصدة</td></tr>'}</tbody></table></div><p class="cloud-muted">إجمالي المستندات: ${esc(d.total_documents??0)} · إجمالي العملاء: ${esc(c.total_customers??0)}</p><p class="cloud-note">لا يتم جمع العملات المختلفة في إجمالي واحد.</p>`,'reports');
      document.getElementById('cloud-report-print').onclick=()=>window.print();
      document.getElementById('cloud-report-export-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget;const button=form.querySelector('button[type="submit"]');const error=form.querySelector('[role="alert"]');error.textContent='';const params=new URLSearchParams();for(const key of ['from','to','accountKind','accountId','currencyCode']){const value=String(form.elements[key].value||'').trim();if(value)params.set(key,key==='currencyCode'?value.toUpperCase():value);}if(params.has('accountId')&&!params.has('accountKind')){error.textContent='اختر نوع الحساب أولاً عند تحديد معرّف الحساب.';return;}button.disabled=true;try{const response=await fetch('/api/v1/reports/movements/export?'+params.toString(),{credentials:'same-origin',headers:{'X-Office-Id':state.officeId||''}});if(!response.ok){let message='تعذر تصدير التقرير';try{const body=await response.json();message=body.error?.message||message;}catch{}throw new Error(message);}const blob=await response.blob();const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='maadh-account-movements.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(err){error.textContent=err.message;}finally{button.disabled=false;}};
    } catch(err){shell(`<h2>التقارير ولوحة المؤشرات</h2><p class="cloud-error">${esc(err.message)}</p>`,'reports');}
  }
  async function closings() {
    state.view='closings'; shell('<h2>الإغلاقات اليومية</h2><p class="cloud-muted">جارٍ تحميل سجل الإغلاقات…</p>','closings');
    try {
      const data=await api('/api/v1/cash-closings?limit=100');
      const rows=(data.closings||[]).map(c=>`<tr><td>${esc(c.businessDate)}</td><td>${esc(c.status)}</td><td>${esc(c.vaultCount)}</td><td class="num">${esc(c.totalDifferenceMinor)}</td><td>${esc(c.closedBy||'—')}</td><td><button class="cloud-quiet cloud-closing-detail" data-id="${esc(c.id)}">التفاصيل</button></td></tr>`).join('');
      shell(`<h2>الإغلاقات اليومية</h2><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>التاريخ</th><th>الحالة</th><th>عدد الخزائن</th><th>إجمالي الفروق (بوحدات صغرى)</th><th>أغلق بواسطة</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="6">لا توجد إغلاقات</td></tr>'}</tbody></table></div>`,'closings');
      root.querySelectorAll('.cloud-closing-detail').forEach(b=>b.onclick=()=>closingDetail(b.dataset.id));
    } catch(err){shell(`<h2>الإغلاقات اليومية</h2><p class="cloud-error">${esc(err.message)}</p>`,'closings');}
  }
  async function closingDetail(id) {
    state.view='closings'; shell('<h2>تفاصيل الإغلاق</h2><p class="cloud-muted">جارٍ التحميل…</p>','closings');
    try {
      const data=await api(`/api/v1/cash-closings/${encodeURIComponent(id)}`), c=data.closing||{};
      const rows=(data.lines||[]).map(l=>`<tr><td>${esc(l.vault_code)} — ${esc(l.vault_name)}</td><td>${esc(l.currency_code)}</td><td>${esc(l.expected_minor)}</td><td>${esc(l.counted_minor)}</td><td>${esc(l.difference_minor)}</td><td>${esc(l.note||'—')}</td></tr>`).join('');
      shell(`<h2>تفاصيل إغلاق ${esc(c.business_date||'')}</h2><p class="cloud-muted">الحالة: ${esc(c.status||'')}</p><div class="cloud-actions"><button id="cloud-closing-print" class="cloud-quiet">طباعة الجرد</button>${c.status==='closed'&&can('cash_closing.reopen')?'<button id="cloud-closing-reopen" class="cloud-danger">إعادة فتح اليوم</button>':''}</div><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>الخزنة</th><th>العملة</th><th>المتوقع</th><th>المعدود</th><th>الفرق</th><th>ملاحظة</th></tr></thead><tbody>${rows||'<tr><td colspan="6">لا توجد تفاصيل</td></tr>'}</tbody></table></div><button id="cloud-closing-back" class="cloud-primary">العودة للإغلاقات</button>`,'closings');
      document.getElementById('cloud-closing-back').onclick=closings;
      document.getElementById('cloud-closing-print').onclick=()=>window.print();
      const reopen=document.getElementById('cloud-closing-reopen');if(reopen)reopen.onclick=async()=>{const reason=prompt('اكتب سبب إعادة فتح اليوم (5 أحرف على الأقل):');if(reason===null)return;if(reason.trim().length<5){alert('سبب إعادة الفتح مطلوب.');return;}reopen.disabled=true;try{await api(`/api/v1/cash-closings/${encodeURIComponent(id)}/reopen`,{method:'POST',body:JSON.stringify({reason:reason.trim()})});closingDetail(id);}catch(err){alert(err.message);reopen.disabled=false;}};
    } catch(err){shell(`<h2>تفاصيل الإغلاق</h2><p class="cloud-error">${esc(err.message)}</p><button id="cloud-closing-back" class="cloud-quiet">العودة</button>`,'closings');document.getElementById('cloud-closing-back').onclick=closings;}
  }


  async function users() {
    state.view='users'; shell('<h2>المستخدمون</h2><p class="cloud-muted">جارٍ تحميل فريق المكتب…</p>','users');
    try {
      const data=await api('/api/v1/users');
      const rows=(data.users||[]).map(u=>`<tr><td>${esc(u.username)}</td><td>${esc(u.display_name)}</td><td>${esc(u.role_name||u.role_code)}</td><td>${u.is_active?'نشط':'موقوف'}</td><td>${u.last_login_at?esc(new Date(u.last_login_at).toLocaleString('ar-EG')):'لم يسجل الدخول'}</td><td>${u.is_active && u.id!==state.user.id && can('users.manage')?`<button class="cloud-quiet cloud-user-disable" data-id="${esc(u.id)}">إيقاف</button>`:''}</td></tr>`).join('');
      shell(`<h2>مستخدمو المكتب</h2>${can('users.manage')?'<button id="cloud-user-new" class="cloud-primary">إضافة مستخدم</button><form id="cloud-user-create" class="cloud-form" hidden><label>اسم المستخدم<input name="username" required minlength="3" maxlength="40" pattern="[a-zA-Z0-9._\-]+" dir="ltr"></label><label>الاسم الظاهر<input name="displayName" required maxlength="120"></label><label>كلمة مرور مؤقتة<input name="temporaryPassword" type="password" required minlength="12" maxlength="256"></label><label>الدور<select name="role"><option value="accountant">محاسب</option><option value="auditor">مراجع</option><option value="viewer">مشاهد</option></select></label><button class="cloud-primary">إنشاء المستخدم</button><button type="button" id="cloud-user-cancel" class="cloud-quiet">إلغاء</button><p class="cloud-error" role="alert"></p><p class="cloud-note">سيُطلب من المستخدم تغيير كلمة المرور عند أول دخول.</p></form>':''}<div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>اسم الدخول</th><th>الاسم</th><th>الدور</th><th>الحالة</th><th>آخر دخول</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="6">لا يوجد مستخدمون مرتبطون بالمكتب</td></tr>'}</tbody></table></div>`,'users');
      const add=document.getElementById('cloud-user-new');if(add){const form=document.getElementById('cloud-user-create');add.onclick=()=>form.hidden=!form.hidden;document.getElementById('cloud-user-cancel').onclick=()=>form.hidden=true;form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button:not([type])');b.disabled=true;try{await api('/api/v1/users',{method:'POST',body:JSON.stringify({username:form.elements.username.value.trim(),displayName:form.elements.displayName.value.trim(),temporaryPassword:form.elements.temporaryPassword.value,role:form.elements.role.value})});users();}catch(err){form.querySelector('[role="alert"]').textContent=err.message;}finally{b.disabled=false;}};}
      root.querySelectorAll('.cloud-user-disable').forEach(b=>b.onclick=async()=>{if(!confirm('هل تريد إيقاف هذا المستخدم عن هذا المكتب؟'))return;b.disabled=true;try{await api(`/api/v1/users/${encodeURIComponent(b.dataset.id)}/deactivate`,{method:'POST'});users();}catch(err){alert(err.message);b.disabled=false;}});
    } catch(err){shell(`<h2>المستخدمون</h2><p class="cloud-error">${esc(err.message)}</p>`,'users');}
  }


  async function vaultManagement() {
    state.view='vault-management';
    if(!can('vaults.manage')) { shell('<h2>غير مسموح</h2><p class="cloud-error">ليس لديك صلاحية إدارة الخزائن.</p>','vault-management'); return; }
    shell('<h2>إدارة الخزائن</h2><p class="cloud-muted">جارٍ تحميل الخزائن…</p>','vault-management');
    try {
      const data=await api('/api/v1/vaults/managed');
      const rows=(data.vaults||[]).map(v=>`<tr><td>${esc(v.code)}<small>${esc(v.name)}</small></td><td>${esc(v.currencyCode)}</td><td class="num">${esc(formatMinor(v.balanceMinor,v.currencyCode))}</td><td>${v.isActive?'نشطة':'موقوفة'}</td><td>${v.isActive?`<button class="cloud-quiet cloud-vault-rename" data-id="${esc(v.id)}" data-name="${esc(v.name)}">تعديل الاسم</button><button class="cloud-quiet cloud-vault-disable" data-id="${esc(v.id)}">إيقاف</button>`:''}</td></tr>`).join('');
      shell(`<h2>إدارة الخزائن</h2><button id="cloud-vault-new" class="cloud-primary">إضافة خزنة</button>
        <form id="cloud-vault-create" class="cloud-form" hidden>
          <label>كود الخزنة<input name="code" required maxlength="30"></label>
          <label>اسم الخزنة<input name="name" required minlength="2" maxlength="100"></label>
          <label>العملة<input name="currencyCode" required pattern="[A-Z]{3}" maxlength="3" placeholder="USD" dir="ltr"></label>
          <label>الرصيد الافتتاحي (بوحدات صغرى، مثل 1250500 لـ 1250.500 TND)<input name="openingBalanceMinor" inputmode="numeric" value="0" required></label>
          <label>سبب الرصيد الافتتاحي<input name="openingBalanceReason" maxlength="300"></label>
          <p class="cloud-error" id="cloud-vault-error" role="alert"></p><button class="cloud-primary">حفظ الخزنة</button>
        </form>
        <div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>الخزنة</th><th>العملة</th><th>الرصيد</th><th>الحالة</th><th>الإجراءات</th></tr></thead><tbody>${rows||'<tr><td colspan="5">لا توجد خزائن</td></tr>'}</tbody></table></div>`,'vault-management');
      const form=document.getElementById('cloud-vault-create');
      document.getElementById('cloud-vault-new').onclick=()=>{form.hidden=!form.hidden;};
      let key=newIdempotencyKey();
      form.addEventListener('input',()=>key=newIdempotencyKey());
      form.addEventListener('submit',async e=>{
        e.preventDefault(); const btn=form.querySelector('button[type="submit"],button:not([type])'); const error=document.getElementById('cloud-vault-error'); error.textContent=''; btn.disabled=true;
        try {
          const payload={code:form.elements.code.value.trim(),name:form.elements.name.value.trim(),currencyCode:form.elements.currencyCode.value.trim().toUpperCase(),openingBalanceMinor:String(form.elements.openingBalanceMinor.value||'0'),openingBalanceReason:form.elements.openingBalanceReason.value.trim()||undefined};
          await api('/api/v1/vaults',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(payload)});
          vaultManagement();
        } catch(err){error.textContent=err.message;btn.disabled=false;}
      });
      root.querySelectorAll('.cloud-vault-rename').forEach(b=>b.onclick=async()=>{
        const name=prompt('اسم الخزنة الجديد',b.dataset.name); if(!name||name.trim().length<2)return;
        try{await api(`/api/v1/vaults/${encodeURIComponent(b.dataset.id)}`,{method:'PATCH',body:JSON.stringify({name:name.trim()})});vaultManagement();}
        catch(err){alert(err.message);}
      });
      root.querySelectorAll('.cloud-vault-disable').forEach(b=>b.onclick=async()=>{
        if(!confirm('تأكيد إيقاف الخزنة؟ لن ينجح الإيقاف إذا كان رصيدها غير صفري.'))return;
        try{await api(`/api/v1/vaults/${encodeURIComponent(b.dataset.id)}/deactivate`,{method:'POST',body:JSON.stringify({})});vaultManagement();}
        catch(err){alert(err.message);}
      });
    } catch(err){shell(`<h2>إدارة الخزائن</h2><p class="cloud-error">${esc(err.message)}</p>`,'vault-management');}
  }
  async function transfers() {
    state.view='transfers';
    if(!can('vaults.transfer')&&!can('banks.transfer')) { shell('<h2>غير مسموح</h2><p class="cloud-error">ليس لديك صلاحية التحويلات الداخلية.</p>','transfers'); return; }
    shell('<h2>التحويلات الداخلية</h2><p class="cloud-muted">جارٍ تحميل الحسابات…</p>','transfers');
    try {
      const [vData,bData]=await Promise.all([
        api('/api/v1/vaults/managed'),
        can('banks.read')?api('/api/v1/bank-accounts/managed'):Promise.resolve({bankAccounts:[]})
      ]);
      const vaults=vData.vaults||[], banks=bData.bankAccounts||[];
      const vaultOpts=vaults.filter(v=>v.isActive).map(v=>`<option value="${esc(v.id)}" data-currency="${esc(v.currencyCode)}">${esc(v.code)} — ${esc(v.name)} (${esc(v.currencyCode)})</option>`).join('');
      const accountOpts=[...vaults.filter(v=>v.isActive).map(v=>({kind:'vault',id:v.id,currencyCode:v.currencyCode,label:`خزنة ${v.name}`})),...banks.filter(b=>b.isActive).map(b=>({kind:'bank',id:b.id,currencyCode:b.currencyCode,label:`بنك ${b.bankName} — ${b.accountLabel}`}))].map(a=>`<option value="${esc(a.kind)}:${esc(a.id)}" data-currency="${esc(a.currencyCode)}">${esc(a.label)} (${esc(a.currencyCode)})</option>`).join('');
      shell(`<h2>التحويلات الداخلية</h2><p class="cloud-muted">تحويلات دفترية داخل المكتب؛ لا تنفذ تحويلًا مصرفيًا خارجيًا.</p>
        ${can('vaults.transfer')?`<h3>تحويل بين الخزائن</h3><form id="cloud-vault-transfer" class="cloud-form">
          <label>من خزنة<select name="fromVaultId" required>${vaultOpts}</select></label><label>إلى خزنة<select name="toVaultId" required>${vaultOpts}</select></label>
          <label>العملة<input name="currencyCode" readonly></label><label>المبلغ (بالوحدة الكبرى للعملة، مثل 12.500)<input name="amount" inputmode="decimal" required></label>
          <label>تاريخ العملية<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label><label>البيان<textarea name="note" maxlength="1000"></textarea></label>
          <p class="cloud-error" id="cloud-vault-transfer-error" role="alert"></p><button class="cloud-primary">تنفيذ تحويل الخزائن</button></form>`:''}
        ${can('banks.transfer')?`<h3>تحويل بين الخزائن والبنوك</h3><form id="cloud-bank-transfer" class="cloud-form">
          <label>من حساب<select name="from" required>${accountOpts}</select></label><label>إلى حساب<select name="to" required>${accountOpts}</select></label>
          <label>العملة<input name="currencyCode" readonly></label><label>المبلغ (بالوحدة الكبرى للعملة، مثل 12.500)<input name="amount" inputmode="decimal" required></label>
          <label>تاريخ العملية<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label><label>رقم المرجع البنكي<input name="referenceNo" maxlength="120"></label><label>البيان<textarea name="note" maxlength="1000"></textarea></label>
          <p class="cloud-error" id="cloud-bank-transfer-error" role="alert"></p><button class="cloud-primary">تنفيذ التحويل</button></form>`:''}`,'transfers');
      const vf=document.getElementById('cloud-vault-transfer');
      if(vf){
        const update=()=>{const a=vf.elements.fromVaultId.selectedOptions[0],b=vf.elements.toVaultId.selectedOptions[0];vf.elements.currencyCode.value=a?.dataset.currency||'';vf.elements.toVaultId.querySelectorAll('option').forEach(o=>o.disabled=!!a&&o.value===a.value);};
        vf.elements.fromVaultId.addEventListener('change',update);update();
        let key=newIdempotencyKey();vf.addEventListener('input',()=>key=newIdempotencyKey());
        vf.addEventListener('submit',async e=>{e.preventDefault();const btn=vf.querySelector('button');const err=document.getElementById('cloud-vault-transfer-error');err.textContent='';btn.disabled=true;try{
          const currencyCode=vf.elements.currencyCode.value;const payload={fromVaultId:vf.elements.fromVaultId.value,toVaultId:vf.elements.toVaultId.value,currencyCode,amountMinor:amountToMinor(vf.elements.amount.value,currencyCode),businessDate:vf.elements.businessDate.value,note:vf.elements.note.value.trim()};
          await api('/api/v1/transfers/vault',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(payload)});shell('<h2>تم تسجيل تحويل الخزائن</h2><p class="cloud-success">تم حفظ التحويل دفتريًا.</p><button id="cloud-transfer-again" class="cloud-primary">تحويل جديد</button>','transfers');document.getElementById('cloud-transfer-again').onclick=transfers;
        }catch(err){document.getElementById('cloud-vault-transfer-error').textContent=err.message;btn.disabled=false;}});
      }
      const bf=document.getElementById('cloud-bank-transfer');
      if(bf){
        const update=()=>{const a=bf.elements.from.selectedOptions[0],b=bf.elements.to.selectedOptions[0];bf.elements.currencyCode.value=a?.dataset.currency||'';bf.elements.to.querySelectorAll('option').forEach(o=>o.disabled=!!a&&o.value===a.value);};
        bf.elements.from.addEventListener('change',update);update();
        let key=newIdempotencyKey();bf.addEventListener('input',()=>key=newIdempotencyKey());
        bf.addEventListener('submit',async e=>{e.preventDefault();const btn=bf.querySelector('button');const err=document.getElementById('cloud-bank-transfer-error');err.textContent='';btn.disabled=true;try{
          const parse=v=>{const [kind,id]=v.split(':');return {kind,id};};const currencyCode=bf.elements.currencyCode.value;
          const payload={from:parse(bf.elements.from.value),to:parse(bf.elements.to.value),currencyCode,amountMinor:amountToMinor(bf.elements.amount.value,currencyCode),businessDate:bf.elements.businessDate.value,referenceNo:bf.elements.referenceNo.value.trim(),note:bf.elements.note.value.trim()};
          await api('/api/v1/transfers/bank',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(payload)});shell('<h2>تم تسجيل التحويل</h2><p class="cloud-success">تم حفظ التحويل الداخلي دفتريًا.</p><button id="cloud-transfer-again" class="cloud-primary">تحويل جديد</button>','transfers');document.getElementById('cloud-transfer-again').onclick=transfers;
        }catch(err){document.getElementById('cloud-bank-transfer-error').textContent=err.message;btn.disabled=false;}});
      }
    } catch(err){shell(`<h2>التحويلات الداخلية</h2><p class="cloud-error">${esc(err.message)}</p>`,'transfers');}
  }

  async function exchanges() {
    state.view='exchanges';
    const mayRead=can('currency_exchange.read'), mayCreate=can('currency_exchange.create');
    if(!mayRead&&!mayCreate){shell('<h2>غير مسموح</h2><p class="cloud-error">ليس لديك صلاحية عمليات بيع وشراء العملات.</p>','exchanges');return;}
    shell('<h2>بيع وشراء العملات</h2><p class="cloud-muted">جارٍ تحميل بيانات العملية…</p>','exchanges');
    try {
      const [lookup,vData]=await Promise.all([api('/api/v1/invoice-lookups'),api('/api/v1/vaults/managed')]);
      const customers=lookup.customers||[], currencies=lookup.currencies||[], vaults=(vData.vaults||[]).filter(v=>v.isActive);
      const customerOptions=customers.map(c=>`<option value="${esc(c.id)}">${esc(c.customerNo||'')} — ${esc(c.name)}</option>`).join('');
      const currencyOptions=currencies.map(c=>`<option value="${esc(c.code)}">${esc(c.code)}</option>`).join('');
      const vaultOptions=(code='')=>vaults.filter(v=>!code||v.currencyCode===code).map(v=>`<option value="${esc(v.id)}">${esc(v.code)} — ${esc(v.name)} (${esc(v.currencyCode)})</option>`).join('');
      let rows='';
      if(mayRead){const list=await api('/api/v1/currency-exchanges?limit=50');rows=(list.exchanges||[]).map(x=>`<tr><td>${esc(x.document_no)}</td><td>${esc(x.business_date)}</td><td>${esc(x.customer_name)}</td><td>${esc(x.direction==='sell'?'بيع':'شراء')}</td><td>${esc(x.pay_currency)} ${esc(formatMinor(x.pay_amount_minor,x.pay_currency))}</td><td>${esc(x.take_currency)} ${esc(formatMinor(x.take_amount_minor,x.take_currency))}</td><td>${esc(x.settlement)}</td></tr>`).join('');}
      shell(`<h2>بيع وشراء العملات</h2>${mayCreate?`<form id="cloud-exchange-form" class="cloud-form">
        <label>نوع العملية<select name="direction"><option value="sell">بيع عملة أجنبية للعميل</option><option value="buy">شراء عملة أجنبية من العميل</option></select></label>
        <label>طريقة التسوية<select name="settlement"><option value="cash">نقدي — خزنتان</option><option value="balance">على حساب العميل</option><option value="mixed">قبض نقدي وإضافة لحساب العميل</option></select></label>
        <label>العميل<select name="customerId" required>${customerOptions}</select></label>
        <label>عملة الدفع<select name="payCurrency" required>${currencyOptions}</select></label><label>عملة الاستلام<select name="takeCurrency" required>${currencyOptions}</select></label>
        <label>مبلغ الدفع<input name="payAmount" inputmode="decimal" required placeholder="0.000"></label><label>سعر الصرف<input name="rate" inputmode="decimal" required value="1"></label><label>مبلغ الاستلام<input name="takeAmount" inputmode="decimal" required placeholder="0.000"></label>
        <label id="exchange-pay-vault-wrap">خزنة استلام عملة الدفع<select name="payVaultId">${vaultOptions()}</select></label><label id="exchange-take-vault-wrap">خزنة صرف عملة الاستلام<select name="takeVaultId">${vaultOptions()}</select></label>
        <label>تاريخ العملية<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label><label>البيان<textarea name="note" maxlength="1000"></textarea></label>
        <p class="cloud-muted">البيع: العميل يدفع العملة المحلية ويستلم الأجنبية. الشراء: العميل يدفع الأجنبية ويستلم المحلية. التسوية على الحساب تخصم وتضيف في حساب العميل.</p>
        <p class="cloud-error" id="cloud-exchange-error" role="alert"></p><button class="cloud-primary">ترحيل العملية</button></form>`:''}
        ${mayRead?`<h3>آخر العمليات</h3><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>المستند</th><th>التاريخ</th><th>العميل</th><th>النوع</th><th>الدفع</th><th>الاستلام</th><th>التسوية</th></tr></thead><tbody>${rows||'<tr><td colspan="7">لا توجد عمليات</td></tr>'}</tbody></table></div>`:''}`,'exchanges');
      const f=document.getElementById('cloud-exchange-form'); if(!f)return;
      const update=()=>{const method=f.elements.settlement.value;document.getElementById('exchange-pay-vault-wrap').hidden=method==='balance';document.getElementById('exchange-take-vault-wrap').hidden=method!=='cash';};
      f.elements.settlement.onchange=update;update();
      let key=newIdempotencyKey();f.addEventListener('input',()=>key=newIdempotencyKey());f.addEventListener('change',()=>key=newIdempotencyKey());
      f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');const err=document.getElementById('cloud-exchange-error');err.textContent='';b.disabled=true;try{
        const payCurrency=f.elements.payCurrency.value,takeCurrency=f.elements.takeCurrency.value,settlement=f.elements.settlement.value;
        const payload={direction:f.elements.direction.value,settlement,customerId:f.elements.customerId.value,payCurrency,takeCurrency,payAmountMinor:amountToMinor(f.elements.payAmount.value,payCurrency),takeAmountMinor:amountToMinor(f.elements.takeAmount.value,takeCurrency),rate:f.elements.rate.value.trim(),businessDate:f.elements.businessDate.value,note:f.elements.note.value.trim()};
        if(settlement!=='balance')payload.payVaultId=f.elements.payVaultId.value;if(settlement==='cash')payload.takeVaultId=f.elements.takeVaultId.value;
        const result=await api('/api/v1/currency-exchanges',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(payload)});
        shell(`<h2>تم ترحيل عملية الصرف</h2><div class="cloud-success"><strong>${esc(result.document.documentNo)}</strong><p>${esc(payCurrency)} ${esc(formatMinor(payload.payAmountMinor,payCurrency))} ← ${esc(takeCurrency)} ${esc(formatMinor(payload.takeAmountMinor,takeCurrency))}</p></div><button id="exchange-again" class="cloud-primary">عملية جديدة</button>`,'exchanges');document.getElementById('exchange-again').onclick=exchanges;
      }catch(error){err.textContent=error.message;b.disabled=false;}};
    } catch(error){shell(`<h2>بيع وشراء العملات</h2><p class="cloud-error">${esc(error.message)}</p>`,'exchanges');}
  }

  async function customerTransfers() {
    state.view='customer-transfers';
    const mayRead=can('customer_transfers.read'),mayCreate=can('transactions.create');
    if(!mayRead&&!mayCreate){shell('<h2>غير مسموح</h2><p class="cloud-error">ليس لديك صلاحية حوالات العملاء.</p>','customer-transfers');return;}
    shell('<h2>حوالات العملاء</h2><p class="cloud-muted">جارٍ تحميل العملاء والعملات…</p>','customer-transfers');
    try {
      const [lookup,vaultData]=await Promise.all([api('/api/v1/invoice-lookups'),api('/api/v1/reports/account-balances').catch(()=>({}))]);
      const customers=lookup.customers||[],currencies=lookup.currencies||[];
      const opts=customers.map(c=>`<option value="${esc(c.id)}">${esc(c.customerNo||'')} — ${esc(c.name)}</option>`).join('');
      const currencyOpts=currencies.map(c=>`<option value="${esc(c.code)}">${esc(c.code)}</option>`).join('');
      shell(`<h2>حوالات العملاء بين الحسابات</h2>${mayCreate?`<form id="cloud-customer-transfer-form" class="cloud-form">
        <label>العميل المُرسل<select name="fromCustomerId" required>${opts}</select></label><label>العميل المستلم<select name="toCustomerId" required>${opts}</select></label>
        <label>عملة الخصم<select name="fromCurrency">${currencyOpts}</select></label><label>عملة الإضافة<select name="toCurrency">${currencyOpts}</select></label>
        <label>المبلغ المخصوم (بالوحدة الكبرى للعملة، مثل 12.500)<input name="amount" inputmode="decimal" required></label><label>سعر التحويل<input name="rate" inputmode="decimal" value="1" required></label><label>العمولة بالعملة المحلية (وحدات صغرى)<input name="commissionMinor" inputmode="numeric" value="0" required></label>
        <label>تاريخ الحوالة<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label><label>البيان<textarea name="note" maxlength="1000"></textarea></label>
        <label class="cloud-check"><input type="checkbox" name="overrideNegative"> السماح بتجاوز رصيد العميل المُرسل</label><label id="customer-transfer-override-reason" hidden>سبب تجاوز رصيد العميل<input name="overrideReason" maxlength="500"></label>
        <label class="cloud-check"><input type="checkbox" name="fxOverride"> السماح بتجاوز مركز العملة</label><label id="customer-transfer-fx-reason" hidden>سبب تجاوز مركز العملة<input name="fxOverrideReason" maxlength="500"></label>
        <p class="cloud-muted">العمولة تُدخل بوحدات العملة المحلية الصغرى حسب إعداد العملة. لا تسمح بالتجاوز إلا عند وجود صلاحية واعتماد موثق.</p>
        <p class="cloud-error" id="customer-transfer-error" role="alert"></p><button class="cloud-primary">تنفيذ الحوالة</button></form>`:''}
        ${mayRead?`<p class="cloud-muted">يمكن عرض تفاصيل حوالة باستخدام رقم المستند من سجل العمليات.</p>`:''}`,'customer-transfers');
      const f=document.getElementById('cloud-customer-transfer-form');if(!f)return;
      f.elements.overrideNegative.onchange=()=>document.getElementById('customer-transfer-override-reason').hidden=!f.elements.overrideNegative.checked;
      f.elements.fxOverride.onchange=()=>document.getElementById('customer-transfer-fx-reason').hidden=!f.elements.fxOverride.checked;
      let key=newIdempotencyKey();f.addEventListener('input',()=>key=newIdempotencyKey());f.addEventListener('change',()=>key=newIdempotencyKey());
      f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');const err=document.getElementById('customer-transfer-error');err.textContent='';b.disabled=true;try{
        const fromCurrency=f.elements.fromCurrency.value,toCurrency=f.elements.toCurrency.value;
        const payload={fromCustomerId:f.elements.fromCustomerId.value,toCustomerId:f.elements.toCustomerId.value,fromCurrency,toCurrency,amountMinor:amountToMinor(f.elements.amount.value,fromCurrency),rate:f.elements.rate.value.trim(),commissionMinor:Number(f.elements.commissionMinor.value||0),businessDate:f.elements.businessDate.value,note:f.elements.note.value.trim(),overrideNegative:f.elements.overrideNegative.checked,overrideReason:f.elements.overrideReason.value.trim(),fxOverride:f.elements.fxOverride.checked,fxOverrideReason:f.elements.fxOverrideReason.value.trim()};
        const result=await api('/api/v1/customer-transfers',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(payload)});
        shell(`<h2>تم تنفيذ حوالة العملاء</h2><div class="cloud-success"><strong>${esc(result.document?.documentNo||'تم الترحيل')}</strong><p>المبلغ المخصوم: ${esc(fromCurrency)} ${esc(formatMinor(payload.amountMinor,fromCurrency))}</p><p>المبلغ المضاف: ${esc(toCurrency)} ${esc(formatMinor(result.document?.receivedMinor||'—',toCurrency))}</p></div><button id="customer-transfer-again" class="cloud-primary">حوالة جديدة</button>`,'customer-transfers');document.getElementById('customer-transfer-again').onclick=customerTransfers;
      }catch(error){err.textContent=error.message;b.disabled=false;}};
    }catch(error){shell(`<h2>حوالات العملاء</h2><p class="cloud-error">${esc(error.message)}</p>`,'customer-transfers');}
  }

  async function interOffice() {
    state.view='inter-office';
    const mayRead=can('inter_office_transfers.read'),maySend=can('inter_office_transfers.send'),mayReceive=can('inter_office_transfers.receive');
    if(!mayRead&&!maySend&&!mayReceive){shell('<h2>غير مسموح</h2><p class="cloud-error">ليس لديك صلاحية تحويلات المكاتب.</p>','inter-office');return;}
    shell('<h2>تحويلات المكاتب</h2><p class="cloud-muted">جارٍ تحميل التحويلات والخزائن…</p>','inter-office');
    try {
      const [list,vData]=await Promise.all([mayRead?api('/api/v1/inter-office-transfers?direction=all&limit=100'):Promise.resolve({transfers:[]}),mayReceive?api('/api/v1/vaults/managed'):Promise.resolve({vaults:[]})]);
      const transfers=list.transfers||[],vaults=(vData.vaults||[]).filter(v=>v.isActive);
      const rows=transfers.map(t=>`<tr><td>${esc(t.document_no)}</td><td>${esc(t.from_office_name)} ← ${esc(t.to_office_name)}</td><td>${esc(t.currency_code)} ${esc(formatMinor(t.amount_minor,t.currency_code))}</td><td>${esc(t.sender_status)} / ${esc(t.receiver_status)}</td><td>${t.receiver_status==='pending'&&mayReceive&&t.to_office_id===state.officeId?`<button class="cloud-primary inter-office-receive" data-id="${esc(t.document_id)}" data-currency="${esc(t.currency_code)}">تأكيد الاستلام</button>`:''}</td></tr>`).join('');
      const targetOffices=state.offices.filter(o=>o.id!==state.officeId&&o.permissions.includes('inter_office_transfers.receive'));
      const vaultOpts=vaults.map(v=>`<option value="${esc(v.id)}" data-currency="${esc(v.currencyCode)}">${esc(v.code)} — ${esc(v.name)} (${esc(v.currencyCode)})</option>`).join('');
      shell(`<h2>تحويلات المكاتب</h2>${maySend?`<form id="inter-office-send-form" class="cloud-form"><h3>إرسال تحويل</h3><label>المكتب المستلم<select name="toOfficeId" required>${targetOffices.map(o=>`<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></label><label>خزنة الإرسال<select name="fromVaultId" required>${vaultOpts}</select></label><label>العملة<input name="currencyCode" readonly></label><label>المبلغ (بالوحدة الكبرى للعملة، مثل 12.500)<input name="amount" inputmode="decimal" required></label><label>تاريخ الإرسال<input name="businessDate" type="date" value="${esc(localDateInput())}" required></label><label>رقم المرجع<input name="referenceNo" maxlength="120"></label><label>البيان<textarea name="note" maxlength="1000"></textarea></label><p class="cloud-error" id="inter-office-send-error" role="alert"></p><button class="cloud-primary">إرسال التحويل</button></form>`:''}
        ${mayRead?`<h3>سجل التحويلات</h3><div class="cloud-table-wrap"><table class="cloud-table"><thead><tr><th>المستند</th><th>من / إلى</th><th>المبلغ</th><th>حالة الإرسال / الاستلام</th><th>الإجراء</th></tr></thead><tbody>${rows||'<tr><td colspan="5">لا توجد تحويلات</td></tr>'}</tbody></table></div>`:''}`,'inter-office');
      const f=document.getElementById('inter-office-send-form');if(f){const update=()=>{f.elements.currencyCode.value=f.elements.fromVaultId.selectedOptions[0]?.dataset.currency||'';};f.elements.fromVaultId.onchange=update;update();let key=newIdempotencyKey();f.addEventListener('input',()=>key=newIdempotencyKey());f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');const err=document.getElementById('inter-office-send-error');err.textContent='';b.disabled=true;try{const currencyCode=f.elements.currencyCode.value;const payload={toOfficeId:f.elements.toOfficeId.value,fromVaultId:f.elements.fromVaultId.value,currencyCode,amountMinor:amountToMinor(f.elements.amount.value,currencyCode),businessDate:f.elements.businessDate.value,referenceNo:f.elements.referenceNo.value.trim(),note:f.elements.note.value.trim()};await api('/api/v1/inter-office-transfers',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(payload)});interOffice();}catch(error){err.textContent=error.message;b.disabled=false;}};}
      root.querySelectorAll('.inter-office-receive').forEach(button=>button.onclick=async()=>{const id=button.dataset.id;const requiredCurrency=button.dataset.currency;const eligibleVaults=vaults.filter(v=>v.currencyCode===requiredCurrency);const choices=eligibleVaults.map(v=>({id:v.id,label:`${v.code} — ${v.name} (${v.currencyCode})`}));const choice=prompt('أدخل رقم الخزنة المختارة من القائمة:\n'+choices.map((v,i)=>`${i+1}. ${v.label}`).join('\n'));const index=Number(choice)-1;if(!Number.isInteger(index)||!choices[index])return;const selected=eligibleVaults.find(v=>v.id===choices[index].id);try{await api(`/api/v1/inter-office-transfers/${encodeURIComponent(id)}/receive`,{method:'POST',headers:{'Idempotency-Key':newIdempotencyKey()},body:JSON.stringify({toVaultId:selected.id,receivedBusinessDate:localDateInput(),note:'تم الاستلام من الواجهة المركزية'})});interOffice();}catch(error){alert(error.message);}});
    }catch(error){shell(`<h2>تحويلات المكاتب</h2><p class="cloud-error">${esc(error.message)}</p>`,'inter-office');}
  }

  async function logout() {
    try { await api('/api/v1/auth/logout',{method:'POST'}); } catch (_) { /* expired sessions are cleared by server/browser */ }
    login('تم تسجيل الخروج.');
  }
  // ---- Central first-time setup -------------------------------------------------------------------------
  // Boot order: the setup status is checked first, so the login form is never drawn before the answer is known.
  // A status failure shows a retry state (never the login form, never the setup form). The bootstrap secret is
  // typed by the operator, sent only in the x-bootstrap-secret header, and cleared from the form on send.
  // Currencies and digit limits mirror the active rows of migration 002 (TND and USD; LYD is inactive).
  const SETUP_CURRENCIES = [{ code: 'TND', name: 'دينار تونسي', minorUnit: 3 }, { code: 'USD', name: 'دولار أمريكي', minorUnit: 2 }];
  const SETUP_PATTERNS = { officeCode: /^[A-Za-z0-9_-]{2,16}$/, phone: /^\+?[0-9 ()-]{6,24}$/, username: /^[A-Za-z0-9._-]{3,40}$/, amount: /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/ };
  const SETUP_SECRET_FIELDS = ['bootstrapSecret', 'adminPassword', 'adminPasswordConfirm'];
  async function fetchSetupStatus() {
    const response = await fetch('/api/v1/setup/status', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data.setupRequired !== 'boolean') {
      const error = new Error('setup status unavailable');
      error.status = response.status;
      error.code = data?.error?.code || '';
      throw error;
    }
    return data.setupRequired;
  }
  // Entry point after boot: status first, then the session. Every failure except "not signed in" lands on retry.
  async function route() {
    frame('<p class="cloud-muted cloud-loading" role="status">جارٍ التحقق من حالة النظام…</p>');
    let setupRequired;
    try { setupRequired = await fetchSetupStatus(); }
    catch (error) { setupUnavailable(error); return; }
    if (setupRequired) { setupScreen(); return; }
    try { await loadSession(); }
    catch (error) { if (error.status === 401) login(); else setupUnavailable(error); }
  }
  function setupUnavailable(error) {
    const message = error?.code === 'SCHEMA_NOT_READY'
      ? 'قاعدة البيانات غير جاهزة؛ يجب تشغيل الترحيلات أولاً قبل الإعداد الأولي. بعد التشغيل اضغط إعادة المحاولة.'
      : 'تعذر الاتصال بالسيرفر الآن ولم يتم فتح أي شاشة. تأكد من الاتصال ثم اضغط إعادة المحاولة.';
    frame(`<div class="cloud-brand">م</div><h1>مكتب معاذ للصرافة</h1><p class="cloud-error cloud-state-msg" role="alert">${esc(message)}</p>
      <div class="cloud-actions"><button id="cloud-status-retry" class="cloud-primary" type="button">إعادة المحاولة</button></div>`);
    document.getElementById('cloud-status-retry').addEventListener('click', () => route());
  }
  // Digits are normalised like amountToMinor (comma is a decimal separator) before the same checks as the server.
  function normaliseAmount(value) {
    return String(value ?? '').trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[,٫]/g, '.');
  }
  function readSetupValues(form) {
    const v = {};
    ['officeCode', 'officeName', 'officePhone', 'commercialRegistration', 'officeAddress', 'baseCurrencyCode', 'initialVaultName', 'adminName', 'adminUsername'].forEach((k) => { v[k] = String(form.elements[k].value || '').trim(); });
    v.initialVaultOpeningBalance = normaliseAmount(form.elements.initialVaultOpeningBalance.value);
    return v;
  }
  // Returns the first Arabic problem with the non-secret fields, or '' when they all pass.
  function setupProblem(form, v) {
    const currency = SETUP_CURRENCIES.find((c) => c.code === v.baseCurrencyCode);
    if (!SETUP_PATTERNS.officeCode.test(v.officeCode)) return 'رمز المكتب: حروف إنجليزية وأرقام وشرطة فقط، من 2 إلى 16 حرفاً';
    if (v.officeName.length < 2 || v.officeName.length > 120) return 'اكتب اسم المكتب أو الشركة (من حرفين إلى 120 حرفاً)';
    if (v.officePhone && !SETUP_PATTERNS.phone.test(v.officePhone)) return 'رقم الهاتف غير صحيح: أرقام ومسافات والرمز + فقط';
    if (v.commercialRegistration.length > 60) return 'السجل التجاري أطول من 60 حرفاً';
    if (v.officeAddress.length > 200) return 'العنوان أطول من 200 حرف';
    if (!currency) return 'اختر عملة أساسية من القائمة';
    if (v.initialVaultName.length < 2 || v.initialVaultName.length > 100) return 'اكتب اسم الخزنة الأولى (من حرفين إلى 100 حرف)';
    if (!SETUP_PATTERNS.amount.test(v.initialVaultOpeningBalance)) return 'الرصيد الافتتاحي: أرقام فقط، صفر أو أكثر، بنقطة عشرية واحدة';
    if (v.initialVaultOpeningBalance.includes('.') && v.initialVaultOpeningBalance.split('.')[1].replace(/0+$/, '').length > currency.minorUnit) {
      return `الرصيد الافتتاحي: حتى ${currency.minorUnit} منازل عشرية لهذه العملة`;
    }
    if (v.adminName.length < 2 || v.adminName.length > 120) return 'اكتب الاسم الكامل للمدير (من حرفين إلى 120 حرفاً)';
    if (!SETUP_PATTERNS.username.test(v.adminUsername)) return 'اسم المستخدم: حروف إنجليزية وأرقام و . _ - فقط، من 3 إلى 40 حرفاً';
    const password = form.elements.adminPassword.value;
    if (password.length < 12 || password.length > 256) return 'كلمة المرور يجب أن تكون 12 حرفاً على الأقل';
    if (password !== form.elements.adminPasswordConfirm.value) return 'تأكيد كلمة المرور غير مطابق';
    const secretLength = form.elements.bootstrapSecret.value.length;
    if (secretLength < 32 || secretLength > 256) return 'رمز الإعداد يجب أن يكون 32 حرفاً على الأقل';
    return '';
  }
  function clearSetupSecrets(form) {
    SETUP_SECRET_FIELDS.forEach((name) => { form.elements[name].value = ''; });
  }
  // The secret travels only in this header. The request has no query string, no body field and no storage.
  async function postBootstrap(secret, payload) {
    try {
      const response = await fetch('/api/v1/setup/bootstrap', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'x-bootstrap-secret': secret },
        body: JSON.stringify(payload)
      });
      const data = await response.json().catch(() => ({}));
      return { status: response.status, code: data?.error?.code || '' };
    } catch (_) {
      return { status: 0, code: 'NETWORK' };
    }
  }
  // Maps every server outcome to an Arabic message. "retry" keeps the form open; "stop" disables it.
  function setupOutcome(result) {
    const key = `${result.status}:${result.code}`;
    const table = {
      '0:NETWORK': ['retry', 'تعذر الوصول إلى السيرفر ولم نعرف نتيجة الإرسال. قبل إعادة المحاولة جرّب تسجيل الدخول بحساب المدير؛ إذا لم يعمل فأعد الإعداد.'],
      '400:INVALID_BOOTSTRAP_DATA': ['retry', 'راجع البيانات المدخلة؛ بعض الحقول لا تطابق الشروط المطلوبة.'],
      '403:BOOTSTRAP_REJECTED': ['retry', 'رمز الإعداد غير صحيح. أعد إدخاله بدقة. المحاولات محدودة، ولم يتم حفظ أي بيانات.'],
      '403:ORIGIN_REJECTED': ['stop', 'هذا العنوان غير مسموح للإعداد. افتح الموقع من عنوانه الرسمي.'],
      '404:NOT_FOUND': ['stop', 'الإعداد الأولي معطل على هذا السيرفر لأن رمز الإعداد غير مضبوط في إعدادات الاستضافة. راجع مسؤول النظام.'],
      '409:BOOTSTRAP_ALREADY_USED': ['stop', 'تم إعداد النظام بالفعل. اضغط إعادة فحص الحالة ثم سجّل الدخول بحساب المدير.'],
      '409:SETUP_INCONSISTENT': ['stop', 'توجد بيانات إعداد جزئية في قاعدة البيانات، ولم يتم تعديل أي شيء. لا تعد المحاولة؛ تواصل مع الدعم الفني.'],
      '409:BOOTSTRAP_FAILED': ['retry', 'تعذر إتمام الإعداد ولم يتم إنشاء أي بيانات. أعد المحاولة، وإذا تكرر الخطأ تواصل مع الدعم الفني.'],
      '422:CURRENCY_UNAVAILABLE': ['retry', 'العملة الأساسية المختارة غير متاحة للتشغيل. اختر عملة أخرى.'],
      '503:SETUP_UNAVAILABLE': ['retry', 'قاعدة البيانات غير متاحة الآن ولم يتم إنشاء أي بيانات. أعد المحاولة بعد قليل.'],
      '503:SCHEMA_NOT_READY': ['stop', 'قاعدة البيانات غير جاهزة؛ يجب تشغيل الترحيلات أولاً ثم إعادة فحص الحالة.']
    };
    if (result.status === 429) return ['stop', 'تم تجاوز عدد محاولات الإعداد المسموح بها. انتظر ساعة ثم أعد المحاولة.'];
    if (table[key]) return table[key];
    return ['retry', 'لم يكتمل الإعداد لسبب غير متوقع. أعد المحاولة بعد قليل، وإذا تكرر الخطأ تواصل مع الدعم الفني.'];
  }
  function setupScreen() {
    state.view = 'setup';
    const currencyOptions = SETUP_CURRENCIES.map((c) => `<option value="${esc(c.code)}"${c.code === 'TND' ? ' selected' : ''}>${esc(c.name)} (${esc(c.code)})</option>`).join('');
    frame(`<div class="cloud-brand">م</div><h1>الإعداد الأولي للمكتب</h1>
      <p class="cloud-muted">تنشئ هذه الشاشة المكتب والمدير الأول والخزنة الأولى مرة واحدة فقط. لا تظهر بعد اكتمال الإعداد.</p>
      <form id="cloud-setup" class="cloud-form cloud-setup-form" novalidate>
        <fieldset><legend>بيانات المكتب</legend><div class="cloud-setup-grid">
          <label>رمز المكتب<input name="officeCode" required maxlength="16" dir="ltr" placeholder="HQ" autocomplete="off" autocapitalize="characters"><small>حروف إنجليزية وأرقام وشرطة، من 2 إلى 16 حرفاً</small></label>
          <label>اسم المكتب أو الشركة<input name="officeName" required minlength="2" maxlength="120" autocomplete="organization"></label>
          <label>رقم الهاتف (اختياري)<input name="officePhone" type="tel" maxlength="24" dir="ltr" autocomplete="tel"></label>
          <label>السجل التجاري (اختياري)<input name="commercialRegistration" maxlength="60" autocomplete="off"></label>
          <label class="cloud-span-2">العنوان (اختياري)<input name="officeAddress" maxlength="200" autocomplete="street-address"></label>
          <label>العملة الأساسية<select name="baseCurrencyCode" required>${currencyOptions}</select></label>
        </div></fieldset>
        <fieldset><legend>الخزنة الأولى</legend><div class="cloud-setup-grid">
          <label>اسم الخزنة<input name="initialVaultName" required minlength="2" maxlength="100" placeholder="مثال: الخزنة الرئيسية" autocomplete="off"></label>
          <label>الرصيد الافتتاحي (بالوحدة الكبرى للعملة)<input name="initialVaultOpeningBalance" inputmode="decimal" dir="ltr" value="0" required autocomplete="off"><small>رقم عشري بالوحدة الكبرى للعملة الأساسية، مثل 1250.500 دينار تونسي. صفر أو أكثر. ليس بالوحدات الصغرى</small></label>
        </div></fieldset>
        <fieldset><legend>حساب المدير الأول</legend><div class="cloud-setup-grid">
          <label>الاسم الكامل<input name="adminName" required minlength="2" maxlength="120" autocomplete="name"></label>
          <label>اسم المستخدم<input name="adminUsername" required minlength="3" maxlength="40" dir="ltr" autocomplete="username" autocapitalize="off" spellcheck="false"></label>
          <label>كلمة المرور<input name="adminPassword" type="password" required minlength="12" maxlength="256" autocomplete="new-password"><small>12 حرفاً على الأقل</small></label>
          <label>تأكيد كلمة المرور<input name="adminPasswordConfirm" type="password" required minlength="12" maxlength="256" autocomplete="new-password"></label>
        </div></fieldset>
        <fieldset><legend>رمز الإعداد</legend>
          <label>رمز الإعداد الأولي<input name="bootstrapSecret" type="password" required minlength="32" maxlength="256" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false"><small>الرمز المضبوط مؤقتاً في إعدادات الاستضافة. لا يُحفظ في المتصفح ويُمسح من الشاشة بعد الإرسال.</small></label>
        </fieldset>
        <p class="cloud-error" id="cloud-setup-error" role="alert"></p>
        <div class="cloud-actions" id="cloud-setup-stop" hidden><button type="button" id="cloud-setup-recheck" class="cloud-quiet">إعادة فحص الحالة</button></div>
        <button class="cloud-primary" id="cloud-setup-submit" type="submit">إنشاء المكتب والمدير الأول</button>
      </form>
      <p class="cloud-foot">يجب فتح الموقع عبر اتصال آمن HTTPS. لا يفتح هذا الإعداد الكتابة المالية العامة.</p>`);
    const form = document.getElementById('cloud-setup');
    const errorBox = document.getElementById('cloud-setup-error');
    const submit = document.getElementById('cloud-setup-submit');
    const stopBox = document.getElementById('cloud-setup-stop');
    let inFlight = false;
    let stopped = false;
    const stop = (message) => { stopped = true; errorBox.textContent = message; submit.disabled = true; stopBox.hidden = false; };
    document.getElementById('cloud-setup-recheck').addEventListener('click', () => route());
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (inFlight || stopped) return;
      errorBox.textContent = '';
      const values = readSetupValues(form);
      const problem = setupProblem(form, values);
      if (problem) { errorBox.textContent = problem; return; }
      // The secret and both password fields leave the form before the request goes out, whatever the answer.
      const secret = form.elements.bootstrapSecret.value;
      const password = form.elements.adminPassword.value;
      clearSetupSecrets(form);
      inFlight = true;
      submit.disabled = true;
      submit.setAttribute('aria-busy', 'true');
      const result = await postBootstrap(secret, {
        officeCode: values.officeCode, officeName: values.officeName, officePhone: values.officePhone,
        commercialRegistration: values.commercialRegistration, officeAddress: values.officeAddress,
        baseCurrencyCode: values.baseCurrencyCode, adminName: values.adminName, adminUsername: values.adminUsername,
        adminPassword: password, initialVaultName: values.initialVaultName, initialVaultOpeningBalance: values.initialVaultOpeningBalance
      });
      inFlight = false;
      submit.removeAttribute('aria-busy');
      if (result.status === 201) { setupDone(); return; }
      const [mode, message] = setupOutcome(result);
      if (mode === 'stop') stop(message);
      else { errorBox.textContent = message; submit.disabled = false; }
    });
  }
  function setupDone() {
    frame(`<div class="cloud-brand">م</div><h1>تم إنشاء المكتب والمدير الأول</h1>
      <p class="cloud-note cloud-note-strong">خطوة مطلوبة قبل الاستخدام: احذف قيمة رمز الإعداد (BOOTSTRAP_SECRET) من إعدادات الاستضافة وأعد تشغيل الخدمة. بعد ذلك لن يعمل الإعداد مرة أخرى.</p>
      <p class="cloud-note">هذا الإعداد لا يفتح الكتابة المالية العامة؛ تبقى متوقفة إلى أن يتم اعتماد التشغيل صراحةً.</p>
      <p class="cloud-muted">سجّل الدخول بحساب المدير، ثم غيّر كلمة المرور عند أول دخول.</p>
      <div class="cloud-actions"><button id="cloud-setup-done" class="cloud-primary" type="button">متابعة إلى تسجيل الدخول</button></div>`);
    document.getElementById('cloud-setup-done').addEventListener('click', () => login());
  }
  async function boot() {
    if (state.booted) return;
    state.booted = true;
    document.getElementById('boot').hidden=true;
    document.getElementById('shell').hidden=true;
    await route();
  }
  window.CloudApp={boot};
})();
