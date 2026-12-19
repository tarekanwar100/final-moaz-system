/* db.js — IndexedDB storage with a gapless numbered-document transaction.
   Every record carries: id (UUID), updated_at, deleted (soft delete), device_id. */
window.DB = (function () {
  const NAME = 'nakhil_exchange';
  const VERSION = 12;
  const STORES = ['settings', 'currencies', 'vaults', 'customers', 'rates', 'transactions', 'invoices', 'transfers', 'cashcounts', 'ledger', 'banks', 'reconciliations', 'acc_transfers', 'office_transfers', 'offices', 'users', 'audit', 'bank_transfers', 'swaps', 'sequences', 'outbox', 'snapshots', 'meta'];
  let db = null;
  let opening = null;

  function open() {
    if (db) return Promise.resolve(db);
    if (opening) return opening;
    if (!window.indexedDB) return Promise.reject(new Error('IndexedDB غير متاح في هذا المتصفح'));
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      let settled = false;
      const fail = (error) => { if (settled) return; settled = true; opening = null; reject(error); };
      req.onupgradeneeded = (event) => {
        const d = req.result;
        /* متاجر أُزيلت من النظام: تُحذف من قاعدة قائمة حتى لا تبقى بيانات ميتة */
        ['expenses', 'expense_categories'].forEach((s) => { if (d.objectStoreNames.contains(s)) d.deleteObjectStore(s); });
        STORES.forEach((s) => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); });
        /* لا توجد تغييرات بنيوية بين الإصدارات 11 و12؛ يظل هذا الحدث نقطة ترحيل
           صريحة وآمنة لإضافات المخازن المستقبلية. */
        if (event.oldVersion < 12) { /* migration checkpoint: schema remains compatible */ }
      };
      req.onsuccess = () => {
        db = req.result;
        db.onversionchange = () => { db.close(); db = null; };
        db.onclose = () => { db = null; };
        if (!settled) { settled = true; resolve(db); }
      };
      req.onerror = () => fail(req.error || new Error('فشل فتح قاعدة البيانات المحلية'));
      req.onblocked = () => fail(new Error('تحديث قاعدة البيانات متوقف: اقفل التطبيق في النوافذ أو الأجهزة الأخرى ثم أعد المحاولة'));
    });
    return opening;
  }
  const wrap = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  async function getAll(store) { await open(); return wrap(db.transaction(store, 'readonly').objectStore(store).getAll()); }
  async function get(store, id) { await open(); return wrap(db.transaction(store, 'readonly').objectStore(store).get(id)); }
  async function put(store, obj) {
    await open();
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(obj);
    return new Promise((res, rej) => { t.oncomplete = () => res(obj); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  }
  async function putMany(store, arr) {
    if (!arr || !arr.length) return 0;
    await open();
    const t = db.transaction(store, 'readwrite');
    const os = t.objectStore(store);
    arr.forEach((o) => os.put(o));
    return new Promise((res, rej) => { t.oncomplete = () => res(arr.length); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  }
  async function del(store, id) {
    await open();
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).delete(id);
    return new Promise((res, rej) => { t.oncomplete = () => res(true); t.onerror = () => rej(t.error); });
  }
  async function clear(store) {
    await open();
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).clear();
    return new Promise((res, rej) => { t.oncomplete = () => res(true); t.onerror = () => rej(t.error); });
  }

  /* Write records across several stores in ONE transaction: either every record
     lands or none does. Used by cancellation so a document can never end up
     marked cancelled without its compensating entries. */
  async function writeAtomic(stores, records) {
    if (!records || !records.length) return 0;
    await open();
    const names = Array.from(new Set(['offices', 'settings'].concat(stores)));
    return new Promise((res, rej) => {
      const t = db.transaction(names, 'readwrite');
      records.forEach((r) => t.objectStore(r.store).put(r.record));
      t.oncomplete = () => res(records.length);
      t.onerror = () => rej(t.error || new Error('فشل الحفظ'));
      t.onabort = () => rej(t.error || new Error('أُلغيت العملية'));
    });
  }

  /* Run a read-modify-write cycle inside ONE readwrite transaction over the given
     stores. `offices` and `settings` are included as shared write-locks: document
     writes, office selection, and local-currency changes therefore serialize. IndexedDB
     serialises overlapping readwrite transactions, so a state check here cannot
     race another writer. `work(tx)` may only use stores in this transaction. */
  async function runAtomic(stores, work) {
    await open();
    const names = Array.from(new Set(['offices', 'settings'].concat(stores)));
    return new Promise((resolve, reject) => {
      const t = db.transaction(names, 'readwrite');
      let out; let failed = null;
      const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      Promise.resolve()
        .then(() => work({ tx: t, req, store: (n) => t.objectStore(n) }))
        .then((v) => { out = v; })
        .catch((e) => { failed = e; try { t.abort(); } catch (_) { /* already done */ } });
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(failed || t.error || new Error('فشل الحفظ'));
      t.onabort = () => reject(failed || t.error || new Error('أُلغيت العملية'));
    });
  }

  /* Allocate a document number, read validation snapshots, validate, and write all
     document/ledger/outbox rows in ONE transaction. A thrown validation error aborts
     every write and does not consume the sequence. `offices`/`settings` serialize this
     against local-currency changes and active-office selection. opts: {seqId, year, fixedNo?, stores, readStores,
     validate(rows), make(docNo, rows) -> [{store, record}], extraRecords?}. */
  async function createNumbered(opts) {
    await open();
    const readNames = Array.from(new Set(['settings'].concat(opts.readStores || [])));
    const names = Array.from(new Set(['sequences', 'offices'].concat(opts.stores || [], readNames)));
    return new Promise((resolve, reject) => {
      const t = db.transaction(names, 'readwrite');
      const seqStore = t.objectStore('sequences');
      let docNo = opts.fixedNo || null;
      let records = [];
      let failed = null;
      const req = (r) => new Promise((res, rej) => {
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error || new Error('فشلت قراءة بيانات التحقق'));
      });
      const abort = (err) => {
        failed = err || new Error('فشلت العملية');
        try { t.abort(); } catch (_) { /* transaction already completed */ }
      };
      /* Queue every read immediately while the transaction is active. */
      const seqPromise = opts.fixedNo ? Promise.resolve(null) : req(seqStore.get(opts.seqId));
      const readPromises = readNames.map((name) => req(t.objectStore(name).getAll()));
      const build = (rows, seqRow) => {
        try {
          if (typeof opts.validate === 'function') opts.validate(rows || {});
          if (!opts.fixedNo) {
            const prev = Number((seqRow || {}).value) || 0;
            const next = prev + 1;
            docNo = opts.year + '-' + String(next).padStart(4, '0');
            seqStore.put({ id: opts.seqId, value: next, updated_at: new Date().toISOString() });
          }
          records = opts.make(docNo, rows || {}) || [];
          records.forEach((r) => t.objectStore(r.store).put(r.record));
          (opts.extraRecords || []).forEach((r) => t.objectStore(r.store).put(r.record));
        } catch (e) { abort(e); }
      };
      Promise.all([seqPromise].concat(readPromises)).then((values) => {
        const seqRow = values[0];
        const rows = {};
        readNames.forEach((name, i) => { rows[name] = values[i + 1]; });
        build(rows, seqRow);
      }).catch(abort);
      t.oncomplete = () => resolve({ docNo, records: records.map((r) => r.record) });
      t.onerror = () => reject(failed || t.error || new Error('فشل الحفظ'));
      t.onabort = () => reject(failed || t.error || new Error('أُلغيت العملية'));
    });
  }

  async function seqValue(seqId) {
    const row = await get('sequences', seqId);
    return row ? Number(row.value) || 0 : 0;
  }

  /* Read every store from one readonly transaction so a backup/snapshot cannot
     combine rows from different moments while another tab is writing. */
  async function exportAll() {
    await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORES, 'readonly');
      const data = {};
      let failed = null;
      STORES.forEach((name) => {
        const req = t.objectStore(name).getAll();
        req.onsuccess = () => { data[name] = req.result || []; };
        req.onerror = () => { failed = req.error || new Error('فشل تصدير بيانات ' + name); try { t.abort(); } catch (_) {} };
      });
      t.oncomplete = () => resolve(data);
      t.onerror = () => reject(failed || t.error || new Error('فشل قراءة النسخة الاحتياطية'));
      t.onabort = () => reject(failed || t.error || new Error('أُلغيت قراءة النسخة الاحتياطية'));
    });
  }

  async function storageEstimate() {
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        return { usage: e.usage || 0, quota: e.quota || 0 };
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  return { NAME, VERSION, STORES, open, getAll, get, put, putMany, del, clear, writeAtomic, runAtomic, createNumbered, seqValue, exportAll, storageEstimate };
})();
