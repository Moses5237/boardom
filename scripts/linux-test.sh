#!/bin/bash
# The test suite on Linux, from Windows through WSL: the SIGTERM test can't run on Windows.
# Uses a temporary Node inside WSL and removes everything after. Usage: bash scripts/linux-test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -v)
read -r -d '' inside <<'EOF' || true
set -euo pipefail
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT; cd "$work"
file="node-$1-linux-x64.tar.xz"
curl -fsSLO "https://nodejs.org/dist/$1/$file"
curl -fsSL "https://nodejs.org/dist/$1/SHASUMS256.txt" | grep " $file\$" | sha256sum -c - >/dev/null
tar xf "$file"; export PATH="$work/node-$1-linux-x64/bin:$PATH"
mkdir app; tar xf - -C app; cd app
npm ci --no-fund --no-audit --silent
npm test
EOF
git ls-files -z --cached --others --exclude-standard | tar cf - --null -T - |
  MSYS_NO_PATHCONV=1 wsl.exe -e bash -c "$inside" _ "$version"
