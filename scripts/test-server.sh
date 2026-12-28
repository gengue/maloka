#!/bin/sh
# Runs the server's own tests, with a database and simulated services that are gone afterwards. Needs Docker and Go.
# Usage: scripts/test-server.sh [what go test takes, like -run TestChecks]
set -eu
cd "$(dirname "$0")/.."
sims=$(mktemp -d) sim='' db=''
trap 'kill $sim 2> /dev/null || true; wait $sim 2> /dev/null || true; [ -z "$db" ] || docker stop -t 1 "$db" > /dev/null; rm -r "$sims"' EXIT
trap 'exit 1' HUP INT TERM
(cd tests/simulator && go build -o "$sims/simulator" .)
db=$(docker run -d --rm -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1::5432 postgres:18-alpine)
PORT=49200 BASE=http://127.0.0.1:49200 "$sims/simulator" > "$sims/log" 2>&1 &
sim=$!
for _ in $(seq 60); do docker exec "$db" pg_isready -q -h 127.0.0.1 && break; sleep 1; done
docker exec "$db" pg_isready -h 127.0.0.1
cd "${SERVER_DIR:-apps/server}"
INTEG_DB="postgres://postgres@$(docker port "$db" 5432 | head -1)/postgres" INTEG_SIM=http://127.0.0.1:49200 go test -count=1 "$@" ./...
