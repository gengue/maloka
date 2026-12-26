#!/bin/sh
# Makes a test Maloka.app from the T3 Code app that is installed here: its Electron and its server, untouched, with our
# window instead of its own. Not for giving away: a real one is packed from Electron and T3 Code's own server release.
# Needs OpenCode and rsvg-convert too. Usage: build.sh [the company's address] [dmg]. The app is left in .run, the installer in dist.
set -eu
cd "$(dirname "$0")"
from="/Applications/T3 Code (Nightly).app"; to=.run/Maloka.app; in=$to/Contents/Resources
rm -rf "$to"; mkdir -p .run; cp -Rc "$from" "$to"
mv "$in/app.asar" "$in/t3.asar"; mv "$in/app.asar.unpacked" "$in/t3.asar.unpacked"; rm "$in/app-update.yml"; rm -rf "$in/apple-speech"
mkdir "$in/bin" "$in/app"; cp main.cjs preload.cjs package.json "$in/app/"; cp -c "$(readlink -f "$HOME/.opencode/bin/opencode")" "$in/bin/opencode"
echo "{ \"url\": \"${1:-http://localhost:48180}\" }" > "$in/maloka.json"
# The icon, with the room around it that macOS expects.
set=.run/icon.iconset; rm -rf $set; mkdir $set
python3 - ../../brand/logo/app-icon.svg > .run/icon.svg <<'P'
import re, sys
inner = re.search(r">(.*)</svg>", open(sys.argv[1]).read(), re.S)[1]
print(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><g transform="translate(100 100) scale(8.24)">{inner}</g></svg>')
P
for size in 16 32 128 256 512; do
  rsvg-convert -w $size -h $size -o $set/icon_${size}x$size.png .run/icon.svg
  rsvg-convert -w $((size * 2)) -h $((size * 2)) -o $set/icon_${size}x$size@2x.png .run/icon.svg
done
iconutil -c icns -o "$in/icon.icns" $set; rm -r $set .run/icon.svg
plist="$to/Contents/Info.plist"
plutil -convert xml1 "$plist"
# Only what a person reads in macOS's own questions; the names of files change below.
sed -i '' '/UsageDescription/{n;s/T3 Code/Maloka/g;}' "$plist"
for key in CFBundleVersion CFBundleShortVersionString; do plutil -replace $key -string 0.0.1 "$plist"; done
plutil -replace CFBundleIdentifier -string dev.maloka.app "$plist"
plutil -replace CFBundleName -string Maloka "$to/Contents/Info.plist"
plutil -replace CFBundleDisplayName -string Maloka "$to/Contents/Info.plist"
plutil -remove CFBundleURLTypes "$to/Contents/Info.plist" 2>/dev/null || true
old="T3 Code (Nightly)"
mv "$to/Contents/MacOS/$old" "$to/Contents/MacOS/Maloka"; plutil -replace CFBundleExecutable -string Maloka "$to/Contents/Info.plist"
for kind in "" " (GPU)" " (Plugin)" " (Renderer)"; do
  helper="$to/Contents/Frameworks/Maloka Helper$kind.app"
  mv "$to/Contents/Frameworks/$old Helper$kind.app" "$helper"
  mv "$helper/Contents/MacOS/$old Helper$kind" "$helper/Contents/MacOS/Maloka Helper$kind"
  plutil -replace CFBundleExecutable -string "Maloka Helper$kind" "$helper/Contents/Info.plist"
  plutil -replace CFBundleName -string "Maloka Helper$kind" "$helper/Contents/Info.plist"
done
codesign --force --deep --sign - "$to" 2>&1 | tail -1
codesign --verify --deep "$to"
if [ "${2:-}" = dmg ]; then
  folder=.run/dmg; rm -rf $folder; mkdir -p $folder dist; cp -Rc "$to" $folder/; ln -s /Applications $folder/Applications
  hdiutil create -quiet -ov -volname Maloka -srcfolder $folder -format ULFO dist/Maloka.dmg; rm -rf $folder
  ls -lh dist/Maloka.dmg
fi
