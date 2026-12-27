#!/bin/sh
# The browser tests, Chromium and Firefox side by side, on a fresh build.
# Needs the browsers once: npx playwright install chromium firefox
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
npm run build >"$out/build.log" 2>&1 || { cat "$out/build.log"; exit 1; }
for name in chromium firefox; do
  (if npx playwright test -c browser --project "$name" --output "node_modules/.cache/browser-$name" \
    >"$out/$name.log" 2>&1; then echo ok; else echo FAILED; fi >"$out/$name.result") &
done
wait
failed=0
for name in chromium firefox; do
  echo "$name: $(cat "$out/$name.result")"
  [ "$(cat "$out/$name.result")" = ok ] || failed=1
  cat "$out/$name.log"
done
exit "$failed"
