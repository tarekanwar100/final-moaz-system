/* store.js — in-memory cache + business logic on top of IndexedDB.
   Every write goes to IndexedDB first, then to the cache, then to the sync outbox. */
window.Store = (function () {
  const LOCAL_FALLBACK = 'TND';

  const d = {
    settings: null,
    currencies: [], vaults: [], customers: [], rates: [], tx: [], invoices: [], transfers: [], cashCounts: [], ledger: [], banks: [], reconciliations: [], accTransfers: [], offices: [], raw: null,
  };
  let listeners = [];
  let deviceId = null;
  let online = navigator.onLine;
  let pendingEditBlocked = false;
  let recoveryInProgress = false;

  const now = () => new Date().toISOString();
  const num = (v) => Number(v) || 0;
  const live = (r) => r && !r.deleted;
  /* حذف القيم undefined من مدخلات الشاشات قبل الدمج — وإلا ألغت الحقول الفارغة المفاتيح المولّدة */
  const omitUndefined = (obj) => {
    const out = {};
    Object.keys(obj || {}).forEach((k) => { if (obj[k] !== undefined) out[k] = obj[k]; });
    return out;
  };

  function on(fn) { listeners.push(fn); return () => { listeners = listeners.filter((f) => f !== fn); }; }
  function notify() { listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } }); }

  /* ---------------- boot ---------------- */
  async function init() {
    await DB.open();
    let meta = await DB.get('meta', 'device');
    if (!meta) {
      meta = { id: 'device', device_id: U.uid(), created_at: now(), updated_at: now(), deleted: false };
      await DB.put('meta', meta);
    }
    deviceId = meta.device_id;
    await ensureOffices();
    await reload();
    await ensureUsers();
    await reload();
    restoreCurrentUser();
    window.addEventListener('online', () => { online = true; notify(); });
    window.addEventListener('offline', () => { online = false; notify(); });
    return d;
  }

  async function reload() {
    const [settingsRows, currencies, vaults, customers, rates, tx, invoices, transfers, cashCounts, ledger, banks, reconciliations, accTransfers, officeTransfers, offices, users, auditRows, bankTransferRows, swapRows] = await Promise.all([
      DB.getAll('settings'), DB.getAll('currencies'), DB.getAll('vaults'), DB.getAll('customers'),
      DB.getAll('rates'), DB.getAll('transactions'), DB.getAll('invoices'), DB.getAll('transfers'),
      DB.getAll('cashcounts'), DB.getAll('ledger'), DB.getAll('banks'), DB.getAll('reconciliations'),
      DB.getAll('acc_transfers'), DB.getAll('office_transfers'), DB.getAll('offices'), DB.getAll('users'), DB.getAll('audit'),
      DB.getAll('bank_transfers'), DB.getAll('swaps'),
    ]);
    d.settings = settingsRows.find(live) || defaultSettings();
    d.offices = offices.filter(live);
    d.users = users.filter(live);
    d.audit = auditRows;
    d.currencies = currencies.filter(live);
    d.rates = rates.filter(live);
    /* البيانات الخام لكل المكاتب — تُستخدم في النسخ الاحتياطي والتقرير المجمّع فقط */
    d.raw = {
      vaults: vaults.filter(live), customers: customers.filter(live), tx: tx.filter(live),
      invoices: invoices.filter(live), transfers: transfers.filter(live), cashCounts: cashCounts.filter(live),
      ledger: ledger.filter(live), banks: banks.filter(live), reconciliations: reconciliations.filter(live),
      accTransfers: accTransfers.filter(live),
      officeTransfers: officeTransfers.filter(live),
      bankTransfers: bankTransferRows.filter(live),
      swaps: swapRows.filter(live),
    };
    /* الحوالات بين المكاتب تخص مكتبين، فتُحفظ كاملة ويُشتق منها نصيب كل مكتب */
    d.officeTransfersAll = officeTransfers.filter(live);
    d.officeTransfers = d.officeTransfersAll.filter((x) => x.from_office_id === activeOfficeId() || x.to_office_id === activeOfficeId());
    /* كل قراءة في التطبيق مقيدة بالمكتب المختار */
    const off = activeOfficeId();
    /* المحذوف يخرج من الذاكرة: الأصل وعكسه محجوبان معاً فيبقى الرصيد صحيحاً */
    const mine = (r) => (!r.office_id || r.office_id === off) && !r.doc_removed_at;
    d.vaults = d.raw.vaults.filter(mine);
    d.customers = d.raw.customers.filter(mine);
    d.tx = d.raw.tx.filter(mine);
    d.invoices = d.raw.invoices.filter(mine);
    d.transfers = d.raw.transfers.filter(mine);
    d.cashCounts = d.raw.cashCounts.filter(mine);
    d.ledger = d.raw.ledger.filter(mine);
    d.banks = d.raw.banks.filter(mine);
    d.reconciliations = d.raw.reconciliations.filter(mine);
    d.accTransfers = d.raw.accTransfers.filter(mine);
    d.bankTransfers = d.raw.bankTransfers.filter(mine);
    d.swaps = d.raw.swaps.filter(mine);
    notify();
    return d;
  }

  function defaultSettings() {
    return {
      id: 'app', office_name: '', office_phone: '', office_address: '', logo: null,
      pin_hash: '', pin_salt: '', auto_lock_min: 10,
      local_currency: LOCAL_FALLBACK, print_size: 'a4', print_show_logo: true,
      setup_done: false, demo_loaded: false, rates_updated_at: null,
      created_at: now(), updated_at: now(), deleted: false, device_id: deviceId,
    };
  }

  /* ---------------- المكاتب (بُعد مستقل) ---------------- */
  function activeOfficeId() {
    const st = d.settings || {};
    if (st.active_office_id && (!d.offices.length || d.offices.some((o) => o.id === st.active_office_id))) return st.active_office_id;
    return d.offices.length ? d.offices[0].id : null;
  }
  function office(id) {
    const want = id || activeOfficeId();
    return d.offices.find((o) => o.id === want) || null;
  }

  /* ترحيل أول مرة: مكتب افتراضي باسم المكتب الحالي، ويُختم كل صف قائم به */
  async function ensureOffices() {
    /* Idempotent legacy migration: repair orphaned office_id rows even when an
       office record already exists (e.g. an interrupted older migration). */
    const stores = ['vaults', 'banks', 'customers', 'transactions', 'invoices', 'transfers', 'cashcounts', 'ledger', 'reconciliations', 'acc_transfers', 'swaps', 'bank_transfers'];
    const result = await DB.runAtomic(stores.concat(['sequences']), async (h) => {
      const names = ['offices', 'settings'].concat(stores, ['sequences']);
      const pairs = await Promise.all(names.map(async (name) => [name, await h.req(h.store(name).getAll())]));
      const rows = Object.fromEntries(pairs);
      const liveOffices = (rows.offices || []).filter(live);
      const st = (rows.settings || []).find(live) || defaultSettings();
      const active = liveOffices.find((o) => o.id === st.active_office_id);
      const officeRec = active || liveOffices[0] || {
        id: U.uid(), name: (st.office_name || 'المكتب الرئيسي').trim() || 'المكتب الرئيسي',
        address: st.office_address || '', phone: st.office_phone || '', license: st.office_license || '',
        logo: st.logo || null, active: true, local_currency: (st.local_currency || LOCAL_FALLBACK),
        created_at: now(), updated_at: now(), deleted: false, device_id: deviceId,
      };
      if (!liveOffices.some((o) => o.id === officeRec.id)) h.store('offices').put(officeRec);

      let repairedRows = 0;
      stores.forEach((name) => (rows[name] || []).filter((r) => !r.office_id).forEach((r) => {
        h.store(name).put(Object.assign({}, r, { office_id: officeRec.id }));
        repairedRows++;
      }));

      /* Old sequence IDs were kind:year. Preserve the larger counter if both
         old and office-scoped keys exist, then remove the legacy key. */
      const seqRows = rows.sequences || [];
      const seqById = new Map(seqRows.map((q) => [q.id, q]));
      let migratedSequences = 0;
      seqRows.forEach((q) => {
        if (typeof q.id !== 'string' || q.id.split(':').length !== 2) return;
        const targetId = officeRec.id + ':' + q.id;
        const current = seqById.get(targetId);
        const value = Math.max(Number(q.value) || 0, Number(current && current.value) || 0);
        h.store('sequences').put(Object.assign({}, current || q, { id: targetId, value, updated_at: now() }));
        h.store('sequences').delete(q.id);
        migratedSequences++;
      });

      const nextSettings = Object.assign({}, st, { active_office_id: officeRec.id });
      if (nextSettings.active_office_id !== st.active_office_id || !liveOffices.length) {
        nextSettings.updated_at = now();
        h.store('settings').put(nextSettings);
      }
      return { offices: liveOffices.length ? liveOffices : [officeRec], settings: nextSettings, repairedRows, migratedSequences };
    });
    d.offices = result.offices;
    d.settings = result.settings;
    return result;
  }

  async function upsertOffice(input) {
    const existing = input.id ? d.offices.find((o) => o.id === input.id) : null;
    const rec = Object.assign({
      id: existing ? existing.id : U.uid(), name: '', address: '', phone: '', license: '', logo: null,
      active: true, local_currency: (office() || {}).local_currency || settings().local_currency || LOCAL_FALLBACK,
      created_at: now(), deleted: false, demo: false,
    }, existing || {}, omitUndefined(input), { updated_at: now(), device_id: deviceId });
    if (!rec.id) rec.id = existing ? existing.id : U.uid();
    rec.name = (rec.name || '').trim();
    if (!rec.name) throw new Error('اسم المكتب مطلوب');
    await DB.put('offices', rec);
    await enqueue('offices', rec.id);
    if (!(d.settings || {}).active_office_id) {
      d.settings = Object.assign({}, d.settings, { active_office_id: rec.id, updated_at: now() });
      await DB.put('settings', d.settings);
    }
    await reload();
    return rec;
  }

  /* العملة المحلية للمكتب: تُثبَّت مع أول مستند، لأن تغييرها يعيد تسمية كل الأرصدة القديمة */
  function officeDocCount(id) {
    /* لا نستخدم ذاكرة المكتب النشط فقط: قرار تثبيت العملة يجب أن يرى كل مستندات المكتب
       حتى عند استدعاء الدالة لمكتب غير نشط. سجلات بيع/شراء العملة تُخزَّن كرجلين
       في transactions، لذلك تُحتسب كمستند واحد باستخدام exchange_id. */
    const raw = d.raw || {};
    const belongs = (r) => !r.office_id || r.office_id === id;
    const keys = new Set();
    const add = (rows, kind, keyOf) => (rows || []).filter(belongs).forEach((r) => {
      if (r.is_reversal) return;
      const key = keyOf ? keyOf(r) : (r.id || r.doc_no || '');
      if (key) keys.add(kind + ':' + key);
    });
    add(raw.tx || d.tx, 'tx', (r) => r.exchange_id ? 'exchange:' + r.exchange_id : r.id);
    add(raw.invoices || d.invoices, 'invoice');
    add(raw.transfers || d.transfers, 'transfer');
    add(raw.accTransfers || d.accTransfers, 'acc_transfer');
    add(raw.bankTransfers || d.bankTransfers, 'bank_transfer');
    add(raw.swaps || d.swaps, 'swap');
    (raw.officeTransfers || d.officeTransfersAll || []).forEach((r) => {
      if (r.deleted) return;
      if (r.from_office_id === id || r.to_office_id === id) keys.add('office_transfer:' + r.id);
    });
    return keys.size;
  }
  async function setOfficeLocalCurrency(id, code) {
    const targetCode = String(code || '').toUpperCase().trim();
    if (!currency(targetCode)) throw new Error('العملة غير معروفة');
    const stores = ['offices', 'transactions', 'invoices', 'transfers', 'acc_transfers', 'bank_transfers', 'swaps', 'office_transfers'];
    const result = await DB.runAtomic(stores, async (h) => {
      const names = ['offices', 'transactions', 'invoices', 'transfers', 'acc_transfers', 'bank_transfers', 'swaps', 'office_transfers'];
      const values = await Promise.all(names.map((name) => h.req(h.store(name).getAll())));
      const rows = {};
      names.forEach((name, i) => { rows[name] = values[i]; });
      const o = (rows.offices || []).find((x) => x.id === id && !x.deleted);
      if (!o) throw new Error('المكتب غير موجود');
      const cur = o.local_currency || LOCAL_FALLBACK;
      const belongs = (r) => r && (!r.office_id || r.office_id === id);
      const keys = new Set();
      const add = (list, kind, keyOf) => (list || []).filter(belongs).forEach((r) => {
        if (r.is_reversal) return;
        const key = keyOf ? keyOf(r) : (r.id || r.doc_no || '');
        if (key) keys.add(kind + ':' + key);
      });
      add(rows.transactions, 'tx', (r) => r.exchange_id ? 'exchange:' + r.exchange_id : r.id);
      add(rows.invoices, 'invoice');
      add(rows.transfers, 'transfer');
      add(rows.acc_transfers, 'acc_transfer');
      add(rows.bank_transfers, 'bank_transfer');
      add(rows.swaps, 'swap');
      (rows.office_transfers || []).forEach((r) => {
        if (r.deleted) return;
        if (r.from_office_id === id || r.to_office_id === id) keys.add('office_transfer:' + r.id);
      });
      const docs = keys.size;
      if (cur === targetCode) return { changed: false, docs };
      if (docs > 0) {
        throw new Error('لا يمكن تغيير العملة المحلية لهذا المكتب: عليه ' + docs + ' مستند. العملة المحلية تُثبَّت مع أول مستند حتى لا تُعاد تسمية الأرصدة والحركات القديمة. مكتب جديد يبدأ بالعملة التي تختارها.');
      }
      h.store('offices').put(Object.assign({}, o, { local_currency: targetCode, updated_at: now() }));
      return { changed: true, docs: 0 };
    });
    await reload();
    notify();
    return result;
  }

  async function setActiveOffice(id) {
    const o = await DB.runAtomic(['settings', 'offices'], async (h) => {
      const [officeRows, settingsRows] = await Promise.all([
        h.req(h.store('offices').getAll()), h.req(h.store('settings').getAll()),
      ]);
      const target = officeRows.find((x) => x.id === id && !x.deleted);
      if (!target) throw new Error('المكتب غير موجود');
      const current = settingsRows.find((x) => x.id === 'app') || d.settings || defaultSettings();
      const updated = Object.assign({}, current, { active_office_id: target.id, updated_at: now() });
      h.store('settings').put(updated);
      return target;
    });
    await reload();
    return o;
  }

  function officeCounts(id) {
    const raw = d.raw || {};
    const rows = (raw.tx || []).filter((r) => r.office_id === id).length + (raw.invoices || []).filter((r) => r.office_id === id).length;
    return {
      vaults: (raw.vaults || []).filter((r) => r.office_id === id).length,
      customers: (raw.customers || []).filter((r) => r.office_id === id).length,
      documents: rows,
      banks: (raw.banks || []).filter((r) => r.office_id === id).length,
    };
  }

  async function deleteOffice(id) {
    if (d.offices.length <= 1) throw new Error('لا يمكن حذف المكتب الوحيد');
    const c = officeCounts(id);
    if (c.documents || c.vaults || c.customers) throw new Error('لا يمكن حذف مكتب عليه بيانات — أبقِه وأرشفه');
    const o = office(id);
    if (!o) return false;
    await DB.put('offices', Object.assign({}, o, { deleted: true, updated_at: now() }));
    if (activeOfficeId() === id) {
      const next = d.offices.find((x) => x.id !== id);
      if (next) { d.settings = Object.assign({}, d.settings, { active_office_id: next.id }); await DB.put('settings', d.settings); }
    }
    await reload();
    return true;
  }

  /* ملخص كل مكتب لحده — يُبنى من البيانات الخام لا من المفلترة */
  function officeSummary(from, to) {
    const raw = d.raw || {};
    const date = to || U.todayISO();
    return d.offices.map((o) => {
      const inOff = (r) => r.office_id === o.id;
      const vaults = (raw.vaults || []).filter(inOff);
      const tx = (raw.tx || []).filter(inOff);
      const invoices = (raw.invoices || []).filter(inOff);
      const ledger = (raw.ledger || []).filter(inOff);
      const transfers = (raw.transfers || []).filter(inOff);
      const banks = (raw.banks || []).filter(inOff);
      const bankTransfers = raw.bankTransfers || [];
      const officeTransfers = raw.officeTransfers || [];
      const vaultBal = (v) => {
        let bal = v.opening_date && v.opening_date > date ? 0 : num(v.opening_minor);
        tx.forEach((t) => {
          if (!isOperational(t) || (t.business_date && t.business_date > date)) return;
          if (t.vault_id === v.id && isCashMove(t)) bal += t.type === 'receipt' ? num(t.amount_minor) : -num(t.amount_minor);
          if (t.lyd_vault_id === v.id && num(t.lyd_leg_minor)) bal += num(t.lyd_leg_minor);
        });
        bankTransfers.forEach((x) => {
          if (!isOperational(x) || (x.business_date && x.business_date > date)) return;
          if (x.from_kind === 'cash' && x.from_id === v.id) bal -= num(x.amount_minor);
          if (x.to_kind === 'cash' && x.to_id === v.id) bal += num(x.amount_minor);
        });
        transfers.forEach((tr) => {
          if (!isOperational(tr) || (tr.business_date && tr.business_date > date)) return;
          if (tr.from_vault === v.id) bal -= num(tr.amount_minor);
          if (tr.to_vault === v.id) bal += num(tr.received_minor);
        });
        officeTransfers.forEach((x) => {
          if (!isOperational(x) || x.kind !== 'cash') return;
          if (x.from_vault_id === v.id && x.from_status === 'sent' && (!x.business_date || x.business_date <= date)) bal -= num(x.amount_minor);
          const receivedDate = x.received_business_date || x.business_date;
          if (x.to_vault_id === v.id && x.to_status === 'received' && (!receivedDate || receivedDate <= date)) bal += num(x.amount_minor);
        });
        invoices.forEach((i) => {
          if (!isOperational(i) || (i.business_date && i.business_date > date)) return;
          if (i.settlement === 'cash' && i.vault_id === v.id) bal += num(i.total_lyd_minor);
        });
        return bal;
      };
      const cash = vaults.reduce((a, v) => a + lydEquivalent(vaultBal(v), v.currency, date), 0);
      const bankTotal = banks.reduce((a, b) => a + lydEquivalent(bankBalanceRaw(b, tx, invoices, bankTransfers, date), b.currency, date), 0);
      const map = {};
      ledger.forEach((e) => {
        /* الالتزامات في نهاية الفترة رصيد تراكمي منذ بداية الحساب، وليست حركة الفترة فقط */
        if (e.date > date) return;
        const k = (e.customer_id || e.customer_name) + '|' + e.currency;
        map[k] = (map[k] || 0) + num(e.delta_minor);
      });
      let held = 0; let owed = 0;
      Object.keys(map).forEach((k) => {
        const code = k.split('|').pop();
        if (map[k] > 0) held += lydEquivalent(map[k], code, date); else owed += lydEquivalent(-map[k], code, date);
      });
      let receipts = 0, payments = 0, docs = 0;
      tx.forEach((t) => {
        if (!isOperational(t)) return;
        if (from && t.business_date < from) return;
        if (to && t.business_date > to) return;
        docs++;
        if (t.type === 'receipt') receipts += num(t.lyd_minor); else payments += num(t.lyd_minor);
      });
      invoices.forEach((i) => {
        if (!isOperational(i)) return;
        if (from && i.business_date < from) return;
        if (to && i.business_date > to) return;
        docs++;
        if (i.settlement !== 'credit') receipts += num(i.total_lyd_minor);
      });
      return {
        office: o, cash, banks: bankTotal, held, owed, office_money: cash - held,
        receipts, payments, docs,
        vaults: vaults.length, customers: (raw.customers || []).filter(inOff).length,
      };
    });
  }

  function bankBalanceRaw(b, tx, invoices, bankTransfers, asOf) {
    let bal = b.opening_date && asOf && b.opening_date > asOf ? 0 : num(b.opening_minor);
    tx.forEach((t) => {
      if (t.bank_id !== b.id || !isOperational(t)) return;
      if (asOf && t.business_date > asOf) return;
      if ((t.bank_status || 'completed') !== 'completed') return;
      bal += t.type === 'receipt' ? num(t.amount_minor) : -num(t.amount_minor);
    });
    invoices.forEach((i) => {
      if (!isOperational(i) || (asOf && i.business_date > asOf)) return;
      if (i.settlement === 'bank' && i.bank_id === b.id) bal += num(i.total_lyd_minor);
    });
    (bankTransfers || []).forEach((x) => {
      if (!x || x.deleted || x.is_reversal || x.cancelled_at || x.doc_removed_at || (asOf && x.business_date > asOf)) return;
      if (x.from_kind === 'bank' && x.from_id === b.id) bal -= num(x.amount_minor);
      if (x.to_kind === 'bank' && x.to_id === b.id) bal += num(x.amount_minor);
    });
    return bal;
  }

  /* ---------------- helpers ---------------- */
  /* إعدادات الجهاز + بيانات المكتب المختار (الاسم والعنوان والهاتف والسجل والشعار) */
  const settings = () => {
    const s = d.settings || defaultSettings();
    const o = office();
    if (!o) return s;
    return Object.assign({}, s, {
      office_name: o.name || s.office_name,
      office_address: o.address || '',
      office_phone: o.phone || '',
      office_license: o.license || '',
      logo: o.logo || null,
    });
  };
  const localCode = () => ((office() && office().local_currency) || settings().local_currency || LOCAL_FALLBACK);
  const officeLocalCode = () => { const o = office(); return (o && o.local_currency) || null; };
  const localCurrency = () => currency(localCode()) || { code: LOCAL_FALLBACK, decimals: 2, name_ar: 'دينار تونسي', words: { one: 'دينار تونسي', sub: 'مليم' } };
  function currency(code) { return d.currencies.find((c) => c.code === code) || null; }
  function vault(id) { return d.vaults.find((v) => v.id === id) || null; }
  function customer(id) { return d.customers.find((c) => c.id === id) || null; }
  function decimalsOf(code) { const c = currency(code); return c ? Number(c.decimals) : 2; }
  function symbolOf(code) { const c = currency(code); return c ? c.symbol || c.code : code; }

  /* تحويل بين وحدتين صغيرتين بعملتين قد تختلف خاناتهما العشرية
     (rate = كم وحدة من العملة الثانية تساوي وحدة واحدة من الأولى) */
  function convertMinor(amountMinor, fromCode, toCode, rate) {
    const df = decimalsOf(fromCode); const dt = decimalsOf(toCode);
    return Math.round(num(amountMinor) * num(rate) * Math.pow(10, dt - df));
  }
  /* قيمة مبلغ بالعملة المحلية بوحداتها الصغيرة، بسعر «كم دينار لوحدة واحدة» */
  function toLyd(minor, code, rate) {
    return convertMinor(minor, code, localCode(), rate);
  }
  function nameOf(code) { const c = currency(code); return c ? c.name_ar : code; }
  function wordsOf(code) {
    const c = currency(code);
    return (c && c.words) || { one: nameOf(code), sub: '' };
  }

  function enqueue(entity, entityId, op) {
    return DB.put('outbox', {
      id: U.uid(), entity, entity_id: entityId, op: op || 'upsert', at: now(), synced: false,
      device_id: deviceId, updated_at: now(), deleted: false,
    });
  }

  /* ---------------- manual exchange rates ---------------- */
  function latestRateRow(code, dateISO) {
    const target = dateISO || U.todayISO();
    const rows = d.rates.filter((r) => r.code === code && r.source === 'manual' && r.date <= target)
      .sort((a, b) => (a.date === b.date ? String(b.created_at || b.updated_at || '').localeCompare(String(a.created_at || a.updated_at || '')) : (a.date < b.date ? 1 : -1)));
    return rows[0] || null;
  }
  function rateFor(code, dateISO) {
    const c = currency(code);
    if (!c) return { market: 0, buy: 0, sell: 0, source: 'none', date: null, override: false };
    if (code === localCode()) return { market: 1, buy: 1, sell: 1, source: 'local', date: null, override: false };
    const row = latestRateRow(code, dateISO);
    const currentLookup = !dateISO || dateISO >= U.todayISO();
    const legacyManual = !row && currentLookup && c.override_enabled && num(c.override_buy) > 0 && num(c.override_sell) > 0;
    const buy = row ? num(row.buy) : (legacyManual ? num(c.override_buy) : 0);
    const sell = row ? num(row.sell) : (legacyManual ? num(c.override_sell) : 0);
    return { market: buy > 0 && sell > 0 ? (buy + sell) / 2 : 0, buy, sell,
      source: row || legacyManual ? 'manual' : 'none', date: row ? row.date : null, override: !!row || legacyManual };
  }
  function rateHistory(code, limit) {
    return d.rates.filter((r) => r.code === code && r.source === 'manual')
      .sort((a, b) => (a.date === b.date ? String(b.created_at || b.updated_at || '').localeCompare(String(a.created_at || a.updated_at || '')) : (a.date < b.date ? 1 : -1))).slice(0, limit || 12);
  }
  async function saveManualRates(code, buyValue, sellValue) {
    requirePerm('rates.edit', 'تعديل أسعار الصرف');
    const c = currency(code);
    if (!c) throw new Error('العملة غير موجودة');
    if (code === localCode()) throw new Error('سعر العملة المحلية ثابت عند 1');
    const buy = Number(buyValue), sell = Number(sellValue);
    if (!Number.isFinite(buy) || !Number.isFinite(sell) || buy <= 0 || sell <= 0)
      throw new Error('أدخل سعري شراء وبيع صحيحين أكبر من صفر');
    if (sell < buy) throw new Error('سعر البيع يجب ألا يقل عن سعر الشراء');
    const date = U.todayISO();
    const stamp = now();
    const row = { id: U.uid(), code, date, market: Number(((buy + sell) / 2).toFixed(6)),
      buy: Number(buy.toFixed(6)), sell: Number(sell.toFixed(6)), source: 'manual',
      created_at: stamp, updated_at: stamp, deleted: false, device_id: deviceId };
    const updated = Object.assign({}, c, { override_enabled: true, override_buy: row.buy,
      override_sell: row.sell, updated_at: stamp, device_id: deviceId });
    const outboxRows = [
      { id: U.uid(), entity: 'rates', entity_id: row.id, op: 'upsert', at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false },
      { id: U.uid(), entity: 'currencies', entity_id: updated.id, op: 'upsert', at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false },
    ];
    await DB.writeAtomic(['rates', 'currencies', 'outbox'], [
      { store: 'rates', record: row }, { store: 'currencies', record: updated },
      ...outboxRows.map((record) => ({ store: 'outbox', record })),
    ]);
    await reload();
    return row;
  }
  /* ---------------- settings / master data ---------------- */
  async function saveSettings(patch) {
    const s = await DB.runAtomic(['settings'], async (h) => {
      const rows = await h.req(h.store('settings').getAll());
      const current = rows.find((x) => x.id === 'app') || defaultSettings();
      const merged = Object.assign({}, current, patch, { updated_at: now(), deleted: false, device_id: deviceId });
      if (!merged.created_at) merged.created_at = now();
      h.store('settings').put(merged);
      return merged;
    });
    d.settings = s;
    /* بيانات المكتب تُحفظ على سجل المكتب المختار أيضاً */
    const o = office();
    if (o) {
      const map = { office_name: 'name', office_address: 'address', office_phone: 'phone', office_license: 'license', logo: 'logo' };
      const upd = {};
      Object.keys(map).forEach((k) => { if (Object.prototype.hasOwnProperty.call(patch, k)) upd[map[k]] = patch[k]; });
      if (Object.keys(upd).length) {
        const rec = Object.assign({}, o, upd, { updated_at: now() });
        await DB.put('offices', rec);
        d.offices = d.offices.map((x) => (x.id === rec.id ? rec : x));
      }
    }
    notify();
    return s;
  }

  async function upsertCurrency(input) {
    const existing = input.id ? d.currencies.find((c) => c.id === input.id) : d.currencies.find((c) => c.code === input.code);
    const rec = Object.assign({
      id: existing ? existing.id : U.uid(), code: '', name_ar: '', symbol: '', decimals: 2,
      margin_buy_pct: 0.75, margin_sell_pct: 0.75, override_enabled: false, override_buy: null,
      override_sell: null, market_rate: null, rate_updated_at: null, is_local: false, active: true, sort: 99,
      words: null, created_at: now(), deleted: false, demo: false,
    }, existing || {}, omitUndefined(input), { updated_at: now(), device_id: deviceId });
    if (!rec.id) rec.id = existing ? existing.id : U.uid();
    rec.code = String(rec.code || '').toUpperCase().trim();
    if (!rec.code) throw new Error('رمز العملة مطلوب');
    if (!rec.name_ar) throw new Error('اسم العملة مطلوب');
    if (!existing && d.currencies.some((c) => c.code === rec.code)) throw new Error('هذه العملة مضافة بالفعل');
    await DB.put('currencies', rec);
    await enqueue('currencies', rec.id);
    await reload();
    return rec;
  }

  async function upsertVault(input) {
    const existing = input.id ? vault(input.id) : null;
    const rec = Object.assign({
      id: existing ? existing.id : U.uid(), name: '', currency: localCode(), opening_minor: 0,
      min_balance_minor: 0, opening_date: U.todayISO(), note: '', archived: false, office_id: activeOfficeId(), created_at: now(), deleted: false, demo: false,
    }, existing || {}, omitUndefined(input), { updated_at: now(), device_id: deviceId });
    if (!rec.id) rec.id = existing ? existing.id : U.uid();
    if (!rec.office_id) rec.office_id = activeOfficeId();
    if (!rec.name) throw new Error('اسم الخزنة مطلوب');
    if (!currency(rec.currency)) throw new Error('العملة غير معروفة');
    if (!existing) rec.opening_date = rec.opening_date || U.todayISO();
    await DB.runAtomic(['vaults', 'cashcounts', 'outbox'], async (h) => {
      const [vaultRows, countRows] = await Promise.all([
        h.req(h.store('vaults').getAll()), h.req(h.store('cashcounts').getAll()),
      ]);
      const current = existing ? vaultRows.find((x) => x.id === rec.id && snapshotBelongs(x, activeOfficeId())) : null;
      if (existing && !current) throw new Error('الخزنة لم تعد متاحة — أعد تحميل الصفحة');
      if (current) {
        const changedCurrency = current.currency !== rec.currency;
        const changedOpening = num(current.opening_minor) !== num(rec.opening_minor) || current.opening_date !== rec.opening_date;
        if (changedCurrency || changedOpening) {
          const fromDate = changedCurrency ? '' : [current.opening_date || '', rec.opening_date || ''].filter(Boolean).sort()[0] || '';
          const locks = countRows.filter((c) => c && c.closed && !c.deleted && !c.doc_removed_at &&
            snapshotBelongs(c, activeOfficeId()) && c.vault_id === rec.id &&
            (changedCurrency || !fromDate || String(c.date || '') >= fromDate));
          if (locks.length) throw new Error('لا يمكن تغيير عملة الخزنة أو رصيدها الافتتاحي بعد إغلاق أيام مرتبطة بها (' +
            locks.map((c) => c.date).join('، ') + ') — أعد فتح الإغلاقات أولاً.');
        }
      }
      h.store('vaults').put(rec);
      h.store('outbox').put({
        id: U.uid(), entity: 'vaults', entity_id: rec.id, op: 'upsert',
        at: rec.updated_at, synced: false, device_id: deviceId, updated_at: rec.updated_at, deleted: false,
      });
    });
    await reload();
    return rec;
  }

  async function upsertCustomer(input) {
    const existing = input.id ? customer(input.id) : null;
    const rec = Object.assign({
      id: existing ? existing.id : U.uid(), name: '', id_number: '', phone: '', note: '',
      office_id: activeOfficeId(), created_at: now(), deleted: false, demo: false,
    }, existing || {}, omitUndefined(input), { updated_at: now(), device_id: deviceId });
    if (!rec.id) rec.id = existing ? existing.id : U.uid();
    if (!rec.office_id) rec.office_id = activeOfficeId();
    if (!rec.name) throw new Error('اسم العميل مطلوب');
    await DB.put('customers', rec);
    await enqueue('customers', rec.id);
    await reload();
    return rec;
  }

  /* ---------------- جسر المحرك المشترك (shared/posting-engine.js) ----------------
     بناء سجلات العمليات المالية انتقل إلى الوحدة المشتركة بعد إثبات التطابق
     (Golden Master 22/22 في Node والمتصفح). هنا نبني السياق فقط؛ الوحدة نقية
     ولا تقرأ شيئاً بنفسها: كل الأسعار والمراكز والأرصدة تُمرَّر إليها. */
  function pe() { return (typeof window !== 'undefined' && window.PostingEngine) || null; }
  function peCtx(extra) {
    const base = {
      local: localCode(),
      currencies: (d.currencies || []).map((c) => ({ code: c.code, decimals: c.decimals })),
      vaults: (d.vaults || []).map((v) => ({ id: v.id, currency: v.currency, name: v.name })),
      banks: (d.banks || []).map((b) => ({ id: b.id, currency: b.currency, display_name: b.display_name })),
      customers: (d.customers || []).map((c) => ({ id: c.id, name: c.name, id_number: c.id_number || '' })),
      office_id: activeOfficeId(),
      device_id: deviceId,
    };
    return extra ? Object.assign(base, extra) : base;
  }
  function peMeta(id, no, stamp, extra) {
    return Object.assign({
      id, docNo: no, seq: Number(String(no).split('-').pop()), stamp,
      ledgerId: U.uid(), ledgerIds: [U.uid(), U.uid(), U.uid()],
      reversalId: U.uid(), device_id: deviceId,
    }, extra || {});
  }
  function peRequired() {
    const E = pe();
    if (!E) throw new Error('محرك الترحيل المشترك غير محمّل — لا يمكن تسجيل العملية');
    return E;
  }

  /* Snapshot balance helpers: callers pass rows read inside the same IndexedDB
     readwrite transaction that will commit the corresponding financial write. */
  function snapshotBelongs(row, officeId) {
    return !!row && !row.deleted && !row.doc_removed_at && (!row.office_id || row.office_id === officeId);
  }

  /* أي محضر جرد مغلق يمنع إدخال أو تعديل حركة نقدية بتاريخ ذلك اليوم أو قبله
     على الخزنة نفسها. يجب تمرير cashcounts ضمن snapshot داخل معاملة الكتابة. */
  function assertCashDayOpen(rows, officeId, businessDate, vaultIds) {
    const ids = Array.from(new Set((vaultIds || []).filter(Boolean)));
    if (!ids.length) return;
    const locks = (rows.cashcounts || []).filter((c) =>
      c && c.closed && !c.deleted && !c.doc_removed_at &&
      snapshotBelongs(c, officeId) && ids.indexOf(c.vault_id) >= 0 &&
      String(c.date || '') >= String(businessDate || '')
    );
    if (locks.length) {
      const labels = locks.map((c) => {
        const v = (rows.vaults || []).find((x) => x.id === c.vault_id);
        return (v ? v.name : 'خزنة') + ' (' + c.date + ')';
      });
      throw new Error('لا يمكن تسجيل أو تعديل حركة تؤثر على يوم مقفل: ' + labels.join('، ') + ' — أعد فتح الجرد أولاً.');
    }
  }

  /* رصيد الخزنة كما كان في تاريخ الجرد، محسوب من snapshot حديث داخل معاملة
     IndexedDB نفسها، وليس من cache النافذة. */
  function vaultBalanceFromRowsAsOf(rows, vaultId, officeId, asOf) {
    const v = (rows.vaults || []).find((x) => x.id === vaultId && snapshotBelongs(x, officeId));
    if (!v) throw new Error('الخزنة لم تعد متاحة — أعد تحميل الصفحة وحاول مرة أخرى');
    const onOrBefore = (x, field) => !asOf || !x[field] || x[field] <= asOf;
    let bal = num(v.opening_minor);
    if (v.opening_date && asOf && v.opening_date > asOf) bal = 0;
    (rows.transactions || []).filter((x) => snapshotBelongs(x, officeId) && !x.is_reversal && !x.cancelled_at && onOrBefore(x, 'business_date')).forEach((t) => {
      if (t.vault_id === vaultId && (t.settlement || 'cash') !== 'balance') bal += t.type === 'receipt' ? num(t.amount_minor) : -num(t.amount_minor);
      if (t.lyd_vault_id === vaultId && num(t.lyd_leg_minor)) bal += num(t.lyd_leg_minor);
    });
    (rows.bank_transfers || []).filter((x) => snapshotBelongs(x, officeId) && !x.is_reversal && !x.cancelled_at && onOrBefore(x, 'business_date')).forEach((x) => {
      if (x.from_kind === 'cash' && x.from_id === vaultId) bal -= num(x.amount_minor);
      if (x.to_kind === 'cash' && x.to_id === vaultId) bal += num(x.amount_minor);
    });
    (rows.transfers || []).filter((x) => snapshotBelongs(x, officeId) && !x.is_reversal && !x.cancelled_at && onOrBefore(x, 'business_date')).forEach((x) => {
      if (x.from_vault === vaultId) bal -= num(x.amount_minor);
      if (x.to_vault === vaultId) bal += num(x.received_minor);
    });
    (rows.office_transfers || []).filter((x) => x && !x.deleted && !x.is_reversal && !x.cancelled_at && !x.doc_removed_at &&
      (x.from_office_id === officeId || x.to_office_id === officeId)).forEach((x) => {
      if (x.kind !== 'cash') return;
      if (x.from_vault_id === vaultId && x.from_status === 'sent' && onOrBefore(x, 'business_date')) bal -= num(x.amount_minor);
      const receiptDate = x.received_business_date || x.business_date;
      if (x.to_vault_id === vaultId && x.to_status === 'received' && (!asOf || receiptDate <= asOf)) bal += num(x.amount_minor);
    });
    (rows.invoices || []).filter((x) => snapshotBelongs(x, officeId) && !x.is_reversal && !x.cancelled_at && onOrBefore(x, 'business_date')).forEach((i) => {
      if (i.settlement === 'cash' && i.vault_id === vaultId) bal += num(i.total_lyd_minor);
    });
    return bal;
  }
  function vaultBalanceFromRows(rows, vaultId, officeId) {
    const v = (rows.vaults || []).find((x) => x.id === vaultId && snapshotBelongs(x, officeId));
    if (!v) throw new Error('الخزنة لم تعد متاحة — أعد تحميل الصفحة وحاول مرة أخرى');
    let bal = num(v.opening_minor);
    (rows.transactions || []).filter((x) => snapshotBelongs(x, officeId) && !x.is_reversal && !x.cancelled_at).forEach((t) => {
      if (t.vault_id === vaultId && (t.settlement || 'cash') !== 'balance') bal += t.type === 'receipt' ? num(t.amount_minor) : -num(t.amount_minor);
      if (t.lyd_vault_id === vaultId && num(t.lyd_leg_minor)) bal += num(t.lyd_leg_minor);
    });
    (rows.bank_transfers || []).filter((x) => snapshotBelongs(x, officeId) && !x.is_reversal && !x.cancelled_at).forEach((x) => {
      if (x.from_kind === 'cash' && x.from_id === vaultId) bal -= num(x.amount_minor);
      if (x.to_kind === 'cash' && x.to_id === vaultId) bal += num(x.amount_minor);
    });
    (rows.transfers || []).filter((x) => snapshotBelongs(x, officeId) && !x.is_reversal && !x.cancelled_at).forEach((x) => {
      if (x.from_vault === vaultId) bal -= num(x.amount_minor);
      if (x.to_vault === vaultId) bal += num(x.received_minor);
    });
    (rows.office_transfers || []).filter((x) => x && !x.deleted && !x.is_reversal && !x.cancelled_at && !x.doc_removed_at &&
      (x.from_office_id === officeId || x.to_office_id === officeId)).forEach((x) => {
      if (x.kind !== 'cash') return;
      if (x.from_vault_id === vaultId && x.from_status === 'sent') bal -= num(x.amount_minor);
      const receiptDate = x.received_business_date || x.business_date;
      if (x.to_vault_id === vaultId && x.to_status === 'received') bal += num(x.amount_minor);
    });
    (rows.invoices || []).filter((x) => snapshotBelongs(x, officeId) && !x.is_reversal && !x.cancelled_at).forEach((i) => {
      if (i.settlement === 'cash' && i.vault_id === vaultId) bal += num(i.total_lyd_minor);
    });
    return bal;
  }
  function bankBalanceFromRows(rows, bankId, officeId, asOf) {
    const b = (rows.banks || []).find((x) => x.id === bankId && snapshotBelongs(x, officeId));
    if (!b) throw new Error('الحساب المصرفي لم يعد متاحاً — أعد تحميل الصفحة وحاول مرة أخرى');
    let bal = b.opening_date && asOf && b.opening_date > asOf ? 0 : num(b.opening_minor);
    (rows.transactions || []).filter((x) => snapshotBelongs(x, officeId)).forEach((t) => {
      if (t.bank_id !== bankId || !isOperational(t) || (t.bank_status || 'completed') !== 'completed') return;
      if (asOf && t.business_date > asOf) return;
      bal += t.type === 'receipt' ? num(t.amount_minor) : -num(t.amount_minor);
    });
    (rows.invoices || []).filter((x) => snapshotBelongs(x, officeId)).forEach((i) => {
      if (!isOperational(i) || (asOf && i.business_date > asOf)) return;
      if (i.settlement === 'bank' && i.bank_id === bankId) bal += num(i.total_lyd_minor);
    });
    (rows.bank_transfers || []).filter((x) => snapshotBelongs(x, officeId)).forEach((x) => {
      if (!isOperational(x) || (asOf && x.business_date > asOf)) return;
      if (x.from_kind === 'bank' && x.from_id === bankId) bal -= num(x.amount_minor);
      if (x.to_kind === 'bank' && x.to_id === bankId) bal += num(x.amount_minor);
    });
    return bal;
  }
  function customerBalanceFromRows(rows, customerId, code, officeId) {
    return (rows.ledger || []).filter((e) => snapshotBelongs(e, officeId) && e.customer_id === customerId && e.currency === code)
      .reduce((sum, e) => sum + num(e.delta_minor), 0);
  }
  function officePositionFromRows(rows, code, officeId) {
    let cash = 0;
    (rows.vaults || []).filter((v) => snapshotBelongs(v, officeId) && v.currency === code).forEach((v) => {
      cash += vaultBalanceFromRows(rows, v.id, officeId);
    });
    (rows.banks || []).filter((b) => snapshotBelongs(b, officeId) && b.currency === code).forEach((b) => {
      cash += bankBalanceFromRows(rows, b.id, officeId);
    });
    const held = {};
    (rows.ledger || []).filter((e) => snapshotBelongs(e, officeId) && e.currency === code).forEach((e) => {
      const key = e.customer_id || e.customer_name || 'unknown';
      held[key] = (held[key] || 0) + num(e.delta_minor);
    });
    return cash - Object.keys(held).reduce((sum, key) => sum + Math.max(0, held[key]), 0);
  }
  function assertActiveOfficeSnapshot(rows, officeId) {
    const st = (rows.settings || []).find((x) => x.id === 'app') || {};
    const offices = (rows.offices || []).filter((x) => !x.deleted);
    const selected = st.active_office_id && offices.some((x) => x.id === st.active_office_id)
      ? st.active_office_id : (offices[0] || {}).id || null;
    if (selected !== officeId) throw new Error('تغيّر المكتب النشط في نافذة أخرى — أعد تحميل الصفحة قبل تسجيل المستند.');
  }
  function assertOfficeCurrencySnapshot(rows, officeId, expectedCode) {
    assertActiveOfficeSnapshot(rows, officeId);
    const o = (rows.offices || []).find((x) => x.id === officeId && !x.deleted);
    const current = o && (o.local_currency || LOCAL_FALLBACK);
    if (!o || current !== expectedCode) {
      throw new Error('تغيّرت العملة المحلية للمكتب في نافذة أخرى — أعد تحميل الصفحة قبل تسجيل المستند.');
    }
  }

  /* ---------------- documents ---------------- */
  const DOC_PREFIX = { receipt: 'قبض', payment: 'صرف', invoice: 'فاتورة' };

  async function addTransaction(input) {
    requirePerm('money.write', 'تسجيل إيصال قبض أو صرف');
    const isBank = input.source_kind === 'bank';
    const bankRec = isBank ? bank(input.bank_id) : null;
    const v = isBank ? null : vault(input.vault_id);
    if (isBank && !bankRec) throw new Error('حساب المصرف غير موجود');
    if (!isBank && !v) throw new Error('الخزنة غير موجودة');
    const code = isBank ? bankRec.currency : v.currency;
    const dec = decimalsOf(code);
    const amount = Math.round(num(input.amount_minor));
    if (amount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
    const rate = code === localCode() ? 1 : num(input.rate);
    if (code !== localCode() && rate <= 0) throw new Error('سعر الصرف مطلوب');
    const lyd = code === localCode() ? amount : toLyd(amount, code, rate);
    const type = input.type === 'payment' ? 'payment' : 'receipt';
    const date = input.date || U.todayISO();
    const year = String(U.parseISO(date).getFullYear());
    const id = U.uid();
    const commission = Math.max(0, Math.round(num(input.commission_minor)));
    const netLyd = lyd + (type === 'payment' ? commission : -commission);
    const settlement = input.settlement === 'balance' ? 'balance' : 'cash';
    /* بلا عملة تسوية صريحة: التسوية بعملة الحركة نفسها.
       كانت تسقط للعملة المحلية فيُقيَّد 34.00 د.ت بينما الكشف يجمع 10.00 دولار — وحدتان في كشف واحد. */
    const settleCcy = input.settle_currency || code;
    /* حساب العميل بعملة الحركة نفسها أو بالعملة المحلية فقط — غير ذلك يخلط وحدتين */
    if (settleCcy !== localCode() && settleCcy !== code) {
      throw new Error('عملة حساب العميل يجب أن تكون عملة الحركة (' + code + ') أو العملة المحلية (' + localCode() + ')');
    }
    const againstInvoice = input.invoice_id ? (d.invoices.find((i) => i.id === input.invoice_id) || null) : null;
    if (input.invoice_id && !againstInvoice) throw new Error('الفاتورة غير موجودة');
    if (againstInvoice && type !== 'receipt') throw new Error('تسوية الفاتورة تكون بإيصال قبض');
    if (settlement === 'balance' && !(input.customer_id || (input.customer_name || '').trim())) {
      throw new Error('اختر عميلاً لتسجيل المبلغ على حسابه');
    }
    const settleAmount = settleCcy === localCode() ? netLyd : amount;
    /* حوالة مصرفية معلّقة على فاتورة: لا ترحيل على حساب العميل حتى تُحصَّل فعلاً */
    const bankPending = isBank && input.bank_status === 'pending';
    const hasCustomer = !!(input.customer_id || (input.customer_name || '').trim());
    /* رجل تبديل العملة النقدي يمرّ على الخزنة وحدها: العميل باع عملته واستلم مقابلها،
       فلا يبقى له رصيد عند المكتب ولا يُقيَّد على حسابه شيء */
    const noLedger = !!input.no_customer_ledger;
    const postLedger = !noLedger && (settlement === 'balance' || !!againstInvoice || hasCustomer) && !bankPending;
    const delta = postLedger ? (type === 'receipt' ? settleAmount : -settleAmount) : 0;
    let vaultShort = 0;
    let bankShort = 0;
    const lydVault = d.vaults.find((x) => x.currency === localCode()) || null;
    const lydLeg = (settlement === 'cash' && code !== localCode()) ? (type === 'receipt' ? -netLyd : netLyd) : 0;
    const holdVaultId = isBank ? null : (againstInvoice ? v.id : (settleCcy === localCode() ? (lydVault ? lydVault.id : v.id) : v.id));
    const holdBankId = postLedger && isBank ? bankRec.id : null;
    /* بناء السجل وصف الحساب في المحرك المشترك (تطابق مُثبت بالـ Golden Master) */
    const E = peRequired();
    const ctxTx = peCtx();
    let record = null;
    const { docNo } = await DB.createNumbered({
      seqId: activeOfficeId() + ':' + type + ':' + year, prefix: DOC_PREFIX[type], year,
      /* المتجران دائماً في نطاق المعاملة: الرجل قد لا يُقيَّد على الحساب لكن المحرك يبقى قادراً على الكتابة */
      fixedNo: input.postAs && input.postAs.docNo,
      extraRecords: input.auditExtra ? [{ store: 'audit', record: input.auditExtra }] : null,
      stores: ['transactions', 'ledger', 'outbox'].concat(input.auditExtra ? ['audit'] : []),
      readStores: ['offices', 'vaults', 'banks', 'transactions', 'bank_transfers', 'transfers', 'office_transfers', 'invoices', 'ledger', 'cashcounts'],
      validate: (rows) => {
        const officeId = activeOfficeId();
        assertOfficeCurrencySnapshot(rows, officeId, localCode());
        const affectedCashVaults = [];
        if (!isBank && settlement === 'cash') affectedCashVaults.push(v.id);
        if (lydLeg && lydVault) affectedCashVaults.push(lydVault.id);
        assertCashDayOpen(rows, officeId, date, affectedCashVaults);
        const currentSource = isBank
          ? (rows.banks || []).find((x) => x.id === bankRec.id && snapshotBelongs(x, officeId))
          : (rows.vaults || []).find((x) => x.id === v.id && snapshotBelongs(x, officeId));
        if (!currentSource || currentSource.currency !== code) throw new Error('مصدر الحركة لم يعد متاحاً أو تغيّرت عملته — أعد تحميل الصفحة وحاول مرة أخرى');
        if (againstInvoice) {
          const currentInvoice = (rows.invoices || []).find((x) => x.id === againstInvoice.id && snapshotBelongs(x, officeId));
          if (!currentInvoice || currentInvoice.settlement !== 'credit' || currentInvoice.cancelled_at) throw new Error('الفاتورة لم تعد قابلة للتسوية');
          if (currentInvoice.customer_id !== input.customer_id || code !== localCode()) throw new Error('بيانات عميل أو عملة تسوية الفاتورة تغيّرت — أعد تحميل الصفحة');
          const settlements = (rows.transactions || []).filter((x) => snapshotBelongs(x, officeId) && x.invoice_id === currentInvoice.id && (x.bank_status || 'completed') !== 'returned' && !x.cancelled_at && !x.is_reversal);
          const paid = settlements.filter((x) => (x.bank_status || 'completed') === 'completed').reduce((sum, x) => sum + num(x.amount_minor), 0);
          const pending = settlements.filter((x) => (x.bank_status || 'completed') === 'pending').reduce((sum, x) => sum + num(x.amount_minor), 0);
          const available = Math.max(0, num(currentInvoice.total_lyd_minor) - paid - pending);
          if (amount > available) throw new Error('المبلغ يتجاوز المتبقي المتاح بعد احتساب الحوالات المصرفية المعلّقة (' + U.fmtMoney(available, decimalsOf(localCode())) + ' ' + localCode() + ')');
        }
        if (settlement === 'balance' && delta < 0 && !input.override_negative) {
          const bal = customerBalanceFromRows(rows, input.customer_id, settleCcy, officeId);
          if (bal + delta < 0) throw new Error('رصيد العميل لا يكفي (' + U.fmtMoney(bal, decimalsOf(settleCcy)) + '). خصم الرصيد يتطلب تجاوزاً مسجّلاً بالسبب.');
        }
        if (type === 'payment' && !isBank && settlement === 'cash') {
          const vbal = vaultBalanceFromRows(rows, v.id, officeId);
          if (amount > vbal) {
            const why = String(input.override_reason == null ? '' : input.override_reason).trim();
            if (!input.override_negative) throw new Error('رصيد ' + v.name + ' لا يكفي (' + U.fmtMoney(vbal, dec) + ' ' + code + '). لو دفعت الفرق من جيبك، فعّل «تجاوز رصيد الخزنة» واكتب السبب — الرصيد يصبح سالباً ويُسجَّل باسمك.');
            if (!why) throw new Error('سبب تجاوز رصيد الخزنة مطلوب — لا يصبح الرصيد سالباً بلا سبب مكتوب');
            vaultShort = amount - vbal;
          }
        }
        if (type === 'payment' && isBank && settlement === 'cash') {
          const bbal = bankBalanceFromRows(rows, bankRec.id, officeId);
          if (amount > bbal) {
            const why = String(input.override_reason == null ? '' : input.override_reason).trim();
            if (!input.override_negative) throw new Error('رصيد ' + bankRec.display_name + ' لا يكفي (' + U.fmtMoney(bbal, dec) + ' ' + code + '). لو دفعت الفرق من جيبك، فعّل «تجاوز رصيد الحساب» واكتب السبب — الرصيد يصبح سالباً ويُسجَّل باسمك.');
            if (!why) throw new Error('سبب تجاوز رصيد الحساب مطلوب — لا يصبح الرصيد سالباً بلا سبب مكتوب');
            bankShort = amount - bbal;
          }
        }
      },
      make: (no) => {
        const writes = E.createTransaction({
          type, amount_minor: amount, rate, commission_minor: commission,
          vault_id: isBank ? null : v.id, bank_id: isBank ? bankRec.id : null,
          source_kind: isBank ? 'bank' : 'cash', bank_status: input.bank_status,
          settlement, settle_currency: settleCcy, invoice: againstInvoice,
          override_negative: !!input.override_negative, override_reason: input.override_reason,
          no_customer_ledger: noLedger,
          customer_id: input.customer_id, customer_name: input.customer_name,
          customer_id_number: input.customer_id_number, note: input.note,
          ref_no: input.ref_no, ref_date: input.ref_date, date,
        }, ctxTx, peMeta(id, no, now(), { demo: !!input.demo }));
        record = writes[0].record;
        /* العميل صار دائناً بالمبلغ: لا يُدفع له نقد محلي في نفس الحركة (وإلا حُسب مرتين) */
        if (postLedger) {
          writes.forEach((w) => {
            if (w && w.record && w.record.lyd_leg_minor) {
              w.record.lyd_leg_minor = 0;
              w.record.lyd_vault_id = null;
            }
          });
        }
        if (vaultShort > 0) {
          const u = currentUserRecord() || {};
          record.vault_override = true;
          record.vault_override_reason = String(input.override_reason || '').trim();
          record.vault_override_by = u.name || u.username || '';
          record.vault_override_at = now();
          record.vault_short_minor = vaultShort;
        }
        if (bankShort > 0) {
          const u = currentUserRecord() || {};
          record.bank_override = true;
          record.bank_override_reason = String(input.override_reason || '').trim();
          record.bank_override_by = u.name || u.username || '';
          record.bank_override_at = now();
          record.bank_short_minor = bankShort;
          /* الختم على القيد أيضاً: سبب التجاوز يبقى مع سطر الأستاذ لا مع المستند وحده */
          writes.forEach((w) => {
            if (w && w.store === 'ledger' && w.record) {
              w.record.override = true;
              w.record.override_reason = record.bank_override_reason;
            }
          });
        }
        const outboxRows = writes.map((w) => ({
          store: 'outbox', record: {
            id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
            at: now(), synced: false, device_id: deviceId, updated_at: now(), deleted: false,
          },
        }));
        return writes.concat(outboxRows);
      },
    });
    await reload();
    await logAudit({ action: 'tx.create', entity: 'transactions', entity_id: id, doc_no: record.doc_no, amount_minor: amount, currency: code, note: record.customer_name + ' · ' + (type === 'receipt' ? 'قبض' : 'صرف') + (bankPending ? ' · حوالة معلّقة' : '') });
    if (bankShort > 0) {
      await logAudit({
        action: 'bank.negative', entity: 'transactions', entity_id: id, doc_no: record.doc_no,
        amount_minor: bankShort, currency: code,
        note: 'تجاوز رصيد ' + bankRec.display_name + ' بمقدار ' + U.fmtMoney(bankShort, dec) + ' ' + code + ' — السبب: ' + record.bank_override_reason,
      });
    }
    if (vaultShort > 0) {
      await logAudit({
        action: 'vault.negative', entity: 'transactions', entity_id: id, doc_no: record.doc_no,
        amount_minor: vaultShort, currency: code,
        note: 'تجاوز رصيد ' + v.name + ' بمقدار ' + U.fmtMoney(vaultShort, dec) + ' ' + code + ' — السبب: ' + record.vault_override_reason,
      });
    }
    return record;
  }

  /* بيع وشراء العملة: مستند واحد برجلين — ما دفعه العميل وما استلمه.
     نقداً: الرجلان يمرّان على خزنتَي العملتين، وحساب العميل لا يتحرك إطلاقاً (باع عملته واستلم مقابلها).
     على حساب العميل: الرجلان يمرّان على حسابَي العميل، ولا خزنة تتحرك. */
  async function addExchange(input) {
    requirePerm('money.write', 'تسجيل عملية عملة');
    const local = localCode();
    const dir = input.direction === 'buy' ? 'buy' : 'sell';
    const cust = customer(input.customer_id);
    if (!cust) throw new Error('اختر عميلاً مسجّلاً — الحركة تُقيَّد على حسابه');
    const payCcy = String(input.pay_currency || '').toUpperCase();
    const takeCcy = String(input.take_currency || '').toUpperCase();
    if (!currency(payCcy) || !currency(takeCcy)) throw new Error('اختر عملتين معروفتين');
    if (payCcy === takeCcy) throw new Error('اختر عملتين مختلفتين');
    if (payCcy !== local && takeCcy !== local) {
      throw new Error('التبديل بين عملتين أجنبيتين يحتاج سعراً متقاطعاً — سجّله كعمليتين على العملة المحلية');
    }
    const payVault = d.vaults.find((v) => v.currency === payCcy && !v.deleted);
    const takeVault = d.vaults.find((v) => v.currency === takeCcy && !v.deleted);
    if (!payVault) throw new Error('لا توجد خزنة بعملة ' + nameOf(payCcy));
    if (!takeVault) throw new Error('لا توجد خزنة بعملة ' + nameOf(takeCcy));
    const rate = num(input.rate);
    if (!(rate > 0)) throw new Error('سعر الصرف مطلوب');
    const payAmount = Math.round(num(input.pay_amount_minor));
    if (payAmount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
    let takeAmount = Math.round(num(input.take_amount_minor));
    if (takeAmount <= 0) takeAmount = payCcy === local ? Math.round(payAmount / rate) : Math.round(payAmount * rate);
    if (takeAmount <= 0) throw new Error('المبلغ المستلم صفر — راجع المبلغ أو السعر');
    const date = input.date || U.todayISO();
    const year = String(U.parseISO(date).getFullYear());
    const settlement = ['balance', 'mixed'].includes(input.settlement) ? input.settlement : 'cash';
    const label = dir === 'sell' ? 'العميل يشتري عملة من المكتب' : 'العميل يبيع عملة للمكتب';
    const note = (input.note || '').trim() || (label + ': دفع ' + nameOf(payCcy) + ' واستلم ' + nameOf(takeCcy));
    const exchangeId = U.uid();
    const payId = U.uid();
    const takeId = U.uid();
    const stamp = now();
    const exchangeTag = {
      exchange_id: exchangeId, exchange_dir: dir, exchange_rate: rate,
      exchange_pay_currency: payCcy, exchange_take_currency: takeCcy,
      exchange_settlement: settlement, exchange_pay_settlement: settlement === 'mixed' ? 'cash' : settlement,
      exchange_take_settlement: settlement === 'mixed' ? 'balance' : settlement, exchange_label: label,
    };
    const common = {
      date, customer_id: cust.id, customer_name: cust.name, customer_id_number: cust.id_number || '',
      note, demo: !!input.demo,
    };
    const readStores = ['offices', 'vaults', 'transactions', 'bank_transfers', 'transfers', 'office_transfers', 'invoices', 'ledger', 'cashcounts'];
    let saved = null;



    const { docNo } = await DB.createNumbered({
      seqId: activeOfficeId() + ':receipt:' + year,
      prefix: DOC_PREFIX.receipt, year, fixedNo: input.postAs && input.postAs.docNo,
      stores: ['transactions', 'ledger', 'outbox'].concat(input.auditExtra ? ['audit'] : []),
      readStores,
      validate: (rows) => {
        const officeId = activeOfficeId();
        assertOfficeCurrencySnapshot(rows, officeId, localCode());
        if (settlement === 'cash') assertCashDayOpen(rows, officeId, date, [payVault.id, takeVault.id]);
        else if (settlement === 'mixed') assertCashDayOpen(rows, officeId, date, [payVault.id]);
        const currentPayVault = (rows.vaults || []).find((x) => x.id === payVault.id && snapshotBelongs(x, officeId));
        const currentTakeVault = (rows.vaults || []).find((x) => x.id === takeVault.id && snapshotBelongs(x, officeId));
        if (!currentPayVault || !currentTakeVault || currentPayVault.currency !== payCcy || currentTakeVault.currency !== takeCcy) {
          throw new Error('إحدى خزنتَي التبديل لم تعد متاحة أو تغيّرت عملتها — أعد تحميل الصفحة وحاول مرة أخرى');
        }
        if (settlement === 'cash') {
          const takeBal = vaultBalanceFromRows(rows, takeVault.id, officeId);
          if (takeAmount > takeBal) {
            throw new Error('رصيد ' + takeVault.name + ' لا يكفي (' + U.fmtMoney(takeBal, decimalsOf(takeCcy)) + ' ' + takeCcy + ') — لم يتم حفظ أي جزء من عملية التبديل.');
          }
        } else if (settlement === 'balance') {
          const customerBal = customerBalanceFromRows(rows, cust.id, payCcy, officeId);
          if (customerBal < payAmount) {
            throw new Error('رصيد العميل بعملة ' + nameOf(payCcy) + ' لا يكفي (' + U.fmtMoney(customerBal, decimalsOf(payCcy)) + ' ' + payCcy + '). لم يتم حفظ أي جزء من عملية التبديل.');
          }
        }
      },
      make: (no) => {
        const metaPay = peMeta(payId, no, stamp, { demo: !!input.demo });
        const metaTake = peMeta(takeId, no, stamp, { demo: !!input.demo });
        const paySettlement = settlement === 'mixed' ? 'cash' : settlement;
        const takeSettlement = settlement === 'mixed' ? 'balance' : settlement;
        const payWrites = peRequired().createTransaction(Object.assign({}, common, {
          type: paySettlement === 'cash' ? 'receipt' : 'payment',
          vault_id: payVault.id, source_kind: 'cash', amount_minor: payAmount,
          rate: payCcy === local ? 1 : rate, settlement: paySettlement,
          settle_currency: payCcy, no_customer_ledger: paySettlement === 'cash',
        }), peCtx(), metaPay);
        const takeWrites = peRequired().createTransaction(Object.assign({}, common, {
          type: takeSettlement === 'cash' ? 'payment' : 'receipt',
          vault_id: takeVault.id, source_kind: 'cash', amount_minor: takeAmount,
          rate: takeCcy === local ? 1 : rate, settlement: takeSettlement,
          settle_currency: takeCcy, no_customer_ledger: takeSettlement === 'cash',
        }), peCtx(), metaTake);
        const writes = payWrites.concat(takeWrites);
        writes.forEach((w) => {
          if (w.store === 'transactions') Object.assign(w.record, exchangeTag, {
            exchange_side: w.record.id === payId ? 'pay' : 'take',
            exchange_no: no,
          });
        });
        saved = {
          id: exchangeId, no, dir, rate, settlement,
          pay_currency: payCcy, take_currency: takeCcy,
          pay_amount_minor: payAmount, take_amount_minor: takeAmount,
          legs: [payId, takeId],
        };
        const outboxRows = writes.map((w) => ({
          store: 'outbox',
          record: {
            id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
            at: stamp, synced: false, device_id: deviceId,
            updated_at: stamp, deleted: false,
          },
        }));
        return writes.concat(outboxRows);
      },
      extraRecords: input.auditExtra ? [{ store: 'audit', record: input.auditExtra }] : null,
    });

    await reload();
    await logAudit({
      action: 'exchange.create', entity: 'transactions', entity_id: exchangeId, doc_no: docNo,
      amount_minor: payAmount, currency: payCcy,
      note: label + ' · ' + cust.name + ' · دفع ' + nameOf(payCcy) + ' واستلم ' + nameOf(takeCcy) + ' بسعر ' + rate,
    });
    return saved;
  }

  /* رجلَي مستند التبديل */
  function exchangeLegs(exchangeId) {
    const legs = d.tx.filter((t) => t.exchange_id === exchangeId && !t.deleted);
    if (!legs.length) return null;
    return {
      id: exchangeId, dir: legs[0].exchange_dir, no: legs[0].exchange_no,
      rate: legs[0].exchange_rate, settlement: legs[0].exchange_settlement || 'cash', legs: legs,
    };
  }

  async function addTransfer(input) {
    requirePerm('transfer.write', 'التحويل بين الخزاين');
    const from = vault(input.from_vault), to = vault(input.to_vault);
    if (!from || !to) throw new Error('اختر الخزنتين');
    if (from.id === to.id) throw new Error('لا يمكن التحويل إلى نفس الخزنة');
    const amount = Math.round(num(input.amount_minor));
    if (amount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
    const same = from.currency === to.currency;
    const rate = same ? 1 : num(input.rate);
    if (!same && rate <= 0) throw new Error('سعر التحويل مطلوب');
    const received = same ? amount : convertMinor(amount, from.currency, to.currency, rate);
    if (received <= 0) throw new Error('المبلغ المستلم صفر — راجع سعر التحويل');
    const toRate = same ? 1 : num(input.to_rate) || rate;
    const date = input.date || U.todayISO();
    const E = peRequired();
    const id = U.uid();
    let rec = null;
    /* فحص رصيد المصدر وكتابة التحويل داخل معاملة IndexedDB واحدة.
       تشمل المعاملة كل مخازن الحركات التي تدخل في رصيد الخزنة؛ لذلك لا تستطيع
       عملية صرف/نقل متزامنة أن تمرّ اعتماداً على الرصيد القديم نفسه. */
    const stores = ['vaults', 'transactions', 'bank_transfers', 'transfers', 'office_transfers', 'invoices', 'cashcounts', 'audit', 'outbox'];
    await DB.runAtomic(stores, async (h) => {
      const [settingsRows, officeRows, vaultRows, txRows, bankRows, transferRows, officeTransferRows, invoiceRows, cashCountRows] = await Promise.all([
        h.req(h.store('settings').getAll()), h.req(h.store('offices').getAll()), h.req(h.store('vaults').getAll()), h.req(h.store('transactions').getAll()),
        h.req(h.store('bank_transfers').getAll()), h.req(h.store('transfers').getAll()),
        h.req(h.store('office_transfers').getAll()), h.req(h.store('invoices').getAll()), h.req(h.store('cashcounts').getAll()),
      ]);
      const off = activeOfficeId();
      assertOfficeCurrencySnapshot({ settings: settingsRows, offices: officeRows }, off, localCode());
      const rows = { vaults: vaultRows, transactions: txRows, bank_transfers: bankRows, transfers: transferRows, office_transfers: officeTransferRows, invoices: invoiceRows, cashcounts: cashCountRows };
      assertCashDayOpen(rows, off, date, [from.id, to.id]);
      const source = vaultRows.find((v) => v.id === from.id && snapshotBelongs(v, off));
      const destination = vaultRows.find((v) => v.id === to.id && snapshotBelongs(v, off));
      if (!source || !destination) throw new Error('إحدى الخزنتين لم تعد متاحة — أعد تحميل الصفحة وحاول مرة أخرى');
      if (source.currency !== from.currency || destination.currency !== to.currency) throw new Error('تغيّرت عملة إحدى الخزنتين — أعد تحميل الصفحة وحاول مرة أخرى');
      const balance = vaultBalanceFromRows(rows, from.id, off);
      if (amount > balance) {
        throw new Error('رصيد ' + from.name + ' لا يكفي (' + U.fmtMoney(balance, decimalsOf(from.currency)) + ' ' + from.currency + ') — لا يمكن تنفيذ تحويل يُنزل الخزنة تحت الصفر.');
      }
      rec = E.createTransfer({
        from_vault: from.id, to_vault: to.id, amount_minor: amount,
        rate, to_rate: toRate, note: input.note, date,
      }, peCtx(), peMeta(id, '', now(), { demo: !!input.demo }))[0].record;
      h.store('transfers').put(rec);
      h.store('outbox').put({ id: U.uid(), entity: 'transfers', entity_id: rec.id, op: 'upsert', at: now(), synced: false, device_id: deviceId, updated_at: now(), deleted: false });
      if (input.auditExtra) h.store('audit').put(input.auditExtra);
    });
    await reload();
    await logAudit({ action: 'transfer.create', entity: 'transfers', entity_id: rec.id, amount_minor: amount, currency: from.currency, note: from.name + ' ← ' + to.name });
    return rec;
  }

  /* ---------------- الفواتير والبيع الآجل ---------------- */
  const INVOICE_SETTLE_AR = { cash: 'نقداً', bank: 'عبر مصرف', credit: 'آجل — على الحساب' };
  const INVOICE_STATE_AR = { paid: 'مسددة', partial: 'مسددة جزئياً', unpaid: 'غير مسددة', collecting: 'قيد التحصيل', cancelled: 'ملغاة' };

  /* تسويات الفاتورة: حوالة مصرفية مرتجعة لا تُعدّ تسديداً */
  function invoiceSettlements(inv, asOf) {
    /* الإيصال الملغى أو القيد العكسي لا يُحتسب تسوية حيّة */
    return d.tx.filter((t) => t.invoice_id === inv.id && (!asOf || t.business_date <= asOf) && bankStatusOf(t) !== 'returned' && !t.cancelled_at && !t.is_reversal);
  }

  /* حوالات مسجّلة على الفاتورة ولم تُحصَّل بعد (لا ترحيل على حساب العميل) */
  function invoicePendingSettlements(inv) {
    return d.tx.filter((t) => t.invoice_id === inv.id && bankStatusOf(t) === 'pending');
  }

  /* حالة الفاتورة: المسدد والمتبقي — النقدية والمصرفية تُعد مسددة عند الإصدار */
  function invoiceStatus(inv, asOf) {
    const total = num(inv.total_lyd_minor);
    if (inv && inv.cancelled_at) {
      const live0 = invoiceSettlements(inv, asOf);
      return { total, paid: 0, pending: 0, due: 0, available: 0, state: 'cancelled', settlements: live0, pendingSettlements: [] };
    }
    const live = invoiceSettlements(inv, asOf);
    const isCredit = (inv.settlement || 'cash') === 'credit';
    const collected = live.filter((t) => bankStatusOf(t) === 'completed');
    const pendingTx = live.filter((t) => bankStatusOf(t) === 'pending');
    const paid = isCredit ? collected.reduce((a, t) => a + num(t.amount_minor), 0) : total;
    const pending = isCredit ? pendingTx.reduce((a, t) => a + num(t.amount_minor), 0) : 0;
    const due = Math.max(0, total - paid);
    const available = Math.max(0, total - paid - pending);
    let state;
    if (!isCredit) state = 'paid';
    else if (pending > 0 && due > 0) state = 'collecting';
    else if (paid <= 0) state = 'unpaid';
    else if (due <= 0) state = 'paid';
    else state = 'partial';
    return { total, paid, pending, due, available, state, settlements: live, pendingSettlements: pendingTx };
  }

  async function addInvoice(input) {
    requirePerm('invoice.write', 'إصدار فاتورة');
    const lines = (input.lines || []).filter((l) => num(l.amount_minor) > 0).map((l) => {
      const dec = decimalsOf(l.currency);
      const rate = l.currency === localCode() ? 1 : num(l.rate);
      return { currency: l.currency, amount_minor: Math.round(num(l.amount_minor)), rate, decimals: dec, lyd_minor: toLyd(num(l.amount_minor), l.currency, rate) };
    });
    if (!lines.length) throw new Error('أضف سطراً واحداً على الأقل للفاتورة');
    const date = input.date || U.todayISO();
    const year = String(U.parseISO(date).getFullYear());
    const id = U.uid();
    const commission = Math.max(0, Math.round(num(input.commission_minor)));
    const total = lines.reduce((s, l) => s + l.lyd_minor, 0) + commission;
    const settlement = ['cash', 'bank', 'credit'].indexOf(input.settlement) >= 0 ? input.settlement : 'cash';
    const local = localCode();
    const lydVault = d.vaults.find((v) => v.currency === local) || null;
    let vaultRec = null; let bankRec = null;
    if (settlement === 'cash') {
      vaultRec = vault(input.vault_id) || lydVault;
      if (!vaultRec) throw new Error('لا توجد خزنة بعملة ' + nameOf(local) + ' — أضف خزنة أولاً');
      if (vaultRec.currency !== local) throw new Error('إجمالي الفاتورة بعملة ' + nameOf(local) + ' — اختر خزنة هذه العملة');
    }
    if (settlement === 'bank') {
      bankRec = bank(input.bank_id);
      if (!bankRec) throw new Error('اختر حساباً مصرفياً لتسوية الفاتورة');
      if (bankRec.currency !== local) throw new Error('إجمالي الفاتورة بعملة ' + nameOf(local) + ' — اختر حساباً مصرفياً بهذه العملة');
    }
    const custName = (input.customer_name || '').trim();
    if (settlement === 'credit' && !input.customer_id && !custName) {
      throw new Error('البيع الآجل يحتاج اسم عميل ليُسجَّل المبلغ على حسابه');
    }
    /* بناء سجل الفاتورة وصف الحساب في المحرك المشترك (تطابق مُثبت) */
    const E = peRequired();
    let record = null;
    const { docNo } = await DB.createNumbered({
      seqId: activeOfficeId() + ':invoice:' + year, prefix: DOC_PREFIX.invoice, year,
      fixedNo: input.postAs && input.postAs.docNo,
      extraRecords: input.auditExtra ? [{ store: 'audit', record: input.auditExtra }] : null,
      stores: (settlement === 'credit' ? ['invoices', 'ledger', 'outbox'] : ['invoices', 'outbox']).concat(input.auditExtra ? ['audit'] : []),
      readStores: ['offices', 'vaults', 'banks', 'cashcounts'],
      validate: (rows) => {
        const officeId = activeOfficeId();
        assertOfficeCurrencySnapshot(rows, officeId, local);
        if (settlement === 'cash') assertCashDayOpen(rows, officeId, date, [vaultRec.id]);
        if (settlement === 'cash') {
          const current = (rows.vaults || []).find((x) => x.id === vaultRec.id && snapshotBelongs(x, officeId));
          if (!current || current.currency !== local) throw new Error('خزنة الفاتورة لم تعد متاحة أو تغيّرت عملتها');
        }
        if (settlement === 'bank') {
          const current = (rows.banks || []).find((x) => x.id === bankRec.id && snapshotBelongs(x, officeId));
          if (!current || current.currency !== local) throw new Error('حساب الفاتورة المصرفي لم يعد متاحاً أو تغيّرت عملته');
        }
      },
      make: (no) => {
        const writes = E.createInvoice({
          settlement, vault_id: vaultRec ? vaultRec.id : null, bank_id: bankRec ? bankRec.id : null,
          commission_minor: commission, customer_id: input.customer_id || null, customer_name: custName,
          customer_id_number: input.customer_id_number, note: input.note,
          ref_no: input.ref_no, ref_date: input.ref_date, lines: input.lines, date,
        }, peCtx(), peMeta(id, no, now(), { demo: !!input.demo }));
        record = writes[0].record;
        return writes.concat(writes.map((w) => ({
          store: 'outbox', record: {
            id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
            at: now(), synced: false, device_id: deviceId, updated_at: now(), deleted: false,
          },
        })));
      },
    });
    await reload();
    await logAudit({ action: 'invoice.create', entity: 'invoices', entity_id: id, doc_no: record.doc_no, amount_minor: record.total_lyd_minor, currency: localCode(), note: record.customer_name + ' · ' + (INVOICE_SETTLE_AR[settlement] || '') });
    return record;
  }

  /* تسوية فاتورة آجلة: إيصال قبض مرتبط بالفاتورة يخفض ما على العميل ويحرّك النقد أو المصرف */
  async function settleInvoice(input) {
    requirePerm('invoice.write', 'تسوية فاتورة');
    const inv = d.invoices.find((i) => i.id === input.invoice_id);
    if (!inv) throw new Error('الفاتورة غير موجودة');
    if (inv.settlement !== 'credit') throw new Error('هذه الفاتورة سُدِّدت عند إصدارها ولا تحتاج تسوية');
    if (!inv.customer_id) throw new Error('الفاتورة غير مرتبطة بعميل مسجّل');
    const st = invoiceStatus(inv);
    const amount = Math.round(num(input.amount_minor));
    if (amount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
    if (amount > st.available) throw new Error('المبلغ أكبر من المتبقي المتاح بعد احتساب الحوالات المصرفية المعلّقة (' + U.fmtMoney(st.available, decimalsOf(localCode())) + ' ' + U.esc(Store.symbolOf(Store.localCode())) + ') — سجّل الزيادة كإيصال قبض على الحساب');
    const isBank = input.source_kind === 'bank';
    const bankStatus = isBank && input.bank_status === 'pending' ? 'pending' : 'completed';
    return addTransaction({
      type: 'receipt', source_kind: isBank ? 'bank' : 'cash',
      vault_id: isBank ? null : input.vault_id, bank_id: isBank ? input.bank_id : null,
      ref_no: input.ref_no || '', ref_date: input.ref_date || '',
      bank_status: bankStatus,
      amount_minor: amount, rate: 1, commission_minor: 0,
      date: input.date || U.todayISO(),
      customer_id: inv.customer_id, customer_name: inv.customer_name, customer_id_number: inv.customer_id_number,
      settlement: 'cash', settle_currency: localCode(),
      invoice_id: inv.id,
      note: (input.note || '').trim() || ('تسوية الفاتورة ' + inv.doc_no),
    }).then(async (rec) => {
      await logAudit({ action: 'invoice.settle', entity: 'transactions', entity_id: rec.id, doc_no: rec.doc_no, amount_minor: amount, currency: localCode(), note: 'فاتورة ' + inv.doc_no + (bankStatus === 'pending' ? ' · حوالة معلّقة' : '') });
      return rec;
    });
  }

  /* مستحقات المكتب على العملاء: كل رصيد سالب لعميل في عملة هو مبلغ عليه */
  function receivables(asOf) {
    const map = {};
    d.ledger.forEach((e) => {
      if (asOf && e.date > asOf) return;
      const key = (e.customer_id || e.customer_name) + '|' + e.currency;
      const row = map[key] || (map[key] = { customer_id: e.customer_id || null, customer_name: e.customer_name || 'عميل نقدي', currency: e.currency, decimals: decimalsOf(e.currency), net_minor: 0, last: '' });
      row.net_minor += num(e.delta_minor);
      if (e.date > row.last) row.last = e.date;
    });
    return Object.keys(map).map((k) => map[k]).filter((r) => r.net_minor < 0)
      .map((r) => Object.assign({}, r, { owed_minor: -r.net_minor, owed_lyd: lydEquivalent(-r.net_minor, r.currency, asOf) }))
      .sort((a, b) => b.owed_lyd - a.owed_lyd);
  }

  /* ---------------- حوالة بين حسابي عميلين (داخلية) ---------------- */
  function accTransfer(id) { return (d.accTransfers || []).find((x) => x.id === id) || null; }

  function accTransfersFor(customerId) {
    return (d.accTransfers || []).filter((t) => t.from_customer_id === customerId || t.to_customer_id === customerId)
      .sort((a, b) => (a.business_date < b.business_date ? 1 : -1));
  }

  /* مركز المكتب في عملة = نقد الخزاين + أرصدة المصارف − ما هو للعملاء فيها */
  function officePosition(code) {
    let cash = 0;
    d.vaults.forEach((v) => { if (v.currency === code) cash += vaultBalance(v.id); });
    d.banks.forEach((b) => { if (b.currency === code) cash += bankBalance(b.id); });
    return cash - customersHeldIn(code);
  }

  /* قيمة داخلية مرجعية مشتقة من متوسط سعري الشراء والبيع اليدويين فقط */
  function marketRateOf(code) {
    if (code === localCode()) return 1;
    const r = rateFor(code);
    return r.buy > 0 && r.sell > 0 ? (r.buy + r.sell) / 2 : 0;
  }

  /* ---------------- تبديل عملة بين حسابَي نفس العميل ----------------
     العميل عنده يورو ويطلب دولار: نخصم من حساب اليورو ونضيف لحساب الدولار بسعر متقاطع.
     لا نقد يخرج ولا يدخل، ولا خزنة تُلمس — المال أصلاً عند المكتب، فهو نقل أمانة بين عملتين. */
  const tndPerUnit = (code) => {
    if (code === localCode()) return 1;
    const r = rateFor(code);
    return num(r.sell) || num(r.buy) || num(r.market) || 0;
  };
  /* سعر متقاطع: كم وحدة من to مقابل وحدة من from، مشتق من جدول العملة المحلية */
  function swapCrossRate(fromCcy, toCcy) {
    if (fromCcy === toCcy) return 1;
    const a = tndPerUnit(fromCcy), b = tndPerUnit(toCcy);
    if (!a || !b) return 0;
    return a / b;
  }
  function swapReceive(fromCcy, toCcy, amountMinor, rate) {
    const exact = (num(amountMinor) / Math.pow(10, decimalsOf(fromCcy))) * num(rate);
    const tdec = decimalsOf(toCcy);
    /* تقريب لأقرب وحدة صغرى (نصف لأعلى): السجل لا يحمل كسوراً أصغر من المليم */
    return Math.round(exact * Math.pow(10, tdec));
  }
  function swapsFor(from, to) {
    return (d.swaps || [])
      .filter((x) => (!from || x.business_date >= from) && (!to || x.business_date <= to))
      .sort((a, b) => (a.business_date === b.business_date ? (a.created_at < b.created_at ? 1 : -1) : (a.business_date < b.business_date ? 1 : -1)));
  }
  function swap(id) { return (d.swaps || []).find((x) => x.id === id) || null; }

  async function addCurrencySwap(input) {
    requirePerm('money.write', 'تبديل عملة بين حسابَي عميل');
    const cust = customer(input.customer_id);
    if (!cust) throw new Error('اختر عميلاً مسجّلاً — التبديل بين حساباته');
    const fromCcy = String(input.from_currency || '').toUpperCase();
    const toCcy = String(input.to_currency || '').toUpperCase();
    if (!currency(fromCcy) || !currency(toCcy)) throw new Error('اختر عملتين معروفتين');
    if (fromCcy === toCcy) throw new Error('اختر عملتين مختلفتين — نفس العملة ليست تبديلاً');
    const fdec = decimalsOf(fromCcy), tdec = decimalsOf(toCcy);
    const amount = Math.round(num(input.amount_minor));
    if (amount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
    const rate = num(input.rate);
    if (!(rate > 0)) throw new Error('سعر التبديل مطلوب');
    const typed = input.received_minor != null && num(input.received_minor) > 0 ? Math.round(num(input.received_minor)) : 0;
    const received = typed || swapReceive(fromCcy, toCcy, amount, rate);
    if (received <= 0) throw new Error('المبلغ المستلم صفر — راجع المبلغ أو السعر');
    const date = input.date || U.todayISO();
    const year = String(U.parseISO(date).getFullYear());
    const id = U.uid();
    const vFrom = d.vaults.find((v) => v.currency === fromCcy && !v.deleted) || null;
    const vTo = d.vaults.find((v) => v.currency === toCcy && !v.deleted) || null;
    const exactMinor = (amount / Math.pow(10, fdec)) * rate * Math.pow(10, tdec);
    const rounding = received - exactMinor;
    const note = String(input.note || '').trim() || ('تبديل عملة: ' + nameOf(fromCcy) + ' ← ' + nameOf(toCcy));
    let record = null;
    await DB.createNumbered({
      seqId: activeOfficeId() + ':swap:' + year, prefix: 'SW', year, fixedNo: input.postAs && input.postAs.docNo,
      extraRecords: input.auditExtra ? [{ store: 'audit', record: input.auditExtra }] : null,
      stores: ['swaps', 'ledger', 'outbox'].concat(input.auditExtra ? ['audit'] : []),
      readStores: ['offices', 'ledger', 'vaults'],
      validate: (rows) => {
        const officeId = activeOfficeId();
        assertOfficeCurrencySnapshot(rows, officeId, localCode());
        if (vFrom && !(rows.vaults || []).some((x) => x.id === vFrom.id && snapshotBelongs(x, officeId) && x.currency === fromCcy)) throw new Error('خزنة العملة المصدر لم تعد متاحة');
        if (vTo && !(rows.vaults || []).some((x) => x.id === vTo.id && snapshotBelongs(x, officeId) && x.currency === toCcy)) throw new Error('خزنة العملة المستلمة لم تعد متاحة');
        const bal = customerBalanceFromRows(rows, cust.id, fromCcy, officeId);
        if (bal - amount < 0) throw new Error('رصيد ' + cust.name + ' في ' + nameOf(fromCcy) + ' لا يكفي (' + U.fmtMoney(bal, fdec) + ' ' + fromCcy + ') — لا يصلح رصيد سالب في التبديل');
      },
      make: (no) => {
        const stamp = now();
        const rec = {
          id, doc_no: no, doc_label: 'تبديل عملة', business_date: date,
          customer_id: cust.id, customer_name: cust.name, customer_id_number: cust.id_number || '',
          from_currency: fromCcy, from_decimals: fdec, from_amount_minor: amount,
          to_currency: toCcy, to_decimals: tdec, to_amount_minor: received,
          rate, rounding_minor: rounding, note,
          created_at: stamp, updated_at: stamp, deleted: false,
          office_id: activeOfficeId(), device_id: deviceId, demo: !!input.demo,
        };
        record = rec;
        const legBase = {
          doc_kind: 'swap', doc_id: id, doc_no: no, doc_label: 'تبديل عملة', date,
          office_id: activeOfficeId(), created_at: stamp, updated_at: stamp, deleted: false,
          device_id: deviceId, demo: !!input.demo, is_reversal: false,
        };
        const writes = [
          { store: 'swaps', record: rec },
          { store: 'ledger', record: Object.assign({}, legBase, {
            id: U.uid(), customer_id: cust.id, customer_name: cust.name,
            currency: fromCcy, decimals: fdec, delta_minor: -amount,
            hold_vault_id: vFrom ? vFrom.id : null,
            note: note + ' — خروج من حساب ' + nameOf(fromCcy),
          }) },
          { store: 'ledger', record: Object.assign({}, legBase, {
            id: U.uid(), customer_id: cust.id, customer_name: cust.name,
            currency: toCcy, decimals: tdec, delta_minor: received,
            hold_vault_id: vTo ? vTo.id : null,
            note: note + ' — دخول إلى حساب ' + nameOf(toCcy),
          }) },
        ];
        return writes.concat(writes.map((w) => ({
          store: 'outbox', record: {
            id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
            at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false,
          },
        })));
      },
    });
    await reload();
    await logAudit({
      action: 'swap.create', entity: 'swaps', entity_id: id, doc_no: record.doc_no,
      amount_minor: amount, currency: fromCcy,
      note: cust.name + ' · ' + nameOf(fromCcy) + ' ← ' + nameOf(toCcy) + ' بسعر ' + rate,
    });
    return record;
  }

  /* تحويل بين حسابَي عميلين: لا يمسّ نقد الخزاين ولا المصارف — حساب مدين وحساب دائن فقط */
  async function addCustomerTransfer(input) {
    requirePerm('accxfer.write', 'الحوالة بين حسابَي عميلين');
    const from = customer(input.from_customer_id);
    const to = customer(input.to_customer_id);
    if (!from || !to) throw new Error('اختر حسابي العميلين');
    if (from.id === to.id) throw new Error('لا يمكن التحويل إلى نفس الحساب');
    const local = localCode();
    const fromCcy = input.from_currency || local;
    const toCcy = input.to_currency || fromCcy;
    if (!currency(fromCcy) || !currency(toCcy)) throw new Error('العملة غير معروفة');
    const fdec = decimalsOf(fromCcy);
    const amount = Math.round(num(input.amount_minor));
    if (amount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
    const rate = fromCcy === toCcy ? 1 : num(input.rate);
    if (fromCcy !== toCcy && rate <= 0) throw new Error('سعر التحويل مطلوب');
    const received = fromCcy === toCcy ? amount : convertMinor(amount, fromCcy, toCcy, rate);
    if (received <= 0) throw new Error('المبلغ المستلم صفر — راجع سعر التحويل');
    const commission = Math.max(0, Math.round(num(input.commission_minor)));
    const date = input.date || U.todayISO();
    const year = String(U.parseISO(date).getFullYear());
    const id = U.uid();
    /* فرق العملة والتجاوزات تُحسب الآن داخل المحرك المشترك (تطابق مُثبت).
       الأسعار والمراكز والأرصدة تُقرأ هنا وتُمرَّر كسياق؛ الوحدة لا تقرأ شيئاً بنفسها. */
    const E = peRequired();
    const rates = {}; (d.currencies || []).forEach((c) => { rates[c.code] = marketRateOf(c.code) || 0; });
    let ctxAcc = peCtx({ market_rates: rates, office_positions: {}, balances: {} });
    let record = null;
    await DB.createNumbered({
      seqId: activeOfficeId() + ':accxfer:' + year, prefix: 'حوالة', year, fixedNo: input.postAs && input.postAs.docNo,
      extraRecords: input.auditExtra ? [{ store: 'audit', record: input.auditExtra }] : null,
      stores: ['acc_transfers', 'ledger', 'outbox'].concat(input.auditExtra ? ['audit'] : []),
      readStores: ['offices', 'vaults', 'banks', 'customers', 'transactions', 'bank_transfers', 'transfers', 'office_transfers', 'invoices', 'ledger'],
      validate: (rows) => {
        const officeId = activeOfficeId();
        assertOfficeCurrencySnapshot(rows, officeId, localCode());
        if (!(rows.customers || []).some((x) => x.id === from.id && snapshotBelongs(x, officeId)) || !(rows.customers || []).some((x) => x.id === to.id && snapshotBelongs(x, officeId))) throw new Error('أحد حسابَي العميل لم يعد متاحاً');
        const freshPositions = {};
        (d.currencies || []).forEach((c) => { freshPositions[c.code] = officePositionFromRows(rows, c.code, officeId); });
        const freshBalances = {};
        freshBalances[from.id + '|' + fromCcy] = customerBalanceFromRows(rows, from.id, fromCcy, officeId);
        freshBalances[from.id + '|' + local] = customerBalanceFromRows(rows, from.id, local, officeId);
        ctxAcc = peCtx({ market_rates: rates, office_positions: freshPositions, balances: freshBalances });
        const fresh = E.customerTransferChecks({
          from_customer_id: from.id, to_customer_id: to.id, from_currency: fromCcy, to_currency: toCcy,
          amount_minor: amount, rate, commission_minor: commission,
          override_negative: !!input.override_negative, fx_override: !!input.fx_override,
        }, ctxAcc);
        if (fresh.posShort && !input.fx_override) {
          throw new Error('مركز المكتب في ' + toCcy + ' لا يكفي (' + U.fmtMoney(freshPositions[toCcy] || 0, decimalsOf(toCcy)) + ' ' + toCcy + '). التحويل يتطلب تجاوزاً مسجّلاً بالسبب.');
        }
        if (fresh.short && !input.override_negative) {
          throw new Error('رصيد ' + from.name + ' لا يكفي (' + U.fmtMoney(fresh.fromBal, fdec) + ' ' + fromCcy + '). التحويل يتطلب تجاوزاً مسجّلاً بالسبب.');
        }
      },
      make: (no) => {
        const writes = E.createCustomerTransfer({
          from_customer_id: from.id, to_customer_id: to.id, from_currency: fromCcy, to_currency: toCcy,
          amount_minor: amount, rate, commission_minor: commission,
          override_negative: !!input.override_negative, override_reason: input.override_reason,
          fx_override: !!input.fx_override, fx_override_reason: input.fx_override_reason,
          note: input.note, date,
        }, ctxAcc, peMeta(id, no, now(), { demo: !!input.demo }));
        record = writes[0].record;
        return writes.concat(writes.map((w) => ({
          store: 'outbox', record: {
            id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
            at: now(), synced: false, device_id: deviceId, updated_at: now(), deleted: false,
          },
        })));
      },
    });
    await reload();
    return record;
  }

  function receivablesLyd(asOf) {
    const date = asOf || U.todayISO();
    return receivables(date).reduce((a, r) => a + lydEquivalent(r.owed_minor, r.currency, date), 0);
  }

  /* ---------------- إلغاء المستندات المالية (قيد عكسي صريح) ----------------
     النموذج المعتمد:
       • المستند الملغى يبقى ظاهراً برقمه الأصلي وعلامة «ملغى» — لا يُحذف ولا يُخفى.
       • الرصيد (خزنة/مصرف/حساب عميل) يُحسب من كل الصفوف، الأصلية والقيود العكسية،
         فيتعادلان إلى صفر — أي أن الأثر المالي يزول تماماً.
       • المؤشرات التشغيلية (عدد المستندات، مجاميع القبض والصرف، الأرباح، كشف الخزنة)
         تستثني المستند الملغى وقيوده العكسية معاً.
       • القيود العكسية تُكتب بقيم المستند الأصلية كما رُحّلت — لا تُحسب بسعر اليوم. */
  const CANCEL_KINDS = {
    receipt: { store: 'transactions', label: 'إيصال قبض' },
    payment: { store: 'transactions', label: 'إيصال صرف' },
    invoice: { store: 'invoices', label: 'فاتورة' },
    accxfer: { store: 'acc_transfers', label: 'حوالة بين حسابين' },
    transfer: { store: 'transfers', label: 'تحويل بين خزنتين' },
    swap: { store: 'swaps', label: 'تبديل عملة' },
    btransfer: { store: 'bank_transfers', label: 'نقل بين المصارف والخزائن' },
    exchange: { store: 'transactions', label: 'بيع/شراء عملة', multi: true },
  };
  const BLOCKED_CANCEL_KINDS = {
    officetransfer: 'الحوالة بين المكاتب طرفان — إلغاؤها يحتاج تأكيد الطرف الآخر أولاً، ولم يُعرَّف بعد',
    cashcount: 'محضر جرد نقدية — سجل إثبات لا حركة مالية؛ يُؤرشف ولا يُلغى',
    reconciliation: 'مطابقة مصرفية — سجل إثبات لا حركة مالية؛ تُؤرشف ولا تُلغى',
  };
  /* صلاحية تعديل كل نوع تطابق صلاحية إنشاء النوع نفسه.
     الحذف يظل للمالك فقط وفق سياسة المستندات؛ التعديل ليس صلاحية مفتوحة لكل مستخدم مسجّل. */
  const EDIT_PERMS = {
    receipt: 'money.write', payment: 'money.write', exchange: 'money.write', swap: 'money.write',
    invoice: 'invoice.write', accxfer: 'accxfer.write', transfer: 'transfer.write', btransfer: 'transfer.write',
  };
  function isCancelled(x) { return !!(x && x.cancelled_at); }
  function isReversal(x) { return !!(x && x.is_reversal); }
  /* محذوف: المستند أُعيد كل أثره ثم خرج من القوائم — صفّه يبقى ورقمه يبقى مستهلكاً */
  function isDocRemoved(x) { return !!(x && x.doc_removed_at); }
  function isOperational(x) { return !!x && !x.is_reversal && !x.cancelled_at && !x.doc_removed_at; }

  /* أسماء مخازن قاعدة البيانات مقابل مفاتيح الذاكرة */
  const STORE_KEY = {
    transactions: 'tx', ledger: 'ledger', invoices: 'invoices', transfers: 'transfers',
    bank_transfers: 'bankTransfers', acc_transfers: 'accTransfers', swaps: 'swaps',
    cashcounts: 'cashCounts', banks: 'banks', vaults: 'vaults', customers: 'customers',
    audit: 'audit', meta: null,
  };
  /* قراءة لقطة الأرصدة من نفس معاملة IndexedDB التي ستنفذ العكس.
     لا نعتمد على d.* لأنها cache خاصة بالنافذة وقد تكون قديمة عند تعدد النوافذ. */
  const BALANCE_SNAPSHOT_STORES = [
    'vaults', 'banks', 'customers', 'transactions', 'ledger', 'bank_transfers',
    'transfers', 'office_transfers', 'invoices',
  ];
  async function loadBalanceSnapshot(h) {
    const pairs = await Promise.all(BALANCE_SNAPSHOT_STORES.map(async (name) => [name, await h.req(h.store(name).getAll())]));
    const rows = {};
    pairs.forEach(([name, value]) => { rows[name] = value || []; });
    return rows;
  }
  function balanceMapFromRows(rows, officeId) {
    const map = {};
    (rows.vaults || []).filter((v) => snapshotBelongs(v, officeId)).forEach((v) => {
      map['vault:' + v.id] = { kind: 'vault', id: v.id, name: v.name, currency: v.currency, value: vaultBalanceFromRows(rows, v.id, officeId) };
    });
    (rows.banks || []).filter((b) => snapshotBelongs(b, officeId)).forEach((b) => {
      map['bank:' + b.id] = { kind: 'bank', id: b.id, name: b.display_name, currency: b.currency, value: bankBalanceFromRows(rows, b.id, officeId) };
    });
    (rows.customers || []).filter((c) => snapshotBelongs(c, officeId)).forEach((c) => {
      const totals = {};
      (rows.ledger || []).filter((e) => snapshotBelongs(e, officeId) && e.customer_id === c.id).forEach((e) => {
        const code = e.currency || localCode();
        totals[code] = (totals[code] || 0) + num(e.delta_minor);
      });
      Object.keys(totals).forEach((code) => {
        map['customer:' + c.id + ':' + code] = { kind: 'customer', id: c.id, name: c.name, currency: code, value: totals[code] };
      });
    });
    return map;
  }
  /* محاكاة صفوف العكس على لقطة المعاملة دون لمس قاعدة البيانات أو cache الواجهة. */
  function negativesAfter(writes, snapshot, officeId) {
    const before = balanceMapFromRows(snapshot, officeId);
    const afterRows = {};
    Object.keys(snapshot).forEach((name) => { afterRows[name] = (snapshot[name] || []).slice(); });
    (writes || []).forEach((w) => {
      if (!afterRows[w.store]) return;
      const list = afterRows[w.store];
      const i = list.findIndex((r) => r.id === w.record.id);
      if (i >= 0) list[i] = w.record; else list.push(w.record);
    });
    const after = balanceMapFromRows(afterRows, officeId);
    const bad = [];
    Object.keys(after).forEach((k) => {
      const b = after[k];
      const was = before[k] ? before[k].value : 0;
      if (b.value < 0 && was >= 0) bad.push(Object.assign({}, b, { after: b.value, before: was }));
    });
    return bad;
  }

  /* إلغاء المستندات المالية للمالك فقط — لا يكفي امتلاك أي صلاحية أخرى */
  function canCancel() {
    const u = currentUserRecord();
    if (!usersList().length) return true;       // قاعدة قديمة بلا مستخدمين
    return !!u && u.role === 'owner';
  }
  function canEditDocument(kind) {
    const perm = EDIT_PERMS[kind];
    return !!perm && can(perm);
  }
  function requireOwner(what) {
    if (pendingEditBlocked && !recoveryInProgress) throw new Error('يوجد تعديل مستند غير مكتمل. أعد تسجيل الدخول بصلاحية مناسبة لإتمام الاستعادة قبل متابعة أي عملية مالية.');
    const u = currentUserRecord();
    if (!usersList().length) return;
    if (!u) throw new Error('جلسة المستخدم غير نشطة. سجّل الدخول مرة أخرى.');
    if (u.role !== 'owner') throw new Error((what || 'هذه العملية') + ' للمالك فقط — دورك: ' + (ROLE_AR[u.role] || u.role));
  }
  function cancelBlockedReason(kind) { return BLOCKED_CANCEL_KINDS[kind] || ''; }

  /* ---- عكس مستند: يبني كل كتابات العكس داخل معاملة مفتوحة ولا يكتب شيئاً بنفسه ----
     مشترك بين الحذف والتعديل. يعيد { meta, row, legsRows, writes, refs, guardKey }. */
  async function buildReversal(kind, id, why, h, stamp) {
    const meta = CANCEL_KINDS[kind];
    if (!meta) throw new Error('هذا النوع لا يُعكس بعد: ' + (BLOCKED_CANCEL_KINDS[kind] || kind));
    let row = null;
    let legsRows = null;
    if (kind === 'exchange') {
      const allTx = await h.req(h.store('transactions').getAll());
      legsRows = allTx.filter((t) => t.exchange_id === id && !t.deleted && !t.is_reversal && !t.doc_removed_at);
      if (!legsRows.length) throw new Error('المستند غير موجود');
      if (legsRows.length < 2) throw new Error('مستند بيع/شراء العملة ناقص رجل — لا يمكن إثبات العكس بأمان');
      const head = legsRows[0];
      row = { id, doc_no: head.exchange_no || head.doc_no, doc_label: 'بيع/شراء العملة', business_date: head.business_date,
        office_id: head.office_id, settlement: legsRows.every((t) => t.settlement === 'balance') ? 'balance' : 'cash', demo: head.demo };
    } else {
      row = await h.req(h.store(meta.store).get(id));
      if (!row) throw new Error('المستند غير موجود');
      if (kind === 'receipt' || kind === 'payment') {
        /* رجل واحدة من مستند متعدد الأرجل لا تُعالج وحدها */
        if (row.exchange_id) throw new Error('هذا إيصال داخل مستند بيع/شراء عملة — يُعالج المستند كوحدة واحدة من صفحته');
      }
    }
    if (row.deleted) throw new Error('المستند مؤرشف — لا يمكن عكسه');
    if (row.doc_removed_at) throw new Error('المستند محذوف بالفعل');
    if (row.cancelled_at) throw new Error('المستند ملغى بنظام سابق — لا يُعكس مرة أخرى');
    if (row.office_id && row.office_id !== activeOfficeId()) throw new Error('المستند يخص مكتباً آخر');
    const guardKey = 'cancel:' + meta.store + ':' + id;
    const guard = await h.req(h.store('meta').get(guardKey));
    if (guard) throw new Error('المستند عُكس بالفعل — لا يُعكس مرتين');

    const E = peRequired();
    const allLedger = await h.req(h.store('ledger').getAll());
    const ledgerLegs = allLedger.filter((e) => e.doc_id === id && !e.deleted && !e.is_reversal);

    /* التبعيات: لا نكسر مستنداً يعتمد عليه غيره */
    const blockers = [];
    if (kind === 'invoice') {
      const allTx = await h.req(h.store('transactions').getAll());
      const settlements = allTx.filter((t) => t.invoice_id === id && bankStatusOf(t) !== 'returned' && !t.cancelled_at && !t.is_reversal && !t.doc_removed_at);
      if (settlements.length) blockers.push('عليها ' + settlements.length + ' إيصال تسوية (' + settlements.map((t) => t.doc_no).join(' · ') + ') — احذف أو عدّل إيصالات التسوية أولاً');
    }
    if ((kind === 'accxfer' || kind === 'swap') && !ledgerLegs.length) {
      blockers.push('لا توجد قيود مرتبطة بالمستند — لا يمكن إثبات العكس');
    }
    /* يوم مقفل بجرد نقدي على خزنة متأثرة */
    const affected = [];
    if (row.vault_id) affected.push(row.vault_id);
    if (kind === 'transfer') { if (row.from_vault) affected.push(row.from_vault); if (row.to_vault) affected.push(row.to_vault); }
    if (kind === 'btransfer') { if (row.from_kind === 'cash') affected.push(row.from_id); if (row.to_kind === 'cash') affected.push(row.to_id); }
    if (kind === 'exchange') legsRows.forEach((l) => { if (l.vault_id && (l.settlement || 'cash') === 'cash') affected.push(l.vault_id); });
    if (affected.length) {
      const allCc = await h.req(h.store('cashcounts').getAll());
      const closed = allCc.filter((c) => c.closed && !c.deleted && affected.indexOf(c.vault_id) >= 0 && c.date >= row.business_date);
      if (closed.length) {
        const names = closed.map((c) => { const v = vault(c.vault_id); return (v ? v.name : '—') + ' ' + c.date; });
        blockers.push('اليوم مقفل بجرد نقدي (' + names.join(' · ') + ') — أعد فتح الجرد أولاً');
      }
    }
    if (blockers.length) throw new Error('لا يمكن تنفيذ العملية: ' + blockers.join(' · '));

    const writes = [];
    if (kind === 'exchange') {
      /* كل رجل تُعكس بقدر ما كتبت بالضبط: النقدية نقداً، وعلى الحساب على الحساب */
      legsRows.forEach((leg) => {
        const legLedger = allLedger.filter((e) => e.doc_id === leg.id && !e.deleted && !e.is_reversal);
        const w = E.createReversal(leg.type === 'receipt' ? 'receipt' : 'payment', leg, legLedger, peCtx(), {
          stamp, reason: why, reversalId: U.uid(),
          ledgerIds: legLedger.map(() => U.uid()), device_id: deviceId,
        });
        writes.push.apply(writes, w);
      });
    } else {
      const w = E.createReversal(kind, row, ledgerLegs, peCtx(), {
        stamp, reason: why, reversalId: U.uid(),
        ledgerIds: ledgerLegs.map(() => U.uid()), device_id: deviceId,
      });
      writes.push.apply(writes, w);
    }
    const refs = writes.map((w) => w.record.id);
    /* صفوف المستند الأصلية (سجله وقيوده) — يحتاجها الحذف ليُخفيها مع عكسها */
    const origRows = [];
    if (kind === 'exchange') {
      legsRows.forEach((leg) => {
        origRows.push({ store: 'transactions', record: leg });
        allLedger.filter((e) => e.doc_id === leg.id && !e.deleted && !e.is_reversal).forEach((e) => origRows.push({ store: 'ledger', record: e }));
      });
    } else {
      origRows.push({ store: meta.store, record: row });
      ledgerLegs.forEach((e) => origRows.push({ store: 'ledger', record: e }));
    }
    return { meta, row, legsRows, ledgerLegs, writes, refs, guardKey, origRows };
  }

  /* ---- حذف مستند: عكس كامل + إخراجه من القوائم + سطر تدقيق، في معاملة واحدة ----
     الرقم يبقى مستهلكاً والصف يبقى في القاعدة، لكن المستند يختفي من المستندات
     وكل أرصدة الخزائن والمصارف والعملاء تعود إلى ما كانت عليه قبل وجوده. */
  async function deleteDocument(kind, id, reason, opts) {
    const meta0 = CANCEL_KINDS[kind];
    if (!meta0) throw new Error('هذا النوع لا يُحذف بعد: ' + (BLOCKED_CANCEL_KINDS[kind] || kind));
    requireOwner('حذف المستندات المالية');
    const why = String(reason == null ? '' : reason).trim();
    if (!why) throw new Error('سبب الحذف مطلوب — لا يُحذف مستند مالي بلا سبب مكتوب');
    const o = opts || {};
    const u = currentUserRecord() || {};
    const byName = u.name || u.username || '';
    const stamp = now();
    const stores = Array.from(new Set(BALANCE_SNAPSHOT_STORES.concat([meta0.store, 'transactions', 'ledger', 'meta', 'audit', 'cashcounts', 'outbox'])));
    const out = await DB.runAtomic(stores, async (h) => {
      const snapshot = await loadBalanceSnapshot(h);
      const { meta, row, legsRows, writes, refs, guardKey, origRows } = await buildReversal(kind, id, why, h, stamp);
      /* لا كسر رصيد: العكس نفسه لا يُنزل خزنة أو مصرفاً أو حساب عميل تحت الصفر
         إلا بتجاوز صريح بسببه — نفس قاعدة الإيصال */
      const negatives = negativesAfter(writes, snapshot, activeOfficeId());
      if (negatives.length && !o.override_negative) {
        const names = negatives.map((n) => n.name + (n.currency ? ' (' + n.currency + ')' : '') + ' ← ' + U.fmtMoney(n.after, n.kind === 'vault' ? decimalsOf((vault(n.id) || {}).currency) : n.kind === 'bank' ? decimalsOf((bank(n.id) || {}).currency) : decimalsOf(n.currency)));
        throw new Error('الحذف يُنزل رصيداً تحت الصفر: ' + names.join(' · ') + ' — فعّل «تجاوز الرصيد السالب» واكتب السبب إن كان ذلك مقصوداً');
      }
      if (negatives.length && !String(o.override_reason || '').trim()) {
        throw new Error('سبب تجاوز الرصيد السالب مطلوب — لا يصبح رصيد سالباً بلا سبب مكتوب');
      }
      const mark = { doc_removed_at: stamp, doc_removed_by: byName, doc_removed_reason: why, reversal_refs: refs, updated_at: stamp };
      if (negatives.length) { mark.override_negative = true; mark.override_reason = String(o.override_reason).trim(); }
      /* كل صفوف المستند الأصلية وقيوده العكسية تُعلَّم محذوفة معاً: الصفوف تبقى في القاعدة
         (لا حذف خام)، لكنها تخرج من الذاكرة فلا تظهر في أي قائمة أو كشف أو رصيد.
         الأصل وعكسه يتقاصّان، فحجبهما معاً يُرجع الأرصدة إلى ما قبل المستند بالضبط. */
      const hidden = [];
      origRows.forEach((o) => {
        const rec = (kind !== 'exchange' && o.store === meta.store) ? Object.assign({}, o.record, mark) : o.record;
        hidden.push({ store: o.store, record: Object.assign({}, rec, { doc_removed_at: stamp }) });
      });
      writes.forEach((w) => hidden.push({ store: w.store, record: Object.assign({}, w.record, { doc_removed_at: stamp }) }));
      hidden.forEach((w) => {
        h.store(w.store).put(w.record);
        h.store('outbox').put({
          id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
          at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false,
        });
      });
      h.store('meta').put({
        id: guardKey, kind: 'doc_delete', store: meta.store, doc_id: id, doc_no: row.doc_no || '',
        at: stamp, by: byName, reason: why, reversals: refs.length, reversal_refs: refs,
      });
      /* سطر التدقيق في نفس المعاملة — لا حركة بلا أثر */
      const audit = {
        id: U.uid(), at: stamp, user_id: u.id || null, user_name: byName || 'النظام', role: u.role || null,
        action: 'doc.delete', entity: meta.store, entity_id: id, doc_no: row.doc_no || '',
        amount_minor: num(row.amount_minor || row.total_lyd_minor || row.from_amount_minor || 0),
        currency: row.currency || localCode(),
        note: why + ' · قيود عكسية: ' + refs.length + (negatives.length ? ' · تجاوز رصيد سالب: ' + String(o.override_reason).trim() : ''),
        office_id: activeOfficeId(), device_id: deviceId,
      };
      h.store('audit').put(audit);
      return { id, doc_no: row.doc_no || '', reversals: refs.length, negatives, audit_id: audit.id };
    });
    await reload();
    return out;
  }

  /* ---- تعديل مستند: عكس القيم السابقة ثم ترحيل المصحّح بنفس الرقم ----
     النتيجة كأن المصحّح كان المستند الوحيد: صفوف الأصل وعكسها محجوبة، والمصحّح هو الظاهر.
     الرقم لا يتغيّر ولا يُستهلك رقم جديد، وسجل التدقيق يحمل القيم قبل وبعد. */
  function docRecordFor(kind, id) {
    if (kind === 'exchange') {
      const legs = d.tx.filter((t) => t.exchange_id === id && !t.is_reversal && !t.doc_removed_at);
      return legs.length ? legs : null;
    }
    if (kind === 'invoice') return d.invoices.find((x) => x.id === id) || null;
    if (kind === 'transfer') return (d.transfers || []).find((x) => x.id === id) || null;
    if (kind === 'btransfer') return (d.bankTransfers || []).find((x) => x.id === id) || null;
    if (kind === 'swap') return (d.swaps || []).find((x) => x.id === id) || null;
    if (kind === 'accxfer') return (d.accTransfers || []).find((x) => x.id === id) || null;
    return d.tx.find((x) => x.id === id) || null;
  }
  /* المستند كما هو الآن ← مدخلات الترحيل (تُستخدم للتعبئة المسبقة وللإرجاع عند فشل التعديل) */
  function docToInput(kind, id) {
    const rec = docRecordFor(kind, id);
    if (!rec) throw new Error('المستند غير موجود');
    if (kind === 'exchange') {
      const pay = rec.find((t) => t.exchange_side === 'pay') || rec[0];
      const take = rec.find((t) => t.exchange_side === 'take') || rec[1];
      return {
        direction: pay.exchange_dir || 'sell', customer_id: pay.customer_id, customer_name: pay.customer_name,
        pay_currency: pay.currency, take_currency: take.currency,
        pay_amount_minor: num(pay.amount_minor), take_amount_minor: num(take.amount_minor),
        rate: num(pay.exchange_rate || pay.rate), settlement: pay.exchange_settlement || 'cash',
        date: pay.business_date, note: pay.note,
      };
    }
    if (kind === 'invoice') {
      return {
        date: rec.business_date, customer_id: rec.customer_id, customer_name: rec.customer_name,
        customer_id_number: rec.customer_id_number, settlement: rec.settlement,
        vault_id: rec.vault_id, bank_id: rec.bank_id, commission_minor: num(rec.commission_minor),
        lines: (rec.lines || []).map((l) => ({ currency: l.currency, amount_minor: num(l.amount_minor), rate: num(l.rate) })),
        note: rec.note, ref_no: rec.ref_no, ref_date: rec.ref_date,
      };
    }
    if (kind === 'swap') {
      return { customer_id: rec.customer_id, from_currency: rec.from_currency, to_currency: rec.to_currency,
        amount_minor: num(rec.from_amount_minor), received_minor: num(rec.to_amount_minor), rate: num(rec.rate),
        date: rec.business_date, note: rec.note };
    }
    if (kind === 'accxfer') {
      return { from_customer_id: rec.from_customer_id, to_customer_id: rec.to_customer_id,
        from_currency: rec.from_currency, to_currency: rec.to_currency, amount_minor: num(rec.amount_minor),
        rate: num(rec.rate), commission_minor: num(rec.commission_minor), date: rec.business_date, note: rec.note };
    }
    if (kind === 'transfer') {
      return { from_vault: rec.from_vault, to_vault: rec.to_vault, amount_minor: num(rec.amount_minor),
        rate: num(rec.rate), to_rate: num(rec.to_rate), date: rec.business_date, note: rec.note };
    }
    if (kind === 'btransfer') {
      return { from_kind: rec.from_kind, from_id: rec.from_id, to_kind: rec.to_kind, to_id: rec.to_id,
        amount_minor: num(rec.amount_minor), date: rec.business_date, note: rec.note };
    }
    return {
      type: rec.type, vault_id: rec.vault_id, bank_id: rec.bank_id, source_kind: rec.source_kind,
      amount_minor: num(rec.amount_minor), rate: num(rec.rate), date: rec.business_date,
      customer_id: rec.customer_id, customer_name: rec.customer_name, customer_id_number: rec.customer_id_number,
      settlement: rec.settlement, settle_currency: rec.settle_currency, commission_minor: num(rec.commission_minor),
      note: rec.note, ref_no: rec.ref_no, ref_date: rec.ref_date, bank_status: rec.bank_status,
      invoice_id: rec.invoice_id,
    };
  }
  /* وصف مختصر للقيم — يُكتب في سجل التدقيق قبل/بعد */
  function describeDoc(kind, id) {
    const rec = docRecordFor(kind, id);
    if (!rec) return '';
    const f = (minor, code) => U.fmtMoney(num(minor), decimalsOf(code || localCode())) + ' ' + (code || localCode());
    if (kind === 'exchange') {
      const pay = rec.find((t) => t.exchange_side === 'pay') || rec[0];
      const take = rec.find((t) => t.exchange_side === 'take') || rec[1];
      return 'دفع ' + f(pay.amount_minor, pay.currency) + ' / استلم ' + f(take.amount_minor, take.currency) + ' بسعر ' + num(pay.exchange_rate || pay.rate) + ' · ' + (pay.exchange_settlement === 'mixed' ? 'دفع نقدي + إضافة لحساب العميل' : (pay.exchange_settlement === 'balance' ? 'على الحساب' : 'نقداً')) + ' · ' + (pay.customer_name || '');
    }
    if (kind === 'invoice') {
      const lines = (rec.lines || []).map((l) => f(l.amount_minor, l.currency) + ' @ ' + num(l.rate)).join(' + ');
      return lines + ' · ' + (rec.settlement || 'cash') + ' · ' + (rec.customer_name || '');
    }
    if (kind === 'swap') return f(rec.from_amount_minor, rec.from_currency) + ' ← ' + f(rec.to_amount_minor, rec.to_currency) + ' بسعر ' + num(rec.rate) + ' · ' + (rec.customer_name || '');
    if (kind === 'accxfer') return f(rec.amount_minor, rec.from_currency) + ' من ' + (rec.from_customer_name || '') + ' إلى ' + (rec.to_customer_name || '');
    if (kind === 'transfer') {
      const from = (vault(rec.from_vault) || {}).name || '—';
      const to = (vault(rec.to_vault) || {}).name || '—';
      return f(rec.amount_minor, rec.from_currency) + ' · ' + from + ' ← ' + to + ' بسعر ' + num(rec.rate);
    }
    if (kind === 'btransfer') return f(rec.amount_minor, rec.currency) + ' · ' + (rec.from_name || '') + ' ← ' + (rec.to_name || '');
    const vaultName = rec.bank_id ? ((bank(rec.bank_id) || {}).display_name || '') : ((vault(rec.vault_id) || {}).name || '');
    return f(rec.amount_minor, rec.currency) + ' · ' + (rec.settlement === 'balance' ? 'على حساب العميل' : 'نقداً') + ' · ' + vaultName + ' · ' + (rec.customer_name || 'عميل نقدي') + (rec.rate && num(rec.rate) !== 1 ? ' · سعر ' + num(rec.rate) : '');
  }
  async function postCorrected(kind, input, docNo, auditExtra, legNos) {
    const base = Object.assign({}, input, { postAs: { docNo, legNos }, auditExtra });
    if (kind === 'receipt' || kind === 'payment') return addTransaction(Object.assign({}, base, { type: kind }));
    if (kind === 'invoice') return addInvoice(base);
    if (kind === 'exchange') return addExchange(base);
    if (kind === 'swap') return addCurrencySwap(base);
    if (kind === 'accxfer') return addCustomerTransfer(base);
    if (kind === 'transfer') return addTransfer(base);
    if (kind === 'btransfer') return addBankTransfer(base);
    throw new Error('نوع غير مدعوم للتعديل: ' + kind);
  }
  async function findPostedEditId(kind, docNo) {
    const storeName = kind === 'invoice' ? 'invoices' : kind === 'transfer' ? 'transfers' :
      kind === 'btransfer' ? 'bank_transfers' : kind === 'swap' ? 'swaps' :
      kind === 'accxfer' ? 'acc_transfers' : 'transactions';
    const rows = await DB.getAll(storeName);
    const matches = (rows || []).filter((r) => !r.deleted && !r.doc_removed_at &&
      (!r.office_id || r.office_id === activeOfficeId()) &&
      (r.doc_no === docNo || (kind === 'exchange' && r.exchange_no === docNo)));
    if (kind === 'exchange') return matches.length ? matches[0].exchange_id || matches[0].id : null;
    return matches.length ? matches[matches.length - 1].id : null;
  }
  async function editDocument(kind, id, input, opts) {
    const editPerm = EDIT_PERMS[kind];
    if (!editPerm) throw new Error('هذا النوع لا يُعدّل بعد: ' + (BLOCKED_CANCEL_KINDS[kind] || kind));
    requirePerm(editPerm, 'تعديل المستندات المالية');
    const meta0 = CANCEL_KINDS[kind];
    if (!meta0) throw new Error('هذا النوع لا يُعدّل بعد: ' + (BLOCKED_CANCEL_KINDS[kind] || kind));
    const o = opts || {};
    const u = currentUserRecord() || {};
    const byName = u.name || u.username || '';
    const stamp = now();
    const beforeText = describeDoc(kind, id);
    if (!beforeText) throw new Error('المستند غير موجود');
    const beforeInput = docToInput(kind, id);
    const legNos = kind === 'exchange'
      ? (() => { const legs = docRecordFor(kind, id); const pay = legs.find((t) => t.exchange_side === 'pay') || legs[0]; const take = legs.find((t) => t.exchange_side === 'take') || legs[1]; return [pay.doc_no, take.doc_no]; })()
      : null;
    const docNo = kind === 'exchange' ? (legNos ? legNos[0] : '') : ((docRecordFor(kind, id) || {}).doc_no || '');
    /* 1) عكس القيم السابقة وإخفاء صفوفها — معاملة واحدة */
    const rev = await DB.runAtomic(Array.from(new Set(BALANCE_SNAPSHOT_STORES.concat([meta0.store, 'transactions', 'ledger', 'meta', 'cashcounts', 'outbox']))), async (h) => {
      const snapshot = await loadBalanceSnapshot(h);
      const { meta, row, writes, refs, guardKey, origRows } = await buildReversal(kind, id, o.reason || 'تعديل مستند', h, stamp);
      const negatives = negativesAfter(writes, snapshot, activeOfficeId());
      if (negatives.length && !o.override_negative) {
        const names = negatives.map((n) => n.name + (n.currency ? ' (' + n.currency + ')' : '') + ' ← ' + U.fmtMoney(n.after, n.kind === 'vault' ? decimalsOf((vault(n.id) || {}).currency) : n.kind === 'bank' ? decimalsOf((bank(n.id) || {}).currency) : decimalsOf(n.currency)));
        throw new Error('التعديل يُنزل رصيداً تحت الصفر: ' + names.join(' · ') + ' — فعّل «تجاوز الرصيد السالب» واكتب السبب إن كان ذلك مقصوداً');
      }
      if (negatives.length && !String(o.override_reason || '').trim()) throw new Error('سبب تجاوز الرصيد السالب مطلوب');
      const hidden = [];
      origRows.forEach((or2) => hidden.push({ store: or2.store, record: Object.assign({}, or2.record, { doc_removed_at: stamp }) }));
      writes.forEach((w) => hidden.push({ store: w.store, record: Object.assign({}, w.record, { doc_removed_at: stamp }) }));
      hidden.forEach((w) => {
        h.store(w.store).put(w.record);
        h.store('outbox').put({
          id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
          at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false,
        });
      });
      /* نقطة استعادة دائمة: تُكتب في نفس معاملة إخفاء الأصل وعكسه.
         إذا انقطع الجهاز بعد هذه المعاملة، يستطيع تسجيل الدخول إكمال الاستعادة بأمان. */
      const editToken = U.uid();
      const pendingId = 'edit-pending:' + editToken;
      h.store('meta').put({
        id: guardKey, kind: 'doc_edit_reverse', store: meta.store, doc_id: id,
        doc_no: row.doc_no || '', at: stamp, by: byName, reason: o.reason || 'تعديل مستند',
        reversals: refs.length, reversal_refs: refs,
      });
      h.store('meta').put({
        id: pendingId, kind: 'doc_edit_pending', token: editToken, store: meta.store,
        doc_kind: kind, doc_id: id, doc_no: row.doc_no || '', before_input: beforeInput,
        leg_nos: legNos, guard_key: guardKey, office_id: activeOfficeId(),
        at: stamp, by: byName, reason: o.reason || 'تعديل مستند',
      });
      return { doc_no: row.doc_no || '', reversals: refs.length, refs, editToken, pendingId, guardKey };
    });
    pendingEditBlocked = true;
    await reload();
    /* 2) ترحيل المصحّح بنفس الرقم، وسطر التدقيق داخل نفس المعاملة */
    const afterText = (function () {
      try {
        const probe = Object.assign({}, input);
        return describeInputText(kind, probe);
      } catch (e) { return ''; }
    })();
    const auditExtra = {
      id: U.uid(), edit_token: rev.editToken, at: now(), user_id: u.id || null, user_name: byName || 'النظام', role: u.role || null,
      action: 'doc.edit', entity: meta0.store, entity_id: id, doc_no: rev.doc_no,
      amount_minor: num(input.amount_minor || input.pay_amount_minor || 0), currency: input.pay_currency || input.currency || input.from_currency || localCode(),
      note: 'قبل: ' + beforeText + ' · بعد: ' + afterText + (o.reason ? ' · السبب: ' + o.reason : ''),
      office_id: activeOfficeId(), device_id: deviceId,
    };
    let rec = null;
    try {
      recoveryInProgress = true;
      rec = await postCorrected(kind, input, rev.doc_no, auditExtra, legNos);
      recoveryInProgress = false;
    } catch (e) {
      recoveryInProgress = false;
      /* قد ينجح commit المالي ثم يفشل إجراء لاحق مثل تحديث سجل نشاط ثانوي.
         وجود edit_token في audit يثبت أن المستند المصحح حُفظ ذرياً؛ لا نستعيد القديم فوقه. */
      const committedAudit = (await DB.getAll('audit')).find((a) => a.edit_token === rev.editToken && a.action === 'doc.edit');
      if (committedAudit) {
        pendingEditBlocked = false;
        try { await DB.del('meta', rev.pendingId); } catch (_) { /* يُنظف عند الدخول التالي */ }
        await reload();
        const postedId = await findPostedEditId(kind, rev.doc_no);
        return { doc_no: rev.doc_no, id: postedId, before: beforeText, after: afterText, reversals: rev.reversals };
      }
      /* فشل الترحيل: استعادة القيم السابقة مع علامة تدقيق ذرّية تمنع تكرار الاستعادة بعد انقطاع الجهاز. */
      let restored = false;
      try {
        recoveryInProgress = true;
        const restoreAudit = {
          id: U.uid(), edit_token: rev.editToken, at: now(), user_id: u.id || null,
          user_name: byName || 'النظام', role: u.role || null, action: 'doc.edit.recovery_restore',
          entity: meta0.store, entity_id: id, doc_no: rev.doc_no,
          note: 'استعادة تلقائية للقيم السابقة بعد فشل التعديل', office_id: activeOfficeId(), device_id: deviceId,
        };
        await postCorrected(kind, beforeInput, rev.doc_no, restoreAudit, legNos);
        await DB.del('meta', rev.guardKey);
        await DB.del('meta', rev.pendingId);
        restored = true;
        pendingEditBlocked = false;
        recoveryInProgress = false;
      } catch (e2) { restored = false; recoveryInProgress = false; pendingEditBlocked = true; }
      await reload();
      throw new Error('لم يُطبَّق التعديل: ' + e.message + (restored ? ' — أُعيد المستند بقيمه السابقة' : ' — تعذّرت الاستعادة الآن؛ ستظل عملية الاستعادة معلّقة وتُعاد عند تسجيل الدخول بصلاحية مناسبة'));
    }
    /* لا نضع حذف علامة الاستعادة داخل try الخاص بالترحيل: فشل التنظيف بعد نجاح الترحيل
       يجب ألا يُفسَّر كفشل ترحيل ولا يطلق استعادة عكسية زائدة. وجود audit.edit_token
       يجعل التنظيف قابلاً للإعادة عند بدء التشغيل. */
    pendingEditBlocked = false;
    try { await DB.del('meta', rev.pendingId); } catch (_) { /* ستُنظَّف عند الدخول التالي */ }
    await reload();
    return { doc_no: rev.doc_no, id: rec && rec.id, before: beforeText, after: afterText, reversals: rev.reversals };
  }
  /* استعادة تعديلات انقطع تنفيذها بعد عكس الأصل وقبل تثبيت المستند المصحح.
     تُستدعى بعد مصادقة المستخدم فقط. وجود audit.edit_token يعني أن ترحيل التصحيح
     أو الاستعادة اكتمل ذرياً، ولذلك لا نعيد أي قيد مرة ثانية. */
  async function recoverPendingDocumentEdits() {
    const pending = (await DB.getAll('meta')).filter((x) => x && x.kind === 'doc_edit_pending');
    if (!pending.length) { pendingEditBlocked = false; return { recovered: 0, finalized: 0 }; }
    pendingEditBlocked = true;
    let recovered = 0; let finalized = 0;
    for (const item of pending) {
      if (item.office_id && item.office_id !== activeOfficeId()) continue;
      const auditRows = await DB.getAll('audit');
      const committed = auditRows.find((a) => a.edit_token === item.token);
      if (committed) {
        if (committed.action === 'doc.edit.recovery_restore' && item.guard_key) await DB.del('meta', item.guard_key);
        await DB.del('meta', item.id);
        finalized++;
        continue;
      }
      const perm = EDIT_PERMS[item.doc_kind];
      if (!perm || !can(perm)) {
        throw new Error('يوجد تعديل مستند غير مكتمل (' + (item.doc_no || item.doc_id) + '). يلزم تسجيل الدخول بمستخدم لديه صلاحية تعديل هذا النوع لإتمام الاستعادة قبل متابعة العمل.');
      }
      const u = currentUserRecord() || {};
      const restoreAudit = {
        id: U.uid(), edit_token: item.token, at: now(), user_id: u.id || null,
        user_name: u.name || u.username || 'النظام', role: u.role || null,
        action: 'doc.edit.recovery_restore', entity: item.store, entity_id: item.doc_id,
        doc_no: item.doc_no || '', note: 'استعادة تلقائية بعد انقطاع أثناء تعديل مستند',
        office_id: item.office_id || activeOfficeId(), device_id: deviceId,
      };
      try {
        recoveryInProgress = true;
        await postCorrected(item.doc_kind, item.before_input || {}, item.doc_no || '', restoreAudit, item.leg_nos || null);
        recoveryInProgress = false;
      } catch (recoveryError) {
        recoveryInProgress = false;
        pendingEditBlocked = true;
        throw recoveryError;
      }
      if (item.guard_key) await DB.del('meta', item.guard_key);
      await DB.del('meta', item.id);
      recovered++;
    }
    pendingEditBlocked = false;
    if (recovered || finalized) await reload();
    return { recovered, finalized };
  }

  /* وصف القيم القادمة من النموذج (بعد التعديل) */
  function describeInputText(kind, input) {
    const f = (minor, code) => U.fmtMoney(num(minor), decimalsOf(code || localCode())) + ' ' + (code || localCode());
    if (kind === 'exchange') return 'دفع ' + f(input.pay_amount_minor, input.pay_currency) + ' / استلم ' + f(input.take_amount_minor, input.take_currency) + ' بسعر ' + num(input.rate) + ' · ' + (input.settlement === 'balance' ? 'على الحساب' : 'نقداً') + ' · ' + (input.customer_name || '');
    if (kind === 'invoice') return (input.lines || []).map((l) => f(l.amount_minor, l.currency) + ' @ ' + num(l.rate)).join(' + ') + ' · ' + (input.settlement || 'cash') + ' · ' + (input.customer_name || '');
    if (kind === 'swap') {
      const got = num(input.received_minor) > 0 ? num(input.received_minor) : swapReceive(input.from_currency, input.to_currency, num(input.amount_minor), num(input.rate));
      return f(input.amount_minor, input.from_currency) + ' ← ' + f(got, input.to_currency) + ' بسعر ' + num(input.rate) + ' · ' + ((customer(input.customer_id) || {}).name || '');
    }
    if (kind === 'accxfer') {
      const a = (customer(input.from_customer_id) || {}).name || '';
      const b = (customer(input.to_customer_id) || {}).name || '';
      return f(input.amount_minor, input.from_currency) + ' من ' + a + ' إلى ' + b;
    }
    if (kind === 'transfer') return f(input.amount_minor, (vault(input.from_vault) || {}).currency) + ' · ' + ((vault(input.from_vault) || {}).name || '') + ' ← ' + ((vault(input.to_vault) || {}).name || '') + ' بسعر ' + num(input.rate);
    if (kind === 'btransfer') return f(input.amount_minor, localCode()) + ' نقل بين المصارف والخزائن';
    return f(input.amount_minor, input.currency) + ' · ' + (input.settlement === 'balance' ? 'على حساب العميل' : 'نقداً') + ' · ' + (input.customer_name || 'عميل نقدي');
  }

  /* ---------------- النقل بين المصارف والخزائن ----------------
     مصرف ← مصرف، مصرف ← خزنة، خزنة ← مصرف. نفس العملة فقط: التحويل بين عملتين
     له مستنده الخاص (تحويل بين الخزنتين) وله سعر صرف. */
  function bankTransferSources() {
    const out = [];
    d.vaults.forEach((v) => out.push({ kind: 'cash', id: v.id, name: v.name, currency: v.currency, balance: vaultBalance(v.id) }));
    d.banks.forEach((b) => out.push({ kind: 'bank', id: b.id, name: b.display_name, bank_name: b.bank_name || '', currency: b.currency, balance: bankBalance(b.id) }));
    return out;
  }
  function bankTransfersFor(from, to) {
    return (d.bankTransfers || [])
      .filter((x) => (!from || x.business_date >= from) && (!to || x.business_date <= to))
      .sort((a, b) => (a.business_date === b.business_date ? (a.created_at < b.created_at ? 1 : -1) : (a.business_date < b.business_date ? 1 : -1)));
  }
  async function addBankTransfer(input) {
    requirePerm('transfer.write', 'النقل بين المصارف والخزائن');
    const srcs = bankTransferSources();
    const from = srcs.find((x) => x.kind === input.from_kind && x.id === input.from_id);
    const to = srcs.find((x) => x.kind === input.to_kind && x.id === input.to_id);
    if (!from || !to) throw new Error('اختر الطرفين');
    if (from.kind === to.kind && from.id === to.id) throw new Error('لا يمكن النقل إلى نفس الحساب');
    if (from.currency !== to.currency) {
      throw new Error('النقل يكون بين حسابين بنفس العملة (' + from.currency + ' ≠ ' + to.currency + ') — لتحويل بين عملتين استخدم تحويل الخزنتين بسعر صرف');
    }
    const amount = Math.round(num(input.amount_minor));
    if (amount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
    /* الرصيد لا يكفي: تجاوز صريح بسبب مكتوب — نفس قاعدة الإيصال، للخزنة وللمصرف */
    const srcWhy = String(input.override_reason == null ? '' : input.override_reason).trim();
    const srcWord = from.kind === 'bank' ? 'الحساب' : 'الخزنة';
    let srcShort = 0;
    const date = input.date || U.todayISO();
    const year = String(U.parseISO(date).getFullYear());
    let saved = null;
    await DB.createNumbered({
      seqId: activeOfficeId() + ':btransfer:' + year, prefix: 'BT', year, fixedNo: input.postAs && input.postAs.docNo,
      extraRecords: input.auditExtra ? [{ store: 'audit', record: input.auditExtra }] : null,
      stores: ['bank_transfers', 'outbox'].concat(input.auditExtra ? ['audit'] : []),
      readStores: ['offices', 'vaults', 'banks', 'transactions', 'bank_transfers', 'transfers', 'office_transfers', 'invoices', 'cashcounts'],
      validate: (rows) => {
        const officeId = activeOfficeId();
        assertOfficeCurrencySnapshot(rows, officeId, localCode());
        const affectedCashVaults = [];
        if (from.kind === 'cash') affectedCashVaults.push(from.id);
        if (to.kind === 'cash') affectedCashVaults.push(to.id);
        assertCashDayOpen(rows, officeId, date, affectedCashVaults);
        const sourceRow = from.kind === 'bank'
          ? (rows.banks || []).find((x) => x.id === from.id && snapshotBelongs(x, officeId))
          : (rows.vaults || []).find((x) => x.id === from.id && snapshotBelongs(x, officeId));
        const targetRow = to.kind === 'bank'
          ? (rows.banks || []).find((x) => x.id === to.id && snapshotBelongs(x, officeId))
          : (rows.vaults || []).find((x) => x.id === to.id && snapshotBelongs(x, officeId));
        if (!sourceRow || !targetRow) throw new Error('أحد طرفَي النقل لم يعد متاحاً — أعد تحميل الصفحة وحاول مرة أخرى');
        const actualCode = sourceRow.currency;
        if (actualCode !== targetRow.currency || actualCode !== from.currency) throw new Error('تغيّرت عملة أحد الحسابين — أعد تحميل الصفحة وحاول مرة أخرى');
        const balance = from.kind === 'bank'
          ? bankBalanceFromRows(rows, from.id, officeId)
          : vaultBalanceFromRows(rows, from.id, officeId);
        if (amount > balance) {
          if (!input.override_negative) throw new Error('رصيد ' + from.name + ' لا يكفي (' + U.fmtMoney(balance, decimalsOf(actualCode)) + ' ' + actualCode + '). لو دفعت الفرق من جيبك، فعّل «تجاوز رصيد ' + srcWord + '» واكتب السبب — الرصيد يصبح سالباً ويُسجَّل باسمك.');
          if (!srcWhy) throw new Error('سبب تجاوز رصيد ' + srcWord + ' مطلوب — لا يصبح رصيد سالباً بلا سبب مكتوب');
          srcShort = amount - balance;
        }
      },
      make: (no) => {
        const rec = {
          id: U.uid(), doc_no: no, doc_label: 'نقل',
          from_kind: from.kind, from_id: from.id, from_name: from.name,
          to_kind: to.kind, to_id: to.id, to_name: to.name,
          amount_minor: amount, currency: from.currency,
          business_date: date, note: String(input.note || '').trim(),
          created_at: now(), updated_at: now(), deleted: false,
          office_id: activeOfficeId(), device_id: deviceId, demo: !!input.demo,
        };
        if (srcShort > 0) {
          const u = currentUserRecord() || {};
          const stampNow = now();
          if (from.kind === 'bank') {
            rec.bank_override = true; rec.bank_override_reason = srcWhy;
            rec.bank_override_by = u.name || u.username || ''; rec.bank_override_at = stampNow;
            rec.bank_short_minor = srcShort;
          } else {
            rec.vault_override = true; rec.vault_override_reason = srcWhy;
            rec.vault_override_by = u.name || u.username || ''; rec.vault_override_at = stampNow;
            rec.vault_short_minor = srcShort;
          }
        }
        saved = rec;
        const writes = [{ store: 'bank_transfers', record: rec }];
        return writes.concat(writes.map((w) => ({
          store: 'outbox', record: {
            id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
            at: rec.created_at, synced: false, device_id: deviceId, updated_at: rec.updated_at, deleted: false,
          },
        })));
      },
    });
    await reload();
    await logAudit({ action: 'btransfer.create', entity: 'bank_transfers', entity_id: saved.id, doc_no: saved.doc_no, amount_minor: amount, currency: from.currency, note: from.name + ' ← ' + to.name });
    if (srcShort > 0) {
      await logAudit({
        action: from.kind === 'bank' ? 'bank.negative' : 'vault.negative', entity: 'bank_transfers',
        entity_id: saved.id, doc_no: saved.doc_no, amount_minor: srcShort, currency: from.currency,
        note: 'تجاوز رصيد ' + from.name + ' بمقدار ' + U.fmtMoney(srcShort, decimalsOf(from.currency)) + ' ' + from.currency + ' — السبب: ' + srcWhy,
      });
    }
    return saved;
  }

  /* أرشفة سجل غير مالي (جرد / مطابقة مصرفية) — صلاحية مستقلة، بلا قيود عكسية وبلا حذف نهائي */
  const ARCHIVE_KINDS = {
    cashcount: { store: 'cashcounts', perm: 'cashcount.archive', label: 'محضر جرد' },
    reconciliation: { store: 'reconciliations', perm: 'reconciliation.archive', label: 'مطابقة مصرفية' },
  };
  async function archiveRecord(kind, id, reason) {
    const meta = ARCHIVE_KINDS[kind];
    if (!meta) throw new Error('نوع غير قابل للأرشفة: ' + kind);
    requirePerm(meta.perm, 'أرشفة ' + meta.label);
    const why = String(reason == null ? '' : reason).trim();
    if (!why) throw new Error('سبب الأرشفة مطلوب');
    const u = currentUserRecord() || {};
    const stamp = now();
    const out = await DB.runAtomic([meta.store], async (h) => {
      const row = await h.req(h.store(meta.store).get(id));
      if (!row) throw new Error('السجل غير موجود');
      if (row.deleted) throw new Error('السجل مؤرشف بالفعل');
      if (row.office_id && row.office_id !== activeOfficeId()) throw new Error('السجل يخص مكتباً آخر');
      const rec = Object.assign({}, row, {
        deleted: true, archived_at: stamp, archived_by: u.name || u.username || '',
        archive_reason: why, updated_at: stamp,
      });
      h.store(meta.store).put(rec);
      return { id, store: meta.store, archived_at: stamp, doc_no: row.doc_no || '' };
    });
    await enqueue(meta.store, id, 'delete');
    await reload();
    await logAudit({ action: 'doc.archive', entity: meta.store, entity_id: id, doc_no: out.doc_no, note: why });
    return out;
  }

  /* حركة نقدية فعلية: التسوية «على حساب العميل» لا تلمس نقد الخزنة */
  function isCashMove(t) { return (t.settlement || 'cash') !== 'balance'; }

  /* ---------------- balances & reports ---------------- */
  function movementsForVault(vaultId, from, to) {
    const out = [];
    (d.bankTransfers || []).forEach((x) => {
      if (!isOperational(x)) return;
      if (from && x.business_date < from) return;
      if (to && x.business_date > to) return;
      const outLeg = x.from_kind === 'cash' && x.from_id === vaultId;
      const inLeg = x.to_kind === 'cash' && x.to_id === vaultId;
      if (!outLeg && !inLeg) return;
      const lyd = lydEquivalent(num(x.amount_minor), x.currency, x.business_date);
      out.push({
        kind: outLeg ? 'transfer_out' : 'transfer_in', type: 'btransfer', id: x.id,
        date: x.business_date, created_at: x.created_at, doc_no: x.doc_no, doc_label: 'نقل',
        currency: x.currency, amount_minor: x.amount_minor, rate: 1, commission: 0,
        net_lyd: lyd, lyd_minor: lyd, customer: outLeg ? x.to_name : x.from_name,
        note: x.note, sign: outLeg ? -1 : 1, ref: 'btransfer',
      });
    });
    d.tx.forEach((t) => {
      if (!isOperational(t)) return;
      if (from && t.business_date < from) return;
      if (to && t.business_date > to) return;
      if (t.vault_id === vaultId && isCashMove(t)) {
        out.push({
          kind: t.type, id: t.id, date: t.business_date, created_at: t.created_at,
          doc_no: t.doc_no, doc_label: t.doc_label, currency: t.currency, amount_minor: t.amount_minor, rate: t.rate,
          commission: t.commission_minor || 0, net_lyd: t.net_lyd_minor == null ? t.lyd_minor : t.net_lyd_minor,
          lyd_minor: t.lyd_minor, customer: t.customer_name, note: t.note,
          sign: t.type === 'receipt' ? 1 : -1, ref: 'tx',
        });
      }
      /* رجل العملة المحلية لحركة بعملة أجنبية: رصيد الخزنة المحلية يتحرك بها،
         فتُعرض سطراً مستقلاً حتى يفسّر الكشف رصيد الخزنة بدل أن يترك فرقاً صامتاً */
      const leg = num(t.lyd_leg_minor);
      if (t.lyd_vault_id === vaultId && leg) {
        out.push({
          kind: leg > 0 ? 'leg_in' : 'leg_out', id: t.id, date: t.business_date, created_at: t.created_at,
          doc_no: t.doc_no, doc_label: t.doc_label, currency: localCode(), amount_minor: Math.abs(leg), rate: 1,
          commission: 0, net_lyd: Math.abs(leg), lyd_minor: Math.abs(leg),
          customer: t.customer_name, note: t.note, sign: leg > 0 ? 1 : -1, ref: 'tx', leg: true, parent_kind: t.type,
        });
      }
    });
    d.transfers.forEach((tr) => {
      if (!isOperational(tr)) return;
      if (tr.from_vault === vaultId) {
        if ((!from || tr.business_date >= from) && (!to || tr.business_date <= to)) {
          out.push({
            kind: 'transfer_out', id: tr.id, date: tr.business_date, created_at: tr.created_at, doc_no: '—',
            currency: tr.from_currency, amount_minor: tr.amount_minor, rate: tr.rate, lyd_minor: tr.lyd_out_minor,
            customer: 'تحويل إلى ' + (vault(tr.to_vault) ? vault(tr.to_vault).name : ''), note: tr.note, sign: -1, ref: 'transfer',
          });
        }
      }
      if (tr.to_vault === vaultId) {
        if ((!from || tr.business_date >= from) && (!to || tr.business_date <= to)) {
          out.push({
            kind: 'transfer_in', id: tr.id, date: tr.business_date, created_at: tr.created_at, doc_no: '—',
            currency: tr.to_currency, amount_minor: tr.received_minor, rate: tr.to_rate, lyd_minor: tr.lyd_in_minor,
            customer: 'تحويل من ' + (vault(tr.from_vault) ? vault(tr.from_vault).name : ''), note: tr.note, sign: 1, ref: 'transfer',
          });
        }
      }
    });
    (d.officeTransfersAll || []).forEach((x) => {
      if (!x || x.deleted || x.is_reversal || x.cancelled_at || x.doc_removed_at || x.kind !== 'cash') return;
      if (x.from_vault_id === vaultId && x.from_status === 'sent' &&
          (!from || x.business_date >= from) && (!to || x.business_date <= to)) {
        out.push({
          kind: 'officetransfer_out', id: x.id, date: x.business_date, created_at: x.created_at, doc_no: x.doc_no,
          currency: x.currency, amount_minor: x.amount_minor, rate: 1, lyd_minor: x.currency === localCode() ? x.amount_minor : toLyd(x.amount_minor, x.currency, marketRateOf(x.currency) || 1),
          customer: 'حوالة إلى ' + (x.to_office_name || ''), note: x.note, sign: -1, ref: 'officetransfer',
        });
      }
      const receiptDate = x.received_business_date || x.business_date;
      if (x.to_vault_id === vaultId && x.to_status === 'received' &&
          (!from || receiptDate >= from) && (!to || receiptDate <= to)) {
        out.push({
          kind: 'officetransfer_in', id: x.id, date: receiptDate, created_at: x.received_at || x.created_at, doc_no: x.doc_no,
          currency: x.currency, amount_minor: x.amount_minor, rate: 1, lyd_minor: x.currency === localCode() ? x.amount_minor : toLyd(x.amount_minor, x.currency, marketRateOf(x.currency) || 1),
          customer: 'حوالة من ' + (x.from_office_name || ''), note: x.note, sign: 1, ref: 'officetransfer',
        });
      }
    });
    d.invoices.forEach((i) => {
      if (!i || i.deleted || i.is_reversal || i.cancelled_at || i.doc_removed_at || i.settlement !== 'cash' || i.vault_id !== vaultId) return;
      if (from && i.business_date < from) return;
      if (to && i.business_date > to) return;
      out.push({
        kind: 'invoice', id: i.id, date: i.business_date, created_at: i.created_at,
        doc_no: i.doc_no, doc_label: i.doc_label, currency: localCode(), amount_minor: num(i.total_lyd_minor), rate: 1,
        commission: num(i.commission_minor), net_lyd: num(i.total_lyd_minor), lyd_minor: num(i.total_lyd_minor),
        customer: i.customer_name, note: i.note, sign: 1, ref: 'invoice',
      });
    });
    return out.sort((a, b) => (a.date === b.date ? (a.created_at < b.created_at ? -1 : 1) : (a.date < b.date ? -1 : 1)));
  }

  /* ---------------- customer accounts (ledger) ---------------- */
  function ledgerEntries(customerId, currency) {
    return d.ledger
      .filter((e) => (!customerId || e.customer_id === customerId) && (!currency || e.currency === currency))
      .sort((a, b) => (a.date === b.date ? (a.created_at < b.created_at ? -1 : 1) : (a.date < b.date ? -1 : 1)));
  }

  /* أرصدة العميل في كل عملة تعامل بها + الإجمالي المكافئ بالدينار */
  function customerBalances(customerId) {
    const map = {};
    ledgerEntries(customerId).forEach((e) => {
      const code = e.currency || localCode();
      map[code] = (map[code] || 0) + num(e.delta_minor);
    });
    const rows = Object.keys(map).map((code) => ({
      currency: code, name: nameOf(code), decimals: decimalsOf(code), balance: map[code],
      lyd: lydEquivalent(map[code], code),
    })).sort((a, b) => Math.abs(b.lyd) - Math.abs(a.lyd));
    return { rows, total_lyd: rows.reduce((a, r) => a + r.lyd, 0), count: rows.length };
  }

  /* حسابات العميل: كل حساب بعملة واحدة.
     العملات المعلنة على بطاقة العميل (customer.accounts) تتحد مع كل عملة لها حركة
     في دفتر الأستاذ، فرصيد كل حساب يُحسب من الحركات نفسها ولا يُخزَّن رقمه. */
  function customerAccounts(customerId, asOf) {
    const c = customer(customerId);
    const declared = (c && Array.isArray(c.accounts) ? c.accounts : []).filter((x) => !!currency(x));
    const map = {};
    declared.forEach((code) => { map[code] = { currency: code, declared: true, balance: 0 }; });
    ledgerEntries(customerId).forEach((e) => {
      if (asOf && e.date > asOf) return;
      const code = e.currency || localCode();
      if (!map[code]) map[code] = { currency: code, declared: false, balance: 0 };
      map[code].balance += num(e.delta_minor);
    });
    const rows = Object.keys(map).map((code) => {
      const bal = map[code].balance;
      return {
        currency: code, name: nameOf(code), decimals: decimalsOf(code), balance: bal,
        declared: map[code].declared, lyd: lydEquivalent(bal, code),
      };
    }).sort((a, b) => (Math.abs(b.lyd) - Math.abs(a.lyd)) || String(a.currency).localeCompare(String(b.currency)));
    return { rows, count: rows.length, total_lyd: rows.reduce((a, r) => a + r.lyd, 0) };
  }

  async function openCustomerAccount(customerId, code) {
    requirePerm('customer.edit', 'فتح حساب بعملة للعميل');
    const c = customer(customerId);
    if (!c) throw new Error('العميل غير موجود');
    const cc = String(code || '').toUpperCase().trim();
    if (!currency(cc)) throw new Error('العملة غير معروفة');
    const list = (Array.isArray(c.accounts) ? c.accounts.slice() : []);
    if (list.indexOf(cc) < 0) list.push(cc);
    return upsertCustomer({ id: customerId, accounts: list });
  }

  /* إزالة حساب لا حركة عليه ولا رصيد — الحساب الذي فيه رصيد أو حركة يبقى في الكشف */
  async function removeCustomerAccount(customerId, code) {
    requirePerm('customer.edit', 'إزالة حساب بعملة للعميل');
    const c = customer(customerId);
    if (!c) throw new Error('العميل غير موجود');
    const cc = String(code || '').toUpperCase().trim();
    if (customerBalance(customerId, cc) !== 0) throw new Error('لا يمكن إزالة حساب عليه رصيد — سوِّ الرصيد أولاً');
    if (ledgerEntries(customerId, cc).length) throw new Error('لا يمكن إزالة حساب له حركات — الحركات تبقى في كشف الحساب');
    const list = (Array.isArray(c.accounts) ? c.accounts : []).filter((x) => x !== cc);
    return upsertCustomer({ id: customerId, accounts: list });
  }

  /* خريطة أرصدة كل العملاء مرة واحدة (لقائمة العملاء) */
  function customerBalancesMap() {
    const out = {};
    d.ledger.forEach((e) => {
      const code = e.currency || localCode();
      /* القيد المسجّل على عميل معروف يُحسب مرة واحدة بمفتاح المعرّف.
         مفتاح الاسم يبقى للقيود المكتوبة باسم فقط (عميل نقدي لم يُسجَّل). */
      const keys = [];
      if (e.customer_id) keys.push('id:' + e.customer_id);
      else if (e.customer_name) keys.push('name:' + (e.customer_name || '').trim());
      keys.forEach((k) => {
        out[k] = out[k] || {};
        out[k][code] = (out[k][code] || 0) + num(e.delta_minor);
      });
    });
    return out;
  }

  function customerBalance(customerId, code) {
    return ledgerEntries(customerId, code).reduce((a, e) => a + num(e.delta_minor), 0);
  }

  /* أرصدة العميل لكل عملة، مع سجل حركات يحمل الرصيد بعد كل حركة */
  function customerLedger(customerId, asOf) {
    const entries = ledgerEntries(customerId).filter((e) => !asOf || e.date <= asOf);
    const running = {};
    const rows = entries.map((e) => {
      running[e.currency] = (running[e.currency] || 0) + num(e.delta_minor);
      return Object.assign({}, e, { balance_after: running[e.currency] });
    });
    const balances = Object.keys(running).map((code) => ({
      currency: code, decimals: decimalsOf(code), balance: running[code],
    })).filter((b) => b.balance !== 0 || true);
    return { rows: rows.slice().reverse(), balances, entries };
  }

  /* مجموع أرصدة العملاء المحفوظة في خزنة عملة معينة (التزامات على المكتب)
     يُحسب لكل عميل على حدة ويُجمع الموجب فقط، فلا يقلّل دينُ عميل ما نأتمنه لغيره */
  function customersHeldIn(code) {
    const map = {};
    d.ledger.forEach((e) => {
      if (e.currency !== code) return;
      const k = e.customer_id || e.customer_name;
      map[k] = (map[k] || 0) + num(e.delta_minor);
    });
    let sum = 0;
    Object.keys(map).forEach((k) => { if (map[k] > 0) sum += map[k]; });
    return sum;
  }

  /* أرصدة العملاء الموجودة فعلياً داخل خزنة معينة (مالهم لا مال المكتب)
     لكل عميل في كل عملة رصيد واحد، ويُنسب إلى آخر مكان حُفظ فيه ماله،
     فلا يُحسب رصيد سالب في مكان مقابل رصيد موجب في مكان آخر */
  function customerHolds(asOf) {
    const map = {};
    d.ledger.filter((e) => !asOf || e.date <= asOf).slice().sort((a, b) => (a.date === b.date ? (a.created_at < b.created_at ? -1 : 1) : (a.date < b.date ? -1 : 1))).forEach((e) => {
      const k = (e.customer_id || e.customer_name) + '|' + e.currency;
      const row = map[k] || (map[k] = { customer_id: e.customer_id || null, customer_name: e.customer_name || 'عميل نقدي', currency: e.currency, decimals: decimalsOf(e.currency), net: 0, vault_id: null, bank_id: null });
      row.net += num(e.delta_minor);
      if (e.hold_vault_id) { row.vault_id = e.hold_vault_id; row.bank_id = null; }
      if (e.hold_bank_id) { row.bank_id = e.hold_bank_id; row.vault_id = null; }
    });
    return Object.keys(map).map((k) => map[k]);
  }

  function customersHeldInVault(vaultId, asOf) {
    return customerHolds(asOf).filter((r) => r.net > 0 && r.vault_id === vaultId).reduce((a, r) => a + r.net, 0);
  }

  /* مال العملاء المودع في حساب مصرفي معيّن (التزام على المكتب، ليس ملكه) */
  function customersHeldInBank(bankId, asOf) {
    return customerHolds(asOf).filter((r) => r.net > 0 && r.bank_id === bankId).reduce((a, r) => a + r.net, 0);
  }

  /* مال المكتب فعلياً في الحساب = رصيد المصرف الفعلي ناقص إيداعات العملاء */
  function bankOwn(bankId, asOf) {
    return bankBalance(bankId, asOf) - customersHeldInBank(bankId, asOf);
  }

  function settlementOf(t) { return t.settlement === 'balance' ? 'balance' : 'cash'; }

  /* ---------------- المصارف ---------------- */
  function bank(id) { return d.banks.find((b) => b.id === id) || null; }

  async function upsertBank(input) {
    const existing = input.id ? bank(input.id) : null;
    const rec = Object.assign({
      id: existing ? existing.id : U.uid(), display_name: '', bank_name: '', account_no: '',
      currency: localCode(), note: '', opening_minor: 0, reconcile: false, archived: false, office_id: activeOfficeId(),
      created_at: now(), deleted: false, demo: false,
    }, existing || {}, omitUndefined(input), { updated_at: now(), device_id: deviceId });
    if (!rec.id) rec.id = existing ? existing.id : U.uid();
    if (!rec.office_id) rec.office_id = activeOfficeId();
    if (!rec.display_name) throw new Error('اسم الحساب مطلوب');
    if (!currency(rec.currency)) throw new Error('العملة غير معروفة');
    await DB.put('banks', rec);
    await enqueue('banks', rec.id);
    await reload();
    return rec;
  }

  async function deleteBank(id) {
    const b = bank(id);
    if (!b) return false;
    const used = d.tx.some((t) => t.bank_id === id);
    /* النقل بين المصارف والخزائن يخصّ المصرف أيضاً — بلا هذا الفحص يُحذف المصرف وتبقى حركاته معلّقة عليه */
    const moved = (d.bankTransfers || []).some((t) =>
      (t.from_kind === 'bank' && t.from_id === id) || (t.to_kind === 'bank' && t.to_id === id));
    if (used || moved) throw new Error('لا يمكن حذف حساب عليه حركات أو تحويلات — يمكنك تعديل اسمه أو أرشفته');
    await DB.put('banks', Object.assign({}, b, { deleted: true, updated_at: now() }));
    await reload();
    return true;
  }

  /* رصيد الحساب المصرفي — نفس منطق الخزنة، جاهز للمطابقة الشهرية */
  function bankBalance(bankId, asOf) {
    const b = bank(bankId);
    if (!b) return 0;
    let bal = b.opening_date && asOf && b.opening_date > asOf ? 0 : num(b.opening_minor);
    d.tx.forEach((t) => {
      if (t.bank_id !== bankId || !isOperational(t)) return;
      if (asOf && t.business_date > asOf) return;
      if (bankStatusOf(t) !== 'completed') return;
      bal += t.type === 'receipt' ? num(t.amount_minor) : -num(t.amount_minor);
    });
    d.invoices.forEach((i) => {
      if (!isOperational(i) || i.settlement !== 'bank' || i.bank_id !== bankId) return;
      if (asOf && i.business_date > asOf) return;
      bal += num(i.total_lyd_minor);
    });
    (d.bankTransfers || []).forEach((x) => {
      if (!isOperational(x) || (asOf && x.business_date > asOf)) return;
      if (x.from_kind === 'bank' && x.from_id === bankId) bal -= num(x.amount_minor);
      if (x.to_kind === 'bank' && x.to_id === bankId) bal += num(x.amount_minor);
    });
    return bal;
  }

  function bankStatusOf(t) { return t.bank_status || 'completed'; }

  const BANK_STATUS_AR = { completed: 'منفّذة', pending: 'معلّقة', returned: 'مرتجعة' };

  async function setBankStatus(txId, status, reason, by) {
    requirePerm('bank.status', 'تغيير حالة حوالة مصرفية');
    if (['completed', 'pending', 'returned'].indexOf(status) < 0) throw new Error('حالة غير معروفة');
    const u = currentUserRecord() || {};
    const stamp = now();
    const result = await DB.runAtomic(['transactions', 'ledger', 'outbox', 'audit'], async (h) => {
      const [current, settingsRows, officeRows] = await Promise.all([
        h.req(h.store('transactions').get(txId)), h.req(h.store('settings').getAll()), h.req(h.store('offices').getAll()),
      ]);
      assertActiveOfficeSnapshot({ settings: settingsRows, offices: officeRows }, activeOfficeId());
      if (!current || current.doc_removed_at || current.deleted) throw new Error('الحركة غير موجودة');
      if (current.office_id && current.office_id !== activeOfficeId()) throw new Error('الحركة تخص مكتباً آخر');
      if (!current.bank_id) throw new Error('حالة التحويل تنطبق على حركات المصارف فقط');
      const prev = bankStatusOf(current);
      if (prev === status) return current;
      const log = (current.status_log || []).concat([{ from: prev, to: status, at: stamp, reason: (reason || '').trim(), by: (by || '').trim() }]);
      const rec = Object.assign({}, current, { bank_status: status, status_log: log, updated_at: stamp });
      const ledgerWrites = [];
      if (rec.invoice_id && status === 'completed' && !rec.ledger_posted && rec.customer_id && num(rec.settle_amount_minor)) {
        const code = rec.settle_currency || localCode();
        const entry = {
          id: U.uid(), customer_id: rec.customer_id, customer_name: rec.customer_name,
          currency: code, decimals: decimalsOf(code), delta_minor: num(rec.settle_amount_minor),
          hold_vault_id: null, hold_bank_id: rec.bank_id || null,
          doc_kind: rec.type, doc_id: rec.id, doc_no: rec.doc_no, doc_label: rec.doc_label,
          date: rec.business_date, office_id: rec.office_id,
          note: (rec.note || '') + ' — تحصيل حوالة ' + (rec.ref_no || rec.doc_no),
          override: false, override_reason: '', posted_from: 'bank_settlement',
          created_at: stamp, updated_at: stamp, deleted: false, device_id: deviceId, demo: !!rec.demo,
        };
        ledgerWrites.push(entry);
        rec.ledger_posted = true;
        rec.ledger_posted_at = stamp;
      }
      if (rec.invoice_id && status === 'returned' && rec.ledger_posted && !rec.ledger_reversed) {
        const code = rec.settle_currency || localCode();
        const entry = {
          id: U.uid(), customer_id: rec.customer_id, customer_name: rec.customer_name,
          currency: code, decimals: decimalsOf(code), delta_minor: -num(rec.settle_amount_minor),
          hold_vault_id: null, hold_bank_id: null,
          doc_kind: rec.type, doc_id: rec.id, doc_no: rec.doc_no, doc_label: rec.doc_label,
          date: U.todayISO(), office_id: rec.office_id,
          note: 'عكس تحصيل مرتجع — ' + (rec.doc_label || '') + ' ' + (rec.doc_no || '') + (reason ? ' · ' + reason : ''),
          override: false, override_reason: '', posted_from: 'bank_return_reversal', reversal_of: rec.id,
          created_at: stamp, updated_at: stamp, deleted: false, device_id: deviceId, demo: !!rec.demo,
        };
        ledgerWrites.push(entry);
        rec.ledger_reversed = true;
        rec.ledger_reversed_at = stamp;
      }
      h.store('transactions').put(rec);
      ledgerWrites.forEach((entry) => h.store('ledger').put(entry));
      const outbox = [{ entity: 'transactions', entity_id: rec.id }]
        .concat(ledgerWrites.map((entry) => ({ entity: 'ledger', entity_id: entry.id })));
      outbox.forEach((x) => h.store('outbox').put({
        id: U.uid(), entity: x.entity, entity_id: x.entity_id, op: 'upsert',
        at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false,
      }));
      h.store('audit').put({
        id: U.uid(), at: stamp, user_id: u.id || null, user_name: u.name || 'النظام', role: u.role || null,
        action: 'bank.status', entity: 'transactions', entity_id: rec.id, doc_no: rec.doc_no || '',
        amount_minor: num(rec.amount_minor), currency: rec.currency || '',
        note: (BANK_STATUS_AR[prev] || prev) + ' ← ' + (BANK_STATUS_AR[status] || status) + (reason ? ' · ' + reason : '') + (by ? ' · ' + by : ''),
        office_id: activeOfficeId(), device_id: deviceId,
      });
      return rec;
    });
    await reload();
    return result;
  }

  /* ---------------- مطابقة المصرف الشهرية ---------------- */
  function systemBalanceFor(bankId, from, to) {
    let bal = 0;
    d.tx.forEach((t) => {
      if (t.bank_id !== bankId) return;
      if (t.business_date < from || t.business_date > to) return;
      if (bankStatusOf(t) !== 'completed') return;
      bal += t.type === 'receipt' ? num(t.amount_minor) : -num(t.amount_minor);
    });
    d.invoices.forEach((i) => {
      if (i.settlement !== 'bank' || i.bank_id !== bankId) return;
      if (i.business_date < from || i.business_date > to) return;
      bal += num(i.total_lyd_minor);
    });
    return bal;
  }

  async function saveReconciliation(input) {
    requirePerm('bank.reconcile', 'اعتماد المطابقة المصرفية');
    const from = String(input.from || '').trim();
    const to = String(input.to || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
      throw new Error('فترة المطابقة غير صحيحة — راجع تاريخ البداية والنهاية');
    }
    if (!String(input.signed_by || '').trim()) throw new Error('اسم من أجرى المطابقة مطلوب');
    const statementBalance = Math.round(num(input.statement_balance_minor));
    const matched = Array.isArray(input.matched) ? Array.from(new Set(input.matched.map(String))) : [];
    const stamp = now();
    const u = currentUserRecord() || {};
    const officeId = activeOfficeId();
    const result = await DB.runAtomic(['banks', 'transactions', 'invoices', 'bank_transfers', 'reconciliations', 'outbox', 'audit'], async (h) => {
      const [bankRows, txRows, invoiceRows, transferRows, recRows, settingsRows, officeRows] = await Promise.all([
        h.req(h.store('banks').getAll()), h.req(h.store('transactions').getAll()), h.req(h.store('invoices').getAll()),
        h.req(h.store('bank_transfers').getAll()), h.req(h.store('reconciliations').getAll()),
        h.req(h.store('settings').getAll()), h.req(h.store('offices').getAll()),
      ]);
      const snapshot = { banks: bankRows, transactions: txRows, invoices: invoiceRows, bank_transfers: transferRows };
      assertActiveOfficeSnapshot({ settings: settingsRows, offices: officeRows }, officeId);
      const b = bankRows.find((x) => x.id === input.bank_id && snapshotBelongs(x, officeId) && !x.deleted && !x.archived);
      if (!b) throw new Error('الحساب المصرفي غير موجود أو لا يتبع المكتب الحالي');
      const existing = recRows.find((r) => !r.deleted && r.bank_id === b.id && r.office_id === officeId && r.from === from && r.to === to) || null;
      const id = existing ? existing.id : (input.id || U.uid());
      const systemBalance = bankBalanceFromRows(snapshot, b.id, officeId, to);
      const rec = Object.assign({}, existing || {}, {
        id, bank_id: b.id, currency: b.currency, office_id: officeId,
        created_at: existing ? existing.created_at : stamp, deleted: false, demo: false,
        from, to, statement_balance_minor: statementBalance, system_balance_minor: systemBalance,
        difference_minor: statementBalance - systemBalance, matched,
        note: String(input.note || '').trim(), signed_by: String(input.signed_by || '').trim(),
        date: input.date || U.todayISO(), updated_at: stamp, device_id: deviceId,
      });
      h.store('reconciliations').put(rec);
      h.store('outbox').put({ id: U.uid(), entity: 'reconciliations', entity_id: rec.id, op: 'upsert', at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false });
      h.store('audit').put({
        id: U.uid(), at: stamp, user_id: u.id || null, user_name: u.name || 'النظام', role: u.role || null,
        action: 'reconcile.save', entity: 'reconciliations', entity_id: rec.id,
        amount_minor: statementBalance, currency: b.currency,
        note: 'مطابقة مصرفية ' + b.display_name + ' · ' + from + ' إلى ' + to + ' · الفرق ' + rec.difference_minor + (rec.note ? ' · ' + rec.note : ''),
        office_id: officeId, device_id: deviceId,
      });
      return rec;
    });
    await reload();
    return result;
  }

  function reconciliationsFor(bankId) {
    return d.reconciliations.filter((r) => r.bank_id === bankId).sort((a, b) => (a.to < b.to ? 1 : -1));
  }

  function bankMovements(bankId, from, to) {
    const inRange = (x) => (!from || x.business_date >= from) && (!to || x.business_date <= to);
    const out = d.tx.filter((t) => t.bank_id === bankId && isOperational(t) && inRange(t))
      .map((t) => Object.assign({}, t, { doc_kind: t.type, movement_kind: 'transaction' }));
    d.invoices.forEach((i) => {
      if (!isOperational(i) || i.settlement !== 'bank' || i.bank_id !== bankId || !inRange(i)) return;
      out.push({
        id: i.id, doc_kind: 'invoice', movement_kind: 'invoice', type: 'receipt', doc_no: i.doc_no, doc_label: i.doc_label,
        business_date: i.business_date, created_at: i.created_at, currency: localCode(),
        amount_minor: num(i.total_lyd_minor), bank_status: 'completed', status_log: [],
        ref_no: i.ref_no || '', ref_date: i.ref_date || '', customer_name: i.customer_name || '',
        note: i.note || '', settlement: 'bank', invoice: true,
      });
    });
    (d.bankTransfers || []).forEach((x) => {
      if (!isOperational(x) || !inRange(x)) return;
      const incoming = x.to_kind === 'bank' && x.to_id === bankId;
      const outgoing = x.from_kind === 'bank' && x.from_id === bankId;
      if (!incoming && !outgoing) return;
      out.push({
        id: x.id, doc_kind: 'bank_transfer', movement_kind: 'bank_transfer', type: incoming ? 'receipt' : 'payment',
        doc_no: x.doc_no || '', doc_label: x.doc_label || 'نقل بين الحسابات', business_date: x.business_date,
        created_at: x.created_at, currency: x.currency, amount_minor: num(x.amount_minor), bank_status: 'completed',
        status_log: [], ref_no: '', customer_name: incoming ? (x.from_name || 'تحويل وارد') : (x.to_name || 'تحويل صادر'),
        note: x.note || '', transfer_side: incoming ? 'in' : 'out',
      });
    });
    return out.sort((a, b) => (a.business_date === b.business_date ? (String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id))) : (a.business_date < b.business_date ? -1 : 1)));
  }

  function vaultBalance(vaultId, asOf) {
    const v = vault(vaultId);
    if (!v) return 0;
    let bal = num(v.opening_minor);
    if (v.opening_date && asOf && v.opening_date > asOf) bal = 0;
    d.tx.forEach((t) => {
      if (!t || t.deleted || t.is_reversal || t.cancelled_at || t.doc_removed_at || (asOf && t.business_date > asOf)) return;
      if (t.vault_id === vaultId && isCashMove(t)) bal += t.type === 'receipt' ? num(t.amount_minor) : -num(t.amount_minor);
      if (t.lyd_vault_id === vaultId && num(t.lyd_leg_minor)) bal += num(t.lyd_leg_minor);
    });
    (d.bankTransfers || []).forEach((x) => {
      if (!x || x.deleted || x.is_reversal || x.cancelled_at || x.doc_removed_at || (asOf && x.business_date > asOf)) return;
      if (x.from_kind === 'cash' && x.from_id === vaultId) bal -= num(x.amount_minor);
      if (x.to_kind === 'cash' && x.to_id === vaultId) bal += num(x.amount_minor);
    });
    d.transfers.forEach((tr) => {
      if (!tr || tr.deleted || tr.is_reversal || tr.cancelled_at || tr.doc_removed_at || (asOf && tr.business_date > asOf)) return;
      if (tr.from_vault === vaultId) bal -= num(tr.amount_minor);
      if (tr.to_vault === vaultId) bal += num(tr.received_minor);
    });
    (d.officeTransfersAll || []).forEach((x) => {
      if (!x || x.deleted || x.is_reversal || x.cancelled_at || x.doc_removed_at || x.kind !== 'cash') return;
      if (x.from_vault_id === vaultId && x.from_status === 'sent' && (!asOf || x.business_date <= asOf)) bal -= num(x.amount_minor);
      const receiptDate = x.received_business_date || x.business_date;
      if (x.to_vault_id === vaultId && x.to_status === 'received' && (!asOf || receiptDate <= asOf)) bal += num(x.amount_minor);
    });
    d.invoices.forEach((i) => {
      if (!i || i.deleted || i.is_reversal || i.cancelled_at || i.doc_removed_at || i.settlement !== 'cash' || i.vault_id !== vaultId) return;
      if (asOf && i.business_date > asOf) return;
      bal += num(i.total_lyd_minor);
    });
    return bal;
  }

  function vaultStats(vaultId, from, to) {
    const v = vault(vaultId);
    if (!v) return null;
    const rows = movementsForVault(vaultId, from, to);
    /* الرصيد الافتتاحي = رصيد الخزنة الحقيقي في اليوم السابق لبداية الفترة.
       خزنة افتُتحت داخل الفترة: افتتاح الفترة صفر، ومبلغ افتتاحها يظهر كحركة صريحة بتاريخ افتتاحها،
       فلا يختفي مبلغ من الكشف بسبب مقارنة تواريخ. */
    const openDate = v.opening_date || '';
    const openMinor = num(v.opening_minor);
    const opening = from ? vaultBalance(vaultId, U.addDays(from, -1)) : openMinor;
    const openingInPeriod = !!(from && openMinor && openDate && openDate >= from && (!to || openDate <= to));
    const openingRow = openingInPeriod ? {
      kind: 'opening', id: '', date: openDate, created_at: '', doc_no: '', doc_label: 'رصيد افتتاحي',
      currency: v.currency, amount_minor: openMinor, rate: 1, commission: 0,
      net_lyd: lydEquivalent(openMinor, v.currency, openDate), lyd_minor: lydEquivalent(openMinor, v.currency, openDate),
      customer: '', note: 'رصيد افتتاحي للخزنة بتاريخ ' + U.fmtShortDate(openDate), sign: 1, ref: 'opening',
    } : null;
    const movements = (openingRow ? rows.concat([openingRow]) : rows.slice())
      .sort((a, b) => (a.date === b.date ? (a.created_at < b.created_at ? -1 : 1) : (a.date < b.date ? -1 : 1)));
    let receipts = 0, payments = 0, tin = 0, tout = 0, lydIn = 0, lydOut = 0, commission = 0, legIn = 0, legOut = 0;
    movements.forEach((m) => {
      const a = num(m.amount_minor);
      if (m.kind === 'opening') return; /* يُحسب في opening_in لا في القبض */
      if (m.kind === 'receipt' || m.kind === 'invoice') { receipts += a; lydIn += num(m.lyd_minor); commission += num(m.commission || 0); }
      else if (m.kind === 'payment') { payments += a; lydOut += num(m.lyd_minor); commission += num(m.commission || 0); }
      else if (m.kind === 'transfer_in' || m.kind === 'officetransfer_in') { tin += a; lydIn += num(m.lyd_minor); }
      else if (m.kind === 'transfer_out' || m.kind === 'officetransfer_out') { tout += a; lydOut += num(m.lyd_minor); }
      else if (m.kind === 'leg_in') { legIn += a; }
      else if (m.kind === 'leg_out') { legOut += a; }
    });
    const openingIn = openingRow ? openMinor : 0;
    const totalIn = receipts + tin + legIn + openingIn;
    const totalOut = payments + tout + legOut;
    const closing = opening + totalIn - totalOut;
    /* تدقيق: كل رقم في الكشف يجب أن يعود إلى رصيد الخزنة الفعلي في نهاية الفترة */
    const truth = vaultBalance(vaultId, to || null);
    return {
      vault: v, currency: v.currency, opening, opening_row: openingRow, opening_in: openingIn,
      receipts, payments, transfers_in: tin, transfers_out: tout,
      closing, movements, count: movements.length, mv_count: rows.length,
      total_in: totalIn, in_moves: receipts + tin + legIn, total_out: totalOut, net: totalIn - totalOut,
      lyd_in: lydIn, lyd_out: lydOut, commission, lyd_leg_in: legIn, lyd_leg_out: legOut,
      net_lyd: lydIn - lydOut,
      reconcile: { ok: closing === truth, truth, diff: closing - truth },
    };
  }

  function lydEquivalent(minor, code, date) {
    if (code === localCode()) return minor;
    const r = rateFor(code, date);
    const rate = r.sell || r.buy || r.market || 0;
    return toLyd(minor, code, rate);
  }

  function report(opts) {
    const from = opts.from, to = opts.to;
    const vaults = d.vaults.filter((v) => (!opts.vault_id || v.id === opts.vault_id) && (!opts.currency || v.currency === opts.currency));
    const rows = vaults.map((v) => {
      const s = vaultStats(v.id, from, to);
      return {
        vault_id: v.id, vault_name: v.name, currency: v.currency, decimals: decimalsOf(v.currency),
        opening: s.opening, receipts: s.receipts, payments: s.payments,
        transfers_in: s.transfers_in, transfers_out: s.transfers_out, closing: s.closing,
        opening_lyd: lydEquivalent(s.opening, v.currency, from),
        receipts_lyd: s.lyd_in, payments_lyd: s.lyd_out, closing_lyd: lydEquivalent(s.closing, v.currency, to),
        count: s.count, commission: s.commission,
        lyd_leg_in: s.lyd_leg_in || 0, lyd_leg_out: s.lyd_leg_out || 0,
        customers: customersHeldInVault(v.id, to),
        office: s.closing - customersHeldInVault(v.id, to),
        reconcile_ok: !!(s.reconcile && s.reconcile.ok),
        reconcile_truth: s.reconcile ? s.reconcile.truth : s.closing,
        reconcile_diff: s.reconcile ? s.reconcile.diff : 0,
      };
    });
    const byCurrency = {};
    rows.forEach((r) => {
      const k = r.currency;
      if (!byCurrency[k]) byCurrency[k] = { currency: k, decimals: r.decimals, opening: 0, receipts: 0, payments: 0, transfers_in: 0, transfers_out: 0, closing: 0, receipts_lyd: 0, payments_lyd: 0, count: 0, vaults: 0, commission: 0 };
      const c = byCurrency[k];
      c.opening += r.opening; c.receipts += r.receipts; c.payments += r.payments;
      c.transfers_in += r.transfers_in; c.transfers_out += r.transfers_out; c.closing += r.closing;
      c.receipts_lyd += r.receipts_lyd; c.payments_lyd += r.payments_lyd; c.count += r.count; c.vaults++; c.commission += r.commission || 0;
    });
    const totals = rows.reduce((a, r) => ({
      receipts_lyd: a.receipts_lyd + r.receipts_lyd, payments_lyd: a.payments_lyd + r.payments_lyd,
      count: a.count + r.count, commission: a.commission + (r.commission || 0),
    }), { receipts_lyd: 0, payments_lyd: 0, count: 0, commission: 0 });
    return { from, to, rows, byCurrency: Object.values(byCurrency), totals };
  }

  function customerSummary(from, to) {
    const map = {};
    const touch = (name, idNumber, id) => {
      const key = id || (name || 'غير محدد') + '|' + (idNumber || '');
      if (!map[key]) map[key] = { key, id, name: name || 'عميل نقدي', id_number: idNumber || '', count: 0, receipts_lyd: 0, payments_lyd: 0, receipts_minor: 0, payments_minor: 0, last: '' };
      return map[key];
    };
    d.tx.forEach((t) => {
      if (!isOperational(t)) return;
      if (from && t.business_date < from) return;
      if (to && t.business_date > to) return;
      const row = touch(t.customer_name, t.customer_id_number, t.customer_id);
      row.count++;
      if (t.type === 'receipt') { row.receipts_lyd += t.lyd_minor; row.receipts_minor += t.amount_minor; }
      else { row.payments_lyd += t.lyd_minor; row.payments_minor += t.amount_minor; }
      if (t.business_date > row.last) row.last = t.business_date;
    });
    return Object.values(map).sort((a, b) => (b.receipts_lyd + b.payments_lyd) - (a.receipts_lyd + a.payments_lyd));
  }

  function customerHistory(id) {
    const c = customer(id);
    if (!c) return null;
    const same = (row) => row.customer_id === c.id ||
      (!row.customer_id && (row.customer_name || '').trim() === c.name && (row.customer_id_number || '') === (c.id_number || ''));
    const tx = d.tx.filter(same).sort((a, b) => (a.business_date === b.business_date ? (a.doc_no < b.doc_no ? 1 : -1) : (a.business_date < b.business_date ? 1 : -1)));
    const invoices = (d.invoices || []).filter(same).sort((a, b) => (a.business_date < b.business_date ? 1 : -1));
    const byCurrency = {};
    let receiptsLyd = 0, paymentsLyd = 0;
    tx.forEach((t) => {
      const cur = byCurrency[t.currency] = byCurrency[t.currency] || { currency: t.currency, receipts: 0, payments: 0, count: 0 };
      cur.count++;
      if (t.type === 'receipt') { cur.receipts += num(t.amount_minor); receiptsLyd += num(t.lyd_minor); }
      else { cur.payments += num(t.amount_minor); paymentsLyd += num(t.lyd_minor); }
    });
    const dates = tx.map((t) => t.business_date).concat(invoices.map((i) => i.business_date)).sort();
    return {
      customer: c, tx, invoices,
      totals: { count: tx.length, invoices: invoices.length, receipts_lyd: receiptsLyd, payments_lyd: paymentsLyd, net_lyd: receiptsLyd - paymentsLyd },
      byCurrency: Object.values(byCurrency),
      first: dates[0] || '', last: dates[dates.length - 1] || '',
    };
  }

  function dayTotals(dateISO) {
    const day = dateISO || U.todayISO();
    let receipts = 0, payments = 0, rCount = 0, pCount = 0;
    d.tx.forEach((t) => {
      if (!isOperational(t)) return;
      if (t.business_date !== day) return;
      if (t.type === 'receipt') { receipts += t.lyd_minor; rCount++; } else { payments += t.lyd_minor; pCount++; }
    });
    d.invoices.forEach((i) => {
      if (!isOperational(i)) return;
      if (i.business_date !== day) return;
      if (i.settlement === 'credit') return;
      receipts += num(i.total_lyd_minor); rCount++;
    });
    return { receipts, payments, net: receipts - payments, count: rCount + pCount, rCount, pCount };
  }

  function lastNDays(n, endISO) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const date = U.addDays(endISO || U.todayISO(), -i);
      const t = dayTotals(date);
      out.push({ date, receipts: t.receipts, payments: t.payments });
    }
    return out;
  }

  /* ---------------- الحركات بين المكاتب (حساب جاري + حوالات) ---------------- */
  const OFFICE_TRANSFER_KIND_AR = { cash: 'حوالة نقدية', credit: 'على الحساب الجاري' };
  const OFFICE_FROM_STATUS_AR = { sent: 'مُرسلة', returned: 'مرتجعة', cancelled: 'ملغاة' };
  const OFFICE_TO_STATUS_AR = { pending: 'بانتظار الاستلام', received: 'مستلمة', returned: 'مرتجعة' };

  function officeTransfer(id) { return (d.officeTransfersAll || []).find((x) => x.id === id) || null; }

  function officeTransfersFor(officeId) {
    const want = officeId || activeOfficeId();
    return (d.officeTransfersAll || []).filter((x) => x.from_office_id === want || x.to_office_id === want)
      .sort((a, b) => (a.business_date === b.business_date ? (a.created_at < b.created_at ? 1 : -1) : (a.business_date < b.business_date ? 1 : -1)));
  }

  /* رصيد الحساب الجاري مع مكتب: موجب = له عندنا، سالب = علينا له */
  function officeAccountBalance(officeId, code) {
    const me = officeId || activeOfficeId();
    let net = 0;
    (d.officeTransfersAll || []).forEach((x) => {
      if (code && x.currency !== code) return;
      if (x.from_office_id === me && x.from_status === 'sent') net += num(x.amount_minor);
      if (x.to_office_id === me && x.to_status === 'received') net -= num(x.amount_minor);
    });
    return net;
  }

  function officeAccountBalances(officeId) {
    const me = officeId || activeOfficeId();
    const map = {};
    (d.officeTransfersAll || []).forEach((x) => {
      if (x.from_office_id !== me && x.to_office_id !== me) return;
      map[x.currency] = map[x.currency] || { currency: x.currency, decimals: decimalsOf(x.currency), net: 0 };
      if (x.from_office_id === me && x.from_status === 'sent') map[x.currency].net += num(x.amount_minor);
      if (x.to_office_id === me && x.to_status === 'received') map[x.currency].net -= num(x.amount_minor);
    });
    return Object.keys(map).map((k) => map[k]).filter((r) => r.net !== 0);
  }

  function officeVaultFor(officeId, code) {
    return (d.raw.vaults || []).find((v) => v.office_id === officeId && v.currency === code) || null;
  }

  async function addOfficeTransfer(input) {
    requirePerm('officetransfer.write', 'الحوالة بين المكاتب');
    const me = activeOfficeId();
    const other = office(input.to_office_id);
    if (!other) throw new Error('اختر المكتب الآخر');
    if (other.id === me) throw new Error('اختر مكتباً آخر غير المكتب الحالي');
    const code = input.currency || localCode();
    if (!currency(code)) throw new Error('العملة غير معروفة');
    const amount = Math.round(num(input.amount_minor));
    if (amount <= 0) throw new Error('أدخل مبلغاً أكبر من صفر');
    const kind = input.kind === 'credit' ? 'credit' : 'cash';
    const fromVault = kind === 'cash' ? vault(input.from_vault_id) : null;
    if (kind === 'cash') {
      if (!fromVault) throw new Error('اختر خزنة الإرسال');
      if (fromVault.currency !== code) throw new Error('عملة الخزنة لا تطابق عملة الحوالة');
    }
    const toVault = officeVaultFor(other.id, code);
    const date = input.date || U.todayISO();
    const year = String(U.parseISO(date).getFullYear());
    const meOffice = office(me);
    const id = U.uid();
    const rec = {
      id, doc_no: '', doc_label: 'حوالة بين المكاتب', seq: 0,
      from_office_id: me, from_office_name: meOffice ? meOffice.name : '',
      to_office_id: other.id, to_office_name: other.name,
      kind, currency: code, decimals: decimalsOf(code), amount_minor: amount,
      from_vault_id: fromVault ? fromVault.id : null,
      from_vault_name: fromVault ? fromVault.name : '',
      to_vault_id: toVault ? toVault.id : null,
      to_vault_name: toVault ? toVault.name : '',
      from_status: 'sent', to_status: 'pending',
      ref_no: (input.ref_no || '').trim(), note: (input.note || '').trim(),
      status_log: [{ at: now(), action: 'created', by: (input.by || '').trim(), note: '' }],
      business_date: date, office_id: me,
      created_at: now(), updated_at: now(), deleted: false, device_id: deviceId, demo: !!input.demo,
    };
    await DB.createNumbered({
      seqId: me + ':officetransfer:' + year, prefix: 'حوالة', year,
      stores: ['office_transfers', 'outbox'],
      readStores: ['offices', 'vaults', 'transactions', 'bank_transfers', 'transfers', 'office_transfers', 'invoices', 'cashcounts'],
      validate: (rows) => {
        assertOfficeCurrencySnapshot(rows, me, localCode());
        if (kind === 'cash') assertCashDayOpen(rows, me, date, [fromVault.id]);
        const currentSourceOffice = (rows.offices || []).find((x) => x.id === me && !x.deleted);
        const currentTargetOffice = (rows.offices || []).find((x) => x.id === other.id && !x.deleted);
        if (!currentTargetOffice) throw new Error('المكتب المستلم لم يعد متاحاً');
        rec.from_office_name = currentSourceOffice ? currentSourceOffice.name : rec.from_office_name;
        rec.to_office_name = currentTargetOffice.name;
        const currentTargetVault = (rows.vaults || []).find((x) => x.office_id === other.id && x.currency === code && snapshotBelongs(x, other.id));
        rec.to_vault_id = currentTargetVault ? currentTargetVault.id : null;
        rec.to_vault_name = currentTargetVault ? currentTargetVault.name : '';
        if (kind === 'cash') {
          const currentVault = (rows.vaults || []).find((x) => x.id === fromVault.id && snapshotBelongs(x, me));
          if (!currentVault || currentVault.currency !== code) throw new Error('خزنة الإرسال لم تعد متاحة أو تغيّرت عملتها');
          const bal = vaultBalanceFromRows(rows, fromVault.id, me);
          if (bal < amount) throw new Error('رصيد الخزنة لا يكفي (' + U.fmtMoney(bal, decimalsOf(code)) + ') — حوّل مبلغاً أقل أو استخدم حوالة على الحساب الجاري.');
        }
      },
      make: (no) => {
        rec.doc_no = no; rec.seq = Number(no.split('-').pop());
        const writes = [{ store: 'office_transfers', record: rec }];
        return writes.concat(writes.map((w) => ({
          store: 'outbox', record: {
            id: U.uid(), entity: w.store, entity_id: w.record.id, op: 'upsert',
            at: rec.created_at, synced: false, device_id: deviceId, updated_at: rec.updated_at, deleted: false,
          },
        })));
      },
    });
    await reload();
    await logAudit({ action: 'officetransfer.create', entity: 'office_transfers', entity_id: id, doc_no: rec.doc_no, amount_minor: amount, currency: code, note: (kind === 'cash' ? 'نقدية' : 'على الحساب') + ' ← ' + other.name });
    return rec;
  }

  async function receiveOfficeTransfer(id, toVaultId, by) {
    requirePerm('officetransfer.write', 'استلام حوالة بين المكاتب');
    const stamp = now();
    const rec = await DB.runAtomic(['office_transfers', 'vaults', 'cashcounts', 'outbox'], async (h) => {
      const [x, settingsRows, officeRows] = await Promise.all([
        h.req(h.store('office_transfers').get(id)), h.req(h.store('settings').getAll()), h.req(h.store('offices').getAll()),
      ]);
      assertActiveOfficeSnapshot({ settings: settingsRows, offices: officeRows }, activeOfficeId());
      if (!x || x.deleted || x.doc_removed_at) throw new Error('الحوالة غير موجودة');
      if (x.to_office_id !== activeOfficeId()) throw new Error('الحوالة لا تخص المكتب المستلم الحالي');
      if (x.to_status !== 'pending') throw new Error('لا يمكن استلام حوالة حالتها «' + (OFFICE_TO_STATUS_AR[x.to_status] || x.to_status) + '»');
      const [vaultRows, cashCountRows] = await Promise.all([
        h.req(h.store('vaults').getAll()), h.req(h.store('cashcounts').getAll()),
      ]);
      const v = toVaultId
        ? vaultRows.find((row) => row.id === toVaultId && snapshotBelongs(row, x.to_office_id))
        : vaultRows.find((row) => row.office_id === x.to_office_id && row.currency === x.currency && snapshotBelongs(row, x.to_office_id));
      if (!v) throw new Error('لا توجد خزنة بهذه العملة في المكتب المستلم — أنشئها أولاً');
      if (v.currency !== x.currency) throw new Error('عملة الخزنة لا تطابق عملة الحوالة');
      const receivedDate = U.todayISO();
      assertCashDayOpen({ cashcounts: cashCountRows, vaults: vaultRows }, x.to_office_id, receivedDate, [v.id]);
      const log = (x.status_log || []).concat([{ at: stamp, action: 'received', by: (by || '').trim(), note: '' }]);
      const updated = Object.assign({}, x, { to_status: 'received', to_vault_id: v.id, to_vault_name: v.name, received_at: stamp, received_business_date: receivedDate, status_log: log, updated_at: stamp });
      h.store('office_transfers').put(updated);
      h.store('outbox').put({ id: U.uid(), entity: 'office_transfers', entity_id: updated.id, op: 'upsert', at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false });
      return updated;
    });
    await reload();
    await logAudit({ action: 'officetransfer.receive', entity: 'office_transfers', entity_id: rec.id, doc_no: rec.doc_no, amount_minor: num(rec.amount_minor), currency: rec.currency, note: 'استلام في ' + rec.to_vault_name + (by ? ' · ' + by : '') });
    return rec;
  }

  async function returnOfficeTransfer(id, reason, by) {
    requirePerm('officetransfer.write', 'ارتجاع حوالة بين المكاتب');
    const why = (reason || '').trim();
    if (!why) throw new Error('اكتب سبب الارتجاع');
    const stamp = now();
    const rec = await DB.runAtomic(['office_transfers', 'outbox'], async (h) => {
      const [x, settingsRows, officeRows] = await Promise.all([
        h.req(h.store('office_transfers').get(id)), h.req(h.store('settings').getAll()), h.req(h.store('offices').getAll()),
      ]);
      assertActiveOfficeSnapshot({ settings: settingsRows, offices: officeRows }, activeOfficeId());
      if (!x || x.deleted || x.doc_removed_at) throw new Error('الحوالة غير موجودة');
      if (x.from_office_id !== activeOfficeId()) throw new Error('الحوالة لا تخص مكتب الإرسال الحالي');
      if (x.to_status !== 'pending') throw new Error('الارتجاع متاح للحوالات التي لم تُستلم بعد');
      const log = (x.status_log || []).concat([{ at: stamp, action: 'returned', by: (by || '').trim(), note: why }]);
      const updated = Object.assign({}, x, { to_status: 'returned', from_status: 'returned', return_reason: why, status_log: log, updated_at: stamp });
      h.store('office_transfers').put(updated);
      h.store('outbox').put({ id: U.uid(), entity: 'office_transfers', entity_id: updated.id, op: 'upsert', at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false });
      return updated;
    });
    await reload();
    await logAudit({ action: 'officetransfer.return', entity: 'office_transfers', entity_id: rec.id, doc_no: rec.doc_no, amount_minor: num(rec.amount_minor), currency: rec.currency, note: why });
    return rec;
  }

  async function cancelOfficeTransfer(id, reason, by) {
    requirePerm('officetransfer.write', 'إلغاء حوالة بين المكاتب');
    const stamp = now();
    const rec = await DB.runAtomic(['office_transfers', 'outbox'], async (h) => {
      const [x, settingsRows, officeRows] = await Promise.all([
        h.req(h.store('office_transfers').get(id)), h.req(h.store('settings').getAll()), h.req(h.store('offices').getAll()),
      ]);
      assertActiveOfficeSnapshot({ settings: settingsRows, offices: officeRows }, activeOfficeId());
      if (!x || x.deleted || x.doc_removed_at) throw new Error('الحوالة غير موجودة');
      if (x.from_office_id !== activeOfficeId()) throw new Error('الحوالة لا تخص مكتب الإرسال الحالي');
      if (x.to_status !== 'pending') throw new Error('لا يمكن إلغاء حوالة استُلمت — استخدم الارتجاع أو حوالة معاكسة');
      const log = (x.status_log || []).concat([{ at: stamp, action: 'cancelled', by: (by || '').trim(), note: (reason || '').trim() }]);
      const updated = Object.assign({}, x, { from_status: 'cancelled', to_status: 'returned', status_log: log, updated_at: stamp });
      h.store('office_transfers').put(updated);
      h.store('outbox').put({ id: U.uid(), entity: 'office_transfers', entity_id: updated.id, op: 'upsert', at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false });
      return updated;
    });
    await reload();
    await logAudit({ action: 'officetransfer.cancel', entity: 'office_transfers', entity_id: rec.id, doc_no: rec.doc_no, amount_minor: num(rec.amount_minor), currency: rec.currency, note: (reason || '').trim() });
    return rec;
  }

  /* كشف مطابقة بين مكتبين: الحركات بينهما والرصيد الجاري من وجهة نظر المكتب الأول */
  function officeStatement(aId, bId, code) {
    const rows = (d.officeTransfersAll || []).filter((x) => x.currency === code
      && ((x.from_office_id === aId && x.to_office_id === bId) || (x.from_office_id === bId && x.to_office_id === aId)))
      .sort((a, b) => (a.business_date === b.business_date ? (a.created_at < b.created_at ? -1 : 1) : (a.business_date < b.business_date ? -1 : 1)));
    let running = 0;
    const out = rows.map((x) => {
      const mine = x.from_office_id === aId;
      const live = mine ? x.from_status === 'sent' : x.to_status === 'received';
      const delta = live ? (mine ? num(x.amount_minor) : -num(x.amount_minor)) : 0;
      running += delta;
      return {
        id: x.id, doc_no: x.doc_no, date: x.business_date, kind: x.kind, currency: x.currency,
        amount: num(x.amount_minor), direction: mine ? 'out' : 'in', delta, running,
        from_status: x.from_status, to_status: x.to_status, counted: live,
        note: x.note, ref_no: x.ref_no, counterpart: mine ? x.to_office_name : x.from_office_name,
        mismatch: x.to_status === 'pending' && x.from_status === 'sent',
      };
    });
    return { rows: out, net: running, decimals: decimalsOf(code) };
  }

  /* ---------------- المستخدمون والصلاحيات وسجل التدقيق ---------------- */
  const ROLE_AR = { owner: 'مالك', manager: 'مدير', keeper: 'أمين خزنة' };
  const PERMS = {
    owner: ['*'],
    manager: ['money.write', 'invoice.write', 'transfer.write', 'accxfer.write', 'bank.status', 'bank.reconcile',
      'cash.count', 'officetransfer.write', 'reports.view', 'backup.write', 'customer.edit', 'vault.edit', 'bank.edit', 'rates.edit',
      'customer.archive', 'vault.archive', 'bank.archive'],
    keeper: ['money.write', 'invoice.write', 'transfer.write', 'accxfer.write', 'officetransfer.write', 'cash.count', 'reports.view', 'customer.edit'],
  };
  let currentUser = null;

  function usersList() { return (d.users || []).filter((u) => !u.deleted); }
  function user(id) { return usersList().find((u) => u.id === id) || null; }
  function currentUserRecord() { const u = currentUser ? user(currentUser) : null; return u && u.active !== false ? u : null; }
  function setCurrentUser(id) {
    currentUser = id || null;
    if (currentUser) sessionStorage.setItem('nakhil.user', currentUser); else sessionStorage.removeItem('nakhil.user');
  }
  function restoreCurrentUser() {
    /* لا تستنتج هوية المستخدم من أول حساب نشط؛ غياب معرّف الجلسة يعني جلسة غير موثقة. */
    const id = sessionStorage.getItem('nakhil.user');
    const candidate = id ? user(id) : null;
    currentUser = candidate && candidate.active !== false ? candidate.id : null;
    return currentUser;
  }
  function can(perm) {
    const u = currentUserRecord();
    /* Legacy databases with no user records remain accessible for first-run setup.
       Once users exist, a missing/inactive session must fail closed, never become owner. */
    if (!usersList().length) return true;
    if (!u) return false;
    const list = PERMS[u.role] || [];
    return list.indexOf('*') >= 0 || list.indexOf(perm) >= 0;
  }
  function requirePerm(perm, what) {
    if (pendingEditBlocked && !recoveryInProgress) throw new Error('يوجد تعديل مستند غير مكتمل. أعد تسجيل الدخول بصلاحية مناسبة لإتمام الاستعادة قبل متابعة أي عملية مالية.');
    if (!can(perm)) {
      const u = currentUserRecord();
      throw new Error('لا تملك صلاحية ' + (what || perm) + (u ? ' — دورك: ' + (ROLE_AR[u.role] || u.role) : ''));
    }
  }

  function requireWebCrypto() {
    const c = window.crypto;
    if (!c || !c.subtle || typeof c.getRandomValues !== 'function') {
      throw new Error('يلزم فتح النظام عبر HTTPS أو localhost لتفعيل التشفير الآمن على هذا المتصفح. لم يتم استخدام تشفير بديل ضعيف.');
    }
    return c;
  }
  async function hashSecret(secret, saltHex) {
    const c = requireWebCrypto();
    const enc = new TextEncoder();
    const toHex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const key = await c.subtle.importKey('raw', enc.encode(saltHex + ':' + secret), 'PBKDF2', false, ['deriveBits']);
    const bits = await c.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(saltHex), iterations: 60000, hash: 'SHA-256' }, key, 256);
    return toHex(bits);
  }
  function newSaltHex() {
    const c = requireWebCrypto();
    const a = new Uint8Array(16);
    c.getRandomValues(a);
    return Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function upsertUser(input) {
    requirePerm('users.manage', 'إدارة المستخدمين');
    const existing = input.id ? user(input.id) : null;
    const username = String(input.username || '').trim().toLowerCase();
    if (!username) throw new Error('اسم المستخدم مطلوب');
    if (usersList().some((u) => u.username === username && (!existing || u.id !== existing.id))) throw new Error('اسم المستخدم مستخدم بالفعل');
    const role = ['owner', 'manager', 'keeper'].indexOf(input.role) >= 0 ? input.role : 'keeper';
    const offices = Array.isArray(input.office_ids) && input.office_ids.length ? input.office_ids.slice() : [activeOfficeId()];
    const rec = Object.assign({
      id: existing ? existing.id : U.uid(), name: '', username, role, office_ids: offices, active: true,
      created_at: now(), deleted: false, device_id: deviceId,
    }, existing || {}, omitUndefined({
      name: input.name, username, role, office_ids: offices,
      active: input.active === undefined ? undefined : !!input.active,
    }), { updated_at: now(), device_id: deviceId });
    if (!rec.name) throw new Error('اسم الموظف مطلوب');
    if (input.password) {
      const salt = newSaltHex();
      rec.pass_salt = salt;
      rec.pass_hash = await hashSecret(String(input.password), salt);
    }
    if (!rec.pass_hash && !existing) throw new Error('كلمة المرور مطلوبة للمستخدم الجديد');
    if (input.pin) {
      const psalt = newSaltHex();
      rec.pin_salt = psalt;
      rec.pin_hash = await hashSecret(U.toLatinDigits(String(input.pin)), psalt);
    }
    await DB.put('users', rec);
    await enqueue('users', rec.id);
    await reload();
    await logAudit({ action: existing ? 'user.update' : 'user.create', entity: 'users', entity_id: rec.id, doc_no: rec.username, note: rec.name + ' · ' + (ROLE_AR[role] || role) });
    return rec;
  }

  async function deleteUser(id) {
    requirePerm('users.manage', 'إدارة المستخدمين');
    const u = user(id);
    if (!u) return false;
    if (u.role === 'owner' && usersList().filter((x) => x.role === 'owner').length <= 1) throw new Error('لا يمكن حذف آخر مالك للنظام');
    const rec = Object.assign({}, u, { deleted: true, active: false, updated_at: now() });
    await DB.put('users', rec);
    await enqueue('users', id, 'delete');
    await reload();
    await logAudit({ action: 'user.delete', entity: 'users', entity_id: id, doc_no: u.username, note: u.name });
    return true;
  }

  async function verifyLogin(username, password) {
    const uname = String(username || '').trim().toLowerCase();
    const u = usersList().find((x) => x.username === uname);
    if (!u) throw new Error('اسم المستخدم غير موجود');
    if (u.active === false) throw new Error('هذا المستخدم موقوف');
    const h = await hashSecret(String(password || ''), u.pass_salt || '');
    if (h !== u.pass_hash) throw new Error('كلمة المرور غير صحيحة');
    return u;
  }

  async function verifyUserPin(userId, pin) {
    const u = user(userId);
    if (!u) return false;
    if (!u.pin_hash) return true;
    const h = await hashSecret(U.toLatinDigits(String(pin)), u.pin_salt || '');
    return h === u.pin_hash;
  }

  /* ترقية: قاعدة قديمة بلا مستخدمين تحصل على مالك بكلمة مرور = الرمز السري الحالي */
  async function ensureUsers() {
    const rows = (await DB.getAll('users')).filter(live);
    if (rows.length) { d.users = rows; return rows; }
    const st = (await DB.getAll('settings')).find(live) || defaultSettings();
    /* قبل الإعداد الأول لا مستخدمين: شاشة الإعداد هي التي تنشئ المالك */
    if (!st.setup_done) { d.users = []; return []; }
    const id = U.uid();
    const rec = {
      id, name: (st.office_name || 'المدير').trim() || 'المدير', username: 'owner', role: 'owner',
      office_ids: [activeOfficeId()].filter(Boolean), active: true,
      pass_salt: st.pin_salt || newSaltHex(), pass_hash: st.pin_hash || '',
      pin_salt: st.pin_salt || null, pin_hash: st.pin_hash || null,
      created_at: now(), updated_at: now(), deleted: false, device_id: deviceId,
    };
    if (!rec.pass_hash) {
      const salt = newSaltHex();
      rec.pass_salt = salt;
      rec.pass_hash = await hashSecret('1234', salt);
    }
    await DB.put('users', rec);
    d.users = [rec];
    return [rec];
  }

  /* ---------------- سجل التدقيق ---------------- */
  async function logAudit(entry) {
    const u = currentUserRecord();
    const rec = {
      id: U.uid(), at: now(), user_id: u ? u.id : null, user_name: u ? u.name : 'النظام',
      role: u ? u.role : null, action: entry.action || 'action', entity: entry.entity || '',
      entity_id: entry.entity_id || null, doc_no: entry.doc_no || '', amount_minor: entry.amount_minor || 0,
      currency: entry.currency || '', note: entry.note || '', office_id: activeOfficeId(),
      device_id: deviceId,
    };
    await DB.put('audit', rec);
    d.audit = (d.audit || []).concat([rec]);
    return rec;
  }
  function auditList(limit) {
    return (d.audit || []).slice().sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit || 200);
  }
  const AUDIT_ACTION_AR = {
    'tx.create': 'إيصال جديد', 'tx.delete': 'حذف إيصال', 'invoice.create': 'فاتورة جديدة', 'invoice.settle': 'تسوية فاتورة',
    'invoice.delete': 'حذف فاتورة', 'transfer.create': 'تحويل بين الخزاين', 'accxfer.create': 'حوالة بين عميلين',
    'accxfer.delete': 'حذف حوالة عميلين', 'bank.status': 'تغيير حالة حوالة', 'reconcile.save': 'مطابقة مصرف',
    'cash.count': 'إغلاق يومي', 'officetransfer.create': 'حوالة بين المكاتب', 'officetransfer.receive': 'استلام حوالة بين المكاتب',
    'officetransfer.return': 'ارتجاع حوالة بين المكاتب', 'officetransfer.cancel': 'إلغاء حوالة بين المكاتب',
    'vault.save': 'حفظ خزنة', 'customer.save': 'حفظ عميل', 'bank.save': 'حفظ حساب مصرفي',
    'user.create': 'إضافة مستخدم', 'user.update': 'تعديل مستخدم', 'user.delete': 'حذف مستخدم',
    'settings.save': 'حفظ الإعدادات', 'backup.import': 'استعادة نسخة احتياطية', 'office.save': 'حفظ مكتب',
    'vault.negative': 'تجاوز رصيد خزنة', 'bank.negative': 'تجاوز رصيد مصرف', 'doc.cancel': 'إلغاء مستند', 'doc.delete': 'حذف مستند', 'doc.edit': 'تعديل مستند', 'doc.archive': 'أرشفة سجل',
    'btransfer.create': 'نقل بين المصارف والخزائن', 'exchange.create': 'بيع/شراء عملة', 'swap.create': 'تبديل عملة',
  };

  /* ---------------- snapshots & backup ---------------- */
  async function listSnapshots() {
    const rows = (await DB.getAll('snapshots')).filter(live).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    return rows.map((r) => ({ id: r.id, created_at: r.created_at, reason: r.reason, date: r.date, size: (r.payload || '').length, counts: r.counts }));
  }

  async function snapshot(reason) {
    if (reason === 'manual') requirePerm('backup.write', 'إنشاء نسخة احتياطية يدوية');
    const data = await DB.exportAll();
    delete data.outbox; delete data.snapshots;
    const counts = {};
    Object.keys(data).forEach((k) => { counts[k] = data[k].length; });
    const stamp = now();
    const rec = {
      id: U.uid(), date: U.todayISO(), reason: reason || 'auto', payload: JSON.stringify(data), counts,
      created_at: stamp, updated_at: stamp, deleted: false, device_id: deviceId,
    };
    await DB.runAtomic(['snapshots', 'settings'], async (h) => {
      const [snapshotRows, settingsRows] = await Promise.all([
        h.req(h.store('snapshots').getAll()), h.req(h.store('settings').getAll()),
      ]);
      h.store('snapshots').put(rec);
      const current = settingsRows.find((x) => x.id === 'app') || d.settings || defaultSettings();
      h.store('settings').put(Object.assign({}, current, { last_snapshot_at: stamp, updated_at: stamp }));
      const automatic = snapshotRows.filter((x) => live(x) && x.reason === 'auto')
        .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
      automatic.slice(0, Math.max(0, automatic.length + 1 - 14)).forEach((old) => {
        h.store('snapshots').put(Object.assign({}, old, { deleted: true, updated_at: stamp }));
      });
    });
    await reload();
    return rec;
  }

  async function maybeDailySnapshot() {
    const all = (await DB.getAll('snapshots')).filter(live);
    const today = U.todayISO();
    if (all.some((r) => r.reason === 'auto' && r.date === today)) return false;
    if (!d.tx.length && !d.vaults.length) return false;
    await snapshot('auto');
    return true;
  }

  async function restoreSnapshot(id) {
    requirePerm('backup.write', 'استعادة نسخة احتياطية');
    const row = await DB.get('snapshots', id);
    if (!row || !live(row)) throw new Error('النسخة غير موجودة');
    let data;
    try { data = JSON.parse(row.payload); } catch (_) { throw new Error('النسخة الداخلية تالفة ولا يمكن قراءتها'); }
    await importData(data, 'replace');
    return true;
  }

  const BACKUP_STORES = [
    'settings', 'offices', 'users', 'currencies', 'vaults', 'customers', 'rates', 'banks',
    'transactions', 'invoices', 'transfers', 'acc_transfers', 'office_transfers', 'ledger',
    'cashcounts', 'reconciliations', 'bank_transfers', 'swaps', 'audit', 'sequences',
  ];

  function cleanBackupRecord(store, row) {
    const rec = Object.assign({}, row);
    if (store === 'settings') { rec.pin_hash = ''; rec.pin_salt = ''; }
    if (store === 'users') {
      delete rec.pin_hash; delete rec.pin_salt; delete rec.pass_hash; delete rec.pass_salt;
    }
    return rec;
  }

  function buildBackup(source, withSequences) {
    const raw = source || {};
    const data = {};
    BACKUP_STORES.forEach((store) => {
      let rows = Array.isArray(raw[store]) ? raw[store] : [];
      if (store === 'settings' && !rows.length && d.settings) rows = [d.settings];
      data[store] = rows.map((row) => cleanBackupRecord(store, row));
    });
    if (!withSequences) data.sequences = [];
    const counts = {};
    Object.keys(data).forEach((k) => { counts[k] = data[k].length; });
    return {
      app: 'nakhil-exchange', schema: 1, exported_at: now(), device_id: deviceId,
      office: (data.settings[0] && data.settings[0].office_name) || '', counts, data,
    };
  }

  async function exportBackup(withSequences) {
    requirePerm('backup.write', 'تنزيل نسخة احتياطية');
    const source = await DB.exportAll();
    return buildBackup(source, !!withSequences);
  }

  function validateBackupData(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('محتوى النسخة غير صالح');
    if (!Array.isArray(data.settings) || !data.settings.length) throw new Error('النسخة لا تحتوي إعدادات المكتب');
    for (const store of BACKUP_STORES) {
      if (data[store] === undefined) continue; // backwards-compatible schema-1 backup
      if (!Array.isArray(data[store])) throw new Error('بيانات ' + store + ' ليست قائمة صالحة');
      const ids = new Set();
      for (const row of data[store]) {
        if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.id !== 'string' || !row.id.trim()) {
          throw new Error('يوجد سجل غير صالح داخل ' + store);
        }
        if (ids.has(row.id)) throw new Error('يوجد رقم سجل مكرر داخل ' + store + ': ' + row.id);
        ids.add(row.id);
      }
    }
    return true;
  }

  async function importData(data, mode) {
    requirePerm('backup.write', 'استيراد نسخة احتياطية');
    const how = mode || 'merge';
    if (how !== 'merge' && how !== 'replace') throw new Error('طريقة الاستيراد غير معروفة');
    validateBackupData(data);

    /* A verified pre-import snapshot must commit before the destructive transaction. */
    await snapshot('pre-import');
    const stores = BACKUP_STORES.filter((name) => name !== 'sequences');
    const txStores = Array.from(new Set(stores.concat(['sequences', 'outbox', 'audit', 'settings'])));
    const stamp = now();
    const actor = currentUserRecord() || {};

    await DB.runAtomic(txStores, async (h) => {
      const existingPairs = await Promise.all(txStores.map(async (name) => [name, await h.req(h.store(name).getAll())]));
      const existing = Object.fromEntries(existingPairs);
      const settingsNow = (existing.settings || []).find((x) => x.id === 'app') || d.settings || defaultSettings();
      const localUsers = new Map((existing.users || []).map((u) => [u.id, u]));

      if (how === 'replace') {
        stores.filter((name) => name !== 'settings').forEach((name) => h.store(name).clear());
        h.store('outbox').clear();
      }

      for (const name of stores) {
        const incoming = Array.isArray(data[name]) ? data[name] : [];
        if (name === 'settings') {
          if (how === 'replace') {
            const source = incoming.find((x) => x.id === 'app') || incoming[0];
            if (source) h.store('settings').put(Object.assign({}, source, {
              id: 'app', pin_hash: settingsNow.pin_hash || '', pin_salt: settingsNow.pin_salt || '',
              setup_done: true, updated_at: stamp,
            }));
          }
          continue;
        }
        const currentById = new Map((existing[name] || []).map((r) => [r.id, r]));
        for (const source of incoming) {
          let row = Object.assign({}, source);
          if (name === 'users') {
            const local = localUsers.get(row.id);
            row.pin_hash = local ? (local.pin_hash || '') : '';
            row.pin_salt = local ? (local.pin_salt || '') : '';
            row.pass_hash = local ? (local.pass_hash || '') : '';
            row.pass_salt = local ? (local.pass_salt || '') : '';
          }
          const current = currentById.get(row.id);
          if (how === 'merge' && current && String(row.updated_at || '') < String(current.updated_at || '')) continue;
          if (name === 'sequences') {
            const oldValue = Number(current && current.value) || 0;
            row.value = Math.max(oldValue, Number(row.value) || 0);
          }
          h.store(name).put(row);
        }
      }

      /* Never move a document counter backwards, even when restoring an older archive. */
      const incomingSeq = Array.isArray(data.sequences) ? data.sequences : [];
      const seqMap = new Map((existing.sequences || []).map((r) => [r.id, r]));
      incomingSeq.forEach((row) => {
        const old = seqMap.get(row.id);
        if (!old || (Number(row.value) || 0) > (Number(old.value) || 0)) h.store('sequences').put(row);
      });

      h.store('audit').put({
        id: U.uid(), at: stamp, user_id: actor.id || null, user_name: actor.name || 'النظام',
        role: actor.role || null, action: 'backup.import', entity: 'backup', entity_id: U.uid(),
        amount_minor: 0, currency: localCode(), note: how === 'replace' ? 'استبدال البيانات من نسخة احتياطية' : 'دمج بيانات من نسخة احتياطية',
        office_id: activeOfficeId(), device_id: deviceId,
      });
    });

    await reload();
    if (!usersList().length) await ensureUsers();
    restoreCurrentUser();
    return true;
  }

  async function importBackup(payload, mode) {
    requirePerm('backup.write', 'استيراد نسخة احتياطية');
    if (!payload || payload.app !== 'nakhil-exchange' || Number(payload.schema || 1) !== 1 || !payload.data) {
      throw new Error('هذا الملف ليس نسخة احتياطية صالحة أو أن إصدار تنسيقه غير مدعوم');
    }
    validateBackupData(payload.data);
    await importData(payload.data, mode || 'merge');
    return true;
  }

  async function clearAll() {
    requirePerm('backup.write', 'مسح بيانات النظام');
    await snapshot('pre-clear');
    await DB.runAtomic(DB.STORES.filter((s) => s !== 'snapshots'), async (h) => {
      DB.STORES.filter((s) => s !== 'snapshots' && s !== 'meta').forEach((name) => h.store(name).clear());
      const settings = defaultSettings();
      h.store('settings').put(settings);
    });
    d.settings = defaultSettings();
    await reload();
  }

  /* ---------------- cash count (end of day) ---------------- */
  function cashCountFor(dateISO, vaultId) {
    return d.cashCounts.find((c) => c.date === dateISO && c.vault_id === vaultId) || null;
  }

  async function saveCashCounts(inputs) {
    requirePerm('cash.count', 'إغلاق اليوم ومطابقة النقد');
    const items = Array.isArray(inputs) ? inputs : [];
    if (!items.length) throw new Error('أدخل المبلغ المعدود في خزنة واحدة على الأقل');
    const date = String(items[0].date || U.todayISO());
    if (items.some((x) => String(x.date || date) !== date)) throw new Error('يجب أن تكون كل عمليات الجرد لنفس التاريخ');
    const ids = items.map((x) => x.vault_id);
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) throw new Error('بيانات الخزائن مكررة أو غير مكتملة');
    const stamp = now();
    const user = currentUserRecord() || {};
    const saved = await DB.runAtomic([
      'cashcounts', 'vaults', 'transactions', 'bank_transfers', 'transfers',
      'office_transfers', 'invoices', 'outbox', 'audit',
    ], async (h) => {
      const [settingsRows, officeRows, vaultRows, txRows, bankRows, transferRows, officeTransferRows, invoiceRows, countRows] = await Promise.all([
        h.req(h.store('settings').getAll()), h.req(h.store('offices').getAll()),
        h.req(h.store('vaults').getAll()), h.req(h.store('transactions').getAll()),
        h.req(h.store('bank_transfers').getAll()), h.req(h.store('transfers').getAll()),
        h.req(h.store('office_transfers').getAll()), h.req(h.store('invoices').getAll()),
        h.req(h.store('cashcounts').getAll()),
      ]);
      const officeId = activeOfficeId();
      assertActiveOfficeSnapshot({ settings: settingsRows, offices: officeRows }, officeId);
      const rows = {
        vaults: vaultRows, transactions: txRows, bank_transfers: bankRows,
        transfers: transferRows, office_transfers: officeTransferRows,
        invoices: invoiceRows, cashcounts: countRows,
      };
      const vaults = vaultRows.filter((v) => snapshotBelongs(v, officeId));
      if (!vaults.length) throw new Error('لا توجد خزائن نشطة لإغلاقها');
      const inputById = new Map(items.map((x) => [x.vault_id, x]));
      const records = [];
      const missing = [];
      vaults.forEach((v) => {
        const existing = countRows.find((c) => c.date === date && c.vault_id === v.id && snapshotBelongs(c, officeId) && c.closed);
        const input = inputById.get(v.id);
        if (existing) {
          if (input) throw new Error('الخزنة «' + v.name + '» مغلقة بالفعل — أعد فتحها قبل تعديل الجرد');
          return;
        }
        if (!input) { missing.push(v.name); return; }
        const counted = Number(input.counted_minor);
        if (!Number.isFinite(counted)) throw new Error('قيمة الجرد غير صحيحة في الخزنة «' + v.name + '»');
        const expected = vaultBalanceFromRowsAsOf(rows, v.id, officeId, date);
        const previous = countRows.find((c) => c.date === date && c.vault_id === v.id && c.office_id === officeId);
        const rec = Object.assign({}, previous || {
          id: U.uid(), date, vault_id: v.id, currency: v.currency,
          office_id: officeId, created_at: stamp, demo: false,
        }, {
          expected_minor: expected, counted_minor: Math.round(counted),
          diff_minor: Math.round(counted) - expected,
          note: String(input.note || '').trim(),
          signed_by: String(input.signed_by || '').trim(),
          closed: true, deleted: false, updated_at: stamp, device_id: deviceId,
        });
        records.push(rec);
      });
      if (missing.length) throw new Error('لا يمكن اعتماد الإغلاق قبل إدخال الجرد لكل الخزائن: ' + missing.join('، '));
      if (inputById.size !== records.length) {
        const unknown = Array.from(inputById.keys()).filter((id) => !vaults.some((v) => v.id === id));
        if (unknown.length) throw new Error('إحدى الخزائن لم تعد تابعة للمكتب الحالي');
      }
      records.forEach((rec) => {
        h.store('cashcounts').put(rec);
        h.store('outbox').put({
          id: U.uid(), entity: 'cashcounts', entity_id: rec.id, op: 'upsert',
          at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false,
        });
      });
      h.store('audit').put({
        id: U.uid(), at: stamp, user_id: user.id || null, user_name: user.name || 'النظام',
        role: user.role || null, action: 'cash.close', entity: 'cashcounts',
        entity_id: records.map((r) => r.id).join(','), amount_minor: 0, currency: localCode(),
        note: 'إغلاق يوم ' + date + ' · ' + records.length + ' خزنة',
        office_id: officeId, device_id: deviceId,
      });
      return records;
    });
    await reload();
    return saved;
  }

  async function saveCashCount(input) {
    const records = await saveCashCounts([input]);
    return records[0] || null;
  }

  async function reopenCashCount(id) {
    requirePerm('cash.count', 'إعادة فتح جرد نقدي');
    const stamp = now();
    const user = currentUserRecord() || {};
    const result = await DB.runAtomic(['cashcounts', 'outbox', 'audit'], async (h) => {
      const [row, settingsRows, officeRows] = await Promise.all([
        h.req(h.store('cashcounts').get(id)), h.req(h.store('settings').getAll()), h.req(h.store('offices').getAll()),
      ]);
      const officeId = activeOfficeId();
      assertActiveOfficeSnapshot({ settings: settingsRows, offices: officeRows }, officeId);
      if (!row || row.deleted || !row.closed) throw new Error('محضر الجرد غير موجود أو مفتوح بالفعل');
      if (!snapshotBelongs(row, officeId)) throw new Error('محضر الجرد يخص مكتباً آخر');
      const updated = Object.assign({}, row, { deleted: true, closed: false, reopened_at: stamp, reopened_by: user.name || '', updated_at: stamp, device_id: deviceId });
      h.store('cashcounts').put(updated);
      h.store('outbox').put({
        id: U.uid(), entity: 'cashcounts', entity_id: updated.id, op: 'upsert',
        at: stamp, synced: false, device_id: deviceId, updated_at: stamp, deleted: false,
      });
      h.store('audit').put({
        id: U.uid(), at: stamp, user_id: user.id || null, user_name: user.name || 'النظام',
        role: user.role || null, action: 'cash.reopen', entity: 'cashcounts',
        entity_id: updated.id, amount_minor: updated.counted_minor, currency: updated.currency,
        note: 'إعادة فتح جرد ' + updated.date + ' · ' + (updated.note || ''),
        office_id: officeId, device_id: deviceId,
      });
      return updated;
    });
    await reload();
    return result;
  }

  function cashCountsForDate(dateISO) {
    const date = dateISO || U.todayISO();
    return d.vaults.map((v) => {
      const rec = cashCountFor(date, v.id);
      return {
        vault: v, currency: v.currency, expected: vaultBalance(v.id, date),
        record: rec || null, counted: rec ? rec.counted_minor : null, diff: rec ? rec.diff_minor : null,
      };
    });
  }

  /* ---------------- low balance ---------------- */
  function lowBalances() {
    const out = [];
    d.vaults.forEach((v) => {
      const min = num(v.min_balance_minor);
      if (min <= 0) return;
      const bal = vaultBalance(v.id);
      if (bal < min) out.push({ vault: v, balance: bal, min, short: min - bal });
    });
    return out;
  }

  /* نقد الخزاين مقابل مال العملاء مقابل مال المكتب — كل الأرقام بالدينار */
  function officeMoney(asOf) {
    const date = asOf || U.todayISO();
    const cash = d.vaults.reduce((a, v) => a + lydEquivalent(vaultBalance(v.id, date), v.currency, date), 0);
    const map = {};
    d.ledger.forEach((e) => {
      if (e.date > date) return;
      const k = (e.customer_id || e.customer_name) + '|' + e.currency;
      map[k] = (map[k] || 0) + num(e.delta_minor);
    });
    let customers = 0; let owed = 0;
    Object.keys(map).forEach((k) => {
      const code = k.split('|').pop();
      if (map[k] > 0) customers += lydEquivalent(map[k], code, date);
      else owed += lydEquivalent(-map[k], code, date);
    });
    return { cash, customers, office: cash - customers, owed };
  }

  /* ---------------- profit ---------------- */
  function txProfit(t) {
    const amount = num(t.amount_minor);
    const rate = num(t.rate);
    /* Historical profit is calculated only from the manually approved buy/sell
       pair effective on the transaction date. No market/API quote is consulted. */
    const row = latestRateRow(t.currency, t.business_date);
    const buy = row ? num(row.buy) : 0;
    const sell = row ? num(row.sell) : 0;
    let spread = 0;
    const missingManualRate = t.currency !== localCode() && (!(buy > 0) || !(sell > 0));
    if (t.currency !== localCode() && !missingManualRate && rate > 0) {
      const profitDirection = t.exchange_side === 'pay' ? 'receipt'
        : (t.exchange_side === 'take' ? 'payment' : t.type);
      spread = toLyd(amount, t.currency, (profitDirection === 'receipt' ? (sell - rate) : (rate - buy)));
    }
    const commission = num(t.commission_minor);
    return { spread, commission, total: spread + commission, missingManualRate, manualRateDate: row ? row.date : null };
  }

  function profitReport(opts) {
    const from = opts.from, to = opts.to;
    const rows = d.tx.filter((t) => isOperational(t))
      .filter((t) => (!from || t.business_date >= from) && (!to || t.business_date <= to))
      .filter((t) => (!opts.vault_id || t.vault_id === opts.vault_id))
      .filter((t) => (!opts.currency || t.currency === opts.currency))
      .map((t) => {
        const p = txProfit(t);
        const v = vault(t.vault_id);
        const bk = t.bank_id ? bank(t.bank_id) : null;
        return {
          id: t.id, type: t.type, doc_no: t.doc_no, doc_label: t.doc_label, date: t.business_date,
          vault_id: t.vault_id, vault_name: v ? v.name : (bk ? bk.display_name : ''), currency: t.currency, amount_minor: t.amount_minor,
          rate: t.rate, commission: p.commission, spread: p.spread, profit: p.total, customer: t.customer_name,
          missing_manual_rate: p.missingManualRate, manual_rate_date: p.manualRateDate,
        };
      });
    /* عمولة الفاتورة ربح يخص المكتب — تُضاف إلى تقرير الأرباح */
    d.invoices.forEach((i) => {
      if (!isOperational(i)) return;
      const c = num(i.commission_minor);
      if (!c) return;
      if (from && i.business_date < from) return;
      if (to && i.business_date > to) return;
      if (opts.vault_id && i.vault_id !== opts.vault_id) return;
      if (opts.currency && opts.currency !== localCode()) return;
      const v = i.vault_id ? vault(i.vault_id) : null;
      const bk = i.bank_id ? bank(i.bank_id) : null;
      rows.push({
        id: i.id, type: 'invoice', doc_no: i.doc_no, doc_label: i.doc_label, date: i.business_date,
        vault_id: i.vault_id, vault_name: v ? v.name : (bk ? bk.display_name : 'فاتورة آجلة'),
        currency: localCode(), amount_minor: num(i.total_lyd_minor), rate: 1,
        commission: c, spread: 0, profit: c, customer: i.customer_name,
      });
    });
    /* عمولة الحوالة بين حسابين ربح للمكتب */
    (d.accTransfers || []).forEach((t) => {
      if (!isOperational(t)) return;
      const c = num(t.commission_minor);
      const fx = num(t.fx_minor);
      if (!c && !fx) return;
      if (from && t.business_date < from) return;
      if (to && t.business_date > to) return;
      if (opts.vault_id) return;
      if (opts.currency && opts.currency !== localCode()) return;
      rows.push({
        id: t.id, type: 'accxfer', doc_no: t.doc_no, doc_label: t.doc_label, date: t.business_date,
        vault_id: null, vault_name: 'حوالة بين حسابين', currency: localCode(),
        amount_minor: num(t.amount_minor), rate: t.rate, commission: c, spread: fx, profit: c + fx,
        customer: t.from_customer_name + ' → ' + t.to_customer_name,
      });
    });
    const byCurrency = {};
    const byDay = {};
    rows.forEach((r) => {
      byCurrency[r.currency] = byCurrency[r.currency] || { currency: r.currency, commission: 0, spread: 0, profit: 0, count: 0 };
      byCurrency[r.currency].commission += r.commission; byCurrency[r.currency].spread += r.spread;
      byCurrency[r.currency].profit += r.profit; byCurrency[r.currency].count++;
      byDay[r.date] = byDay[r.date] || { date: r.date, commission: 0, spread: 0, profit: 0, count: 0 };
      byDay[r.date].commission += r.commission; byDay[r.date].spread += r.spread;
      byDay[r.date].profit += r.profit; byDay[r.date].count++;
    });
    const totals = rows.reduce((a, r) => ({ commission: a.commission + r.commission, spread: a.spread + r.spread, profit: a.profit + r.profit, count: a.count + 1,
      missing_manual_rate_count: a.missing_manual_rate_count + (r.missing_manual_rate ? 1 : 0) }),
      { commission: 0, spread: 0, profit: 0, count: 0, missing_manual_rate_count: 0 });
    return {
      from, to, rows: rows.sort((a, b) => (a.date < b.date ? 1 : -1)),
      byCurrency: Object.values(byCurrency).sort((a, b) => b.profit - a.profit),
      byDay: Object.values(byDay).sort((a, b) => (a.date < b.date ? 1 : -1)), totals,
    };
  }

  function outboxCount() { return (window.__outboxCount || 0); }

  return {
    init, reload, on, notify, d, settings, saveSettings, localCode, localCurrency, officeLocalCode, setOfficeLocalCurrency, officeDocCount, currency, vault, customer,
    decimalsOf, symbolOf, nameOf, wordsOf,
    rateFor, rateHistory, saveManualRates,
    upsertCurrency, upsertVault, upsertCustomer, addExchange, exchangeLegs,
    addTransaction, addTransfer, addInvoice, settleInvoice, addCustomerTransfer, accTransfer, accTransfersFor,
    office, officesList: () => d.offices, activeOfficeId, upsertOffice, setActiveOffice, deleteOffice, officeSummary, officeCounts, ensureOffices, officePosition, marketRateOf, convertMinor, toLyd,
    officeTransfer, officeTransfersFor, officeAccountBalance, officeAccountBalances, addOfficeTransfer, receiveOfficeTransfer, returnOfficeTransfer, cancelOfficeTransfer, officeStatement, officeVaultFor,
    OFFICE_TRANSFER_KIND_AR, OFFICE_FROM_STATUS_AR, OFFICE_TO_STATUS_AR,
    usersList, user, currentUser: currentUserRecord, setCurrentUser, restoreCurrentUser, can, requirePerm, upsertUser, deleteUser,
    bankTransferSources, bankTransfersFor, addBankTransfer, swapsFor, swap, addCurrencySwap, swapCrossRate, swapReceive,
    verifyLogin, verifyUserPin, ensureUsers, logAudit, auditList, AUDIT_ACTION_AR, ROLE_AR, invoiceStatus, invoiceSettlements, INVOICE_STATE_AR, INVOICE_SETTLE_AR, receivables, receivablesLyd, deleteDocument, editDocument, recoverPendingDocumentEdits, canEditDocument, docToInput, describeDoc, isDocRemoved, archiveRecord, ARCHIVE_KINDS, CANCEL_KINDS, BLOCKED_CANCEL_KINDS, isCancelled, isReversal, isOperational, canCancel, cancelBlockedReason,
    cashCountFor, cashCountsForDate, saveCashCount, saveCashCounts, reopenCashCount, lowBalances, txProfit, profitReport,
    vaultBalance, vaultStats, movementsForVault, lydEquivalent, report, customerSummary, customerHistory, ledgerEntries, customerBalance, customerLedger, customerBalances, customerBalancesMap, customerAccounts, openCustomerAccount, removeCustomerAccount, customersHeldIn, customersHeldInVault, customersHeldInBank, customerHolds, bankOwn, officeMoney, settlementOf, bank, upsertBank, deleteBank, bankBalance, bankMovements, bankStatusOf, setBankStatus, BANK_STATUS_AR, invoicePendingSettlements, systemBalanceFor, saveReconciliation, reconciliationsFor, dayTotals, lastNDays,
    listSnapshots, snapshot, maybeDailySnapshot, restoreSnapshot, buildBackup, exportBackup, validateBackupData, importBackup, importData,
    clearAll, DOC_PREFIX,
    get online() { return online; },
    get deviceId() { return deviceId; },
    get outbox() { return outboxCount(); },
  };
})();
