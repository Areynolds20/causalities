#!/usr/bin/env bash
# Starts the Causalities server inside a GitHub Codespace (also safe to run by hand: `bash .devcontainer/start.sh`).
cd "$(dirname "$0")/.."
[ -f dist/server.js ] || { npm ci && npm run build; }
mkdir -p data
# Let friends reach the game: make port 3000 public (you can also do this in the Ports tab).
( sleep 8; gh codespace ports visibility 3000:public -c "$CODESPACE_NAME" ) > /dev/null 2>&1 &
exec node --disable-warning=ExperimentalWarning dist/server.js --db data/causalities.sqlite --port 3000
