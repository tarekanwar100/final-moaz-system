#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

BACKUP_FILE="${1:?Usage: restore-postgres.sh <backup.dump>}"
: "${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL to the intended restore target}"
: "${CONFIRM_RESTORE:?Set CONFIRM_RESTORE=YES-I-UNDERSTAND to proceed}"
[[ "$CONFIRM_RESTORE" == "YES-I-UNDERSTAND" ]] || { echo "Restore confirmation mismatch" >&2; exit 2; }
[[ -f "$BACKUP_FILE" && -s "$BACKUP_FILE" ]] || { echo "Backup file missing or empty" >&2; exit 2; }
command -v pg_restore >/dev/null || { echo "pg_restore is required" >&2; exit 127; }
command -v sha256sum >/dev/null || { echo "sha256sum is required" >&2; exit 127; }
command -v psql >/dev/null || { echo "psql is required to check the restore target" >&2; exit 127; }

if [[ -f "$BACKUP_FILE.sha256" ]]; then
  # Hash the file that will actually be restored; never trust the path written inside the sidecar.
  expected_sha="$(awk 'NR==1{print $1}' "$BACKUP_FILE.sha256")"
  actual_sha="$(sha256sum "$BACKUP_FILE" | awk '{print $1}')"
  [[ "$expected_sha" =~ ^[0-9a-f]{64}$ && "$expected_sha" == "$actual_sha" ]] \
    || { echo "Checksum mismatch for this backup file; refusing restore." >&2; exit 2; }
  echo "Checksum matches the backup file."
else
  echo "Checksum sidecar missing; refusing restore." >&2
  exit 2
fi
pg_restore --list "$BACKUP_FILE" >/dev/null
# Refuse any target that already holds tables: --clean would drop them.
existing_tables="$(psql "$RESTORE_DATABASE_URL" -X -A -t -v ON_ERROR_STOP=1 -c "select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')" </dev/null)" \
  || { echo "Could not read the restore target; refusing restore." >&2; exit 2; }
existing_tables="${existing_tables//[[:space:]]/}"
[[ "$existing_tables" =~ ^[0-9]+$ ]] || { echo "Could not read the restore target; refusing restore." >&2; exit 2; }
if (( existing_tables > 0 )); then
  echo "Restore target is not empty ($existing_tables tables found); refusing restore. Use a fresh, isolated database." >&2
  exit 2
fi
echo "Target connection is supplied through RESTORE_DATABASE_URL."
echo "This operation DROPS objects in the target schema. Use a fresh, isolated restore database."
pg_restore --dbname="$RESTORE_DATABASE_URL" --clean --if-exists --no-owner --no-acl --exit-on-error "$BACKUP_FILE"
echo "Restore command completed. Run application-level integrity checks before using the restored database."
