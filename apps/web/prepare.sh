#!/bin/sh
# Puts our patch, pages, icons and the screen's viewer in T3 Code's source. Usage: prepare.sh <T3 Code's source at the pinned tag>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
cd "$1"
git apply "$here/t3.patch"
cp -R "$here/src/." apps/web/src/
cp "$here"/public/* apps/web/public/
# fetch <package of npm> <its hash> <folder>: as its authors publish it, or not at all.
fetch() {
  mkdir -p "$3"
  (cd "$3" && npm pack "$1" --silent > /dev/null && tar xzf ./*.tgz &&
    node -e 'const [file, known, name] = process.argv.slice(1);
      const hash = require("crypto").createHash("sha512").update(require("fs").readFileSync(file)).digest("base64");
      if (hash !== known) throw new Error(`this is not the ${name} we know`);' ./*.tgz "$2" "$1")
}
parts=$(mktemp -d)
# The viewer of the assistant's screen. The page loads it only when someone opens the screen.
fetch @novnc/novnc@1.7.0 ucEJOx4T2avIRCleodk7YobZj5O2Ga2AeLfQ69A/yjG9HHba2+PDgwSkN3FttrmG+70ZGx21sElNFouK13RzyA== "$parts/novnc"
mkdir -p apps/web/public/novnc
cp -R "$parts/novnc/package/core" "$parts/novnc/package/vendor" "$parts/novnc/package/LICENSE.txt" apps/web/public/novnc/
# The logos of other services, each in a file that is loaded when something shows it.
fetch @iconify-json/logos@1.2.21 iGTg0qaVfEvrmz7Cml9zDlv8S5wSOjn9Jg4MoTml9o/GKpMDbeF/tgtbPfR7/0UhzMnBfmmiKeyG6hlR3KpaaA== "$parts/logos"
fetch simple-icons@16.42.0 GhPr3w9sJV0Wi8zf/AKqy3or4MD1JB5V1q3EppENndNs642JYj04eqGXTFDziFTGmcJUVNQ/ylszEjbjceFn5w== "$parts/marks"
node --no-warnings "$here/logos.ts" "$parts/logos/package" "$parts/marks/package" apps/web/public/assets/logos
rm -r "$parts"
rm -rf apps/web/public/.well-known   # names T3 Code's own phone app
