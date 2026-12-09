#!/usr/bin/env bash
# Start the server detached from the devcontainer lifecycle command, then verify it is healthy.
set -euo pipefail
cd "$(dirname "$0")/.."

if curl --silent --fail http://127.0.0.1:3000/api/health >/dev/null; then
  exit 0
fi

nohup bash .devcontainer/start.sh >/tmp/causalities.log 2>&1 </dev/null &

for _ in $(seq 1 30); do
  if curl --silent --fail http://127.0.0.1:3000/api/health >/dev/null; then
    exit 0
  fi
  sleep 1
done

cat /tmp/causalities.log >&2
printf 'Causalities did not become healthy on port 3000. See /tmp/causalities.log.\n' >&2
exit 1
