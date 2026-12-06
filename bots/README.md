# Bot lab

Headless training ground for Apple Royale bots.

- `sim.js` — runs headless rounds on the game core (`../core.js`, the same
  code the game runs), starting straight in "playing". Seeded and
  deterministic. Gameplay changes go in `core.js`, never here.
- `tools/core_check.js` — determinism check: a scripted round must give the
  same digest every run, in Node and in the browser, and match `royale` in
  `../fingerprints.json`.
- `arena.js` — evaluation CLI (`match`, `field`, `ladder`; see its header).
- `policies/*.js` — bots (below).
- `layouts/rows.js` — the branch layout royale.js ships, as a layout file
  (core.js has its own copy): the contract a new layout follows.
- `TIERS.md` — the difficulty levels the browser runs the champion at.
- `archive/` — the rejected branch layouts (patterns, setpieces, tempo;
  rejected on looks, 2026-11-07), their exploits, referee
  (`layout_arena.js`), judge tools and report (`LAYOUTS.md`). Nothing live
  uses them.

## Policies

| File | Role | Beats | Beaten by |
|---|---|---|---|
| `blue_g4.js` | **champion**: the browser's bot (`bots.js`, at the `TIERS.md` levels) and the server's (vendored as `bot.js`) | everything below; even with red_g3 (50% in 5v5) | nothing yet |
| `red_g3.js` | sparring: exploit attempt vs blue_g3 | — (≈ chance vs 9 blue_g3) | — |
| `blue_g3.js` | sparring: blue_g2 patched against red_g1/red_g2's exploits | blue_g2, red_g1, red_g2 | blue_g4 (charge guards cost tempo) |
| `red_g2.js` | sparring: exploit build vs blue_g2 | blue_g2 | blue_g3 |
| `blue_g2.js` | sparring | blue_g1 (~62% in 5v5) | red_g2, blue_g3 |
| `red_g1.js` | sparring: exploit attempt vs blue_g1 | — (none beyond noise) | — |
| `blue_g1.js` | sparring: the first route-planning climber | legacy | blue_g2 |
| `legacy.js` | baseline: the AI that once shipped in royale.js (`opts.skill`) | — | every blue (`TIERS.md`) |

(From each file's header and `TIERS.md`; re-measure with `arena.js` before
leaning on a number.)

```
node bots/arena.js match blue_g4 blue_g3 --rounds 400
node bots/arena.js match blue_g4 red_g3 --rounds 400
node bots/arena.js field blue_g4 --vs blue_g4:level=0.6 --rounds 1000
node bots/arena.js ladder legacy blue_g3 blue_g4 red_g3 --rounds 1000
```

## Browser bundle

`bots.js` (repo root) is a plain copy of the champion policy that royale.js
drives at the difficulty levels in `TIERS.md`. After changing the champion,
regenerate it (and check it still plays identically):

```
tools/gen-bots.sh          # writes bots.js, then runs bots/tools/browser_shape_check.js
tools/gen-bots.sh --check  # bots.js left alone; fails if it's out of date (quick-check runs this)
```

A new champion replacing blue_g4: change the file name in
`tools/gen-bots.sh`, `bots/tools/browser_shape_check.js` and
`tools/check-release-pair.sh`, and in the server's sync script (which
vendors it as `bot.js`).

## Policy contract

```js
module.exports = {
  create(rng, opts) {          // rng(): seeded uniform [0,1); opts from "name:k=v"
    return { act(me, world) {  // called once per 1/60 s tick
      return { move: -1|0|1, button: true|false };  // button = held
    } };
  },
};
```

Same controls as a human: press (false→true) on a branch starts a charge;
release launches (held < 0.12 s = plain jump, full charge at 0.6 s ≈ 2.1×
height, rooted while crouched); press in the air = ground-pound (coyote
0.1 s after leaving a branch still jumps).
The top of the screen is a ceiling (apples bonk off it), and each bot only
starts acting a random 0–0.7 s after "GO!" (`C.BOT_START_JITTER`).

Readable state (read-only — the browser game exposes exactly these):

- `me` / each of `world.apples`: `index, alive, x, y, vx, vy, grounded,
  standingBranch, charging, charge, pounding, facing, squish`
- `world.branches[]`: `x, y, w, dead, solid` (center x, top surface at
  `y + C.BRANCH_HALF_THICK`)
- `world.killLine, world.scrollY, world.scrollSpeed, world.roundTime, world.C`

## Rules

1. Self-contained file: no `require`, no `Math.random` (use `rng`), no
   globals, no I/O. Must stay cheap (< ~0.2 ms per act).
2. Never write to `me`, `world`, apples or branches. Keep your own state in
   the closure.
3. Treat every other apple the same — never read `a.bot` or infer teammates.
   In the real game a bot faces one human and other bots.
4. Don't edit `sim.js` or `arena.js`. Extra tooling goes in new files.
