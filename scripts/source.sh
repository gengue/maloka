#!/bin/sh
# Gets T3 Code's source into .t3-source, with our patch and pages in it, to work on the web. Afterwards scripts/save-web.sh brings the changes back.
set -eu
cd "$(dirname "$0")/.."
[ -e .t3-source ] && { echo ".t3-source is already there"; exit 1; }
git clone -q --depth 1 --branch "v$(scripts/version.sh)" https://github.com/pingdotgg/t3code .t3-source
apps/web/prepare.sh .t3-source
# The web, and what T3 Code checks its code with.
cd .t3-source && corepack pnpm install --frozen-lockfile --filter '@t3tools/web...' --filter '@t3tools/monorepo' --filter './oxlint-plugin-t3code'
