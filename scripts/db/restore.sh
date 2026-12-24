#!/bin/sh
# Replaces the database with a backup. Run while the app is stopped:
#   docker compose exec db sh /scripts/restore.sh FILE.dump
set -eu
file="/backups/$(basename "${1:-}")"
if [ ! -f "$file" ]; then
  echo "Backup not found. Files in local/backups:"
  ls /backups
  exit 1
fi
# Load into a new database first: a damaged file must not cost the current data.
dropdb -U postgres --if-exists macharkach_restore
createdb -U postgres macharkach_restore
if ! pg_restore -U postgres -d macharkach_restore --exit-on-error "$file"; then
  dropdb -U postgres macharkach_restore
  echo "The backup could not be loaded. Nothing was changed."
  exit 1
fi
dropdb -U postgres --if-exists --force macharkach
psql -U postgres -d postgres -qc 'alter database macharkach_restore rename to macharkach'
echo "Restored from $(basename "$file")"
