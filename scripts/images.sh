#!/bin/sh
# Builds the image of a person's environment. "images.sh screen" builds and tests the one with a screen too (large: 5 GB).
set -eu
cd "$(dirname "$0")/.."
image=$(scripts/version.sh image)
docker build --build-arg T3_VERSION="$(scripts/version.sh)" -t "$image" apps/environment
[ "${1:-}" = screen ] || exit 0
docker build --build-arg ENVIRONMENT="$image" -t "$image-screen" apps/environment/screen
docker run --rm --init --cap-drop ALL --security-opt no-new-privileges:true --memory 4g --pids-limit 1024 --shm-size 512m \
  -e SCREEN_TURN_MS=3000 -v "$PWD/apps/environment/screen/screen.test.mjs:/opt/screen/screen.test.mjs:ro" "$image-screen" \
  node --test --test-reporter=spec /opt/screen/screen.test.mjs
