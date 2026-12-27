#!/bin/sh
# Every check a change must pass, run side by side. Prints the output of any that fail, and what
# could not run here. Usage: sh scripts/ci.sh
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

names="format lint typecheck test build audit"
start() { # start NAME COMMAND...
  name=$1
  shift
  (if "$@" >"$out/$name.log" 2>&1; then echo ok; else echo FAILED; fi >"$out/$name.result") &
}
start format npm run format:check
start lint npm run lint
start typecheck npm run typecheck
start test npm test
start build npm run build
start audit npm audit --audit-level=high
if command -v gitleaks >/dev/null 2>&1; then
  names="$names secrets"
  start secrets gitleaks git --no-banner --redact .
else
  echo "NOT RUN: secrets (gitleaks is not installed)"
fi
echo 'NOT RUN: browser tests (scripts/browser-test.sh)'
wait

failed=0
for name in $names; do
  result=$(cat "$out/$name.result")
  echo "$name: $result"
  if [ "$result" != ok ]; then
    failed=1
    cat "$out/$name.log"
  fi
done
grep -E '(tests|pass|fail|skipped) [0-9]+$' "$out/test.log" || true
exit "$failed"
