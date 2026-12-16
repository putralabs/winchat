#!/bin/sh
set -eu

mkdir -p /backups
interval="${BACKUP_INTERVAL_SECONDS:-86400}"
retention="${BACKUP_RETENTION_DAYS:-7}"

while true; do
  timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
  target="/backups/winchat-${timestamp}.dump"
  echo "Backing up PostgreSQL to ${target}"
  if pg_dump --format=custom --no-owner --file="${target}" "${DATABASE_URL}"; then
    echo "Backup complete"
  else
    echo "Backup failed" >&2
    rm -f "${target}"
  fi
  find /backups -type f -name 'winchat-*.dump' -mtime +"${retention}" -delete
  sleep "${interval}"
done
