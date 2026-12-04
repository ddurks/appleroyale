// Big Apple: a giant frowning apple chases the ten apples round the
// branches at the foot of the tree, and the last one left wins. The apples
// run, jump, charge-jump and stomp by Branch Climber's rules (core.js), on
// the grass and rows of branches up to the canopy, growing out of the
// tree's trunk and the trunks of the trees each side. The Big Apple
// pounces on them from branch to branch, rolls along a branch and off its
// end on down the tree, and stomps out shockwaves along a row (then smashes
// down through its branch), each telegraphed, quicker and nastier as the
// round goes on.
//
// This file is the rules (the stage, the Big Apple, the bots): no Babylon,
// no page, so they run in node (module.exports) and on the server, which
// copies it (as the clouds do, it brings core.js: next to it on the
// server, a folder up here). bigapple-view.js (the drawing) and
// bigapple-online.js (online3d.js's part, and PARTY3D) find them on
// window.BigApple.

(function () {
  "use strict";

  const node = typeof module !== "undefined" && module.exports;
  const CORE = !node ? window.APPLE_CORE : require("fs").existsSync(`${__dirname}/core.js`) ? require("./core.js") : require("../core.js");
  const { C } = CORE;

  // ─── The rules ───────────────────────────────────────────────────────
  // Core units, side on: x right (an apple keeps within ±C.APPLE_X_LIMIT),
  // y up, the grass at y = 0. An apple's y is its middle
  // (C.APPLE_FOOT over its feet).

  const DT = C.DT;
  const N = 10;
  const LEAD = 3; // seconds of 3-2-1 (the apples falling in) before anyone moves
  const XL = C.APPLE_X_LIMIT;
  const FOOT = C.APPLE_FOOT;

  // The stage, as Branch Climber's lobby: the grass at the foot of the
  // tree, and ROWS rows of its bark branches over it, GAP apart (a part
  // charge up from one to the next; a tap doesn't), up to the canopy (CEIL:
  // no apple's leaves go higher). Every branch grows out of a trunk: the
  // tree's in the middle (from TRUNK out), or the trees' at the sides (in
  // from SIDE). Each round has its own (stageOf, from its seed): each side
  // of each row has a branch from its side's trunk, one from the middle,
  // or one of each, of lengths of their own; every branch under a row has
  // one of that row's over it or just aside (REACH), so there's a way up
  // from every branch.
  const ROWS = 4;
  const GAP = 4.8;
  const TRUNK = 0.9; // the middle trunk's branches, from here out
  const SIDE = XL + 1.2; // the side trunks' branches, from here in
  const ROOM = SIDE - TRUNK; // a side of a row, trunk to trunk
  const REACH = 1;
  const CEIL = 24; // the canopy's bottom
  // Where an apple's middle (or the Big Apple's) is over a floor.
  const span = (s) => (s.ground ? [-XL, XL] : [s.x - s.w / 2, s.x + s.w / 2]);

  // A round's stage: its floors by number (the grass is 0: { x, top, w,
  // level (its row), ground }), with `wait` (the floor the Big Apple waits
  // on: one at the top 3 or more long, nearest the middle), `starts` (where the apples
  // start: { x, y, f } each, see below), and the bots' `ways` and `spots`.
  function stageOf(seed) {
    const rng = CORE.mulberry32((seed ^ 0x51ed270b) >>> 0); // (its own dice: the Big Apple's and the bots' aren't touched)
    const tenth = (lo, hi) => Math.round((lo + rng() * (hi - lo)) * 10) / 10;
    const at = (x) => Math.round(x * 100) / 100;
    let S;
    do {
      S = [{ x: 0, top: 0, w: 2 * XL + 1, ground: true, level: 0 }];
      for (let k = 1; k <= ROWS; k++) {
        for (const dir of [-1, 1]) {
          const r = rng();
          const side = r < 0.35 ? tenth(2.4, 4.2) : r < 0.675 ? tenth(3.6, 7) : 0;
          const mid = r < 0.35 ? tenth(2.6, ROOM - side - 2.4) : r < 0.675 ? 0 : tenth(3.6, 7.5);
          const row = [];
          if (side) row.push({ x: at(dir * (SIDE - side / 2)), top: k * GAP, w: side, level: k });
          if (mid) row.push({ x: at(dir * (TRUNK + mid / 2)), top: k * GAP, w: mid, level: k });
          S.push(...(dir < 0 ? row : row.reverse()));
        }
      }
    } while (!climbable(S));
    const tops = S.filter((s) => s.level === ROWS && s.w >= 3);
    S.wait = S.indexOf(tops.reduce((a, b) => (Math.abs(b.x) - b.w / 2 < Math.abs(a.x) - a.w / 2 - 1e-9 ? b : a)));
    S.starts = startsOf(S, rng);
    S.ways = waysOf(S);
    S.spots = spotsOf(S);
    return S;
  }

  // Whether there's a way up from every branch (one over it, or just
  // aside), and somewhere long enough at the top for the Big Apple.
  function climbable(S) {
    const gap = (s, q) => Math.max(span(q)[0] - span(s)[1], span(s)[0] - span(q)[1]);
    for (const s of S) if (!s.ground && s.level < ROWS && !S.some((q) => q.level === s.level + 1 && gap(s, q) <= REACH)) return false;
    return S.some((s) => s.level === ROWS && s.w >= 3);
  }

  // Where the apples start: on the grass or any branch, the grass as likely
  // as a row, each well apart from the others, none on the Big Apple's
  // branch or near it (it waits there through the 3-2-1).
  function startsOf(S, rng) {
    const out = [];
    const w = S[S.wait];
    for (let tries = 0, apart = 3; out.length < N; tries++) {
      if (tries > 100) (apart -= 0.25), (tries = 0);
      const lv = Math.floor(rng() * (ROWS + 1));
      const row = S.filter((s) => s.level === lv);
      const s = row[Math.floor(rng() * row.length)];
      const f = S.indexOf(s);
      const [lo, hi] = span(s);
      const x = Math.round(lerp(Math.max(lo, -XL) + 0.5, Math.min(hi, XL) - 0.5, rng()) * 100) / 100;
      const y = s.top + FOOT;
      if (f === S.wait || Math.hypot(x - w.x, y - Y(S, S.wait)) < CR + 3) continue;
      if (out.some((p) => Math.hypot(p.x - x, p.y - y) < apart)) continue;
      out.push({ x, y, f });
    }
    return out;
  }

  // The Big Apple: a circle BR across its middle (BR over a branch it's on).
  // An apple whose middle comes within CR of its middle is crushed while it
  // comes down on it or rolls, pushed aside otherwise. Drawn, its leaves
  // stand 2.88 BR over its feet: under the branches of the row over it
  // (their bark PLATFORM_D thick) on any branch, rolling too.
  const BR = 1.4;
  const CR = BR + 0.45;
  const Y = (S, f) => S[f].top + BR; // its middle, on floor f
  const EDGE = XL - BR + 0.3; // how far out it goes (so the side isn't safe)
  const LEAP = 4.6; // a pounce: up to this over its mark…
  const RISE = 0.45; // …in this long, hanging there through its telegraph…
  const FALL = 0.25; // …then down
  const G = 40; // falling off a branch's end, or down through one
  const STOMP_GAP = 0.6; // a stomp's hops, one wave each
  const HOP_H = 1.8;
  const PAUSE = 0.45; // a roll back along the bottom: the stop first
  // Shockwaves run along a row both ways, from under the Big Apple's rim
  // (on through the gaps: the whole row shakes): an apple standing on that
  // row (or coming down on it, its feet under WAVE_H over it) within WAVE_W
  // of one is crushed. Jumping, or on another row, it's safe.
  const WAVE_H = 0.7;
  const WAVE_W = 0.6;
  const WAVE_END = XL + 1.5;
  const PUSH_V = 4; // pushed aside, as a side bounce

  // Getting worse as the round goes on (t, seconds of play): the telegraph
  // (never under 0.7 s: what can be seen of it through 100 ms of lag is
  // still more than half a second), the rest after each attack, the roll's
  // and the waves' speeds, how many waves a stomp makes, a roll there and
  // back along the bottom, pounces that send out waves.
  const teleAt = (t) => Math.max(0.7, 1.15 - 0.007 * t);
  const restAt = (t) => Math.max(0.35, 1.55 - 0.015 * t);
  const rollV = (t) => Math.min(11, 7 + 0.05 * t);
  const waveV = (t) => Math.min(11, 8 + 0.04 * t);
  const stomps = (t) => 1 + (t > 20) + (t > 45);
  const rollPasses = (t) => (t > 40 ? 2 : 1);
  const slamWaves = (t) => t > 30;
  const FIRST = ["slam", "stomp", "roll"]; // the round's first three, one of each
  const MAX_T = 180; // play this long and the highest apple wins

  const KINDS = ["rest", "slam", "roll", "stomp"];
  // An attack: { kind, t0 (on the round's clock), x0, f0 (where it starts:
  // its middle's x, and the floor under it), x1, f1 (a slam's mark; a
  // stomp's floor after it, the next under f0 once it's smashed through;
  // a roll's way, ±1, in x1), n (a roll's passes along the bottom, a
  // stomp's waves; a slam's 1 with waves), tele, rest, v (its waves' or
  // roll's speed) }. Where the Big Apple is at any moment is worked out
  // from it alone (pose), so the page can draw it at the time it likes.
  const ATTACK = ["kind", "t0", "x0", "f0", "x1", "f1", "n", "tele", "rest", "v"];

  const lerp = (a, b, f) => a + (b - a) * f;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // The highest floor at or under height `top` with x over it.
  function floorUnder(S, x, top) {
    let best = 0;
    S.forEach((s, i) => {
      const [lo, hi] = span(s);
      if (x >= lo && x <= hi && s.top <= top + 1e-9 && s.top > S[best].top) best = i;
    });
    return best;
  }

  // A roll's way: along its floor to the end (or the side), off it and
  // down onto whatever's under it, on the same way, and so on to the
  // bottom; along that to the side, and back n - 1 times. Pieces: { kind
  // (roll, fall, pause), t (from the roll's start), d (how long), x0, x1
  // (a roll's ends), f (the floor it's on, or falls to), y0 and vx (a
  // fall's), landed (a roll's, just down from a fall) }.
  function rollPath(S, at) {
    if (at.path) return at.path;
    const path = [];
    let x = at.x0;
    let f = at.f0;
    let dir = at.x1 < 0 ? -1 : 1;
    let passes = at.n;
    let t = 0;
    for (let guard = 0; guard < 24; guard++) {
      const s = S[f];
      const [lo, hi] = span(s);
      const end = dir > 0 ? Math.min(hi, EDGE) : Math.max(lo, -EDGE);
      const d = Math.abs(end - x) / at.v;
      if (d > 0) path.push({ kind: "roll", t, d, x0: x, x1: end, f, landed: path.length > 0 && path[path.length - 1].kind === "fall" });
      t += d;
      x = end;
      if (s.ground) {
        if (--passes <= 0) break;
        path.push({ kind: "pause", t, d: PAUSE, x0: x, x1: x, f });
        t += PAUSE;
        dir = -dir;
        continue;
      }
      // Off the end; at the side it drops straight down, turned back.
      const wall = Math.abs(end) >= EDGE - 1e-9;
      const vx = wall ? 0 : dir * at.v;
      if (wall) dir = end > 0 ? -1 : 1;
      let g = 0;
      let d2 = Math.sqrt((2 * s.top) / G);
      for (let k = 1; k < S.length; k++) {
        const q = S[k];
        if (q.top >= s.top - 1e-9 || (g && q.top <= S[g].top)) continue;
        const df = Math.sqrt((2 * (s.top - q.top)) / G);
        const xl = clamp(x + vx * df, -EDGE, EDGE);
        const [ql, qh] = span(q);
        if (xl >= ql && xl <= qh) (g = k), (d2 = df);
      }
      path.push({ kind: "fall", t, d: d2, x0: x, vx, y0: Y(S, f), f: g });
      t += d2;
      x = clamp(x + vx * d2, -EDGE, EDGE);
      f = g;
    }
    path.time = t;
    path.end = { x, f };
    Object.defineProperty(at, "path", { value: path }); // (worked out once an attack; not one of its fields)
    return path;
  }

  const dropTime = (S, at) => (at.f1 === at.f0 ? 0 : Math.sqrt((2 * (Y(S, at.f0) - Y(S, at.f1))) / G));

  // How long an attack lasts, its rest at the end included.
  function length(S, at) {
    if (at.kind === "slam") return at.tele + FALL + at.rest;
    if (at.kind === "roll") return at.tele + rollPath(S, at).time + at.rest;
    if (at.kind === "stomp") return at.tele + (at.n - 1) * STOMP_GAP + dropTime(S, at) + at.rest;
    return at.rest;
  }

  // Where an attack leaves the Big Apple: { x, f }.
  function endOf(S, at) {
    if (at.kind === "slam") return { x: at.x1, f: at.f1 };
    if (at.kind === "roll") return rollPath(S, at).end;
    if (at.kind === "stomp") return { x: at.x0, f: at.f1 };
    return { x: at.x0, f: at.f0 };
  }

  // A pounce's height, its middle hung over its mark.
  const apexOf = (S, at) => Y(S, at.f1) + LEAP;

  // Where the Big Apple is, t into the round, in attack `at`: its middle
  // (x, y), the floor it's on or over (f), whether it crushes (harm), and
  // for the drawing: `rolling`, how far through a telegraph it is (`wind`,
  // 0 to 1), `air` (off its branch), `land` (just landed: seconds since).
  function pose(S, at, t) {
    const s = t - at.t0;
    const p = { x: at.x0, y: Y(S, at.f0), f: at.f0, harm: false, rolling: false, wind: 0, air: false, land: Infinity, kind: at.kind };
    if (at.kind === "slam") {
      const top = apexOf(S, at);
      if (s < RISE) {
        const u = Math.max(0, s / RISE);
        p.x = lerp(at.x0, at.x1, u);
        p.y = lerp(Y(S, at.f0), top, 1 - (1 - u) * (1 - u)) + 2 * Math.sin(Math.PI * u); // (a leap: up and over)
        p.air = true;
      } else if (s < at.tele + FALL) {
        p.x = at.x1;
        const u = Math.max(0, (s - at.tele) / FALL);
        p.y = top - LEAP * u * u;
        p.harm = s >= at.tele;
        p.air = true;
        p.f = at.f1;
      } else {
        p.x = at.x1;
        p.y = Y(S, at.f1);
        p.f = at.f1;
        p.land = s - at.tele - FALL;
      }
      p.wind = clamp(s / at.tele, 0, 1);
    } else if (at.kind === "roll") {
      p.wind = clamp(s / at.tele, 0, 1);
      if (s >= at.tele) {
        const path = rollPath(S, at);
        const r = s - at.tele;
        let seg = path[0];
        for (const q of path) if (q.t <= r) seg = q;
        if (seg && r < path.time) {
          const u = Math.min(r - seg.t, seg.d);
          p.f = seg.f;
          if (seg.kind === "fall") {
            p.x = clamp(seg.x0 + seg.vx * u, -EDGE, EDGE);
            p.y = seg.y0 - 0.5 * G * u * u;
            p.air = true;
          } else {
            p.x = lerp(seg.x0, seg.x1, seg.d ? u / seg.d : 1);
            p.y = Y(S, seg.f);
            if (seg.landed) p.land = r - seg.t;
          }
          p.harm = p.rolling = seg.kind !== "pause";
        } else {
          const e = path.end;
          [p.x, p.y, p.f] = [e.x, Y(S, e.f), e.f];
        }
      }
    } else if (at.kind === "stomp") {
      if (s >= at.tele) {
        const k = Math.floor((s - at.tele) / STOMP_GAP);
        const u = (s - at.tele - k * STOMP_GAP) / STOMP_GAP;
        if (k < at.n - 1) {
          p.y += HOP_H * Math.sin(Math.PI * u);
          p.air = true;
          if (u < 0.15) p.land = u * STOMP_GAP;
        } else {
          // The last: it lands (and through a branch, on down to the next).
          const r = s - at.tele - (at.n - 1) * STOMP_GAP;
          const d = dropTime(S, at);
          if (r < d) {
            p.y = Y(S, at.f0) - 0.5 * G * r * r;
            p.harm = p.air = true;
            p.f = at.f1;
            if (r < 0.15) p.land = r;
          } else {
            p.y = Y(S, at.f1);
            p.f = at.f1;
            p.land = r - d;
          }
        }
      }
      p.wind = clamp(s / at.tele, 0, 1);
    }
    return p;
  }

  // When attack `at` sends out its waves (on the round's clock), and from
  // where: [{ t0, x, lv (the row) }] (each a pair, one each way).
  function waveTimes(S, at) {
    const lv = (f) => S[f].level;
    if (at.kind === "stomp") {
      const out = Array.from({ length: at.n }, (_, k) => ({ t0: at.t0 + at.tele + k * STOMP_GAP, x: at.x0, lv: lv(at.f0) }));
      if (at.f1 !== at.f0) out.push({ t0: at.t0 + at.tele + (at.n - 1) * STOMP_GAP + dropTime(S, at), x: at.x0, lv: lv(at.f1) });
      return out;
    }
    if (at.kind === "slam" && at.n) return [{ t0: at.t0 + at.tele + FALL, x: at.x1, lv: lv(at.f1) }];
    return [];
  }

  // A wave's front at time t (it set off at t0 from x0, going dir at v).
  const waveX = (w, t) => w.x0 + w.dir * w.v * (t - w.t0);

  // Whether an apple at (x, y) stands on row lv, as a wave sees it: on it,
  // or just over it and not on its way up (vy, from it or up through it).
  function onRow(S, x, y, lv, vy = 0) {
    const feet = y - FOOT;
    if (vy > 4) return false;
    for (const s of S) {
      if (s.level !== lv) continue;
      const [lo, hi] = span(s);
      if (x >= lo && x <= hi && feet > s.top - 0.05 && feet < s.top + WAVE_H) return true;
    }
    return false;
  }

  // The top of the view, solid: an apple's leaves stop there.
  function cap(a) {
    const top = CEIL - C.APPLE_TOP;
    if (a.y > top) {
      a.y = top;
      if (a.vy > 0) a.vy = 0;
    }
  }

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each apple,
    // null for one played by hand.
    constructor(seed, levels) {
      this.seed = seed >>> 0;
      this.rng = CORE.mulberry32(this.seed); // the Big Apple's
      this.botRng = CORE.mulberry32(this.seed ^ 0x9e3779b9); // the bots' (so who's a bot doesn't change the Big Apple's dice)
      this.t = -LEAD;
      this.over = false;
      this.winner = -1;
      this.events = []; // what happened, for the drawing: { type, i, j, ... }
      this.left = N;
      this.core = new CORE.Round({ seed: this.seed }); // (in its lobby phase throughout: apples, platforms and stomps, no more)
      const S = (this.S = stageOf(this.seed));
      this.platforms = S.map((s, i) => {
        const b = this.core._branch(s.x, s.top - C.BRANCH_HALF_THICK, s.w);
        b.solid = b.ground = !!s.ground;
        b.stage = i;
        return b;
      });
      this.apples = levels.map((level, i) => {
        const at = S.starts[i];
        const a = new CORE.Apple(i, at.x, S[at.f].top + FOOT);
        a.z = 0; // (online3d.js eases x, y and z)
        a.grounded = true;
        a.standingBranch = this.platforms[at.f];
        a.facing = a.x < 0 ? 1 : -1;
        a.bot = level === null ? null : newBot(level, this.botRng);
        a.place = 0;
        this.core.apples.push(a);
        return a;
      });
      this.attack = { kind: "rest", t0: -LEAD, x0: S[S.wait].x, f0: S.wait, x1: 0, f1: S.wait, n: 0, tele: 0, rest: LEAD + 1, v: 0 };
      this.next = 0; // attacks so far
      this.kinds = []; // the last ones' kinds
      this.waves = []; // { x0, dir, v, t0, lv }
    }

    // The Big Apple now.
    boss() {
      return pose(this.S, this.attack, this.t);
    }

    // One step of 1/60 s. inputs[i]: { x, z, button } for each apple played
    // by hand (x the stick's; z not used); bots think for themselves.
    step(inputs = []) {
      this.t += DT;
      const t = this.t;
      if (!this.over && t >= this.attack.t0 + length(this.S, this.attack)) this._nextAttack();
      const prev = this.boss();
      const play = t >= 0 && !this.over;
      const ev = this.core.step((a) => {
        if (!play) return undefined;
        if (a.bot) return botThink(this, a);
        const inp = inputs[a.index];
        return inp ? { move: inp.x, button: !!inp.button } : undefined;
      });
      for (const a of this.apples) if (a.alive) cap(a);
      for (const e of ev) if (e.type === "stomp") this.events.push({ type: "stomp", i: e.upper, j: e.lower, pound: e.pound });
      if (this.over) return;
      // Waves sent out this step.
      for (const w of waveTimes(this.S, this.attack)) {
        if (w.t0 > t - DT && w.t0 <= t) {
          const v = this.attack.v;
          for (const dir of [-1, 1]) this.waves.push({ x0: w.x + dir * (BR - 0.3), dir, v, t0: w.t0, lv: w.lv });
          this.events.push({ type: "wave" });
        }
      }
      this.waves = this.waves.filter((w) => Math.abs(waveX(w, t)) < WAVE_END);
      this._crush(prev, this.boss());
      if (this.left <= 1 || t >= MAX_T) this._end();
    }

    // One step of the lobby (online), before the round (whose clock waits at
    // -LEAD): everyone played by hand moves as in the round, the Big Apple
    // waiting (no more than in the way).
    lobby(inputs = []) {
      const ev = this.core.step((a) => {
        const inp = a.bot ? null : inputs[a.index];
        return inp ? { move: inp.x, button: !!inp.button } : undefined;
      });
      for (const a of this.apples) cap(a);
      for (const e of ev) if (e.type === "stomp") this.events.push({ type: "stomp", i: e.upper, j: e.lower, pound: e.pound });
      this._crush(this.boss(), this.boss());
    }

    // Whoever the Big Apple or a wave catches is out; whoever's in its way
    // otherwise is pushed aside.
    _crush(prev, b) {
      const t = this.t;
      const out = [];
      for (const a of this.apples) {
        if (!a.alive) continue;
        // (Its path this step, from where it was: a pounce comes down a long way in one.)
        const swept = b.harm && prev.x === b.x && prev.y > b.y;
        const dx = a.x - b.x;
        const dy = a.y - (swept ? clamp(a.y, b.y, prev.y) : b.y);
        const d = Math.hypot(dx, dy);
        if (d < CR && b.harm) out.push([a, b.kind]);
        else if (d < CR) {
          const side = dx > 0 || (dx === 0 && a.index % 2) ? 1 : -1;
          a.x = clamp(b.x + side * Math.sqrt(CR * CR - dy * dy), -XL, XL);
          a.bounceVx = side * PUSH_V;
        } else if (this.waves.some((w) => w.t0 < t && Math.abs(a.x - waveX(w, t)) < WAVE_W && onRow(this.S, a.x, a.y, w.lv, a.grounded ? 0 : a.vy))) out.push([a, "wave"]);
      }
      // All at once, so apples crushed together share a place; the last
      // ones crushed together leave the one the Big Apple came to last.
      if (out.length && out.length >= this.left) out.pop();
      const place = this.left;
      for (const [a, how] of out) {
        a.alive = false;
        a.place = place;
        this.left--;
        this.events.push({ type: "crush", i: a.index, how });
      }
    }

    _end() {
      let w = null;
      for (const a of this.apples) if (a.alive && (!w || a.y > w.y)) w = a;
      this.winner = w.index;
      w.place = 1;
      this.over = true;
      this.events.push({ type: "win", i: w.index });
    }

    // The next attack, from where the last left the Big Apple, at the apple
    // it's after (_target): a pounce onto it, a roll its way along the
    // branch and on down, a stomp along the row (and down through the
    // branch). One of each to begin with, then more often what suits where
    // they are (never three alike running), each as hard as the round's got.
    _nextAttack() {
      const S = this.S;
      const last = this.attack;
      const t0 = last.t0 + length(S, last);
      const t = Math.max(0, t0);
      const { x: x0, f: f0 } = endOf(S, last);
      const goal = this._target(x0, f0);
      const lv = S[f0].level;
      const glv = S[goal.f].level;
      const same = glv === lv && Math.abs(goal.x - x0) > 2;
      const below = glv < lv;
      let kind = FIRST[this.next];
      if (!kind) {
        const roll = this.rng();
        const pRoll = same ? 0.4 : below ? 0.25 : 0.08;
        const pStomp = glv === lv ? 0.3 : below ? 0.2 : 0.08;
        kind = roll < pRoll ? "roll" : roll < pRoll + pStomp ? "stomp" : "slam";
        const [k1, k2] = this.kinds.slice(-2);
        if (k1 === kind && k2 === kind) kind = kind === "slam" ? (below || same ? "roll" : "stomp") : "slam";
      }
      const at = { kind, t0, x0, f0, x1: x0, f1: f0, n: 1, tele: teleAt(t), rest: restAt(t), v: 0 };
      if (kind === "slam") {
        const [lo, hi] = span(S[goal.f]);
        at.x1 = Math.round(clamp(goal.x + (this.rng() * 2 - 1) * 0.6, Math.max(lo + 0.4, -EDGE), Math.min(hi - 0.4, EDGE)) * 100) / 100;
        at.f1 = goal.f;
        at.n = slamWaves(t) ? 1 : 0;
        at.v = waveV(t);
      } else if (kind === "roll") {
        at.x1 = goal.x > x0 || (goal.x === x0 && this.rng() < 0.5) ? 1 : -1;
        at.n = rollPasses(t);
        at.v = rollV(t);
      } else {
        at.n = stomps(t);
        at.v = waveV(t);
        at.f1 = S[f0].ground ? f0 : floorUnder(S, x0, S[f0].top - 0.1);
      }
      this.attack = at;
      this.next++;
      this.kinds.push(kind);
    }

    // The apple it's after, and where: { x, f } (the floor under it). Near
    // ones and bunches most likely, but never for certain.
    _target(x0, f0) {
      let best = null;
      let bestScore = -Infinity;
      for (const a of this.apples) {
        if (!a.alive) continue;
        const f = floorOf(this.S, a);
        const d = Math.hypot(a.x - x0, a.y - FOOT - this.S[f0].top);
        let score = -0.15 * d + this.rng() * 2.5;
        for (const o of this.apples) if (o !== a && o.alive && Math.hypot(o.x - a.x, o.y - a.y) < CR + 0.5) score += 0.8;
        if (score > bestScore) (bestScore = score), (best = { x: a.x, f });
      }
      return best || { x: x0, f: f0 };
    }
  }

  // The floor an apple's on (or over).
  const floorOf = (S, a) => (a.grounded && a.standingBranch ? a.standingBranch.stage : floorUnder(S, a.x, a.y - FOOT));

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot keeps away from the Big Apple, round the tree: now and then (its
  // level's `think`) it weighs every spot on every branch (how soon the
  // attack under way gets there, how near the Big Apple will be after it,
  // the others about, how long it takes to get there) and makes its way to
  // the best: up to a branch (a charge just enough), off one's end, or a
  // hop across a gap. As a player does, it hops a wave coming along its
  // row, and jumps high over a roll it can't get out of the way of; minding
  // its way (`care`), it doesn't jump, drop or walk into the Big Apple's
  // way, and steers clear of it in the air. Easy sees the attacks late,
  // weighs sloppily, often forgets to mind its way or to jump a roll, and
  // misses hops; Hard is quick and exact.

  const LEVELS = [
    { think: 0.5, late: 0.4, miss: 0.3, noise: 0.15, fuzz: 3, margin: 0, care: 0.5, over: 0.65 },
    { think: 0.25, late: 0.18, miss: 0.1, noise: 0.08, fuzz: 1.5, margin: 0.2, care: 0.8, over: 0.85 },
    { think: 0.1, late: 0.04, miss: 0.01, noise: 0.03, fuzz: 0.6, margin: 0.35, care: 1, over: 1 },
  ];

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, next: rng() * 0.3, goal: null, track: [], hold: 0, held: 0, cool: 0, air: null, flew: false, waveSeen: -1, waveJump: null, seen: null, careful: false, over: false, whim: [], whimT: 0 };
  }

  // How soon (seconds from now, up to `horizon`) a wave comes past x on row
  // lv: those on their way, and (seen) the attack's to come.
  function waveIn(round, lv, x, seen, horizon) {
    const t = round.t;
    const at = round.attack;
    const ws = round.waves.filter((w) => w.lv === lv);
    if (seen) for (const w of waveTimes(round.S, at)) if (w.t0 > t && w.lv === lv) for (const dir of [-1, 1]) ws.push({ x0: w.x + dir * (BR - 0.3), dir, v: at.v, t0: w.t0 });
    let soon = Infinity;
    for (const w of ws) {
      const gap = (x - waveX(w, Math.max(t, w.t0))) * w.dir;
      if (gap < -WAVE_W) continue;
      soon = Math.min(soon, Math.max(0, gap - WAVE_W) / w.v + Math.max(0, w.t0 - t));
    }
    return soon <= horizon ? soon : Infinity;
  }

  // The charge (seconds held) whose jump lifts an apple's feet h.
  function holdFor(h) {
    const v = Math.sqrt(2 * -C.SCENE_GRAVITY * Math.max(0.1, h));
    const f = clamp((v / C.JUMP_IMPULSE - 1) / C.CHARGE_BONUS, 0, 1);
    return f > 0 ? C.CHARGE_TAP + f * (C.CHARGE_TIME - C.CHARGE_TAP) + DT : DT;
  }

  // The ways from each floor of a stage to others, worked out once: [{ type
  // (climb: a charge straight up; drop: off its end; hop: across a gap in
  // its row), to, x (where to set off from), dir (a drop's or hop's way),
  // air (where to steer to in the air), cost (seconds, besides the walk) }].
  const waysOf = (S) => S.map((s, i) => {
    const [lo, hi] = span(s);
    const out = [];
    S.forEach((q, j) => {
      const [ql, qh] = span(q);
      if (q.level === s.level + 1) {
        // Straight up from where they overlap, or from the end nearest and steering in.
        const a = Math.max(lo + 0.3, ql + 0.6);
        const b = Math.min(hi - 0.3, qh - 0.6);
        if (a <= b) out.push({ type: "climb", to: j, x: (a + b) / 2, air: (a + b) / 2, cost: 0.9 });
        else if (a - b < 2.5) {
          const x = ql + 0.6 > hi - 0.3 ? hi - 0.3 : lo + 0.3;
          out.push({ type: "climb", to: j, x, air: clamp(x, ql + 0.8, qh - 0.8), cost: 1 });
        }
      }
      if (q.level === s.level && j !== i && !s.ground) {
        const gap = ql > hi ? ql - hi : lo > qh ? lo - qh : Infinity;
        if (gap < 4) {
          const dir = ql > hi ? 1 : -1;
          out.push({ type: "hop", to: j, x: dir > 0 ? hi - 0.5 : lo + 0.5, dir, air: dir > 0 ? ql + 1 : qh - 1, cost: 0.6 });
        }
      }
    });
    if (!s.ground) {
      for (const dir of [-1, 1]) {
        const e = dir > 0 ? hi : lo;
        if (Math.abs(e) > XL - 0.2) continue; // (no walking off at the side)
        const j = floorUnder(S, clamp(e + dir * 0.6, -XL, XL), s.top - 0.1);
        const [ql, qh] = span(S[j]);
        out.push({ type: "drop", to: j, x: e - dir * 0.3, dir, air: clamp(e + dir * 1.2, ql + 0.5, qh - 0.5), cost: 0.5 });
      }
    }
    return out;
  });

  // The spots a bot weighs: along each floor, about a unit apart.
  function spotsOf(S) {
    const out = [];
    S.forEach((s, f) => {
      const [lo, hi] = span(s);
      const k = Math.max(1, Math.round(hi - lo - 0.8));
      for (let i = 0; i <= k; i++) out.push({ x: lerp(lo + 0.4, hi - 0.4, i / k), f, y: s.top + FOOT });
    });
    return out;
  }

  // From floor f at x: how soon each floor can be got to (seconds), where
  // it's arrived at, and the first way there.
  function routes(S, f, x) {
    const n = S.length;
    const time = new Array(n).fill(Infinity);
    const at = new Array(n).fill(x);
    const first = new Array(n).fill(null);
    const done = new Array(n).fill(false);
    time[f] = 0;
    for (;;) {
      let i = -1;
      for (let k = 0; k < n; k++) if (!done[k] && time[k] < Infinity && (i < 0 || time[k] < time[i])) i = k;
      if (i < 0) break;
      done[i] = true;
      for (const w of S.ways[i]) {
        const tt = time[i] + Math.abs(w.x - at[i]) / C.MOVE_SPEED + w.cost;
        if (tt < time[w.to]) {
          time[w.to] = tt;
          at[w.to] = w.air;
          first[w.to] = i === f ? w : first[i];
        }
      }
    }
    return { time, at, first };
  }

  // Where the Big Apple crushes over the next `horizon` seconds of its
  // attack: [{ t (on the round's clock), x, y }].
  function track(round, horizon) {
    const out = [];
    for (let s = 0; s <= horizon + 1e-9; s += 0.05) {
      const p = pose(round.S, round.attack, round.t + s);
      if (p.harm) out.push({ t: round.t + s, x: p.x, y: p.y, air: p.air });
    }
    return out;
  }

  // How soon (seconds from now) the Big Apple crushes whatever's at (x, y)
  // if it stays there, by a track; Infinity if it doesn't.
  function crushIn(tr, now, x, y, pad) {
    const p = crushBy(tr, now, x, y, pad);
    return p ? Math.max(0, p.t - now) : Infinity;
  }
  function crushBy(tr, now, x, y, pad) {
    for (const p of tr) if (p.t >= now - 0.05 && Math.hypot(x - p.x, y - p.y) < CR + pad) return p;
    return null;
  }

  // Whether a jump from (x0, y0) to (x1, y1), from `start` seconds from now
  // for `dur`, keeps out of the Big Apple's way, by a track.
  function flightSafe(tr, now, x0, y0, x1, y1, start, dur) {
    for (let k = 0; k <= 6; k++) {
      const u = k / 6;
      const x = lerp(x0, x1, u);
      const y = lerp(y0, y1, u) + 1.5 * Math.sin(Math.PI * u);
      const at = now + start + dur * u;
      for (const p of tr) if (Math.abs(p.t - at) < 0.12 && Math.hypot(x - p.x, y - p.y) < CR + 0.5) return false;
    }
    return true;
  }

  // The charge to jump over a roll with, held from now, that coming in
  // `hit` seconds at v: the longest that's up out of its way as it comes
  // and still up as it goes by (0 for none).
  function overRoll(hit, v) {
    const pass = (2 * CR) / v;
    const need = 2 * BR + 0.45 - FOOT + 0.15; // (its feet over the Big Apple's reach)
    for (let h = C.CHARGE_TIME + DT; h >= 0.25; h -= DT) {
      const f = clamp((h - C.CHARGE_TAP) / (C.CHARGE_TIME - C.CHARGE_TAP), 0, 1);
      const u = C.JUMP_IMPULSE * (1 + C.CHARGE_BONUS * f);
      const disc = u * u + 2 * C.SCENE_GRAVITY * need;
      if (disc <= 0) break;
      const up = (u - Math.sqrt(disc)) / -C.SCENE_GRAVITY;
      const down = (u + Math.sqrt(disc)) / -C.SCENE_GRAVITY;
      const s = hit - h - DT; // (from its launch to the roll's coming)
      if (s >= up && s + pass <= down) return h;
    }
    return 0;
  }

  // Nobody just over a (rising into one is being stomped on).
  function clearAbove(round, a) {
    for (const o of round.apples) if (o !== a && o.alive && !o.grounded && Math.abs(o.x - a.x) < 1.9 && o.y > a.y + 0.3 && o.y < a.y + 7) return false;
    return true;
  }

  function botThink(round, a) {
    const S = round.S;
    const b = a.bot;
    const p = b.p;
    const at = round.attack;
    const t = round.t;
    let button = false;

    // A jump under way: held for its charge, then let go.
    if (b.cool > 0) b.cool -= DT;
    if (b.hold > 0) {
      b.held += DT;
      if (!a.grounded && b.held > 2 * DT) b.hold = 0; // (knocked off meanwhile)
      else if (b.held < b.hold - 1e-9 && !(a.grounded && b.held > DT && waveIn(round, S[floorOf(S, a)].level, a.x, b.seen === at, 0.15) < Infinity)) button = true; // (let go early as a wave comes)
      else (b.hold = 0), (b.cool = 0.15); // let go (and kept off a moment: a release is a step with it up)
    }
    const ready = b.hold <= 0 && b.cool <= 0 && !a.charging;
    if (!a.grounded) b.flew = true;
    else if (b.flew) (b.flew = false), (b.air = null); // (landed)
    const f = floorOf(S, a);
    const lv = S[f].level;
    // (It sees an attack only once it's been going a moment, and thinks again then.)
    if (b.seen !== at && t - at.t0 >= p.late) {
      b.seen = at;
      b.next = 0;
      b.careful = b.rng() < p.care; // (minding its way about, this attack: Hard always does)
      b.over = b.rng() < p.over; // (jumping its roll if it must)
    }
    const seen = b.seen === at;
    const care = seen && b.careful;

    // Waves: a hop as one comes along its row (on it, not already jumping).
    if (a.grounded && ready && onRow(S, a.x, a.y, lv)) {
      const soon = round.waves.filter((w) => w.lv === lv);
      if (seen) for (const w of waveTimes(S, at)) if (w.t0 > t && w.lv === lv) for (const dir of [-1, 1]) soon.push({ x0: w.x + dir * (BR - 0.3), dir, v: at.v, t0: w.t0, lv });
      for (const w of soon) {
        const gap = (a.x - waveX(w, t)) * w.dir; // ahead of it
        if (gap < -WAVE_W) continue;
        const tc = (gap - WAVE_W) / (w.v + Math.abs(a.vx)) + Math.max(0, w.t0 - t);
        const key = w.t0 * 3 + w.dir;
        if (b.waveSeen !== key) {
          b.waveSeen = key;
          b.waveJump = b.rng() < p.miss ? -1 : 0.2 + (b.rng() * 2 - 1) * p.noise;
        }
        if (b.waveJump > 0 && tc <= b.waveJump) {
          b.hold = 2 * DT;
          b.held = 0;
          button = true;
          break;
        }
      }
    }

    b.next -= DT;
    if (b.next <= 0 || !b.goal) {
      b.next = p.think * (0.7 + 0.6 * b.rng());
      b.goal = plan(round, a, b, p, f, seen);
    }
    const tr = b.track;
    const goal = b.goal;
    let tx = goal.x;
    if (!a.grounded) {
      tx = b.air !== null ? b.air : goal.x;
      // Steering clear of the Big Apple coming down near it.
      if (care) for (const q of tr) {
        if (q.t < t || q.t > t + 1 || Math.abs(q.x - a.x) > CR + 1.2 || Math.abs(q.y - a.y) > CR + 2.5) continue;
        let side = a.x > q.x || (a.x === q.x && a.index % 2) ? 1 : -1;
        if (Math.abs(q.x + side * (CR + 2)) > XL - 0.3) side = -side;
        tx = q.x + side * (CR + 3);
        break;
      }
    } else if (goal.f !== f && !button && b.hold <= 0) {
      const way = routes(S, f, a.x).first[goal.f];
      if (way) {
        const to = S[way.to];
        // Not into the Big Apple's way, nor setting off from it; not as a wave comes.
        const go = way.type === "climb" ? holdFor(to.top - S[f].top + 0.9) : 0;
        const safe =
          !care || crushIn(tr, t, way.air, to.top + FOOT, 0.5) > 1.2 &&
          crushIn(tr, t, a.x, a.y, 0.4) > go + 0.5 &&
          waveIn(round, lv, a.x, seen, go + 0.25) === Infinity &&
          waveIn(round, to.level, way.air, seen, 1.2) === Infinity &&
          flightSafe(tr, t, way.type === "drop" ? way.x + way.dir * 0.5 : a.x, a.y, way.air, to.top + FOOT, go + (way.type === "drop" ? Math.abs(way.x - a.x) / C.MOVE_SPEED : 0.03), 0.8);
        if (way.type === "climb") {
          tx = way.x;
          if (Math.abs(a.x - way.x) < 0.35 && ready && safe && clearAbove(round, a)) {
            b.hold = go;
            b.held = 0;
            button = true;
            b.air = way.air;
          }
        } else if (way.type === "drop") {
          tx = safe ? way.x + way.dir * 3 : a.x;
          b.air = way.air;
        } else {
          tx = way.air;
          if ((a.x - way.x) * way.dir > -0.2 && ready && safe) {
            b.hold = DT;
            b.held = 0;
            button = true;
            b.air = way.air;
          }
        }
      }
    }
    // Rolled at with nowhere to go: over it, a full charge (or a hop, too late for that).
    if (seen && b.over && at.kind === "roll" && a.grounded && ready && !button) {
      const by = crushBy(tr, t, a.x, a.y, 0.1);
      const down = by && tr.some((q) => q.air && q.t > by.t - 1 && q.t < by.t + 0.5 && Math.abs(q.x - a.x) < CR + 1.5); // (not jumping up into it coming down)
      const h = by && !down ? overRoll(by.t - t - (b.rng() * 2 - 1) * p.noise, at.v) : 0;
      if (h && clearAbove(round, a)) {
        b.hold = h;
        b.held = 0;
        button = true;
        b.air = a.x;
      }
    }
    const dx = tx - a.x;
    let move = Math.abs(dx) < 0.2 ? 0 : clamp(dx / 0.8, -1, 1);
    // Not walking into its way.
    if (care && a.grounded && move && crushIn(tr, t, a.x + Math.sign(move) * 1.2, a.y, 0.3) < 0.9 && crushIn(tr, t, a.x, a.y, 0.3) === Infinity) move = 0;
    // Out from under an apple coming down on it (a stomp knocks it down).
    if (a.grounded && !a.charging && b.hold <= 0) {
      for (const o of round.apples) {
        if (o === a || !o.alive || o.grounded || o.vy > 2 || Math.abs(o.x - a.x) > 1.9 || o.y < a.y + 0.5 || o.y > a.y + 5) continue;
        move = o.x > a.x || (o.x === a.x && a.index % 2) ? -1 : 1;
        if (Math.abs(a.x + move) > XL - 0.3) move = -move;
        break;
      }
    }
    // In the air, a bot never presses (that's a slam of its own, straight down).
    if (!a.grounded && b.hold <= 0) button = false;
    return { move, button };
  }

  // Where a bot's after, thought over now and then: { x, f }.
  function plan(round, a, b, p, f, seen) {
    const t = round.t;
    const tr = (b.track = track(round, 3));
    const at = round.attack;
    const S = round.S;
    const r = routes(S, f, a.x);
    const end = endOf(S, at);
    const ey = Y(S, end.f);
    const ahead = seen ? waveTimes(S, at).filter((w) => w.t0 > t) : [];
    // (Its fancies, for a while: a liking for some spots over others.)
    if (t >= b.whimT) {
      b.whimT = t + 1.5;
      b.whim = S.spots.map(() => b.rng());
    }
    let best = null;
    let bestScore = Infinity;
    for (let k = 0; k < S.spots.length; k++) {
      const s = S.spots[k];
      if (r.time[s.f] === Infinity) continue;
      const T = r.time[s.f] + Math.abs(s.x - r.at[s.f]) / C.MOVE_SPEED;
      let score = 0.5 * T;
      if (seen && tr.length) {
        // (Somewhere it'll still come after it's got there, it mustn't be;
        // somewhere it's been by then, it's gone from.)
        const hit = crushIn(tr, t, s.x, s.y, 0.1);
        if (hit < Infinity) score += hit > T - 0.3 - p.margin ? 30 : 2;
        // (On the way there, too: where the first way lands.)
        const w = r.first[s.f];
        if (w && crushIn(tr, t, w.air, S[w.to].top + FOOT, 0.4) < 1.5) score += 10;
      }
      // Next, it comes for whoever's nearest where it'll be.
      const d = Math.hypot(s.x - end.x, (s.y - FOOT + BR - ey) * 1.4);
      score += 8 * Math.max(0, 1 - d / 11);
      const lv = S[s.f].level;
      if (round.waves.some((w) => w.lv === lv) || ahead.some((w) => w.lv === lv)) score += waveIn(round, lv, s.x, seen, T + 0.6) < Infinity ? 6 : 1.5;
      for (const o of round.apples) {
        if (o === a || !o.alive) continue;
        const dd = Math.hypot(o.x - s.x, o.y - s.y);
        if (dd < 3) score += (3 - dd) * 0.8;
      }
      if (b.goal && b.goal.f === s.f && Math.abs(b.goal.x - s.x) < 1) score -= 0.8; // (keeping to its mind)
      score += b.whim[k] * p.fuzz;
      if (score < bestScore) (bestScore = score), (best = s);
    }
    return best ? { x: best.x, f: best.f } : { x: a.x, f };
  }

  // The round modes/digest.js plays for this game's rules fingerprint (the
  // page's and the server's must match to play online): half the apples
  // played by its made-up pads, half by bots of each level, the Big Apple's
  // every move and each apple's mixed in, step by step.
  function fingerprint({ mix, press, pads }) {
    const round = new Round(12345, pads.map((_, i) => (i < 5 ? null : i % 3)));
    const inputs = () => pads.map((p) => ({ x: p.x, z: p.z, button: p.b }));
    for (let k = 0; k < 60 * 120 && !round.over; k++) {
      press();
      round.step(inputs());
      for (const a of round.apples) mix(a.x), mix(a.y), mix(a.alive), mix(a.squish);
      const b = round.boss();
      mix(b.x), mix(b.y), mix(b.harm), mix(round.waves.length);
    }
    mix(round.winner);
    mix(round.t);
  }

  // The lists online3d.js mirrors (bigapple-online.js), the server's too
  // (sims/bigapple.ts), by index: what m3 brings of yours (then its
  // standing and passing platforms' ids, 0 for none), the attacks' kinds,
  // and an attack's fields as sent.
  const ME = ["x", "y", "vx", "vy", "grounded", "coyote", "jumpBuffer", "jumpWindup", "_pendingJump", "bounceVx", "facing", "pounding", "poundHang", "charging", "charge", "dropThrough", "squish", "squishV", "squishHold", "button"];

  const Rules = {
    Round, DT, N, LEAD, stageOf, ROWS, GAP, TRUNK, SIDE, CEIL, BR, CR, Y, LEAP, FALL, RISE, EDGE, STOMP_GAP, WAVE_H, WAVE_W, WAVE_END, LEVELS,
    pose, length, endOf, rollPath, apexOf, dropTime, waveTimes, waveX, cap, floorUnder, span, mulberry32: CORE.mulberry32, fingerprint, ME, KINDS, ATTACK, CORE,
  };
  if (node) module.exports = Rules;
  else window.BigApple = { Rules };
})();
