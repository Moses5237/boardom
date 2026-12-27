#!/bin/sh
# Puts a backup back. Boardom is down for a few seconds; the replaced database is kept on the volume.
# Run on the server: sh ~/boardom/deploy/restore.sh ~/boardom-backups/boardom-….db
set -eu
file=$(realpath "${1:?usage: restore.sh <backup file>}")
[ -f "$file" ] || { echo "No such file: $file" >&2; exit 1; }
cd "$(dirname "$0")/.."
docker compose stop app
# Started again whatever happens: a refused backup leaves the old database in place.
trap 'docker compose up -d app' EXIT
# The whole folder, since a kept database may have a -wal file beside it.
# Root only to read the file, which is closed to other users; the copy is then given to the app's user.
docker compose run --rm --no-deps -T --user root --cap-add DAC_OVERRIDE --cap-add CHOWN --cap-add FOWNER \
  -v "$(dirname "$file"):/restore:ro" app \
  sh -c 'node --disable-warning=ExperimentalWarning server/src/backup.ts restore "/restore/$1" && chown node:node /data/boardom.db*' _ "$(basename "$file")" </dev/null
