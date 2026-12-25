#!/bin/sh
# Hands the gateway a fresh token for this person's server, then runs the stock server.
set -eu
umask 077
mkdir -p "$HOME/work"
t3 auth session issue --token-only --ttl 30d --label gateway > /handoff/token.tmp
mv /handoff/token.tmp /handoff/token
exec t3 serve --no-browser --host 0.0.0.0 --port 3773 "$HOME/work"
