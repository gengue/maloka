#!/bin/sh
# Builds T3 Code's web with our pages in it. Usage: build.sh <T3 Code's source at the pinned tag, with its packages installed> <where to put the result>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$2"; out=$(cd "$2" && pwd)
"$here/prepare.sh" "$1"
cd "$1/apps/web"
T3CODE_WEB_SOURCEMAP=0 npx vp build --outDir "$out" --emptyOutDir
node --no-warnings "$here/preload.ts" "$out"
find "$out" -type f \( -name '*.js' -o -name '*.mjs' -o -name '*.css' -o -name '*.svg' -o -name '*.wasm' -o -name '*.json' -o -name '*.ttf' \) -size +1k -exec gzip -9 -k {} +
# The PDF viewer's worker, over a megabyte: the server compresses nothing itself, so stop here if it was missed.
ls "$out"/assets/pdf.worker*.mjs.gz > /dev/null
