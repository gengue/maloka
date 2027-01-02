#!/bin/sh
# Checks how the code is written: names, types, Go and the scripts. Under a minute, and the CI does it on each push.
# T3 Code's own checks go over our pages in scripts/build.sh, which has its source.
set -eu
cd "$(dirname "$0")/.."

# Words in lower case with a dash between them. Go's files have underscores, and what T3 Code or a tool names keeps its name.
wrong=$(git ls-files -co --exclude-standard | grep -E '\.(ts|tsx|css|sh|cjs|mjs|js)$' | grep -v '^apps/web/src/routes/' | while read -r file; do
  if [ -e "$file" ]; then echo "$file"; fi
done | grep -vE '^([^/]+/)*[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+)*$' || true)
[ -z "$wrong" ] || { echo "These names are not in kebab-case:"; echo "$wrong"; exit 1; }

for folder in . tests apps/desktop; do
  [ -d $folder/node_modules ] || (cd $folder && npm ci --ignore-scripts --silent)
done
npx tsc -p .
npx tsc -p tests

for module in apps/server tests/simulator; do
  (cd $module && go run github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.16.0 run --allow-parallel-runners -c "$OLDPWD/apps/server/.golangci.yml" ./...)
done

# GitHub's machines have it. Here: brew install shellcheck.
if command -v shellcheck > /dev/null; then git ls-files '*.sh' | xargs shellcheck -S warning -x
else echo "Without shellcheck, the scripts were not checked"; fi
