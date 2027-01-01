#!/bin/sh
# Puts a page or an app behind a link: publish FOLDER_OR_HTML_FILE ["Title"] [email...]
# Of an app: publish --logs FOLDER shows what it wrote, publish --code FOLDER brings its files back.
set -eu
at=${PAGES_URL:-http://platform:8090/pages}
work=${WORK_FOLDER:-/home/node/work}
# A folder goes by its own name, also when it is given as a dot. Inside of a project, by that of the project too: two can have a "report".
named() {
  full=$(cd "$1" 2> /dev/null && pwd || echo "$(cd "$(dirname "$1")" && pwd)/$(basename "$1")")
  name=$(basename "$full" .html | tr -cs 'A-Za-z0-9\n' -)
  top=${full#"$work"/}; top=$work/${top%%/*}
  if [ "$full" != "$top" ] && [ -f "$top/.project" ]; then name=$name-$(cut -c9-16 "$top/.project"); fi
  echo "$name"
}
ask() { curl -sS --noproxy '*' -H "Authorization: Bearer $OPENROUTER_API_KEY" "$@"; }
case ${1:-} in
  --logs) ask "$at/$(named "$2")?logs"; exit;;
  --code)
    [ ! -e "$2" ] || { echo "$2 is already here" >&2; exit 2; }
    got=$(mktemp); ask --fail-with-body -o "$got" "$at/$(named "$2")?code" || { cat "$got"; exit 1; }
    mkdir -p "$2"; tar -xzf "$got" -C "$2"; rm "$got"; exit;;
esac
[ -e "${1:-}" ] || { echo 'Usage: publish FOLDER_OR_HTML_FILE ["Title"] [email...]' >&2; exit 2; }
case $1 in index.html|*/index.html) in=$(dirname "$1"); shift; set -- "$(cd "$in" && pwd)" "$@";; esac
from=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
name=$(named "$1")
title=${2:-}
shift; [ $# -gt 0 ] && shift
for email; do set -- "$@" --url-query "with=$email"; shift; done
# A script the browser cannot read leaves a page that looks fine and does nothing.
node - "$from" <<'JS'
const fs = require("node:fs"), path = require("node:path"), { spawnSync } = require("node:child_process");
const from = process.argv[2], wrong = [];
const files = fs.statSync(from).isDirectory() ? fs.globSync("**/*.html", { cwd: from, exclude: (f) => /(^|\/)(node_modules|\.[^/]+)$/.test(f) }).map((f) => path.join(from, f)) : [from];
for (const file of files) for (const [, attrs, code] of fs.readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->/g, "").matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1] ?? "";
  if (/\bsrc\s*=/i.test(attrs) || !/^(module|(text|application)\/javascript)?$/i.test(type)) continue;
  const { status, stderr } = spawnSync(process.execPath, ["--check", `--input-type=${/module/i.test(type) ? "module" : "commonjs"}`, "-"], { input: code, encoding: "utf8" });
  if (status) wrong.push(`${path.relative(from, file) || path.basename(file)}: ${stderr.split("\n").slice(1, 5).join("\n").trim()}`);
}
if (wrong.length) { console.log(JSON.stringify({ error: `Not published, a script in the page has an error: ${wrong.join("; ")}` })); process.exit(1); }
JS
if [ -f "$from/app.json" ]; then tar -C "$from" -czf - .; elif [ -d "$from" ]; then tar -C "$from" -cf - .; else cat "$from"; fi |
  ask -T - "$@" --url-query "title=$title" "$at/$name"
