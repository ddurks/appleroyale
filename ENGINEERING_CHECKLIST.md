# Apple Royale engineering checklist

## Quick wins done

- [x] Add a change map to `AGENTS.md` with ownership and focused checks.
- [x] Clear failed scene-build promises and recover from an online load failure.
- [x] Exclude inputs rejected during a stall or reconnect from prediction and replay.

## Paired releases

- [x] Verify the vendored rules, bot policy, and wire codec at two exact commits
  with `bash tools/check-release-pair.sh <server-repo> [page-ref] [server-ref]`.
  The check accepted page `c19b5c2` with server `37d8f80` and rejected the old
  page `c618811` with that server.
- [x] Check the advertised fingerprints and protocol on a real connection built
  from that pair. The smoke launcher's clients complete the handshake, which
  refuses a server with other rules.
- [x] Add a local launcher for the paired smoke test.
  `bash tools/smoke-release-pair.sh ../drawvidverse` checks the two clean
  checkouts, starts an isolated local server, then runs a two-client public
  vote and private Stump Sumo invite through match entry. The existing
  runner also accepts `SMOKE=1` when a server is already running.
- [ ] Run a short two-client Chrome smoke test on that pair in CI. Cover a public
  vote and a private invite, then verify entry into a match. Drafted as the
  `release-pair-smoke` job on server branch `release-pair-smoke` (it checks
  out the public page repo, so no secret is needed). Not yet pushed or run on
  GitHub; the AppArmor and Chrome steps are untested there.
- [x] Generate asset URLs from build content so the HTML identifies its exact scripts.
  `deploy.sh` uploads `index.html` stamped by `tools/stamp-assets.js`, with
  content-hash `?v=` values and `<meta name="release">`. The hand-written
  `?v=` tags are gone.
- [x] Record both deployed SHAs and document how to restore that pair. After a
  rollout, verify the actual online handshake as well as the health endpoints.
  `node tools/release-status.js` reads both commits and probes the live `hi`.
  README "Releasing" has the rollback steps. Before the first stamped deploy,
  the live page reads "unstamped". The live server was `37d8f80`, with
  fingerprints matching this checkout.

## Encapsulation and agent context

- [x] Pilot separate Stump Sumo entry points for rules, rendering, and online
  snapshot handling. `modes/sumo.js` is now rules only (what the server
  vendors), with `sumo-view.js` and `sumo-online.js` sharing `window.StumpSumo`.
  Fingerprint stays `9ed5ccc6`. Needs the server's vendor resync on its
  `stump-split` branch; the page and server `stump-split` branches release together.
- [ ] Make ordered state names and snapshot fields a single shared contract for
  the browser and server. Sync only the source files the server needs.
- [x] Extract private-room and vote UI into `room-panels.js`. It takes render
  state and emits actions. The game controller still owns the socket, room
  state, invite links, scene changes, and prediction. The deploy script ships
  the new module. Focused checks covered host and guest controls, escaped
  names, vote visibility, selection, winner reveal, and action callbacks.
- [ ] Split the other modes like Stump Sumo, one at a time, each with its
  server vendor resync: timber, then bunch, sling, snatch, vine. Only timber's
  `K` and `TREE_SCALE` need new exports. Check each with the fingerprint,
  server tests, `check-release-pair.sh`, and `online-check.js <id> 100`.
- [x] Move the inline CSS out of `index.html` into `index.css`. Computed
  styles on the title and multiplayer screens were unchanged.
- [ ] Split `royale.js` (2,780 lines) into views, core game, menu, online and
  HUD files, with methods attached to `Game.prototype`. Do the online part
  first. No server resync is needed.
- [ ] Have `CLAUDE.md` load `AGENTS.md` (owner's call). Today Claude sessions
  load a copy of the generic guidance and miss the change map.
- [x] Cut cruft, dead code and restating comments across the page. Done in
  parallel by file, with comment-stripped (uglifyjs) diffs confirming that
  only the listed dead code changed.
- [ ] Update the change map as files move. A texture edit should have a rendering
  entry point and a visual check.

## Browser coverage and recovery

- [ ] Add real mouse and touch input to a short gesture smoke test. Cover a
  short swipe, a long swipe, a sustained steering drag, and Space doing no attack
  in Stump Sumo and Leaf Snatch.
- [ ] Add a two-client browser check for a one-shot action during a stall and
  after reconnect. The client drops inputs it cannot accept for sending.
- [ ] Cover failed scene loads through offline menus, preloads, and rematches.
- [ ] Check the lobby and its transitions in a mobile browser and on a phone.

## Open findings

- Fixed: `online-check.js <id> 100` failed in the cloud lobby jump step. Both
  test pages drop in from the same character-select spot, and under lag B
  landed on A and knocked it through its cloud before A's jump. The check now
  lets B land first. Real players drop where they stood in character select.

## Resume here

Page `main` has the room-panels/input-gating commit and the one-screen
multiplayer menu (online, then practice vs bots). Page and server
`stump-split` branches hold the split and pass the paired smoke test, the
server's 116 Apple Royale tests, a full private Stump Sumo match, and
offline practice. Next: owner decides whether to merge `stump-split` in both
repos and push the CI branch; then triage the lag-check failure and apply the
split pattern to the next mode.
