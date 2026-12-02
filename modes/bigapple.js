// Big Apple: a giant frowning apple tries to crush the ten apples on a
// small side-on stage, and the last one left wins. The apples run, jump,
// charge-jump and stomp by Branch Climber's rules (core.js), on a ground
// and three platforms; the Big Apple slams down where they're bunched,
// rolls across the ground, and stomps out shockwaves along it, each
// telegraphed, quicker and nastier as the round goes on.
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
  // y up, the ground's top at y = 0. An apple's y is its middle
  // (C.APPLE_FOOT over its feet).

  const DT = C.DT;
  const N = 10;
  const LEAD = 3; // seconds of 3-2-1 (the apples falling in) before anyone moves
  const XL = C.APPLE_X_LIMIT;
  const FOOT = C.APPLE_FOOT;

  // The stage: the ground (solid: a stomp can't knock you through it), two
  // ledges higher than the Big Apple is tall (a part-charged jump from the
  // ground; it rolls under them, so they're safe from its roll), and a top
  // platform over the middle (a hop from a ledge's inner end).
  const STAGE = [
    { x: 0, top: 0, w: 2 * XL + 2, ground: true },
    { x: -8.3, top: 5.4, w: 6 }, // (out to the trunks at the stage's ends)
    { x: 8.3, top: 5.4, w: 6 },
    { x: 0, top: 8.8, w: 6 },
  ];
  const SPAWN = [-10.8, -9, -7.2, -5.4, -3.6, 3.6, 5.4, 7.2, 9, 10.8]; // (apple i at SPAWN[ORDER[i]])
  const ORDER = [4, 5, 3, 6, 2, 7, 1, 8, 0, 9];

  // The Big Apple: a circle BR across its middle (y = BR on the ground;
  // rolling, under the ledges' branches with room to spare). An apple whose
  // middle comes within CR of its middle is crushed while it's slamming
  // down or rolling, pushed aside otherwise.
  const BR = 2.0;
  const CR = BR + 0.45;
  const SKY = 18; // a slam's hang, over its mark (over the view on a wide screen)
  const RISE = 0.45; // a slam: up to SKY over the mark…
  const FALL = 0.25; // …and, its telegraph done, down
  const HOP = 0.5; // a roll: the hop to the edge it starts from
  const EDGE = XL - BR + 0.3; // its middle there (so the corner isn't safe)
  const PAUSE = 0.45; // a roll back: the stop at the far edge first
  const STOMP_GAP = 0.6; // a stomp's hops, one wave each
  const HOP_H = 2.2;
  // Shockwaves run along the ground both ways, from under the Big Apple's
  // rim: an apple standing on the ground (its feet under WAVE_H) within
  // WAVE_W of one is crushed. In the air or on a platform, it's safe.
  const WAVE_H = 0.7;
  const WAVE_W = 0.6;
  const WAVE_END = XL + 1.5;
  const PUSH_V = 4; // pushed aside, as a side bounce

  // Getting worse as the round goes on (t, seconds of play): the telegraph
  // (never under 0.7 s: what can be seen of it through 100 ms of lag is
  // still more than half a second), the rest after each attack, the roll's
  // and the waves' speeds, how many waves a stomp makes, rolls there and
  // back, slams that send out waves.
  const teleAt = (t) => Math.max(0.7, 1.15 - 0.006 * t);
  const restAt = (t) => Math.max(0.4, 1.5 - 0.02 * t);
  const rollV = (t) => Math.min(11.5, 7 + 0.06 * t);
  const waveV = (t) => Math.min(11, 8 + 0.04 * t);
  const stomps = (t) => 1 + (t > 25) + (t > 55);
  const rollPasses = (t) => (t > 40 ? 2 : 1);
  const slamWaves = (t) => t > 35;
  const FIRST = ["stomp", "slam", "roll"]; // the round's first three, one of each
  const MAX_T = 180; // play this long and the highest apple wins

  const KINDS = ["rest", "slam", "roll", "stomp"];
  // An attack: { kind, t0 (on the round's clock), x0 (where it starts), x1
  // (a slam's mark, a roll's starting edge), n (a roll's passes, a stomp's
  // waves; a slam's 1 with waves), tele, rest, v (its waves' or roll's
  // speed) }. Where the Big Apple is at any moment is worked out from it
  // alone (pose), so the page can draw it at the time it likes.
  const ATTACK = ["kind", "t0", "x0", "x1", "n", "tele", "rest", "v"];

  const lerp = (a, b, f) => a + (b - a) * f;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // How long an attack lasts, its rest at the end included.
  function length(at) {
    if (at.kind === "slam") return at.tele + FALL + at.rest;
    if (at.kind === "roll") return at.tele + rollTime(at) + at.rest;
    if (at.kind === "stomp") return at.tele + (at.n - 1) * STOMP_GAP + at.rest;
    return at.rest;
  }
  const passTime = (at) => (2 * EDGE) / at.v;
  const rollTime = (at) => at.n * passTime(at) + (at.n - 1) * PAUSE;

  // Where the Big Apple is, t into the round, in attack `at`: its middle
  // (x, y), whether it crushes (harm), and for the drawing: `rolling`, how
  // far through a telegraph it is (`wind`, 0 to 1), `air` (off the ground,
  // between hops), `land` (just landed: seconds since).
  function pose(at, t) {
    const s = t - at.t0;
    const p = { x: at.x0, y: BR, harm: false, rolling: false, wind: 0, air: false, land: Infinity, kind: at.kind };
    if (at.kind === "slam") {
      if (s < RISE) {
        const u = Math.max(0, s / RISE);
        p.x = lerp(at.x0, at.x1, u);
        p.y = BR + (SKY - BR) * (1 - (1 - u) * (1 - u));
        p.air = true;
      } else if (s < at.tele + FALL) {
        p.x = at.x1;
        const u = Math.max(0, (s - at.tele) / FALL);
        p.y = SKY - (SKY - BR) * u * u;
        p.harm = s >= at.tele;
        p.air = true;
      } else {
        p.x = at.x1;
        p.land = s - at.tele - FALL;
      }
      p.wind = clamp(s / at.tele, 0, 1);
    } else if (at.kind === "roll") {
      const P = passTime(at);
      if (s < HOP) {
        const u = Math.max(0, s / HOP);
        p.x = lerp(at.x0, at.x1, u);
        p.y = BR + 3 * Math.sin(Math.PI * u);
        p.air = u < 1;
      } else if (s < at.tele) {
        p.x = at.x1;
        p.land = s - HOP;
      } else {
        let r = s - at.tele;
        let k = 0;
        while (k < at.n - 1 && r >= P + PAUSE) (r -= P + PAUSE), k++;
        const from = k % 2 ? -at.x1 : at.x1;
        const u = Math.min(1, r / P);
        p.x = lerp(from, -from, u);
        p.harm = r < P;
        p.rolling = r < P;
      }
      p.wind = clamp((s - HOP) / (at.tele - HOP), 0, 1);
    } else if (at.kind === "stomp") {
      if (s >= at.tele) {
        const k = Math.floor((s - at.tele) / STOMP_GAP);
        const u = (s - at.tele - k * STOMP_GAP) / STOMP_GAP;
        if (k < at.n - 1) {
          p.y = BR + HOP_H * Math.sin(Math.PI * u);
          p.air = true;
        } else p.land = s - at.tele - (at.n - 1) * STOMP_GAP;
        if (k > 0 && k < at.n - 1 && u < 0.15) p.land = u * STOMP_GAP;
        if (k === 0 && u < 0.15) p.land = u * STOMP_GAP;
      }
      p.wind = clamp(s / at.tele, 0, 1);
    }
    return p;
  }

  // When attack `at` sends out its waves (on the round's clock), and from
  // where: [{ t0, x }] (each a pair, one each way).
  function waveTimes(at) {
    if (at.kind === "stomp") return Array.from({ length: at.n }, (_, k) => ({ t0: at.t0 + at.tele + k * STOMP_GAP, x: at.x0 }));
    if (at.kind === "slam" && at.n) return [{ t0: at.t0 + at.tele + FALL, x: at.x1 }];
    return [];
  }

  // A wave's front at time t (it set off at t0 from x0, going dir at v).
  const waveX = (w, t) => w.x0 + w.dir * w.v * (t - w.t0);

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
      this.platforms = STAGE.map((s) => {
        const b = this.core._branch(s.x, s.top - C.BRANCH_HALF_THICK, s.w);
        b.solid = !!s.ground;
        b.ground = !!s.ground;
        return b;
      });
      this.apples = levels.map((level, i) => {
        const a = new CORE.Apple(i, SPAWN[ORDER[i]], FOOT);
        a.z = 0; // (online3d.js eases x, y and z)
        a.grounded = true;
        a.standingBranch = this.platforms[0];
        a.facing = a.x < 0 ? 1 : -1;
        a.bot = level === null ? null : newBot(level, this.botRng);
        a.place = 0;
        this.core.apples.push(a);
        return a;
      });
      this.attack = { kind: "rest", t0: -LEAD, x0: 0, x1: 0, n: 0, tele: 0, rest: LEAD + 1, v: 0 };
      this.next = 0; // attacks so far
      this.kinds = []; // the last ones' kinds
      this.waves = []; // { x0, dir, v, t0 }
    }

    // The Big Apple now.
    boss() {
      return pose(this.attack, this.t);
    }

    // One step of 1/60 s. inputs[i]: { x, z, button } for each apple played
    // by hand (x the stick's; z not used); bots think for themselves.
    step(inputs = []) {
      this.t += DT;
      const t = this.t;
      if (!this.over && t >= this.attack.t0 + length(this.attack)) this._nextAttack();
      const prev = this.boss();
      const play = t >= 0 && !this.over;
      const ev = this.core.step((a) => {
        if (!play) return undefined;
        if (a.bot) return botThink(this, a);
        const inp = inputs[a.index];
        return inp ? { move: inp.x, button: !!inp.button } : undefined;
      });
      for (const e of ev) if (e.type === "stomp") this.events.push({ type: "stomp", i: e.upper, j: e.lower, pound: e.pound });
      if (this.over) return;
      // Waves sent out this step.
      for (const w of waveTimes(this.attack)) {
        if (w.t0 > t - DT && w.t0 <= t) {
          const v = this.attack.v;
          for (const dir of [-1, 1]) this.waves.push({ x0: w.x + dir * (BR - 0.3), dir, v, t0: w.t0 });
          this.events.push({ type: "wave" });
        }
      }
      this.waves = this.waves.filter((w) => Math.abs(waveX(w, t)) < WAVE_END);
      this._crush(prev, this.boss());
      if (this.left <= 1 || t >= MAX_T) this._end();
    }

    // Whoever the Big Apple or a wave catches is out; whoever's in its way
    // otherwise is pushed aside.
    _crush(prev, b) {
      const t = this.t;
      const out = [];
      for (const a of this.apples) {
        if (!a.alive) continue;
        // (Its path this step, from where it was: a slam comes down a long way in one.)
        const swept = b.harm && prev.x === b.x && prev.y > b.y;
        const dx = a.x - b.x;
        const dy = a.y - (swept ? clamp(a.y, b.y, prev.y) : b.y);
        const d = Math.hypot(dx, dy);
        if (d < CR && b.harm) out.push([a, b.kind]);
        else if (d < CR) {
          const side = dx > 0 || (dx === 0 && a.index % 2) ? 1 : -1;
          a.x = clamp(b.x + side * Math.sqrt(CR * CR - dy * dy), -XL, XL);
          a.bounceVx = side * PUSH_V;
        } else if (a.y - FOOT < WAVE_H && this.waves.some((w) => w.t0 < t && Math.abs(a.x - waveX(w, t)) < WAVE_W)) out.push([a, "wave"]);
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

    // The next attack, from where the last left the Big Apple: one of each
    // to begin with, then at random (never three alike running), each as
    // hard as the round's got.
    _nextAttack() {
      const last = this.attack;
      const t0 = last.t0 + length(last);
      const t = Math.max(0, t0);
      const x0 = pose(last, t0).x;
      let kind = FIRST[this.next];
      if (!kind) {
        const roll = this.rng();
        kind = roll < 0.45 ? "slam" : roll < 0.75 ? "roll" : "stomp";
        const [k1, k2] = this.kinds.slice(-2);
        if (k1 === kind && k2 === kind) kind = kind === "slam" ? "roll" : "slam";
      }
      const at = { kind, t0, x0, x1: x0, n: 1, tele: teleAt(t), rest: restAt(t), v: 0 };
      if (kind === "slam") {
        at.x1 = this._mark();
        at.n = slamWaves(t) ? 1 : 0;
        at.v = waveV(t);
      } else if (kind === "roll") {
        at.x1 = x0 < 0 || (x0 === 0 && this.rng() < 0.5) ? -EDGE : EDGE;
        at.n = rollPasses(t);
        at.v = rollV(t);
        at.tele += HOP;
      } else {
        at.n = stomps(t);
        at.v = waveV(t);
      }
      this.attack = at;
      this.next++;
      this.kinds.push(kind);
    }

    // Where a slam comes down: where the most apples are, near enough.
    _mark() {
      let best = 0;
      let bestScore = -1;
      for (let x = -EDGE; x <= EDGE + 1e-9; x += 0.4) {
        let score = this.rng() * 0.5;
        for (const a of this.apples) if (a.alive && Math.abs(a.x - x) < CR + 0.5) score++;
        if (score > bestScore) (bestScore = score), (best = x);
      }
      return Math.round(best * 100) / 100;
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot reads the Big Apple's telegraphs as a player does: out from under
  // a slam's mark, up onto a ledge (or a full charge over it) for a roll,
  // a hop as a wave comes. Otherwise it wanders the stage, keeping apart
  // from the rest (the slams come down on a crowd) and clear of the Big
  // Apple. Easy reacts late and jumps sloppily; Hard is quick and exact.

  const LEVELS = [
    { think: 0.35, margin: 0.2, late: 0.25, miss: 0.18, noise: 0.12, ledge: 0.25 },
    { think: 0.2, margin: 0.5, late: 0.12, miss: 0.06, noise: 0.07, ledge: 0.5 },
    { think: 0.08, margin: 0.8, late: 0.04, miss: 0, noise: 0.03, ledge: 0.8 },
  ];

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, next: rng() * 0.3, goal: null, hold: 0, held: 0, cool: 0, plan: null, waveSeen: -1, waveJump: null };
  }

  // The charge (seconds held) whose jump lifts an apple's feet h.
  function holdFor(h) {
    const v = Math.sqrt(2 * -C.SCENE_GRAVITY * Math.max(0.1, h));
    const f = clamp((v / C.JUMP_IMPULSE - 1) / C.CHARGE_BONUS, 0, 1);
    return f > 0 ? C.CHARGE_TAP + f * (C.CHARGE_TIME - C.CHARGE_TAP) + DT : DT;
  }

  // The platform under x (not the ground), if any, at its top.
  const ledgeOf = (round, a) => {
    const b = a.grounded && a.standingBranch;
    return b && !b.ground ? b : null;
  };
  const onGround = (a) => a.y - FOOT < WAVE_H;

  // How soon (seconds, up to `horizon`) the Big Apple crushes whatever's at
  // x with its middle at y, if it stays there; Infinity if it doesn't.
  function crushIn(round, x, y, horizon) {
    const at = round.attack;
    for (let s = 0; s <= horizon; s += 0.05) {
      const p = pose(at, round.t + s);
      if (p.harm && Math.hypot(x - p.x, y - p.y) < CR + 0.3) return s;
    }
    return Infinity;
  }

  // Nobody just over a (rising into one is being stomped on).
  function clearAbove(round, a) {
    for (const o of round.apples) if (o !== a && o.alive && !o.grounded && Math.abs(o.x - a.x) < 1.9 && o.y > a.y + 0.3 && o.y < a.y + 7) return false;
    return true;
  }

  function botThink(round, a) {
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
      else if (b.held < b.hold - 1e-9) button = true;
      else (b.hold = 0), (b.cool = 0.15); // let go (and kept off a moment: a release is a step with it up)
    }
    const ready = b.hold <= 0 && b.cool <= 0 && !a.charging;

    // Waves: a hop as one comes (on the ground, not already jumping).
    if (onGround(a) && a.grounded && ready) {
      const soon = [...round.waves];
      for (const w of waveTimes(at)) if (w.t0 > t) for (const dir of [-1, 1]) soon.push({ x0: w.x + dir * (BR - 0.3), dir, v: at.v, t0: w.t0 });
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
    if (b.next <= 0) {
      b.next = p.think * (0.7 + 0.6 * b.rng());
      b.plan = plan(round, a, b, p);
    }
    const pl = b.plan || { x: a.x };
    // Up onto a ledge, or over a roll: from under it, a charge just enough.
    if (pl.jump && a.grounded && ready && !button && Math.abs(a.x - pl.x) < pl.tol && (!pl.when || pl.when())) {
      b.hold = pl.jump;
      b.held = 0;
      button = true;
      b.plan = { ...pl, jump: 0 };
    }
    const dx = pl.x - a.x;
    let move = Math.abs(dx) < 0.25 ? 0 : clamp(dx / 0.8, -1, 1);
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

  // What a bot's after, thought over now and then: { x (where to be), jump
  // (a charge to jump with, once there), tol, when }.
  function plan(round, a, b, p) {
    const at = round.attack;
    const t = round.t;
    const s = t - at.t0;
    const ledge = ledgeOf(round, a);
    const late = s < p.late; // (it hasn't seen this attack yet)
    // A slam coming down: out from under its mark, the nearer way that's clear.
    if (at.kind === "slam" && s < at.tele + FALL && !late) {
      const half = CR + 0.9 + p.margin;
      if (Math.abs(a.x - at.x1) < half) {
        const l = at.x1 - half, r = at.x1 + half;
        const ok = (x) => x >= -XL + 0.2 && x <= XL - 0.2;
        const goLeft = ok(l) && (!ok(r) || a.x < at.x1 || (a.x === at.x1 && a.index % 2));
        return { x: goLeft ? l - 0.6 : r + 0.6 };
      }
      return { x: a.x + (Math.abs(a.x - at.x1) < half + 1.5 ? Math.sign(a.x - at.x1) : 0) };
    }
    // A roll to come: stay on a ledge; from the ground, up onto the nearer
    // one if there's time, else a full charge over it as it comes.
    if (at.kind === "roll" && s < at.tele + rollTime(at) && !late) {
      if (ledge || a.y - FOOT > BR * 2) {
        const pl = ledge || round.platforms.find((q) => !q.ground && Math.abs(a.x - q.x) < q.w / 2);
        return { x: pl ? clamp(a.x, pl.x - pl.w / 2 + 1.2, pl.x + pl.w / 2 - 1.2) : a.x };
      }
      const hit = crushIn(round, a.x, a.y, 4);
      if (hit === Infinity) return { x: a.x }; // (behind it, or out of its way)
      // The spot under a ledge with the fewest others about it (a crowd
      // jumping together knocks itself back down), and time to get up there.
      let spot = null, best = Infinity;
      for (const q of round.platforms) {
        if (q.ground || q.y > 7) continue;
        for (let x = q.x - q.w / 2 + 0.8; x <= q.x + q.w / 2 - 0.8 + 1e-9; x += 0.5) {
          let score = Math.abs(x - a.x) / C.MOVE_SPEED;
          for (const o of round.apples) if (o !== a && o.alive && Math.abs(o.x - x) < 1.9) score += 0.5;
          if (score < best) (best = score), (spot = { x, q });
        }
      }
      const climb = holdFor(spot.q.y + C.BRANCH_HALF_THICK + 0.4);
      const need = Math.abs(spot.x - a.x) / C.MOVE_SPEED + climb + 0.45;
      if (hit > need + 0.3 * (2 - b.level) + 0.2) return { x: spot.x, jump: climb, tol: 0.5, when: () => clearAbove(round, a) };
      // Over it: let go of a full charge some 0.4 s before it gets here
      // (or, too late for that, a part charge just high enough).
      const full = C.CHARGE_TIME + DT;
      const jump = hit < full + 0.25 ? holdFor(BR + CR + 1 - FOOT) : full;
      const lead = 0.5 + (b.rng() * 2 - 1) * p.noise;
      // From a spot of its own (others jumping or landing on it knock it
      // down under the Big Apple), away from it while there's time.
      const away = -Math.sign(round.boss().x - a.x) || 1;
      let x = a.x, room = -Infinity;
      for (let k = -4; k <= 4; k++) {
        const c = clamp(a.x + k * 0.5, -XL + 0.3, XL - 0.3);
        let r = (k * away > 0 ? 0.3 : 0) - Math.abs(k) * 0.15;
        for (const o of round.apples) if (o !== a && o.alive && o.y < 4) r -= Math.max(0, 2.2 - Math.abs(o.x - c));
        if (r > room) (room = r), (x = c);
      }
      if (hit < full + lead + 0.3) x = a.x; // (no time to go anywhere)
      return { x, jump, tol: 0.4, when: () => clearAbove(round, a) && crushIn(round, a.x, a.y, 2) <= jump + lead };
    }
    // Nothing coming: somewhere of its own, apart from the rest and clear
    // of the Big Apple; now and then up onto a ledge.
    if (b.goal === null || Math.abs(b.goal - a.x) < 0.4 || b.rng() < p.think / 5) { // (a new mind about it as often at every level)
      let best = a.x, bestScore = -Infinity;
      const boss = round.boss();
      for (let k = 0; k < 8; k++) {
        const x = (b.rng() * 2 - 1) * (XL - 0.5);
        let score = Math.min(4, Math.abs(x - boss.x) - CR) * 2 - Math.abs(x - a.x) * 0.15;
        if ((x - boss.x) * (a.x - boss.x) < 0 && a.y - FOOT < 2 * BR) score -= 6; // (no way past it but over)
        for (const o of round.apples) if (o !== a && o.alive && Math.abs(o.x - x) < 2.5) score -= 2.5 - Math.abs(o.x - x);
        if (score > bestScore) (bestScore = score), (best = x);
      }
      b.goal = best;
      b.climb = b.rng() < p.ledge * 0.3;
    }
    if (b.climb && !ledge && a.grounded) {
      const q = round.platforms.find((q) => !q.ground && q.y < 7 && Math.abs(b.goal - q.x) < q.w / 2);
      if (q) return { x: clamp(a.x, q.x - q.w / 2 + 0.8, q.x + q.w / 2 - 0.8), jump: holdFor(q.y + C.BRANCH_HALF_THICK + 0.4), tol: 0.5, when: () => clearAbove(round, a) };
    }
    if (ledge && !b.climb) return { x: b.goal };
    if (ledge) return { x: clamp(b.goal, ledge.x - ledge.w / 2 + 0.6, ledge.x + ledge.w / 2 - 0.6) };
    return { x: b.goal };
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
    Round, DT, N, LEAD, STAGE, BR, CR, SKY, FALL, RISE, HOP, EDGE, STOMP_GAP, WAVE_H, WAVE_W, WAVE_END, LEVELS,
    pose, length, waveTimes, waveX, mulberry32: CORE.mulberry32, fingerprint, ME, KINDS, ATTACK, CORE,
  };
  if (node) module.exports = Rules;
  else window.BigApple = { Rules };
})();
