#!/bin/bash
# Check the shared files at two committed revisions, without checking them out.
# Usage: bash tools/check-release-pair.sh <server-repo> [page-ref] [server-ref]
set -euo pipefail

server=${1:?"Usage: $0 <server-repo> [page-ref] [server-ref]"}
page=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
page_rev=$(git -C "$page" rev-parse --verify "${2:-HEAD}^{commit}")
server_rev=$(git -C "$server" rev-parse --verify "${3:-HEAD}^{commit}")
vendor=worldserver/src/games/appleroyale/vendor
failed=0

compare() {
  local left right
  if ! left=$(git -C "$page" rev-parse --verify "$page_rev:$1" 2>/dev/null) ||
     ! right=$(git -C "$server" rev-parse --verify "$server_rev:$2" 2>/dev/null) ||
     [[ "$left" != "$right" ]]; then
    printf 'Mismatch: %s (page) / %s (server)\n' "$1" "$2" >&2
    failed=1
  fi
}

printf 'Page   %s\nServer %s\n' "$page_rev" "$server_rev"
compare core.js "$vendor/core.js"
compare bots/policies/blue_g4.js "$vendor/bot.js"
compare wire.js worldserver/src/wire/wire.js
compare modes/digest.js "$vendor/digest.js"

# Use the same set as the server sync script: the rules required by its sims.
imports=$(git -C "$server" grep -h -o "require('../vendor/[a-z0-9_]*\.js')" "$server_rev" -- 'worldserver/src/games/appleroyale/sims/*.ts')
files=$(sed -E "s@.*vendor/([a-z0-9_]+\.js).*@\1@" <<< "$imports" | sort -u)
while IFS= read -r file; do
  compare "modes/$file" "$vendor/$file"
done <<< "$files"

if ((failed)); then exit 1; fi
echo 'Shared rules, bot policy, and wire codec match.'
