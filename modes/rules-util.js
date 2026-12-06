// What the 3D games' rules (modes/<game>.js) share: maths that comes out
// the same in every engine, the seeded dice, and the knocking out.
//
// Maths: Math.hypot, exp, sin, cos, atan2 and acos may differ in the last
// digit from engine to engine (Safari's to Chrome's, and node's on the
// server), and a game's rules mustn't, so these use only + − × ÷ and sqrt
// (exact everywhere). tools/engines-check.js checks the fingerprints alike.
// The drawing may keep Math's.
//
// The dice are core.js's mulberry32 (Branch Climber's), the one copy.
//
// Browser: window.RULES_UTIL (after core.js). Node: module.exports. The
// server copies it next to the rules files, core.js a folder up, as here.

(function () {
  "use strict";

  const node = typeof module !== "undefined" && module.exports;
  const { mulberry32 } = node ? require("../core.js") : window.APPLE_CORE;

  const PI = Math.PI;
  const LN2 = 0.6931471805599453;

  const hypot = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z);

  function exp(x) {
    const k = Math.round(x / LN2); // e^x = 2^k e^r, |r| ≤ ln 2 / 2
    const r = x - k * LN2;
    let term = 1, sum = 1;
    for (let i = 1; i < 18; i++) sum += term *= r / i;
    for (let i = Math.abs(k); i > 0; i--) sum *= k < 0 ? 0.5 : 2;
    return sum;
  }

  function sin(x) {
    x -= Math.round(x / (2 * PI)) * 2 * PI; // (to within ±π)
    let term = x, sum = x;
    for (let i = 1; i < 12; i++) sum += term *= (-x * x) / (2 * i * (2 * i + 1));
    return sum;
  }
  const cos = (x) => sin(x + PI / 2);

  // atan, halved twice (tan(a/2) = t / (1 + √(1 + t²))) to within tan(π/16),
  // where its series is quick.
  function atan(t) {
    const neg = t < 0;
    if (neg) t = -t;
    const inv = t > 1;
    if (inv) t = 1 / t;
    t /= 1 + Math.sqrt(1 + t * t);
    t /= 1 + Math.sqrt(1 + t * t);
    const t2 = t * t;
    let term = t, sum = t;
    for (let i = 1; i < 12; i++) sum += (term *= -t2) / (2 * i + 1);
    sum *= 4;
    if (inv) sum = PI / 2 - sum;
    return neg ? -sum : sum;
  }
  function atan2(y, x) {
    if (x > 0) return atan(y / x);
    if (x < 0) return atan(y / x) + (y < 0 ? -PI : PI);
    return y > 0 ? PI / 2 : y < 0 ? -PI / 2 : 0;
  }
  const acos = (x) => atan2(Math.sqrt(Math.max(0, 1 - x * x)), x);

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

  // Out, all at once (so the ones going together share a place): `going`,
  // the round's apples (or rows for them) going out this step. If that's
  // everyone left, the best of them by `order` (a sort's compare, best
  // first) stays up instead, and kept(it) if given. out(g, place) puts each
  // of the rest out (its state, place, alive, event); the round's `left`
  // counts down, and once one's left it's the winner.
  function knockOut(round, going, order, out, kept) {
    if (going.length && going.length >= round.left) {
      going.sort(order);
      const k = going.shift();
      if (kept) kept(k);
    }
    const place = round.left;
    for (const g of going) {
      out(g, place);
      round.left--;
    }
    if (round.left <= 1 && !round.over) {
      const w = round.apples.find((a) => a.alive);
      w.place = 1;
      round.winner = w.i;
      round.over = true;
      round.events.push({ type: "win", i: w.i });
    }
  }

  // Your apple against another, online, where only yours moves for it (the
  // other's as drawn: the server's say about it comes with a snapshot):
  // put out of it to r apart and, with a bounce e, its speed along the line
  // between bounced as the rules' two-sided bump would (equal weights).
  // x and z name the two coordinates (their speeds "v" + each); e null:
  // pushed apart only. Says whether they touched.
  function collideOne(me, o, r, e, x = "x", z = "z") {
    let nx = me[x] - o[x], nz = me[z] - o[z];
    const d = hypot(nx, nz);
    if (d >= r || d === 0) return false;
    nx /= d;
    nz /= d;
    me[x] = o[x] + nx * r;
    me[z] = o[z] + nz * r;
    if (e == null) return true;
    const vx = "v" + x, vz = "v" + z;
    const closing = (o[vx] - me[vx]) * nx + (o[vz] - me[vz]) * nz;
    if (closing <= 0) return true;
    const j = ((1 + e) * closing) / 2;
    me[vx] += j * nx;
    me[vz] += j * nz;
    return true;
  }

  const RULES_UTIL = { hypot, exp, sin, cos, atan2, acos, lerp, clamp, mulberry32, knockOut, collideOne };
  if (node) module.exports = RULES_UTIL;
  else window.RULES_UTIL = RULES_UTIL;
})();
