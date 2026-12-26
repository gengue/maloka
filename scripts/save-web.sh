#!/bin/sh
# Brings what was changed in .t3-source back to apps/web: our pages, and t3.patch with the changes to T3 Code's own files.
set -eu
cd "$(dirname "$0")/.."
web=$PWD/apps/web; ours="apps/web/src apps/web/index.html packages/client-runtime/src packages/shared/src"
cd .t3-source
npx vp fmt apps/web/src/company $(git diff --name-only -- $ours | grep -v routeTree) | tail -1
rm -r "$web/src/company"; cp -R apps/web/src/company "$web/src/company"
for route in "$web"/src/routes/*; do cp "apps/web/src/routes/$(basename "$route")" "$route"; done
git diff -- $ours ':!apps/web/src/routeTree.gen.ts' > "$web/t3.patch"
git diff --stat -- $ours ':!apps/web/src/routeTree.gen.ts' | tail -1
