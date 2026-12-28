#!/bin/sh
# Checks and builds the web and the server here, and starts them in a second setup next to the one in use, at http://localhost:48190.
# Much faster than building the image. Needs scripts/source.sh and scripts/images.sh once, Node 24 and Go. "dev.sh server" leaves the web as it is.
set -eu
cd "$(dirname "$0")/.."
. scripts/second.sh
mkdir -p .dev/installers
if [ "${1:-}" != server ]; then
  # The TypeScript that T3 Code checks its web with. The errors left out are its own.
  (cd .t3-source/apps/web && node ../../node_modules/.pnpm/typescript@6*/node_modules/typescript/bin/tsc --noEmit -p .) > .dev/types.log 2>&1 || grep -q "error TS" .dev/types.log || { tail -20 .dev/types.log; exit 1; }
  grep "error TS" .dev/types.log | grep -v "connection/routes" && exit 1
  (cd .t3-source/apps/web && T3CODE_WEB_SOURCEMAP=0 npx vp build --outDir "$OLDPWD/.dev/web" --emptyOutDir > "$OLDPWD/.dev/build.log" 2>&1) || { tail -20 .dev/build.log; exit 1; }
fi
(cd apps/server && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o ../../.dev/platform .)
printf 'FROM alpine:3.23\nRUN apk add --no-cache ca-certificates mailcap restic postgresql18-client\nENTRYPOINT ["/platform"]\n' | docker build -q -t "$PREFIX-platform" - > /dev/null
compose up -d --no-build
compose up -d --no-build --no-deps --force-recreate platform 2> /dev/null
for _ in $(seq 30); do curl -sf "localhost:$PORT/healthz" && echo "ready at http://localhost:$PORT" && exit; sleep 1; done
docker logs "$PREFIX-platform-1" 2>&1 | tail -5; exit 1
