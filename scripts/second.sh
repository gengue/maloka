# The setup for development and tests, next to the one in use. Read by dev.sh and test.sh.
# Give it other names and ports to have one more.
export PREFIX=${PREFIX:-next} PORT=${PORT:-48190} DEX_PORT=${DEX_PORT:-48192} SUBNET=${SUBNET:-214}
export OUTSIDE_PORT=${OUTSIDE_PORT:-48194} MAIL_PORT=${MAIL_PORT:-48196} MAIL_API_PORT=${MAIL_API_PORT:-48197} GITLAB_PORT=${GITLAB_PORT:-48198}
compose() { docker compose -f compose.yaml -f tests/compose.yaml -f tests/compose.dev.yaml "$@"; }
