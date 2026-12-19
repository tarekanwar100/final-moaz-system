import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const backup = readFileSync(path.join(root, 'ops/backup-postgres.sh'), 'utf8');
const restore = readFileSync(path.join(root, 'ops/restore-postgres.sh'), 'utf8');
const docker = readFileSync(path.join(root, 'backend/Dockerfile'), 'utf8');
const server = readFileSync(path.join(root, 'backend/src/server.ts'), 'utf8');

test('backup script creates custom-format dump and validates it before publishing', () => {
  assert.match(backup, /pg_dump[\s\S]*--format=custom/);
  assert.match(backup, /pg_restore --list/);
  assert.match(backup, /sha256sum/);
  assert.match(backup, /umask 077/);
});

test('restore requires explicit confirmation and checksum validation', () => {
  assert.match(restore, /RESTORE_DATABASE_URL/);
  assert.match(restore, /CONFIRM_RESTORE/);
  // R15: the restore script hashes the backup file it will restore; it never trusts the path written inside the sidecar.
  assert.match(restore, /sha256sum "\$BACKUP_FILE"/);
  assert.doesNotMatch(restore, /sha256sum -c/);
  assert.match(restore, /--exit-on-error/);
});

test('Docker install is lockfile deterministic and readiness healthcheck is configured', () => {
  assert.match(docker, /npm ci --no-audit/);
  assert.match(docker, /npm ci --omit=dev/);
  assert.match(docker, /HEALTHCHECK[\s\S]*\/readyz/);
});

test('readiness endpoint checks the database and reports unavailable with 503', () => {
  assert.match(server, /app\.get\('\/readyz'/);
  assert.match(server, /await checkDatabase\(\)/);
  assert.match(server, /reply\.code\(503\)/);
});

// Runs the real restore script against stub psql and pg_restore binaries. No database is touched.
function runRestoreWithStubs(psqlBody) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'restore-guard-'));
  try {
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    const log = path.join(dir, 'calls.log');
    const stub = (name, body) => {
      const p = path.join(bin, name);
      writeFileSync(p, `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
      chmodSync(p, 0o755);
    };
    stub('psql', psqlBody);
    stub('pg_restore', 'exit 0');
    const backupFile = path.join(dir, 'stub.dump');
    writeFileSync(backupFile, 'stub archive contents');
    const sum = spawnSync('sha256sum', ['stub.dump'], { cwd: dir, encoding: 'utf8' });
    writeFileSync(`${backupFile}.sha256`, sum.stdout);
    const r = spawnSync('bash', [path.join(root, 'ops/restore-postgres.sh'), backupFile], {
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        HOME: dir,
        RESTORE_DATABASE_URL: 'postgres://stub@127.0.0.1:1/restore_guard_test',
        CONFIRM_RESTORE: 'YES-I-UNDERSTAND'
      },
      encoding: 'utf8'
    });
    const calls = existsSync(log) ? readFileSync(log, 'utf8') : '';
    return { status: r.status, stderr: r.stderr || '', calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('restore refuses a non-empty target before any pg_restore --clean runs', () => {
  const result = runRestoreWithStubs('echo 3');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /not empty/);
  assert.doesNotMatch(result.calls, /--clean/);
});

test('restore refuses when the target cannot be inspected', () => {
  const result = runRestoreWithStubs('exit 1');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Could not read the restore target/);
  assert.doesNotMatch(result.calls, /--clean/);
});

test('restore proceeds with pg_restore --clean only on an empty target', () => {
  const result = runRestoreWithStubs('echo 0');
  assert.equal(result.status, 0);
  assert.match(result.calls, /pg_restore .*--clean/);
});
