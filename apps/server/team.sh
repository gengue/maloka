#!/bin/sh
# Reads and saves files that a team shares: team open "Team" PATH | team save FILE "Team" [FOLDER]
set -eu
at=${TEAM_FILES_URL:-http://platform:8090/team-files}
usage() { echo 'Usage: team open "Team" PATH | team save FILE "Team" [FOLDER]' >&2; exit 2; }
ask() { curl -sS --fail-with-body --noproxy '*' -H "Authorization: Bearer $OPENROUTER_API_KEY" "$@"; }
# As part of an address, with its slashes.
coded() { node -p 'process.argv[1].split("/").filter(Boolean).map(encodeURIComponent).join("/")' -- "$1"; }
case ${1:-} in
  open)
    [ $# = 3 ] || usage
    copy=$(mktemp -d "${TMPDIR:-/tmp}/team-XXXXXX") file=${3##*/}
    ask -D "$copy/.head" -o "$copy/$file" --url-query "team=$2" "$at/$(coded "$3")" || { cat "$copy/$file"; echo; rm -r "$copy"; exit 1; }
    # Which version this is, where it goes back to, and whose it is: "save" needs all three.
    { sed -n 's/^[Xx]-[Vv]ersion: *\([0-9]*\).*/\1/p' "$copy/.head"; printf '%s\n%s\n' "$2" "$3"; } > "$copy/.from-$file"
    rm "$copy/.head"; echo "$copy/$file";;
  save)
    [ $# -ge 3 ] && [ -f "$2" ] || usage
    file=${2##*/} from=$(dirname -- "$2")/.from-${2##*/} version=
    to=${4:+$4/}$file
    if [ -f "$from" ] && [ "$(sed -n 2p "$from")" = "$3" ] && { [ $# = 3 ] || [ "$(sed -n 3p "$from")" = "${to#/}" ]; }; then
      version=$(sed -n 1p "$from") to=$(sed -n 3p "$from")
    fi
    said=$(ask -T "$2" --url-query "team=$3" --url-query "version=$version" "$at/$(coded "$to")") || {
      echo "$said"; echo "Not saved. If the name is in use, or someone changed the file, take a new copy with \"team open\" and make the change there."; exit 1; }
    if [ -n "$version" ]; then { echo "$said"; sed 1d "$from"; } > "$from.next"; mv "$from.next" "$from"; fi
    echo "Saved for $3: $to";;
  *) usage;;
esac
