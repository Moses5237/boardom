#!/bin/sh
# Asks for the mailbox's password, saves the mail settings in .env and sends a test mail.
# The password is typed in, never put on a command line. Sign-up stays as it is.
# Run on the server: sh ~/boardom/deploy/set-mail.sh <mailbox> <address for the test mail>
set -eu
umask 077
box=${1:-}
to=${2:-}
[ -n "$box" ] && [ -n "$to" ] || { sed -n 2,4p "$0"; exit 2; }
for address in "$box" "$to"; do
  printf %s "$address" | grep -Eqx '[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+' \
    || { echo "Not a full email address: $address" >&2; exit 1; }
done
cd "$(dirname "$0")/.."

trap 'stty echo 2>/dev/null || true' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
printf 'Password of %s: ' "$box" >&2
stty -echo
IFS= read -r password
stty echo
printf '\n' >&2
[ -n "$password" ] || { echo 'Empty password: nothing changed.' >&2; exit 1; }
# Single quotes in .env keep every other character as it is.
case $password in *\'* | *\\*) echo "This script can't save a password with ' or \\ in it: nothing changed." >&2; exit 1 ;;
  ' '* | *' ') echo "This script can't save a password with a space at either end: nothing changed." >&2; exit 1 ;;
esac

# The mail server's name on the shared network, and the name on its certificate.
grep -v -E '^BOARDOM_(SMTP_[A-Z_]+|MAIL_FROM)=' .env >.env.new
cat >>.env.new <<END
BOARDOM_SMTP_HOST=mailserver
BOARDOM_SMTP_PORT=587
BOARDOM_SMTP_TLS_NAME=mail.puricloud.co.uk
BOARDOM_SMTP_USER=$box
BOARDOM_SMTP_PASSWORD='$password'
BOARDOM_MAIL_FROM=Boardom <$box>
END
old=.env.before-mail-$(date -u +%Y%m%d-%H%M%S)
cp -p .env "$old"
mv .env.new .env
if ! docker compose up -d --wait app; then
  echo 'Boardom did not start with these settings: putting the old ones back.' >&2
  cp -p "$old" .env
  docker compose up -d --wait app
  exit 1
fi
docker compose exec -T app node --disable-warning=ExperimentalWarning server/src/send-test.ts "$to" </dev/null
echo "Now check that it arrived at $to, and not in spam."
