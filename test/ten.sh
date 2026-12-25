#!/bin/sh
# Ten extra idle people at once: what the whole machine loses, and start time under load.
set -eu
cd "$(dirname "$0")/.."; . ./.env
avail() { docker run --rm --network none t3poc-person:0.1.17 awk '/^MemAvailable/{print int($2/1024)}' /proc/meminfo; }
clean() { docker ps -aq --filter label=t3poc-bench | xargs docker rm -f >/dev/null 2>&1 || true
  for i in 0 1 2 3 4 5 6 7 8 9; do docker volume rm t3poc-ten-$i t3poc-ten-$i-h >/dev/null 2>&1 || true; done; }
trap clean EXIT
before=$(avail); start=$(date +%s)
[ "$before" -gt 4000 ] || { echo "not enough free memory: $before MiB"; exit 1; }
for i in 0 1 2 3 4 5 6 7 8 9; do
  docker run -d --init --name t3poc-ten-$i --label t3poc-bench --network t3poc_ana --cap-drop ALL --memory 1g \
    -e OPENROUTER_API_KEY="$LLM_TOKEN_ANA" -v t3poc-ten-$i:/home/node -v t3poc-ten-$i-h:/handoff \
    -v "$PWD/person/start.sh:/start.sh:ro" -v "$PWD/company/opencode:/etc/opencode:ro" -v "$PWD/company/t3:/etc/t3code:ro" \
    t3poc-person:0.1.17 /start.sh >/dev/null &
done; wait
for i in 0 1 2 3 4 5 6 7 8 9; do until docker exec t3poc-ten-$i curl -sf -m 1 -o /dev/null http://127.0.0.1:3773/.well-known/t3/environment 2>/dev/null; do sleep 0.2; done; done
echo "ten new people ready in $(( $(date +%s) - start )) s"
sleep 35
after=$(avail)
echo "machine memory: $before -> $after MiB available, $(( (before - after) / 10 )) MiB per idle person"
docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' $(docker ps -q --filter label=t3poc-bench) | sort
