import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) {
  console.error('TEST_DATABASE_URL is required for PostgreSQL integration tests; DATABASE_URL is intentionally not accepted.');
  process.exit(2);
}

const client = new pg.Client({ connectionString, application_name: 'maadh-postgres-integration-tests' });
const checks = [];
const check = async (name, fn) => {
  await fn();
  checks.push(name);
  console.log(`PASS ${name}`);
};

await client.connect();
try {
  await client.query('BEGIN');

  await check('all thirteen migrations are applied and checksummed', async () => {
    const result = await client.query(`
      SELECT version, checksum_sha256
      FROM schema_migrations
      ORDER BY version
    `);
    assert.deepEqual(result.rows.map((row) => row.version), [
      '001_core_foundation.sql',
      '002_reference_currencies.sql',
      '003_financial_document_details.sql',
      '004_auth_permissions.sql',
      '005_append_only_financial_ledger.sql',
      '006_invoice_vault_allocations.sql',
      '007_receivables_reversal_reconciliation_permissions.sql',
      '008_customer_transfers.sql',
      '009_exchange_and_interoffice_workflows.sql',
      '010_exchange_settlement_modes.sql',
      '011_office_asset_management.sql',
      '012_business_day_close_guard.sql',
      '013_tripoli_office_timezone_default.sql',
    '014_tnd_two_decimal_places.sql'
    ]);
    for (const row of result.rows) assert.match(row.checksum_sha256, /^[a-f0-9]{64}$/);
  });

  await check('new offices inherit the approved Africa/Tripoli timezone', async () => {
    const office = randomUUID();
    const result = await client.query(
      `INSERT INTO offices(id, code, name, local_currency_code) VALUES ($1, $2, 'Timezone Default Test', 'TND') RETURNING timezone`,
      [office, `TZ-${office.slice(0,8)}`]
    );
    assert.equal(result.rows[0]?.timezone, 'Africa/Tripoli');
  });

  await check('currency seed is correct for TND, USD and inactive LYD', async () => {
    const result = await client.query(`SELECT code, is_active FROM currencies WHERE code IN ('TND','USD','LYD') ORDER BY code`);
    assert.deepEqual(result.rows, [
      { code: 'LYD', is_active: false },
      { code: 'TND', is_active: true },
      { code: 'USD', is_active: true }
    ]);
  });

  await check('no default application users are created by migrations', async () => {
    const result = await client.query('SELECT count(*)::int AS count FROM app_users');
    assert.equal(result.rows[0].count, 0);
  });

  await check('idempotency keys are unique per office and actor', async () => {
    const office = randomUUID();
    const actor = randomUUID();
    await client.query(`INSERT INTO offices(id, code, name, local_currency_code, timezone) VALUES ($1,$2,'Idempotency Test Office','TND','Africa/Tripoli')`, [office, `ID-${office.slice(0,8)}`]);
    await client.query(`INSERT INTO app_users(id, username, display_name, password_hash) VALUES ($1,$2,'Idempotency Test User','test-only-hash')`, [actor, `idem_${actor.slice(0,12)}`]);
    await client.query(`INSERT INTO idempotency_keys(office_id,actor_user_id,idempotency_key,request_hash) VALUES($1,$2,'same-key',decode(repeat('ab',32),'hex'))`, [office, actor]);
    await client.query('SAVEPOINT duplicate_idempotency');
    await assert.rejects(
      client.query(`INSERT INTO idempotency_keys(office_id,actor_user_id,idempotency_key,request_hash) VALUES($1,$2,'same-key',decode(repeat('ab',32),'hex'))`, [office, actor]),
      (error) => error.code === '23505'
    );
    await client.query('ROLLBACK TO SAVEPOINT duplicate_idempotency');
    await client.query('RELEASE SAVEPOINT duplicate_idempotency');
  });


  const officeId = randomUUID();
  const userId = randomUUID();
  const vaultId = randomUUID();
  const documentId = randomUUID();
  const movementId = randomUUID();

  // The office must exist before its configured timezone can be read.
  await client.query(`INSERT INTO offices(id, code, name, local_currency_code, timezone) VALUES ($1, $2, $3, 'TND', 'Africa/Tripoli')`,
    [officeId, `IT-${officeId.slice(0, 8)}`, 'Integration Test Office']);
  const officeTimezone = await client.query('SELECT timezone FROM offices WHERE id=$1', [officeId]);
  assert.equal(officeTimezone.rows[0]?.timezone, 'Africa/Tripoli');
  const officeBusinessDay = await client.query(
    'SELECT (now() AT TIME ZONE $1)::date::text AS business_date',
    [officeTimezone.rows[0].timezone]
  );
  const businessDate = officeBusinessDay.rows[0].business_date;

  await check('posting and day-close advisory lock serializes concurrent database sessions', async () => {
    const lockKey = `cash-closing:${officeId}:${businessDate}`;
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
    const contender = new pg.Client({ connectionString, application_name: 'maadh-lock-contention-test' });
    await contender.connect();
    try {
      const result = await contender.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired', [lockKey]);
      assert.equal(result.rows[0].acquired, false);
    } finally {
      await contender.end();
    }
  });
  await client.query(`INSERT INTO app_users(id, username, display_name, password_hash) VALUES ($1, $2, $3, 'test-only-hash')`,
    [userId, `it_${userId.slice(0, 12)}`, 'Integration Test User']);
  await client.query(`INSERT INTO vaults(id, office_id, code, name, currency_code) VALUES ($1, $2, 'CASH', 'Test Cash', 'TND')`,
    [vaultId, officeId]);
  await client.query(`INSERT INTO financial_documents(
      id, office_id, document_type, document_no, business_date, status, idempotency_key, created_by
    ) VALUES ($1, $2, 'integration_test', $3, $6::date, 'posted', $4, $5)`,
    [documentId, officeId, `IT-${documentId.slice(0, 8)}`, `it-${documentId}`, userId, businessDate]);
  await client.query(`INSERT INTO account_movements(
      id, office_id, document_id, account_kind, account_id, currency_code, amount_minor, movement_kind, created_by
    ) VALUES ($1, $2, $3, 'vault', $4, 'TND', 1000, 'integration_test', $5)`,
    [movementId, officeId, documentId, vaultId, userId]);

  await check('failed multi-row ledger write can be rolled back without partial movements', async () => {
    await client.query('SAVEPOINT atomic_ledger');
    const before = await client.query('SELECT count(*)::int AS count FROM account_movements WHERE office_id=$1', [officeId]);
    await assert.rejects(
      client.query(`INSERT INTO account_movements(office_id,document_id,account_kind,account_id,currency_code,amount_minor,movement_kind,created_by)
        VALUES ($1,$2,'vault',$3,'TND',500,'atomic_test',$4),
               ($1,$2,'vault',$3,'TND',0,'atomic_test',$4)`, [officeId, documentId, vaultId, userId]),
      (error) => error.code === '23514'
    );
    await client.query('ROLLBACK TO SAVEPOINT atomic_ledger');
    await client.query('RELEASE SAVEPOINT atomic_ledger');
    const after = await client.query('SELECT count(*)::int AS count FROM account_movements WHERE office_id=$1', [officeId]);
    assert.equal(after.rows[0].count, before.rows[0].count);
  });

  await check('append-only trigger rejects UPDATE on account_movements', async () => {
    await client.query('SAVEPOINT update_guard');
    await assert.rejects(
      client.query('UPDATE account_movements SET amount_minor = 2000 WHERE id = $1', [movementId]),
      (error) => error.code === '55000'
    );
    await client.query('ROLLBACK TO SAVEPOINT update_guard');
    await client.query('RELEASE SAVEPOINT update_guard');
  });

  await check('append-only trigger rejects DELETE on account_movements', async () => {
    await client.query('SAVEPOINT delete_guard');
    await assert.rejects(
      client.query('DELETE FROM account_movements WHERE id = $1', [movementId]),
      (error) => error.code === '55000'
    );
    await client.query('ROLLBACK TO SAVEPOINT delete_guard');
    await client.query('RELEASE SAVEPOINT delete_guard');
  });

  await check('database close guard rejects posting on a closed business day and permits it after reopen', async () => {
    const closingId = randomUUID();
    await client.query(`INSERT INTO cash_closings(id, office_id, business_date, status, closed_by)
      VALUES ($1, $2, $3::date, 'closed', $4)`, [closingId, officeId, businessDate, userId]);

    await client.query('SAVEPOINT closed_day_guard');
    await assert.rejects(
      client.query(`INSERT INTO financial_documents(
        id, office_id, document_type, document_no, business_date, status, idempotency_key, created_by
      ) VALUES ($1, $2, 'integration_test', $3, $4::date, 'posted', $5, $6)`,
      [randomUUID(), officeId, `IT-CLOSED-${closingId.slice(0, 8)}`, businessDate, `it-closed-${closingId}`, userId]),
      (error) => error.code === '55000'
    );
    await client.query('ROLLBACK TO SAVEPOINT closed_day_guard');
    await client.query('RELEASE SAVEPOINT closed_day_guard');

    await client.query(`UPDATE cash_closings
      SET status='reopened', reopened_by=$2, reopened_at=now(), reopen_reason='Integration test reopen'
      WHERE id=$1`, [closingId, userId]);
    await client.query(`INSERT INTO financial_documents(
      id, office_id, document_type, document_no, business_date, status, idempotency_key, created_by
    ) VALUES ($1, $2, 'integration_test', $3, $4::date, 'posted', $5, $6)`,
    [randomUUID(), officeId, `IT-REOPEN-${closingId.slice(0, 8)}`, businessDate, `it-reopen-${closingId}`, userId]);
  });

  await check('office-scoped document foreign key rejects cross-office customer references', async () => {
    const otherOffice = randomUUID();
    await client.query(`INSERT INTO offices(id, code, name, local_currency_code) VALUES ($1, $2, 'Other Office', 'TND')`,
      [otherOffice, `IT-${otherOffice.slice(0, 8)}`]);
    const customerId = randomUUID();
    await client.query(`INSERT INTO customers(id, office_id, customer_no, name) VALUES ($1, $2, 'C-1', 'Test Customer')`,
      [customerId, otherOffice]);
    await client.query('SAVEPOINT tenant_guard');
    await assert.rejects(
      client.query('UPDATE financial_documents SET customer_id = $1 WHERE id = $2', [customerId, documentId]),
      (error) => error.code === '23503'
    );
    await client.query('ROLLBACK TO SAVEPOINT tenant_guard');
    await client.query('RELEASE SAVEPOINT tenant_guard');
  });

  await check('user creation audit statement resolves all parameter types (regression: untyped jsonb parameters returned 500)', async () => {
    await client.query(`PREPARE maadh_user_audit AS INSERT INTO audit_events(office_id, actor_user_id, action, entity_type, entity_id, after_data)
      VALUES ($1, $2, 'users.created', 'app_user', $3, jsonb_build_object('username',$4::text,'role',$5::text))`);
    await client.query('DEALLOCATE maadh_user_audit');
  });

  console.log(`\n${checks.length}/${checks.length} PostgreSQL integration checks passed.`);
} finally {
  await client.query('ROLLBACK').catch(() => undefined);
  await client.end();
}
