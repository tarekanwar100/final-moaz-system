#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

command -v pg_dump >/dev/null || { echo "pg_dump is required" >&2; exit 127; }
command -v pg_restore >/dev/null || { echo "pg_restore is required" >&2; exit 127; }

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tmp="$BACKUP_DIR/.maadh-$stamp.dump.tmp"
dest="$BACKUP_DIR/maadh-$stamp.dump"
trap 'rm -f "$tmp"' EXIT

pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-acl --file="$tmp"
test -s "$tmp"
pg_restore --list "$tmp" >/dev/null
mv "$tmp" "$dest"
chmod 600 "$dest"
sha256sum "$dest" > "$dest.sha256"
chmod 600 "$dest.sha256"

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'maadh-*.dump' -mtime "+$RETENTION_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'maadh-*.dump.sha256' -mtime "+$RETENTION_DAYS" -delete

echo "Backup created and archive-validated: $dest"
echo "Copy this backup and checksum off the database host; a local-only backup is not disaster recovery."
