#!/bin/sh
# Checks and builds the web and the server into .dev, for scripts/dev.sh and the CI. "build.sh web" or "build.sh server" does only that one.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .dev
if [ "${1:-web}" = web ]; then
  (cd .t3-source/apps/web && T3CODE_WEB_SOURCEMAP=0 npx vp build --outDir "$OLDPWD/.dev/web" --emptyOutDir > "$OLDPWD/.dev/build.log" 2>&1) & build=$!
  # Newer than the TypeScript in T3 Code's source, and ten times as fast.
  types=0; (cd .t3-source/apps/web && npx -y -p typescript@7.1.2 tsc --noEmit -p .) > .dev/types.log 2>&1 || types=1
  wait $build || { tail -20 .dev/build.log; exit 1; }
  [ $types = 0 ] || { tail -20 .dev/types.log; exit 1; }
fi
if [ "${1:-server}" = server ]; then
  (cd apps/server && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o ../../.dev/platform .)
fi
