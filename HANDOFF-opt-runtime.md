# Handoff: runtime performance pass (shared engine code)

Branch: this worktree's (`worktree-agent-ae799e8a7f5041e0e`). Not merged, pushed or deployed.
Scope: arena3d.js, common.js, grass.js, royale*.js, the solo games' files,
logo.js, sliceBurst.js. Not modes/*-view.js (another agent), not load
time/assets/deploy.sh (another agent), no rules (core.js, modes/<m>.js).

## Done (stage 1)

- **Squash no longer swaps shaders** (common.js `keepSquashShading`, used by
  rigApple, royale-views AppleView, logo, copter, run, toss, maze). Babylon
  turns NONUNIFORMSCALING on and off as an apple squashes and springs back,
  and each flip re-prepares and switches every submesh's effect. Pinned on:
  the same picture (normals are renormalised; a uniform scale's
  inverse-transpose is the same direction). Branch Climber lobby: effect
  switches 247 → 98 in 5 s (rest are face swaps' GAMMAALBEDO and the column's
  DEPTHPREPASS fade).
- **No forced style recalcs in Branch Climber's labels** (royale-hud.js
  `_updateLabels`): `innerWidth` and `canvas.clientHeight` were read once a
  label, after the last label's style writes. Read once at the top.
- **Per-frame garbage**: NameTags.update, chargeRing, _updateLabels,
  _updateCharge (scratch Viewport/Matrix/Vector3, ProjectToRef);
  AppleGait.eyes (quaternions of its own, ToRef); Grass.press/update (no
  arrays or vectors a frame); fitRadius/fitPoints (no arrays in the
  bisection loops); _syncBranches (one Set); sliceBurst (scaleAndAddToRef);
  matchMedia asked once (arena3d.js, royale.js).
- **DOM writes skipped when unchanged**: common.js `setStyle` (display and
  transform of name tags, labels, banner, charge ring).

## Verified (commit 15989ca)

- tools/quick-check.sh (MAX=2): balance-touch, one-finger bigapple/royale/
  timber, gesture-stump all ok (one-finger-royale flaked once at MAX=4
  under load; passes alone and on rerun). No online checks picked (no
  net/online files changed).
- Headless practice of every party game (stump, timber, vine, bigapple,
  balance, copterclash, juggle) and toss, run, maze, copter: no console errors.
- Pinned vs unpinned NONUNIFORMSCALING, lobby held still: 0 pixels differ.

## Measuring

Scripts live in the session scratchpad (`rt/perf.js`, `rt/ab.sh`): headless
Chrome at 400×640 touch, Math.random seeded, a practice game vs bots, then
CDP Performance metrics + sampling heap profiler (collected objects
included) + CPU profile. `rt/base` is a `git archive` of the start commit.

## Next / not done

- Branch Climber compiles 3 PBR variants as the round starts (the first
  platform cylinder, and the column front's DEPTHPREPASS pair as it fades):
  a hitch at "go". Prewarming them needs care (forceCompilation renders the
  real mesh's state); left as a recommendation.
- Timber's and Vine's apples (modes/*-view.js, not this pass's files) still
  flip NONUNIFORMSCALING: one `keepSquashShading(node)` on their apple node
  would fix it there too.
- room-panels.js builds its HTML strings every frame (cheap, compared and
  skipped); not in scope.
