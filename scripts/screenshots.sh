#!/bin/sh
# Makes the pictures of the README again, on a fresh second setup with what scripts/dev.sh built. Its data is deleted first.
# Usage: scripts/screenshots.sh [names, like marketplace]
set -eu
cd "$(dirname "$0")/.."
. scripts/second.sh
fresh
exec node --no-warnings tests/screenshots.ts "$@"
