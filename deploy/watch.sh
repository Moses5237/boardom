#!/bin/sh
# Looks whether Boardom works and is backed up, and mails BOARDOM_ALERT_TO (in .env) when that changes, and
# once a day while something is wrong. Run by cron every 10 minutes: sh ~/boardom/deploy/watch.sh
# It can't tell anyone when the whole server is down, the mail server is, or .env lacks a required line.
set -eu
umask 077
cd "$(dirname "$0")/.."
dir="$HOME/boardom-backups"
state="$dir/watch-state"
setting() { sed -n "s/^$1=//p" .env | tail -1; }
to=$(setting BOARDOM_ALERT_TO)
origin=$(setting BOARDOM_ORIGIN)
[ -n "$to" ] || { echo 'BOARDOM_ALERT_TO is not set in .env' >&2; exit 1; }

works() { curl -fsS -m 15 -o /dev/null "$origin/api/health" 2>/dev/null; }
newer_than() { [ -n "$(find "$dir" -maxdepth 1 -name "$1" -mmin "-$2")" ]; }

problems=''
# Twice, a minute apart: an update takes it down for some seconds.
if ! works; then
  sleep "${WATCH_PAUSE:-60}"
  works || problems="$problems- $origin does not answer, or is not healthy.
"
fi
newer_than 'boardom-*.db' 1560 || problems="$problems- There is no backup from the last 26 hours.
"
# Written by the computer that keeps the second copy (pull-backup.ps1).
if [ -f "$dir/last-pull" ] && ! newer_than last-pull 10080; then
  problems="$problems- The second backup copy has not been updated for a week. Is that computer on?
"
fi

before=$(cat "$state" 2>/dev/null || true)
if [ -n "$problems" ]; then
  rm -f "$state-good"
elif [ -n "$before" ] && [ ! -f "$state-good" ]; then
  # Well again only the second time in a row, so one that comes and goes sends no mail each time.
  touch "$state-good"
  exit 0
fi
if [ "$problems" = "$before" ] || [ "$problems" = "$before
" ]; then
  # Said already; again after a day while it lasts.
  [ -n "$problems" ] || exit 0
  [ -n "$(find "$state" -mmin +1440)" ] || exit 0
fi
if [ -n "$problems" ]; then subject='Boardom needs a look'; else subject='Boardom works again'; fi
text=${problems:-'Everything works again.'}
# In a container of its own: the one that serves the site may be what is broken.
docker compose run --rm --no-deps -T app node --disable-warning=ExperimentalWarning server/src/send-alert.ts \
  "$to" "$subject" "$text" </dev/null
# Only once it was sent, so a failed mail is tried again.
printf %s "$problems" >"$state"
