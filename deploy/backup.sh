#!/bin/sh
# Copies the running database to ~/boardom-backups on the server, outside the container's volume.
# Run on the server: sh ~/boardom/deploy/backup.sh
set -eu
umask 077
cd "$(dirname "$0")/.."
dir="$HOME/boardom-backups"
mkdir -p "$dir"
path=$(docker compose exec -T app node --disable-warning=ExperimentalWarning server/src/backup.ts save </dev/null)
name=$(basename "$path")
docker compose cp "app:$path" "$dir/$name.part" >/dev/null 2>&1
[ -s "$dir/$name.part" ]
mv "$dir/$name.part" "$dir/$name"
# The newest 30 stay.
ls -1 "$dir" | grep '^boardom-.*\.db$' | sort | head -n -30 | while read -r old; do rm -- "$dir/$old"; done
echo "$dir/$name"
