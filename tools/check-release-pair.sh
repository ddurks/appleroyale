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
compare drawvid-net.js worldserver/src/wire/net.js

# vendor/modes/ is the page's modes/ (the server's sync script): every file
# there, and every one the sims require or the rules share (digest.js,
# rules-util.js), must be the page's.
imports=$(git -C "$server" grep -h -o "require('../vendor/modes/[a-z0-9_-]*\.js')" "$server_rev" -- 'worldserver/src/games/appleroyale/sims/*.ts' | sed -E "s@.*vendor/modes/([a-z0-9_-]+\.js).*@\1@")
vendored=$(git -C "$server" ls-tree --name-only "$server_rev" "$vendor/modes/" | sed "s@.*/@@")
files=$(printf '%s\n' digest.js rules-util.js $imports $vendored | grep . | sort -u)
while IFS= read -r file; do
  compare "modes/$file" "$vendor/modes/$file"
done <<< "$files"

if ((failed)); then exit 1; fi
echo 'Shared rules, bot policy, wire codec and connection match.'
