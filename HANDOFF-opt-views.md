# Handoff: party games' drawing, per-frame cost (opt-views)

Goal: smoother frames, less GC churn on phones, no visible or behavioural
change. Files: `modes/*-view.js` only (no rules, no shared code).

How it's measured (scratchpad, not committed): a practice game vs bots in
headless Chrome, phone-sized, Math.random seeded; for ~12 s of play: the
game's own JS per frame (frame() minus scene.render()), bytes allocated
per frame (sampling heap profiler, collected objects included) and by our
nearest function, mesh/material counts before and after two new rounds;
the same run on a copy of HEAD before the work, one after the other.

## Done

- timber-view.js: the camera's fit (`_frame`, 48 points through arena3d
  fitPoints, ~4000 little arrays) kept while the room and screen are the
  same (it's one of three rooms); leaves' fall and the trees' tip axis and
  name spots without new vectors each frame; matchMedia asked only when the
  how-to card's words need it. Measured: update 1.59 → 0.99 ms/frame,
  ~33 KB/frame less garbage. Screens match.
- vine-view.js: writing a vine piece without little arrays (dir(),
  destructuring) or a new tip object each frame; the leaves' matrices
  without new vectors; name spots reused. Measured: update 1.55 → 1.0
  ms/frame, ~47 KB/frame less garbage. Screens match.
- sumo-view.js: the whole stump built once a round, a loose piece's
  triangles made nothing in it (its indices 0, one index upload) instead of
  the whole mesh made again each time a piece comes loose; `_stumpMesh`
  into typed arrays; rolling and tipping without new quaternions/vectors.
  Measured over 45 s: `_drawStump` 66 → 16 ms total, its worst frame 8.8 →
  1.0 ms; ~26 KB/frame less garbage. Screens match (gaps where pieces fell).

- copterclash-view.js: the grass tiles were set to their places every frame,
  even unmoved, and Babylon then works out a thin-instanced mesh's bounds
  over all its blades (7004 + 2825) again: ~5 ms a frame here, 62% of the
  page's CPU. Now set only when a tile moves on. scene.render 11.4 → 3.7
  ms/frame. Rotor and eyes without new quaternions. Screens match.
  (copter.js, solo Copter, does the same at its line ~587: not ours, flag.)

- balance-view.js, juggle-view.js: rolling/tilt/eyes without new
  quaternions or vectors each frame (a few KB/frame).
- bigapple-view.js: the round's branches merged into one mesh (one draw, not
  eleven): draws 129 → ~119.

## Verified

- Rules fingerprints of all seven unchanged (no rules file touched).
- Each game in practice vs bots, headless phone screen: no console errors;
  screenshots before/after compared by eye (same look). Six new rounds each:
  meshes, materials, textures, geometries, observers all steady (no leaks;
  the +1–4 materials seen earlier are made lazily, e.g. the first burst).
- Stump Sumo to t = 50 s: all 31 pieces loose, the whole stump hidden, no
  errors; new rounds after.
- tools/quick-check.sh (all seven view files): copterclash, gesture-stump,
  one-finger-timber ok; juggle, balance-touch, one-finger-bigapple failed
  under load (4 Chromes at once, other sessions' too) and pass run alone.
  Online checks: the server at 7781 answers "page is out of date" (another
  session's server, other rules): not run.

## Left alone / for others

- Not ours (flag to the shared-code agent): arena3d `fitPoints`/`fitRadius`
  allocate arrays in their inner loops: Balance ~90 KB/frame (its camera
  fit runs every frame; the biggest garbage in any party game now), Stump
  Sumo ~7. NameTags.update writes a transform per tag per frame (a style
  recalc a frame in every game); showBanner sets style.display each call.
- copter.js (solo Copter) line ~587 sets its grass tiles' positions every
  frame, as Copter Clash did: likely the same ~5 ms/frame. Not ours.
- Babylon's own per-frame garbage (~60–110 KB/frame: _bindLight, instances'
  render lists, iterators) is most of what's left; not reachable from the
  view files without changing materials/lights (shared).
- Material freezing / freezeWorldMatrix on static decor: Babylon's
  isReady/computeWorldMatrix are ~1–2% of CPU here; not worth the risk.
- bigapple-view.js: what's left allocating per frame is the rules (pose,
  plan, step): not ours.
