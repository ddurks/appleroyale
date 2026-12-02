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
  out the public page repo, so no secret is needed). It's pushed, and its
  setup (checkouts, installs, AppArmor, Chrome, the pair check, the server)
  works on GitHub. It still fails: the GPU-less Linux runner renders a 3D
  match at about 1.5 fps under SwiftShader, at any resolution, so match entry
  times out. The options, the owner's call: a macOS runner (GPU, about 10x the
  minutes on a private repo), a test-only low-detail mode, or a CI check that
  stops at match selection.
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
- [x] Make ordered state names and snapshot fields a single shared contract for
  the browser and server. Sync only the source files the server needs.
  Done: each mode's STATES/ME (and sling's PHASES) live in its rules file, and the server's sims read them from the vendored copy. Bunch's states stay server-side because the page's list has a display alias.
- [x] Extract private-room and vote UI into `room-panels.js`. It takes render
  state and emits actions. The game controller still owns the socket, room
  state, invite links, scene changes, and prediction. The deploy script ships
  the new module. Focused checks covered host and guest controls, escaped
  names, vote visibility, selection, winner reveal, and action callbacks.
- [x] Split the other modes like Stump Sumo, one at a time, each with its
  server vendor resync: timber, then bunch, sling, snatch, vine. Only timber's
  `K` and `TREE_SCALE` need new exports. Check each with the fingerprint,
  server tests, `check-release-pair.sh`, and `online-check.js <id> 100`.
  Done: timber, bunch, sling, snatch and vine each have `<m>.js`, `<m>-view.js` and `<m>-online.js`. Fingerprints are unchanged, and the server copies only the rules files.
- [x] Move the inline CSS out of `index.html` into `index.css`. Computed
  styles on the title and multiplayer screens were unchanged.
- [x] Split `royale.js` (2,780 lines) into views, core game, menu, online and
  HUD files, with methods attached to `Game.prototype`. No server resync is
  needed. `royale-views.js` loads first, then `royale.js` (constants, input,
  constructor, lobby, round, loop, camera), then `royale-menu.js`,
  `royale-online.js` and `royale-hud.js`. The no-undef set over the
  concatenated scripts is unchanged.
- [x] Have `CLAUDE.md` load `AGENTS.md`, so Claude sessions get the change map
  without a second copy of the generic guidance.
- [x] Cut cruft, dead code and restating comments across the page. Done in
  parallel by file, with comment-stripped (uglifyjs) diffs confirming that
  only the listed dead code changed.
- [x] Update the change map as files move. A texture edit should have a rendering
  entry point and a visual check.
  Done: AGENTS.md maps rules, view and online files for each mode, and the royale-*.js files.

## Consolidating shared code

A review found about 13% of code lines duplicated verbatim, mostly in the
party modes' drawing code. Each step below keeps the eight fingerprints at
their baselines and adds no script file.

- [x] Split each mode first (see above). Until it's split, even drawing-only
  edits change the file the server copies. Export each mode's STATES/ME lists
  from its rules file in the same resync.
  Done (see above).
- [x] Move small shared helpers and constants into common.js, grass.js and
  arena3d.js: `sources`, the grass ring, the burst settings, LOBBY_TIME and
  OVER_WAIT.
  Done: `meshSources`, `paintOffline`, `Grass#ring`, `PARTY3D.T` and `PARTY3D.BURST`.
- [x] Add a `Puffs` class (in 4 modes, about −90 lines) and a `CamFx` helper
  for the fall-in, shake and jolt (about −40).
  Done in arena3d.js (sumo, snatch, bunch, sling). Timber and vine keep their own camera moves.
- [x] Share the two camera-framing algorithms (5 copies, about −100).
  Done: `fitRadius` and `fitPoints` in arena3d.js.
- [x] Add `rigApple` and `youCone` to common.js (6 modes, about −120).
  Done in common.js. The view consolidation removed 334 lines net.
- [x] Move the snapshot clock into a `SnapClock` in net.js (`reset`, `push`,
  `advance`), used by online3d.js and twice by royale-online.js. It works on
  the caller's own `snaps` and `renderK`, which the modes' online parts and
  `online-check.js` read. Prediction and reconciliation stay with each
  caller.
- [x] Server sim base classes (`CountSim`, `SeatSim`, `meRow`, about −60).
  Done: `CountSim` (timber, vine), `SeatSim` (now including bunch) and `meRow`. Golden output of every sim is unchanged.
- [x] Leave the rules-side duplicates alone: `mulberry32`, `wander`, and
  the one-line math helpers.
  Followed.

## Browser coverage and recovery

- [x] Add real mouse and touch input to a short gesture smoke test. Cover a
  short swipe, a long swipe, a sustained steering drag, and Space doing no attack
  in Stump Sumo and Leaf Snatch.
  Done: `node tools/gesture-check.js [stump|snatch]` (mouse and touch).
- [x] Add a two-client browser check for a one-shot action during a stall and
  after reconnect. The client drops inputs it cannot accept for sending.
  Done: `SERVER=… node tools/stall-check.js`.
- [x] Cover failed scene loads through offline menus, preloads, and rematches.
  Done: `node tools/scene-fail-check.js`. It found and led to fixes for stuck menu and rematch states.
- [ ] Check the lobby and its transitions in a mobile browser and on a phone.
  Mobile-browser part done: `SERVER=… node tools/mobile-check.js` (phone emulation, portrait and landscape). It found and led to a fix for the room panel covering Menu. A real phone is still the owner's check.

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
