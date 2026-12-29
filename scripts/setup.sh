#!/bin/sh
# Writes .env with fresh local secrets. With OPENROUTER_API_KEY=... before it, the company starts with models of OpenRouter.
# Without it, choose who answers in Admin > Models.
set -eu
cd "$(dirname "$0")/.."
[ -e .env ] && { echo ".env already exists"; exit 0; }
umask 077
r() { openssl rand -hex 24; }
password=$(r)
cat > .env <<EOF
PRODUCT_NAME=Maloka
OPENROUTER_API_KEY=${OPENROUTER_API_KEY:-}
MODELS=deepseek/deepseek-v4.1-flash
ENVIRONMENT_IMAGES=$(scripts/version.sh image)
APP_SECRET=$(r)
POSTGRES_PASSWORD=$(r)
OIDC_CLIENT_SECRET=$(r)
TEST_PASSWORD=$password
TEST_PASSWORD_HASH='$(htpasswd -bnBC 10 "" "$password" | tr -d ':\n' | sed 's/^\$2y/$2a/')'
EOF
echo "wrote .env"
