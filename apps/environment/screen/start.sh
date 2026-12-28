#!/bin/sh
# The screen beside T3 Code. The screen itself only turns on when someone needs it.
(while :; do node /opt/screen/screen.ts || sleep 1; done) &
exec /start.sh
