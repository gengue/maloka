#!/bin/sh
# Brings what was changed in .t3-source back to apps/web: our pages, and t3.patch with the changes to T3 Code's own files.
set -eu
cd "$(dirname "$0")/.."
web=$PWD/apps/web
cd .t3-source
git reset -q # what is staged counts too
# What T3 Code has and we changed goes in the patch. The list of pages is written by the build.
patch() { git diff "$@" -- apps/web/src apps/web/index.html packages/client-runtime/src packages/shared/src ':!apps/web/src/routeTree.gen.ts'; }
new=$(git ls-files --others --exclude-standard apps/web/src/routes)
# shellcheck disable=SC2046,SC2086 # one name for each word
npx vp fmt apps/web/src/company $new $(patch --name-only --diff-filter=d)
# Copied before anything is taken away, so that a failure leaves what there was.
next=$(mktemp -d); trap 'rm -rf "$next"' EXIT
mkdir "$next/routes"; cp -R apps/web/src/company "$next/company"
for route in $new; do cp "$route" "$next/routes/"; done
patch > "$next/t3.patch"
rm -rf "$web/src"; mkdir "$web/src"; mv "$next/company" "$next/routes" "$web/src/"; mv "$next/t3.patch" "$web/t3.patch"
patch --stat | tail -1
