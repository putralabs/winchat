#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo "Usage: restore.sh /backups/winchat-YYYYMMDDTHHMMSSZ.dump" >&2
  exit 1
fi

dump="$1"
if [ ! -f "${dump}" ]; then
  echo "Backup file not found: ${dump}" >&2
  exit 1
fi

echo "Restoring ${dump} into ${DATABASE_URL}"
pg_restore --clean --if-exists --no-owner --dbname="${DATABASE_URL}" "${dump}"
echo "Restore complete"
