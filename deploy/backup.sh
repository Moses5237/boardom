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
# Nothing half done stays: on the volume and as .part, nothing would delete it in time.
trap 'rm -f -- "$dir/$name.part"; docker compose exec -T app rm -f -- "$path" </dev/null || :' EXIT
# A dropped connection or a restart ends it without that, unless told so.
trap 'exit 1' HUP INT TERM
docker compose cp "app:$path" "$dir/$name.part"
[ -s "$dir/$name.part" ]
# What the app made and checked is what must have arrived. The PC with the second copy checks against it too.
hash=$(docker compose exec -T app sha256sum -- "$path" </dev/null | cut -d' ' -f1)
[ "$(sha256sum "$dir/$name.part" | cut -d' ' -f1)" = "$hash" ] || { echo "$name was damaged while it was copied" >&2; exit 1; }
echo "$hash  $name" >"$dir/$name.sha256"
# The copy comes with the mode it had in the container.
chmod 600 "$dir/$name.part"
mv "$dir/$name.part" "$dir/$name"
trap - EXIT
docker compose exec -T app rm -- "$path" </dev/null
# The newest 30 stay: with one a night, what someone deleted is gone from here in 30 days.
ls -1 "$dir" | grep '^boardom-.*\.db$' | sort | head -n -30 | while read -r old; do rm -f -- "$dir/$old" "$dir/$old.sha256"; done
echo "$dir/$name"
