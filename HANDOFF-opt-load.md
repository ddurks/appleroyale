# Load-time pass (worktree branch worktree-agent-a7a589834909c84e2)

Goal: a playable title sooner (phone), no visible/behavioural change.
Not merged, pushed or deployed.

## Done (committed)

1. `c2e49af` index.html + deploy.sh: `babylon.glTF2FileLoader.min.js`
   instead of the whole `babylonjs.loaders.min.js` (178 -> 78 kB br).
   Every .glb is glTF 2. Verified: every solo and party game builds (all
   GLBs load), Branch Climber lobby, toss, Stump Sumo, no console errors.
2. `573053d` royale.js `_init` + royale-hud.js `_buildColumn(load)`: apple,
   title, treecolumn and appleslices GLBs fetched at once (used in the same
   order). With 1: title 11.8 s -> 10.0 s on 4 Mbit/150 ms (2 runs each).
3. `b29e185` deploy.sh: GLBs uploaded brotli (q11), not gzip: -123 kB on
   the title's path (~0.3 s at 4 Mbit). DEPLOY-PIPELINE change.
4. `71d09a9` 8 PNGs recompressed losslessly (faces, leaf, favicon,
   touch icon): -47 kB; Chrome-decoded pixels identical.

## Measured, rejected

- Minifying babylon.js: it's already minified (2 lines); terser makes it
  bigger (1,336,712 vs 1,336,182 br bytes).
- Warming `BABYLON.DracoDecoder.Default` early: wasm fetched 4 s sooner
  but no title-time change (bandwidth-bound).
- Deferring treecolumn.glb past the title: title ~11 s -> ~5.7 s on
  4 Mbit, BUT the treetop is visible on the title in landscape / wide
  screens (it would pop in) and Branch Climber/online need a wait gate in
  `_pickGame`. Needs the user's call.

## Next / open

- Final checks: end-to-end headless run (title, every game built, Branch
  Climber lobby, toss, Stump Sumo; no console errors) passes.
  quick-check: one-finger-royale ok; mobile's layout checks ok, then its
  online step and the online-* checks fail with "This page is out of
  date": the local server at 7781 is out of step. The untouched base
  commit (27842d1) fails the same way; modes/ and core.js are untouched,
  so the rules fingerprints can't have moved.
- Work finished; nothing left in progress.
- Measurements are noisy: the machine ran at load average 30-70 (other
  agents' Chromes).
- Scripts used: scratchpad measure.js / verify.js (not in the repo).
