#!/bin/sh
# Memory of one person's container, from the kernel's own accounting (cgroup v2).
# usage: measure.sh <container>  -> total / anon (cannot be reclaimed) / page cache, in MiB
docker exec "$1" sh -c '
  a=$(awk "/^anon /{print \$2}" /sys/fs/cgroup/memory.stat); f=$(awk "/^file /{print \$2}" /sys/fs/cgroup/memory.stat)
  t=$(cat /sys/fs/cgroup/memory.current); p=$(cat /sys/fs/cgroup/memory.peak)
  echo "total $((t/1048576)) anon $((a/1048576)) cache $((f/1048576)) peak $((p/1048576))"'
