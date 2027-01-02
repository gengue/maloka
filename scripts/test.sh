#!/bin/sh
# Runs the suites one after another on a fresh second setup with what scripts/dev.sh built (about 20 minutes). Its data is deleted first.
# Usage: scripts/test.sh [suites, like 1-basic 6-web]. What they say is in .dev/results. Not here: 2-life and 3-real, see tests/README.md.
set -eu
cd "$(dirname "$0")/.."
. scripts/second.sh
out=${RESULTS:-.dev/results}; rm -rf "$out"; mkdir -p "$out"
fresh
# 17-hundred is the last because it leaves its people there.
[ $# -gt 0 ] || set -- 1-basic 4-files 5-company 6-web 7-teams 8-channels 9-more 10-work 11-bots 12-apps 13-teams 14-email 15-programs 16-programs-web 18-screen 19-roles 20-server 21-tools 22-memory 23-listening 24-gitlab 25-market 26-servers 27-feedback 28-automations 29-computers 30-library 31-mail 32-providers 33-team-files 34-edits 35-details 36-projects 37-projects-web 38-background 39-bot-connections 17-hundred
wrong=0
for suite; do
  start=$(date +%s); ended=0
  # At most a quarter of an hour. Perl, because a Mac has no "timeout".
  perl -e 'alarm 900; exec @ARGV' node --no-warnings "tests/$suite.ts" > "$out/$suite.txt" 2>&1 || ended=$?
  ok=$(grep -c '^ok' "$out/$suite.txt" || true); fail=$(grep -c '^FAIL' "$out/$suite.txt" || true)
  [ "$ended$fail" = 00 ] || wrong=1
  echo "$suite: $ok ok, $fail failed, ended with $ended, $(($(date +%s) - start)) s" | tee -a "$out/summary"
  grep '^FAIL' "$out/$suite.txt" || true
done
exit $wrong
