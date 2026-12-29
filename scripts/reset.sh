#!/bin/sh
# Removes a local setup with all its data: containers, networks and volumes labelled with its PREFIX, and nothing else.
: "${PREFIX:?say which one, like PREFIX=next}"
export PREFIX
cd "$(dirname "$0")/.." || exit
for kind in environment app; do docker ps -aq --filter label="$PREFIX"=$kind; done | xargs -r docker rm -f >/dev/null
docker compose -f compose.yaml -f tests/compose.yaml down -v 2>&1 | grep -i error | grep -v 'volume is in use'
docker rm -fv "$PREFIX-far" "$PREFIX-far-2" > /dev/null 2>&1 # the other servers of tests/26-servers.ts
for kind in backup move; do docker ps -aq --filter label="$PREFIX"=$kind; done | xargs -r docker rm -f >/dev/null # a copy that was being made
for kind in environment app; do docker network ls -q --filter label="$PREFIX"=$kind; done | xargs -r docker network rm >/dev/null
docker compose -f compose.yaml -f tests/compose.yaml down -v 2>&1 | grep -i error
for kind in home data cache move; do docker volume ls -q --filter label="$PREFIX"=$kind; done | xargs -r docker volume rm >/dev/null
