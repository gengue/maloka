#!/bin/sh
# Makes the pictures of the README again, on a fresh second setup with what scripts/dev.sh built. Its data is deleted first.
# Usage: scripts/screenshots.sh [names, like marketplace]
set -eu
cd "$(dirname "$0")/.."
. scripts/second.sh
[ -d tests/node_modules ] || (cd tests && npm install --silent)
scripts/reset.sh
runtime
compose up -d --no-build 2> /dev/null
for _ in $(seq 60); do curl -sf "localhost:$PORT/healthz" > /dev/null && break; sleep 1; done
exec node --no-warnings tests/screenshots.ts "$@"
