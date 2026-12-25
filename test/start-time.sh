#!/bin/sh
# Start time of throwaway containers: first ever start, then a restart with the same files.
# "server" = T3 Code answers; "agent" = OpenCode is ready to take a message.
# usage: start-time.sh <version> <runs>
set -eu
cd "$(dirname "$0")/.."; . ./.env
v=$1; runs=$2; tag=$(echo "$v" | tr -c 'a-z0-9\n' -)
now() { perl -MTime::HiRes=time -e 'printf "%d", time*1000'; }
ready() { # name, start time
  until docker exec "$1" curl -sf -m 1 -o /dev/null http://127.0.0.1:3773/.well-known/t3/environment 2>/dev/null; do sleep 0.05; done
  s=$(( $(now) - $2 ))
  until docker exec "$1" sh -c 'find ~/.t3/caches/opencode.json -newer /handoff/token 2>/dev/null | xargs -r grep -q "\"status\": \"ready\""' 2>/dev/null; do sleep 0.05; [ $(( $(now) - $2 )) -lt 45000 ] || { echo "$3 server ${s} agent TIMEOUT"; return; }; done
  echo "$v $3 server_ms $s agent_ms $(( $(now) - $2 ))"
}
i=1; while [ $i -le "$runs" ]; do
  n=t3poc-bench-$tag-$i
  t=$(now)
  docker run -d --init --name $n --label t3poc-bench --network t3poc_ana --cap-drop ALL --memory 2g \
    -e OPENROUTER_API_KEY="$LLM_TOKEN_ANA" -v $n:/home/node -v $n-h:/handoff \
    -v "$PWD/person/start.sh:/start.sh:ro" -v "$PWD/company/opencode:/etc/opencode:ro" -v "$PWD/company/t3:/etc/t3code:ro" \
    "t3poc-person:$v" /start.sh >/dev/null
  ready $n "$t" first
  docker stop -t 5 $n >/dev/null; t=$(now); docker start $n >/dev/null
  ready $n "$t" restart
  docker rm -f $n >/dev/null; docker volume rm $n $n-h >/dev/null
  i=$((i+1))
done
