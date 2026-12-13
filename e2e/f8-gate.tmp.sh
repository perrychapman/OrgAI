#!/bin/sh
# Throwaway gate runner for F8 (not committed): five scripts logged in, then logged out.
cd "$(dirname "$0")/.." || exit 1
out=/tmp/f8-gate
mkdir -p "$out"
for pass in in out; do
  if [ "$pass" = out ]; then
    CLAUDE_CONFIG_DIR=$(mktemp -d)
    export CLAUDE_CONFIG_DIR
  fi
  for s in layout connections permissions per-project self-help; do
    node "e2e/$s.mjs" > "$out/$pass-$s.log" 2>&1
    echo "$pass $s exit $?" >> "$out/summary.txt"
  done
done
echo DONE >> "$out/summary.txt"
