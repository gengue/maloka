#!/bin/sh
# Keeps a copy of T3 Code's data per version, hands the control plane a fresh token, then runs the stock server.
set -eu
umask 077
cd /home/node
: "${T3_VERSION:?}"
mkdir -p work .t3-copies
touch work/.memory.md
last=$(cat .t3-version 2>/dev/null || true)
if [ -n "$last" ] && [ "$last" != "$T3_VERSION" ] && [ -d .t3 ]; then
  # T3 Code cannot open data written by a later version, so going back needs the copy made before the update.
  # The data in use is set aside under its own version; ".old" keeps the previous copy of it, if any.
  copy=".t3-copies/$last"
  if [ -d "$copy" ]; then mv "$copy" "$copy.old.$(date +%s)"; fi
  oldest=$(printf '%s\n%s\n' "$last" "$T3_VERSION" | sort -V | head -1)
  if [ "$oldest" = "$T3_VERSION" ] && [ -d ".t3-copies/$T3_VERSION" ]; then
    mv .t3 "$copy"
    cp -a ".t3-copies/$T3_VERSION" .t3
  else
    cp -a .t3 "$copy"
  fi
fi
echo "$T3_VERSION" > .t3-version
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
