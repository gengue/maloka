# shellcheck shell=sh
# The setup for development and tests, next to the one in use. Read by dev.sh and test.sh.
# Give it other names and ports to have one more.
export PREFIX=${PREFIX:-next} PORT=${PORT:-48190} DEX_PORT=${DEX_PORT:-48192} SUBNET=${SUBNET:-214}
export OUTSIDE_PORT=${OUTSIDE_PORT:-48194} MAIL_PORT=${MAIL_PORT:-48196} MAIL_API_PORT=${MAIL_API_PORT:-48197} GITLAB_PORT=${GITLAB_PORT:-48198}
compose() { docker compose -f compose.yaml -f tests/compose.yaml -f tests/compose.dev.yaml "$@"; }
# What the server runs in. The server itself comes from .dev, see tests/compose.dev.yaml.
runtime() {
  printf 'FROM alpine:3.23\nRUN apk add --no-cache ca-certificates mailcap restic postgresql18-client\nENTRYPOINT ["/platform"]\n' | docker build -q -t "$PREFIX-platform" - > /dev/null
}
