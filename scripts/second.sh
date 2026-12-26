# The setup for development and tests, next to the one in use. Read by dev.sh and test.sh.
export PREFIX=next PORT=48190 DEX_PORT=48192 SUBNET=214 OUTSIDE_PORT=48194 MAIL_PORT=48196 MAIL_API_PORT=48197
compose() { docker compose -f compose.yaml -f tests/compose.yaml -f tests/compose.dev.yaml "$@"; }
