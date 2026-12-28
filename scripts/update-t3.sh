#!/bin/sh
# Moves to a newer T3 Code: its version in compose.yaml, and our patch over its new source. Usage: update-t3.sh [version], the last nightly if none is given.
# Ends with 2 when the patch no longer applies, and leaves the source with the conflicts in .dev/t3.
set -eu
cd "$(dirname "$0")/.."
from=https://github.com/pingdotgg/t3code old=$(scripts/version.sh) new=${1:-}
mkdir -p .dev
if [ -z "$new" ]; then
  git ls-remote --tags --refs "$from" 'v*-nightly.*' > .dev/tags
  # Only names that are a plain version: they end in commands and in file names.
  for one in $(sed 's|.*refs/tags/v||' .dev/tags | grep -xE '[0-9]+(\.[0-9]+){2}-nightly(\.[0-9]+)+' | sort -rV | head -8); do
    [ "$one" != "$old" ] || break
    # The tag comes some minutes before the servers for each system: ours, and those the desktop app takes.
    code=$(curl -sSL --retry 3 -o .dev/sums -w '%{http_code}' "$from/releases/download/v$one/SHA256SUMS")
    [ "$code" != 404 ] || continue
    [ "$code" = 200 ] || { echo "GitHub answered $code for $one"; exit 1; }
    has=$(grep -cE "t3-$one-(linux-x64|linux-arm64|darwin-arm64)\.tar\.gz$|t3-$one-win32-x64\.zip$" .dev/sums || true)
    [ "$has" != 4 ] || { new=$one; break; }
  done
fi
[ -n "$new" ] && [ "$new" != "$old" ] || { echo "nothing newer than $old"; exit 0; }
echo "from $old to $new"

# Both versions, so Git can move the patch and not only try it line by line.
rm -rf .dev/t3; git init -q .dev/t3
git -C .dev/t3 fetch -q --depth 1 "$from" "refs/tags/v$old:refs/tags/v$old" "refs/tags/v$new:refs/tags/v$new"
git -C .dev/t3 -c advice.detachedHead=false checkout -q "v$new"
moved=0; git -C .dev/t3 apply --3way "$PWD/apps/web/t3.patch" > .dev/patch.log 2>&1 || moved=2
sed -i.old "s/$old/$new/" compose.yaml tests/t3.ts; rm compose.yaml.old tests/t3.ts.old
if [ $moved != 0 ]; then
  echo "our patch does not apply to:"; git -C .dev/t3 diff --name-only --diff-filter=U
  grep '^error' .dev/patch.log || true
  exit $moved
fi
git -C .dev/t3 diff HEAD > apps/web/t3.patch
rm -rf .dev/t3
