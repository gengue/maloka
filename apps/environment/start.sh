#!/bin/sh
# Keeps a copy of T3 Code's data per version, hands the control plane a fresh token, then runs the stock server.
set -eu
umask 077
cd /home/node
: "${T3_VERSION:?}"
mkdir -p work .t3-copies
touch work/.memory.md
last=$(cat .t3-version 2>/dev/null || true)
next=.t3-copies/.next # a copy has its real name only when it is complete
rm -rf "$next"
if [ -n "$last" ] && [ "$last" != "$T3_VERSION" ]; then
  # T3 Code cannot open data written by a later version, so going back needs the copy made before the update.
  # The data in use is set aside under its own version; ".old" keeps the previous copy of it, if any.
  copy=".t3-copies/$last"
  keep() {
    if [ -d "$copy" ]; then mv "$copy" "$copy.old.$(date +%s)"; fi
    mv "$1" "$copy"
  }
  oldest=$(printf '%s\n%s\n' "$last" "$T3_VERSION" | sort -V | head -1)
  if [ "$oldest" = "$T3_VERSION" ] && [ -d ".t3-copies/$T3_VERSION" ]; then
    cp -a ".t3-copies/$T3_VERSION" "$next"
    if [ -d .t3 ]; then keep .t3; fi # it is not there if this was cut short before the next line
    mv "$next" .t3
  elif [ -d .t3 ]; then
    cp -a .t3 "$next"
    keep "$next"
    # After an update only this copy is needed to go back. What was set aside from a later version stays until that
    # version is updated too: it has chats that are nowhere else.
    if [ "$oldest" = "$last" ]; then
      for one in .t3-copies/*; do
        version=${one#.t3-copies/} version=${version%.old.*}
        if [ "$one" != "$copy" ] && [ "$(printf '%s\n%s\n' "$last" "$version" | sort -V | tail -1)" = "$last" ]; then rm -rf "$one" || true; fi
      done
    fi
  fi
fi
echo "$T3_VERSION" > .t3-version
# The browser is in the image, so nobody has to download one.
tools=.t3/tools/chrome-headless-shell
for one in /opt/browser/*/*; do
  at="$tools/${one#/opt/browser/}"
  if [ ! -L "$at" ]; then
    mkdir -p "${at%/*}"
    rm -rf "$at"
    ln -s "$one" "$at"
  fi
done
find "$tools" -type l ! -exec test -e {} \; -delete # those of an earlier image
# T3 Code looks for GitLab sign-ins in glab's settings. The token here is a stand-in, never a key.
for site in ${GITLAB_SITES:-}; do
  host=${site%%/*}
  under=${site#"$host"}
  glab config set --host "$host" token "$GITLAB_TOKEN" && glab config set --host "$host" git_protocol https \
    && glab config set --host "$host" subfolder "${under#/}" || true
done
# For those who may only read in a team space. Written first, because the other one says that both are there.
t3 auth session issue --token-only --ttl 365d --label reader --scope orchestration:read --scope filesystem:read > /handoff/token.tmp
mv /handoff/token.tmp /handoff/reads
t3 auth session issue --token-only --ttl 365d --label platform > /handoff/token.tmp
mv /handoff/token.tmp /handoff/token
exec t3 serve --no-browser --host 0.0.0.0 --port 3773 /home/node/work
