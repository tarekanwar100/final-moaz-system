/* sync.js — SYNC LAYER STUB (no server is connected in this build)
 * ------------------------------------------------------------------
 * The local data model is already sync-ready:
 *   • every record has id (UUID), updated_at (ISO), deleted (soft delete), device_id
 *   • every local write also appends a row to the `outbox` store (entity, entity_id, op, at)
 *   • nothing in this file talks to a network. It is a contract + a queue.
 *
 * To connect a real backend later, implement the three functions marked TODO:
 *   1. push()  — send unsynced outbox rows in batches; the server upserts by id
 *                and compares updated_at (last write wins per record).
 *   2. pull()  — GET changes since `cursor` (server time), apply with DB.putMany,
 *                skipping any local record whose updated_at is newer.
 *   3. auth()  — attach the office token.
 *
 * Suggested endpoints (not implemented):
 *   POST /api/v1/changes      { device_id, records:[{entity,id,updated_at,deleted,data}] }
 *   GET  /api/v1/changes?since=<cursor>
 * The UI reads Sync.status() only, so the rest of the app does not change.
 */
window.Sync = (function () {
  let pending = 0;
  let lastSync = null;
  let lastError = null;
  const listeners = [];

  async function countPending() {
    try {
      const rows = await DB.getAll('outbox');
      pending = rows.filter((r) => !r.synced).length;
    } catch (e) { pending = 0; }
    return pending;
  }

  async function init() {
    await countPending();
    window.addEventListener('online', () => { countPending().then(emit); });
    window.addEventListener('offline', () => emit());
    return status();
  }

  function emit() { listeners.forEach((f) => { try { f(status()); } catch (e) { } }); }

  function status() {
    return {
      enabled: false,
      online: navigator.onLine,
      pending,
      lastSync,
      lastError,
      server: null,
      note: 'لا يوجد خادم مزامنة مربوط في هذه النسخة. البيانات محلية بالكامل.',
    };
  }

  function onChange(fn) { listeners.push(fn); }

  /* ---------- TODO: connect a backend here ---------- */
  async function push() {
    throw new Error('المزامنة غير مفعّلة: لا يوجد خادم مربوط في هذه النسخة.');
  }
  async function pull() {
    throw new Error('المزامنة غير مفعّلة: لا يوجد خادم مربوط في هذه النسخة.');
  }
  async function syncNow() {
    lastError = 'المزامنة غير مفعّلة في هذه النسخة التجريبية';
    emit();
    return { ok: false, error: lastError, ...status() };
  }

  async function markSynced(ids) {
    for (const id of ids) {
      const row = await DB.get('outbox', id);
      if (row) await DB.put('outbox', Object.assign(row, { synced: true }));
    }
    await countPending();
    emit();
  }

  return {
    init, status, onChange, push, pull, syncNow, markSynced, countPending,
    get pending() { return pending; },
  };
})();
