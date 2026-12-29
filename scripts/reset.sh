#!/bin/sh
# Removes a local setup with all its data: containers, networks and volumes labelled with its PREFIX, and nothing else.
: "${PREFIX:?say which one, like PREFIX=next}"
export PREFIX
cd "$(dirname "$0")/.." || exit
for kind in environment app; do docker ps -aq --filter label="$PREFIX"=$kind; done | xargs -r docker rm -f >/dev/null
docker compose --progress quiet -f compose.yaml -f tests/compose.yaml down -v # the shared volume may still be in use
docker rm -fv "$PREFIX-far" "$PREFIX-far-2" "$PREFIX-laptop" > /dev/null 2>&1 # the other servers of tests/26-servers.ts, and the computer of 29-computers.ts
for kind in backup move; do docker ps -aq --filter label="$PREFIX"=$kind; done | xargs -r docker rm -f >/dev/null # a copy that was being made
for kind in environment app; do docker network ls -q --filter label="$PREFIX"=$kind; done | xargs -r docker network rm >/dev/null
docker compose --progress quiet -f compose.yaml -f tests/compose.yaml down -v; ended=$?
for kind in home data cache move; do docker volume ls -q --filter label="$PREFIX"=$kind; done | xargs -r docker volume rm >/dev/null || ended=$?
exit $ended
