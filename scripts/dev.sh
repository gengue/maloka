#!/bin/sh
# Checks and builds the web and the server here, and starts them in a second setup next to the one in use, at http://localhost:48190.
# Much faster than building the image. Needs scripts/source.sh and scripts/images.sh once, Node 24 and Go. "dev.sh server" leaves the web as it is.
set -eu
cd "$(dirname "$0")/.."
. scripts/second.sh
mkdir -p .dev/installers
if [ "${1:-}" = server ]; then scripts/build.sh server; else scripts/build.sh; fi
runtime
compose up -d --no-build
compose up -d --no-build --no-deps --force-recreate platform 2> /dev/null
for _ in $(seq 30); do curl -sf "localhost:$PORT/healthz" && echo "ready at http://localhost:$PORT" && exit; sleep 1; done
docker logs "$PREFIX-platform-1" 2>&1 | tail -5; exit 1
