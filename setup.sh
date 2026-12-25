#!/bin/sh
# Writes .env with fresh local secrets. Usage: OPENROUTER_API_KEY=... ./setup.sh
set -eu
cd "$(dirname "$0")"
[ -e .env ] && { echo ".env already exists"; exit 0; }
: "${OPENROUTER_API_KEY:?set OPENROUTER_API_KEY}"
umask 077
r() { openssl rand -hex 24; }
pw=$(r)
hash=$(htpasswd -bnBC 10 "" "$pw" | tr -d ':\n' | sed 's/^\$2y/$2a/')
cat > .env <<EOF
OPENROUTER_API_KEY=$OPENROUTER_API_KEY
OIDC_CLIENT_SECRET=$(r)
TEST_PASSWORD=$pw
TEST_PASSWORD_HASH='$hash'
LLM_TOKEN_ANA=$(r)
LLM_TOKEN_BRUNO=$(r)
EOF
echo "wrote .env"
