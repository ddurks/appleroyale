# Apple Royale engineering checklist

Open work only. What's done is in `git log`. The list below is the
2026-12-06 codebase review; each line names its owner track (A–E) for the
parallel pass that works through it.

## Still open from before

- [ ] Check the lobby and its transitions on a real phone (the owner's).
- [ ] Keep game registration order covered by the existing server check.

## Review 2026-12-06

### Release safety
- [ ] D: `deploy.sh` refuses a dirty tree (override `FORCE=1`) and runs `tools/quick-check.sh --release` first.
- [ ] D: `deploy.sh` uploads scripts before the HTML; check the CloudFront cache policy keys on query strings.
- [ ] D: `deploy.sh` builds its upload list from `index.html` instead of a hand list.
- [ ] D: expected fingerprints live in `fingerprints.json`; `core_check` and a modes check compare against it.
- [ ] D: `tools/gen-bots.sh` regenerates `bots.js`; quick-check runs it + `browser_shape_check` when `bots/policies/blue_g4.js` or `bots.js` changes.
- [ ] A: `bots/layouts/rows.js` re-exports `core.js`'s `ROWS_LAYOUT` (no second copy).
- [ ] E: Maze clears held keys on window blur.

### Rules files (fingerprints change → server sync)
- [ ] A: one shared `modes/rules-util.js`: portable `hypot/exp/sin/cos/atan2`, `mulberry32`, `lerp`, `clamp`.
- [ ] A: every rules file uses the portable maths (sumo, timber, vine, bigapple, balance).
- [ ] A: shared elimination/winner helper for balance, copterclash, juggle, sumo.
- [ ] A: one-sided `collideOne` exported from rules; balance/copterclash/sumo online predictors use it.
- [ ] A: Stump's and Timber's fingerprint rounds move out of `digest.js` into their rules files.
- [ ] A: rules files all export `Rules` (not `RULES`).
- [ ] A: `bigapple.js` requires `core.js` from one fixed path.
- [ ] A: copterclash `postsAt` dead swap removed; `peak` uses `RISE`.
- [ ] A: balance duel tuning numbers named; late-added bot/apple fields declared up front.
- [ ] A: `core.js` `Apple.step` timing literals move into `C`.
- [ ] A: sync the server (`../drawvidverse`), update README fingerprints, server tests pass.

### Shared platform and party-game views (no fingerprint change)
- [ ] B: one offline round driver shared by all seven views (lobby → play → go → over, fixed step, `enter/leave/out/frame`, `_how`, difficulty).
- [ ] B: shared orchard-arena builder for sumo/balance.
- [ ] B: `isTouch` defined once (common.js) and used everywhere; no per-frame `matchMedia`.
- [ ] B: NameTags computes camera matrices once per frame.
- [ ] B: `youGlow` uses `getDirectionToRef`.
- [ ] B: one `botName(seat, names, playerName)`; no `window.royale.playerName` reads.
- [ ] B: `online3d.js` uses `PARTY3D.T.GO_T`; one `STEP_DT`; one camera-shake routine.
- [ ] B: `Jolt` takes the element to flash instead of `#soloHud`.
- [ ] B: `Stick`/`Tilt` move to `input.js`; Stick handlers become methods; juggle's own input documented.
- [ ] B: header indexes of common.js and arena3d.js current.
- [ ] B: sliceBurst remembers a failed load; one set of burst defaults.
- [ ] B: `Net.state` getter no longer mutates.
- [ ] B: per-frame allocations: Gather, tags/grass arrays, copterclash posts, bigapple telegraph.
- [ ] B: `Online3D.mirrorPhase()` and a default `flush` shared by the adapters.

### Royale shell
- [ ] C: shared `_drawBanner`, `_frameTail`, `_ingestEvents`, `_sendInputs` for practice and online.
- [ ] C: one screen value drives the body classes; nothing reads body classes back.
- [ ] C: `_leaveMenuScene()` and `_spawnViews()` replace the copies.
- [ ] C: watch and online connections share one shape.
- [ ] C: `Round.mirror`'s unreachable transition lines resolved (with A for core.js).
- [ ] C: room panels render only when their inputs change; votes tracked in `_onRoom`.
- [ ] C: snapshot flag decoding and `SNAP_FULL_CHARGE` live next to `APPLE_FIELDS`; bigapple-online uses them.
- [ ] C: Game constructor and `_goOffline` split up.
- [ ] C: static menu buttons in index.html; element refs kept.
- [ ] C: check for duplicate top-level names across royale*.js.
- [ ] C: tree column out of royale-hud.js into `royale-tree.js`.
- [ ] C: index.css media blocks merged, split selectors merged.

### Solo games and bots docs
- [ ] E: `rigCopter` and `soloApple` in common.js, used by copter/flight/copterclash-view and the five solo games.
- [ ] E: Run's per-frame vectors reused; segment building profiled.
- [ ] E: logo.js and grass.js wrapped like the other game files.
- [ ] D: bots README table of policies (champion vs sparring) and current example commands.
- [ ] D: `bots/LAYOUTS.md` without tmp paths; rejected layouts and their tools archived.

### Docs and tooling
- [ ] D: README split into `docs/`; "Putting a game online" rewritten for the 3-file layout with every registration point.
- [ ] D: `MULTIPLAYER_PLAN.md` archived; stale handoff docs rewritten or removed.
- [ ] D: `package.json` scripts, an eslint config, a CI workflow.
- [ ] D: `online-check.js` and `thumbs.js` use `tools/browser.js`.
- [ ] D: `toss.html` and `run.html` stubs: decide and document.
- [ ] Me: `git gc`.
