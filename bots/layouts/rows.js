// The branch layout Branch Climber plays: rows every 2.0–2.6 units of 2–3
// random non-overlapping branches. It's core.js's ROWS_LAYOUT (the one
// copy), here under its layout name for the bots' tools.
//
// Layout contract: module.exports = { create(rng, C) -> { fill(world, top) } }.
// fill() pushes branches ({ x, y, w, dead, solid }) into world.branches
// until rows reach `top` (it keeps its own next-row state). Static branches
// only (they never move). No Math.random.

module.exports = require("../../core.js").ROWS_LAYOUT;
