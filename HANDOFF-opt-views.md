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

## Next

- balance `_drawApple`; juggle,
  bigapple small ones.
- Material count grows by 1–4 over two new rounds in several games: look.
- Not ours (flag to the shared-code agent): arena3d `fitPoints`/`fitRadius`
  allocate arrays in their inner loops (balance ~70 KB/frame, sumo ~8);
  NameTags.update / showBanner write styles each frame.
