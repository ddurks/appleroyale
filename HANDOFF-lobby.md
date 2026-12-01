# Handoff: online lobby in the clouds, with a vote

## Goal
Online play restructured (see the brief): one public room type whose players wait in a
**cloud lobby** (apples on a row of drifting two-layer clouds, controlled exactly as
Branch Climber, id `royale`, core.js rules) and **vote by tapping one of three game cards**;
the winner's game starts and **everyone falls from the sky into it**; after it, back to the
clouds. **Private rooms**: host picks one game (no vote), host starts, same clouds.
Entering online, **your apple drops from the character select** into the clouds. Clouds
drift and wrap like the menu's. Default mode renamed **Branch Climber** (done).

## Where
- Page: `/Users/onlinedavid/code/appleroyale/.claude/worktrees/agent-aead6163348260f94`,
  branch `worktree-agent-aead6163348260f94` (from party-games ed6b954). `node_modules` is a symlink (untracked).
- Server: `/Users/onlinedavid/code/drawvidverse-online-lobby`, branch `appleroyale-online-lobby`.
- Dev server port 7786 (not 3111, 7781–7785). See README "Check it" for running one.
- Tests: in `drawvidverse-online-lobby/worldserver`:
  `APPLEROYALE_DIR=<page worktree> ../node_modules/.bin/jest` (whole suite ~4 min).
- After any change to core.js/modes/*.js: `./tools/scripts/sync-appleroyale.sh <page worktree>` (in drawvidverse).
- Fingerprints (must not move): royale 6be13e22 stump ed8f7308 timber 134089d3 snatch e2a0a87e
  vine 57d3f6a0 bunch af989757 sling 720c765b; new clouds e7067993.

## Design (decided, server implemented)
- `modes/clouds.js` (page repo, copied to server vendor/): the lobby rules. A core `Round` in
  its lobby phase, no ground, 6 cloud `Branch`es (ids -1..-6, `cloud: true`) drifting right
  at 0.45 u/s, wrapping in SPAN 32 (view is HALF_W 12 each side on every screen). Step: clouds
  to step k carrying grounded riders (`carry`), core step, apples below y -6 respawn at y 56
  (x hashed from state so prediction agrees). Ten apple slots, `join(i,x)`/`leave(i)`.
  `fingerprint()` for modeDigest('clouds'). No core.js change.
- Server `sims/clouds.ts`: CloudsSim (game 'clouds', phase 'clouds'); snapshot reuses Royale's
  `a` and `me` fields. setBot(i,false) joins only if not already there (an away member's apple
  stays standing; gone after 30 s).
- Engine (`engine.ts`): Room has `clouds` (a Match that never ends), `match`, `vote`
  {options, by(token→o), steps, won}, `startSteps`, `pick`. Public: vote opens when a room is
  entered with no match / after each match; 3 distinct games, not lastGame; voteSeconds 15,
  allVotedSeconds 2 (all present voted), revealSeconds 2.5, then startMatch: everyone in the
  clouds sits in the match (bots fill), clouds apple removed. matchDone → all back to clouds,
  new vote. Late arrival: clouds, `rm.wait`. Private: `pk` any time, `go` (host) → reveal → start.
- Protocol 7: `q` (no g), `mk {g}`, `pk {g}`, `go`, `v {o:0..2}`. `rm` adds `vo`, `won`, `on`,
  member `v`. Snapshot `g:'clouds'`, `ph:'clouds'`, `lt` = vote seconds left. `hi` rules =
  7 games + clouds + 7. Config json: voteSeconds/allVotedSeconds/revealSeconds.
- Games have no lobby online; each match begins with its own lead as phase `countdown`
  (royale: `transition` then countdown): stump/snatch t=-3, bunch tumble -1.6, timber count 3 s
  (everyone held still), vine count = GATHER 2 s, sling held 2 s (`hold`). Royale sim seats
  all 10 at slot x's (random order) so the transition only rises: page should draw it as a fall.
  Page plan: 3D games already have lobby-state drop-ins (stump/snatch/sling/bunch tumble);
  timber/vine need a generic fall offset in online3d.js; royale draws transition as fall.

## Status
The client cloud view, cards, character-select drop, match entrances and
protocol 7 are implemented. The server's later changes include the client's
initial cloud spawn coordinates and the player's index in room membership.
The README and browser runner now describe the shared lobby.

The two-page public vote check passed on a fresh server using the working
copies. The private check verified host-only picks and start, no vote, and
a hold-and-release jump replicated to the second page. The full test run is
still in progress. Its logs are in `/private/tmp/appleroyale-jest.log` and
`/private/tmp/appleroyale-check-<game>.log`.

## Next step
Finish the local checks, commit the page and server lobby worktrees, and
integrate them into the feature branches. Keep the two protocol 7 releases
together when the owner authorizes deployment.

## Gotchas
- Bash tool refuses complex commands (heredocs + cd chains): write python scripts to the
  scratchpad (`.../scratchpad/scripts/`) and run them alone.
- Write tool turned ` ` regex escapes into literal chars in engine.ts once: check cleanName.
- AppleRoyaleGameLogic computes all digests per construction (~1 s): now cached module-level.
