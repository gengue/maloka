#!/bin/sh
# Puts our patch, pages, icons and the screen's viewer in T3 Code's source. Usage: prepare.sh <T3 Code's source at the pinned tag>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
cd "$1"
git apply "$here/t3.patch"
cp -R "$here/src/." apps/web/src/
cp "$here"/public/* apps/web/public/
# The viewer of the assistant's screen, as its authors publish it. The page loads it only when someone opens the screen.
novnc=$(mktemp -d)
(cd "$novnc" && npm pack @novnc/novnc@1.7.0 --silent > /dev/null && tar xzf ./*.tgz &&
  node -e 'const hash = require("crypto").createHash("sha512").update(require("fs").readFileSync(process.argv[1])).digest("base64");
    if (hash !== "ucEJOx4T2avIRCleodk7YobZj5O2Ga2AeLfQ69A/yjG9HHba2+PDgwSkN3FttrmG+70ZGx21sElNFouK13RzyA==") throw new Error("this is not the noVNC we know");' ./*.tgz)
mkdir -p apps/web/public/novnc
cp -R "$novnc/package/core" "$novnc/package/vendor" "$novnc/package/LICENSE.txt" apps/web/public/novnc/
rm -r "$novnc"
rm -rf apps/web/public/.well-known   # names T3 Code's own phone app
