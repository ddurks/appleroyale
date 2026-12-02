#!/bin/bash
# Start a local server from one clean checkout and serve the page from the other.
# Usage: bash tools/smoke-release-pair.sh <server-repo>
# Install dependencies in both repos first. Set CHROME if needed.
set -euo pipefail

server=$(cd "${1:?"Usage: $0 <server-repo>"}" && pwd)
page=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
port=${PORT:-7799}

for repo in "$page" "$server"; do
  if [[ -n "$(git -C "$repo" status --porcelain --untracked-files=normal)" ]]; then
    echo "Commit or stash changes before testing the release pair: $repo" >&2
    exit 1
  fi
done
bash "$page/tools/check-release-pair.sh" "$server"

if curl --silent --max-time 1 "http://127.0.0.1:$port/stats" > /dev/null; then
  echo "Port $port is already serving HTTP. Choose another with PORT." >&2
  exit 1
fi

config=$(mktemp -d)
pid=
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf -- "$config"
}
trap cleanup EXIT

node - "$server/games/appleroyale.config.json" "$config/appleroyale.config.json" "$port" <<'NODE'
const fs = require("node:fs");
const [, , input, output, portText] = process.argv;
const port = Number(portText);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PORT must be between 1024 and 65535");
const config = JSON.parse(fs.readFileSync(input, "utf8"));
config.worldServer.port = port;
fs.writeFileSync(output, JSON.stringify(config));
NODE

(
  cd "$server/worldserver"
  export GAME_CONFIGS_DIR="$config" GAME_KEY=appleroyale WORLD_ID=test-world
  exec ../node_modules/.bin/ts-node src/index.ts
) > "$config/server.log" 2>&1 &
pid=$!

ready=false
for ((i = 0; i < 30; i++)); do
  if curl --fail --silent --max-time 1 "http://127.0.0.1:$port/stats" > /dev/null; then
    ready=true
    break
  fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 1
done
if ! "$ready"; then
  cat "$config/server.log" >&2
  echo "The smoke server did not become ready on port $port." >&2
  exit 1
fi

export SERVER="ws://127.0.0.1:$port" SMOKE=${SMOKE:-1}
node "$page/tools/online-check.js" public
node "$page/tools/online-check.js" stump
