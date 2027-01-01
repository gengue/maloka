# shellcheck shell=sh
# The setup for development and tests, next to the one in use. Read by the other scripts.
# Give it other names and ports to have one more, and test.sh another folder in RESULTS.
export PREFIX=${PREFIX:-next} PORT=${PORT:-48190} DEX_PORT=${DEX_PORT:-48192} SUBNET=${SUBNET:-214}
export OUTSIDE_PORT=${OUTSIDE_PORT:-48194} MAIL_PORT=${MAIL_PORT:-48196} MAIL_API_PORT=${MAIL_API_PORT:-48197} GITLAB_PORT=${GITLAB_PORT:-48198}
compose() { docker compose -f compose.yaml -f tests/compose.yaml -f tests/compose.dev.yaml "$@"; }
# What the server runs in. The server itself comes from .dev, see tests/compose.dev.yaml.
runtime() {
  docker build -q --target runtime -t "$PREFIX-platform" . > /dev/null
}
# Starts it again without any data.
fresh() {
  [ -d tests/node_modules ] || (cd tests && npm install --silent)
  scripts/reset.sh
  runtime
  compose up -d --no-build 2> /dev/null
  for _ in $(seq 60); do curl -sf "localhost:$PORT/healthz" > /dev/null && break; sleep 1; done
  curl -sf "localhost:$PORT/healthz" > /dev/null || { docker logs --tail 20 "$PREFIX-platform-1"; echo "It did not start"; exit 1; }
}
