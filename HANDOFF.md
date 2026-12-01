# Handoff: where the work stands

Kept current so another model can carry on if this session is cut off
(usage limits stop work without warning). Read this, then `CLAUDE.md`,
then `README.md` ("Online", "Putting a game online").

Last updated: 2026-12-01, after integrating the cloud lobby locally.

## Pending lobby and swipe revisions

The page working tree adds a stationary cloud floor, two heights of
drifting platforms, and hidden lobby touch markers. The outgoing lobby
fades while the match camera pans down and apples fall onto their slots.

Stump Sumo and Leaf Snatch use quick pointer swipes for attacks. Desktop
requires a mouse swipe. Drag, tilt, and keyboard movement are unchanged.
Swipe direction locks on release. The 24–120 CSS pixel distance range sets
power, with stronger lunges winding up longer. Bots keep their previous
attack logic. Fingerprints: clouds `40533e47`, stump `9ed5ccc6`, and
snatch `de264bda`.

The server worktree is outside the current sandbox's writable roots.
Apply `/private/tmp/appleroyale-cloud-lobby-and-swipe-server.patch` in
`/Users/onlinedavid/code/drawvidverse-online`. It includes both revisions,
the snapshot state mappings, and the updated tests. It passed
`git apply --check` in the server worktree. A temporary checked copy at
`/private/tmp/appleroyale-swipe-verify.I4SZK0` passed all 51 cloud, room,
game handshake and Leaf Snatch tests. That copy's dev server started at
`ws://127.0.0.1:7798` with the new fingerprints. The local input check
covered both pointer types, movement, no Space action, and short versus
long swipes. Chrome initially loaded stale scripts, so index.html now
versions the changed scripts. Verified the regular page joined a private
lobby, the host started Stump Sumo, and a live mouse swipe visibly wound
up and launched. Stump Sumo now uses the same bare-earth shader as Leaf
Snatch and Vine Line, limited to the footprint of the stump. Leaf Snatch has not been manually played in Chrome.

## Repositories and release state

- Page: `/Users/onlinedavid/code/appleroyale`, branch `party-games`,
  head `f0a5062`. Live `main` was `c618811`.
- Server: `/Users/onlinedavid/code/drawvidverse-online`, branch
  `appleroyale-online-modes`, head `5f5c698`. Live `main` was `c8b6df6`.
- The cloud lobby branches were fast-forwarded into the local feature
  branches. The source worktrees are
  `.claude/worktrees/agent-aead6163348260f94` and
  `/Users/onlinedavid/code/drawvidverse-online-lobby`. The original Claude
  lobby session was closed at the owner's request.
- Nothing was pushed, merged to `main`, or deployed.

## Cloud lobby

Public play uses a shared lobby with three random game cards to vote on
before each match. Private rooms have host-only game selection and Start.
Both use a drifting, wrapping row of two-layer cloud platforms. Apples
drop in from character select, use Branch Climber movement and charged
jumps in the clouds, then fall into the match. The default mode is named
Branch Climber and keeps the id `royale`.

The feature branches speak protocol 7. The page and server must release
together. The sync script ran from the integrated branches and left no
vendor diff. Rules fingerprints: royale `6be13e22`, stump `ed8f7308`,
timber `134089d3`, snatch `e2a0a87e`, vine `57d3f6a0`, bunch
`af989757`, sling `720c765b`, clouds `2be52b0c`.

## Verification

- Worldserver Jest: 25 suites, 413 tests passed. This run used the lobby
  worktree contents integrated into the feature branches.
- The public vote and all seven private modes passed two-page Chrome
  checks. Each private check played to a common winner, returned to the
  clouds, and entered the next match. Vine Line passed with 100 ms of lag
  each way too.
- Follow-up `f0a5062` clears the old match controller when returning to
  the clouds. The browser runner now reads the active scene and waits for
  Apple Bowls to enable its controls before sending input.
- Logs: `/private/tmp/appleroyale-jest.log`,
  `/private/tmp/appleroyale-check-<game>.log`,
  `/private/tmp/appleroyale-vine-recheck-<lag>.log`, and
  `/private/tmp/appleroyale-recheck-{sling,bunch}.log`. Browser screenshots
  are in `/private/tmp/appleroyale-lobby-shots`.
- Real-phone behavior is unverified.

## Release

With the owner's go-ahead, merge the feature branches to their respective
`main` branches and deploy together. Use `./deploy.sh` on the page and
`bash tools/scripts/deploy-to-lightsail.sh ubuntu@3.142.214.211` in the
server's main checkout, which requires a clean tree. Check
`https://apple-world.drawvid.com/stats` and play through the live lobby.

Once the branches and checks are settled, the old worktrees and their
untracked dependency symlinks can be reviewed for cleanup. The symlinks
point at shared dependencies.

## Open questions for the owner (from the agents' reports)

- Apple Bowls online: your own throw starts slowed (60-85% speed) until the
  server catches up, vs 150-350 ms of nothing. Lobby throwers on the fence.
- One of the Bunch online: your page knows your own apple from the start
  (needed to predict it); predicted lunges overshoot under lag.
- Vine Line: inputs that weren't sent during a stall get replayed after it
  (all games, in `online3d.js`); vine guards against it locally.
- Earlier, still open: One of the Bunch's log pen; Apple Bowls tuning;
  Apple Flight defaults; the winner's victory jump barely lifting in stump
  sumo and Leaf Snatch.

## Gotchas

- A fresh worktree has no `node_modules`: symlink the main checkout's
  (page needs Babylon; server jest needs root and `worldserver/` links).
  Never commit the links.
- Server jest: from `worldserver/`,
  `APPLEROYALE_DIR=<appleroyale path> ../node_modules/.bin/jest appleroyale`.
- The server allows six private rooms per address per 10 min: restart the
  dev server when `online-check.js` is turned away.
- `online-check.js` takes `<game|public> [lag]` as separate arguments.
- Heavy machine load (several agents' tests at once) makes the timing
  checks flaky; re-run before believing a failure.
- Local dev: page served on 3111 (`npx serve`), server on 7781
  (`drawvidverse-online/worldserver`, `GAME_KEY=appleroyale
  WORLD_ID=test-world ../node_modules/.bin/ts-node src/index.ts`).
