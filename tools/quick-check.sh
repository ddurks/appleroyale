#!/bin/bash
# The checks a change needs, and no more, run side by side: picked from the
# files changed since origin/main (committed or not), each its own process
# (its own Chrome and page server), one line each at the end, a failing
# one's log kept.
#
#   tools/quick-check.sh               what the changed files need
#   tools/quick-check.sh --release     …and before a deploy: the rules'
#                                      determinism, the page and server pair,
#                                      and the server's tests of the games
#                                      whose rules changed
#   FILES="a.js b.js"  check for these instead of the changed files
#   SERVER_REPO=path  the drawvidverse checkout (default ../drawvidverse)
#   MAX=n             at most this many at once (default 4: each is a Chrome)
#
# Online checks are the quick kind (SMOKE=1: both clients into a match) on
# the local server at 7781, skipped if it isn't up (README "Online"): for a
# game whose own files changed, or Branch Climber's and Big Apple's for the
# online code; two at the most (the server lets one address make only so
# many rooms a minute).

cd "$(dirname "$0")/.." || exit 1
SERVER_REPO=${SERVER_REPO:-../drawvidverse}
RELEASE=$([ "$1" = "--release" ] && echo 1)
LOGS=$(mktemp -d)

MAX=${MAX:-4}
CHANGED=${FILES:+$(echo $FILES | tr ' ' '\n')}
CHANGED=${CHANGED:-$( (git diff --name-only origin/main; git diff --name-only; git ls-files --others --exclude-standard) | sort -u)}
has() { echo "$CHANGED" | grep -qE "$1"; }

# A mode's file → its game's id.
id() { [ "$1" = sumo ] && echo stump || echo "$1"; }
MODES=$(echo "$CHANGED" | sed -nE 's#^modes/([a-z]+)(-view|-online)?\.js$#\1#p' | grep -vE '^(digest|clouds)$' | sort -u)
NET=$MODES
has '^(core\.js|royale-online\.js)$' && NET="$NET royale"
has '^(net\.js|online3d\.js|wire\.js|modes/clouds\.js)$' && NET="$NET royale bigapple"
NET=$(echo $NET | tr ' ' '\n' | sort -u | head -2)
RULES=$(echo "$CHANGED" | sed -nE 's#^modes/([a-z]+)\.js$#\1#p' | grep -v '^digest$' | sort -u)
has '^(core\.js|royale[a-z-]*\.js)$' && MODES="$MODES royale"
has '^arena3d\.js$' && MODES="$MODES timber royale bigapple sumo balance"
has '^core\.js$' && RULES="$RULES royale clouds"
MODES=$(echo $MODES | tr ' ' '\n' | sort -u)

JOBS=()
run() { # name, command…
  local name=$1
  shift
  JOBS+=("$name")
  while [ "$(jobs -rp | wc -l)" -ge "$MAX" ]; do sleep 0.3; done
  ("$@" >"$LOGS/$name.log" 2>&1; echo $? >"$LOGS/$name.rc") &
}

ONLINE=$(nc -z localhost 7781 2>/dev/null && echo 1)
for m in $MODES; do
  g=$(id "$m")
  case $m in timber | royale | bigapple) run "one-finger-$g" node tools/one-finger-check.js "$g" ;; esac
  case $m in sumo) run "gesture-$g" node tools/gesture-check.js "$g" ;; esac
  [ "$m" = balance ] && run balance-touch node tools/balance-touch-check.js
  [ "$m" = copterclash ] && run copterclash node tools/copterclash-check.js
  [ "$m" = juggle ] && run juggle node tools/juggle-check.js
done
[ -n "$RULES" ] && run engines node tools/engines-check.js # (rules alike in Chrome and Safari)
for m in $NET; do [ "$ONLINE" ] && run "online-$(id "$m")" env SMOKE=1 node tools/online-check.js "$(id "$m")"; done
has '^(index\.(css|html)|royale-menu\.js|room-panels\.js)$' && run mobile node tools/mobile-check.js
[ -z "$ONLINE" ] && [ -n "$NET" ] && echo "(no server at 7781: online checks skipped)"

if [ "$RELEASE" ]; then
  has '^core\.js$' && run core node bots/tools/core_check.js
  run pair bash tools/check-release-pair.sh "$SERVER_REPO" HEAD HEAD
  TESTS=$(for r in $RULES; do g=$(id "$r"); [ "$g" = royale ] && g=game; ls "$SERVER_REPO/worldserver/src/__tests__/appleroyale.$g.test.ts" 2>/dev/null; done | xargs -n1 basename 2>/dev/null | sed 's/\.test\.ts$//')
  [ -n "$TESTS" ] && run server-tests bash -c "cd '$SERVER_REPO/worldserver' && npx jest '$(echo $TESTS | tr ' ' '\n' | paste -sd '|' -)'"
fi

[ ${#JOBS[@]} -eq 0 ] && echo "nothing to check" && exit 0
wait
FAILED=0
for j in "${JOBS[@]}"; do
  if [ "$(cat "$LOGS/$j.rc")" = 0 ]; then
    echo "ok    $j"
  else
    FAILED=1
    echo "FAIL  $j  ($LOGS/$j.log)"
    grep -E "FAIL|✕|Error" "$LOGS/$j.log" | head -5 | sed 's/^/      /'
  fi
done
exit $FAILED
