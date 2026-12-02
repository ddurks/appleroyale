// Leaf Snatch: ten apples in a clearing in the orchard, and only some of
// them with a big leaf on the stem. Swipe to dash; dash into an apple with a
// leaf to take it. Every so often the wind comes through: every apple
// without a leaf is out, and fewer leaves are given out again. A leaf
// weighs you down a little, and a dash that misses leaves you open. The
// last apple left wins.

// This file is the rules (apples, leaves, bots): no Babylon, no page, so
// they run headless in node (module.exports) and on the server, which copies
// it. The browser also loads snatch-view.js (the drawing) and
// snatch-online.js (its part of online3d.js, and signing up with PARTY3D),
// which find these on window.LeafSnatch.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // The clearing's ground is the plane y = 0, x right and z away from the
  // camera, its middle the origin.

  const DT = 1 / 60;
  const N = 10;
  const R = 0.85; // an apple, as a circle (common.js APPLE_R)
  const LEAD = 3; // seconds before anyone moves, played straight through (headless)
  const CLEAR_R = 9.5; // the clearing: an apple's middle keeps R inside it
  const SPAWN_R = 5.6;

  // Moving: pushed by the stick, slowed by the grass. A leaf slows you.
  const ACC = 22;
  const DRAG = 3.6; // 1/s; top speed ACC / DRAG
  const LEAF_PACE = 0.88; // of your pace, with a leaf
  const BUMP_E = 0.5; // how bouncy two apples are, walking into each other

  // Players wind up in their swipe's direction. Longer swipes charge
  // longer and launch faster. Bots keep their buffered dash.
  const SWIPE_WIND = [0.1, 0.4];
  const SWIPE_SPEED = 0.45; // fraction of full dash speed at minimum power
  const DASH_V = 13;
  const DASH_T = 0.22;
  const DASH_DRAG = 2.5;
  const HIT_T = 0.15;
  const MISS_T = 0.7;
  const MISS_GRIP = 0.25;
  const COOL_T = 1.2;
  const BUFFER = 0.15;
  // A dash aimed near enough an apple it can take a leaf from (within
  // ASSIST radians, and in reach) goes straight at it: a thumb's rough.
  const ASSIST = 0.45;
  // A dash that lands knocks the other apple on, KNOCK of its speed, and
  // stops it STUN_T; it takes the leaf, if the dasher has none and that
  // one has. A leaf just taken can't be taken again for SAFE_T.
  const REACH = 0.2; // past touching, a dash still lands
  const KNOCK = 0.45;
  const STUN_T = 0.35;
  const SAFE_T = 1.2;

  // The waves: leaves given to half the apples (rounded up); WAVE seconds
  // later the wind, and every apple without one is out. Everyone's leaves
  // blow away with it; BREAK seconds later, new ones for half of who's left.
  // 10 → 5 → 3 → 2 → 1.
  const WAVE = 12;
  const BREAK = 1.5;
  const leavesFor = (n) => Math.ceil(n / 2);

  // How far a dash carries you, while it can land (bots judge reach by it).
  const DASH_REACH = (DASH_V / DASH_DRAG) * (1 - Math.exp(-DASH_DRAG * DASH_T));
  const ASSIST_D = DASH_REACH + 2 * R + REACH;

  const open = (a) => a.state === "miss";

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const TAU = 2 * Math.PI;

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each apple,
    // null for one played by hand. Apple 0 sits nearest the camera.
    constructor(seed, levels) {
      this.rng = mulberry32(seed);
      this.lobbyRng = mulberry32(seed ^ 0x9e3779b9); // the lobby's own, so the round's goes as it would without one
      this.t = -LEAD;
      this.phase = "lead"; // lead → chase ⇄ break → over
      this.over = false;
      this.winner = -1;
      this.wave = 0;
      this.cutAt = Infinity; // when the wind comes, this wave
      this.dealAt = 0; // when the leaves are given out
      this.events = []; // what happened, for the drawing: { type, i, j, ... }
      this.left = N;
      this.apples = levels.map((level, i) => {
        const a = -Math.PI / 2 + (i * TAU) / N;
        const x = SPAWN_R * Math.cos(a);
        const z = SPAWN_R * Math.sin(a);
        return {
          i,
          x, z, vx: 0, vz: 0,
          fx: -x / SPAWN_R, fz: -z / SPAWN_R, // facing: the middle
          state: "free", // free, wind, dash, hit, miss, stun, out
          st: 0, // seconds in that state
          cool: 0,
          want: Infinity, // bot press age, or swipe power while winding up
          held: false,
          leaf: false,
          safe: 0, // seconds till its leaf can be taken
          alive: true,
          place: 0,
          bot: level === null ? null : newBot(level, this.rng),
        };
      });
    }

    // One step of 1/60 s. inputs[i]: { x, z, button } for each apple played by
    // hand (x, z the stick, z away from the camera); bots think for
    // themselves.
    step(inputs = []) {
      this.t += DT;
      if (this.t < 0) return;
      if (this.over) {
        for (const a of this.apples) if (a.alive) this._move(a, { x: 0, z: 0, button: false });
        this._collide();
        return;
      }
      if (this.phase === "lead") this._deal();
      else if (this.phase === "break" && this.t >= this.dealAt) this._deal();
      else if (this.phase === "chase" && this.t >= this.cutAt) this._cut();
      if (this.over) return;
      // Each apple in turn, starting from a different one each step, so none
      // always moves (and sees the others move) first.
      this.turn = ((this.turn || 0) + 1) % N;
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N];
        if (!a.alive) continue;
        const input = a.bot ? botThink(this, a) : inputs[a.i] || { x: 0, z: 0, button: false };
        this._move(a, input);
      }
      this._collide();
    }

    // One step of the lobby, before the round (whose clock waits at -LEAD):
    // everyone moves, bumps and dashes as in the round, but there are no
    // leaves; the bots just wander. start() then begins the round from where
    // they stand.
    lobby(inputs = []) {
      this.turn = ((this.turn || 0) + 1) % N;
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N];
        this._move(a, a.bot ? wander(this, a) : inputs[a.i] || { x: 0, z: 0, button: false });
      }
      this._collide();
    }

    start() {
      this.t = 0;
      for (const a of this.apples) {
        this._set(a, "free");
        Object.assign(a, { cool: 0, want: Infinity });
      }
    }

    // Leaves for half of who's left, at random.
    _deal() {
      const alive = this.apples.filter((a) => a.alive);
      for (let k = alive.length - 1; k > 0; k--) {
        const j = Math.floor(this.rng() * (k + 1));
        [alive[k], alive[j]] = [alive[j], alive[k]];
      }
      const n = leavesFor(alive.length);
      alive.forEach((a, k) => {
        a.leaf = k < n;
        a.safe = 0;
      });
      this.wave++;
      this.phase = "chase";
      this.cutAt = this.t + WAVE;
      this.events.push({ type: "deal", wave: this.wave, n });
    }

    // The wind: every apple without a leaf is out (sharing a place), and
    // the leaves blow away.
    _cut() {
      const going = this.apples.filter((a) => a.alive && !a.leaf);
      const place = this.left;
      for (const a of going) {
        a.alive = false;
        a.place = place;
        this._set(a, "out");
        this.left--;
        this.events.push({ type: "out", i: a.i, place });
      }
      for (const a of this.apples) a.leaf = false;
      this.events.push({ type: "cut", wave: this.wave });
      if (this.left <= 1) {
        const w = this.apples.find((a) => a.alive);
        w.place = 1;
        this.winner = w.i;
        this.over = true;
        this.phase = "over";
        this.events.push({ type: "win", i: w.i });
        return;
      }
      this.phase = "break";
      this.cutAt = Infinity;
      this.dealAt = this.t + BREAK;
    }

    _move(a, input) {
      a.st += DT;
      a.cool = Math.max(0, a.cool - DT);
      a.safe = Math.max(0, a.safe - DT);
      const pressed = input.button && !a.held;
      a.held = !!input.button;
      const len = Math.hypot(input.x, input.z);
      let grip = a.leaf ? LEAF_PACE : 1;
      if (a.bot && a.state !== "wind") a.want = pressed ? 0 : a.want + DT;
      if (a.state === "free" && a.cool <= 0 && !this.over) {
        if (a.bot && a.want <= BUFFER) {
          if (len > 0.2) (a.fx = input.x / len), (a.fz = input.z / len);
          this._aim(a);
          return this._launch(a, DASH_V);
        }
        if (!a.bot && pressed && len >= 0.15) {
          this._set(a, "wind");
          a.want = Math.min(1, len);
          a.fx = input.x / len;
          a.fz = input.z / len;
        }
      }
      if (a.state === "wind") {
        grip *= 0.3;
        if (a.st >= SWIPE_WIND[0] + (SWIPE_WIND[1] - SWIPE_WIND[0]) * a.want) {
          return this._launch(a, DASH_V * (SWIPE_SPEED + (1 - SWIPE_SPEED) * a.want));
        }
      }
      if (a.state === "dash") {
        if (a.st >= DASH_T) {
          this._set(a, "miss");
          this.events.push({ type: "miss", i: a.i });
        } else return this._slide(a, DASH_DRAG);
      } else if (a.state === "stun") {
        grip = 0;
        if (a.st >= STUN_T) this._set(a, "free");
      }
      if (a.state === "hit" || a.state === "miss") {
        grip = a.state === "miss" ? MISS_GRIP : 0.5;
        if (a.st >= (a.state === "miss" ? MISS_T : HIT_T)) {
          this._set(a, "free");
          a.cool = COOL_T;
        }
      }
      if (this.over || (!a.bot && input.button)) grip = 0;
      a.vx += input.x * ACC * grip * DT;
      a.vz += input.z * ACC * grip * DT;
      if (a.state !== "wind" && len > 0.2 && grip > 0.3) {
        a.fx = input.x / len;
        a.fz = input.z / len;
      }
      this._slide(a, DRAG);
    }

    _launch(a, speed) {
      a.want = Infinity;
      a.vx = a.fx * speed;
      a.vz = a.fz * speed;
      this._set(a, "dash");
      this.events.push({ type: "dash", i: a.i });
      return this._slide(a, DASH_DRAG);
    }

    // A dash aimed near an apple whose leaf it could take goes straight at
    // it (the nearest such, by how far off the aim it is).
    _aim(a) {
      if (a.leaf || this.phase !== "chase") return;
      let best = null, bestOff = ASSIST;
      for (const o of this.apples) {
        if (o === a || !o.alive || !o.leaf || o.safe > 0) continue;
        const dx = o.x - a.x, dz = o.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d > ASSIST_D || d === 0) continue;
        const off = Math.acos(Math.max(-1, Math.min(1, (dx * a.fx + dz * a.fz) / d)));
        if (off < bestOff) (bestOff = off), (best = { x: dx / d, z: dz / d });
      }
      if (best) (a.fx = best.x), (a.fz = best.z);
    }

    _slide(a, drag) {
      const k = Math.exp(-drag * DT);
      a.vx *= k;
      a.vz *= k;
      a.x += a.vx * DT;
      a.z += a.vz * DT;
      // The clearing's edge: the trees' roots, a wall to slide along.
      const d = Math.hypot(a.x, a.z);
      const edge = CLEAR_R - R;
      if (d > edge) {
        const ux = a.x / d, uz = a.z / d;
        const out = a.vx * ux + a.vz * uz;
        a.x = ux * edge;
        a.z = uz * edge;
        if (out > 0) (a.vx -= out * ux), (a.vz -= out * uz);
      }
    }

    _set(a, state) {
      a.state = state;
      a.st = 0;
    }

    _collide() {
      const list = [];
      for (let k = 0; k < N; k++) {
        const a = this.apples[((this.turn || 0) + k) % N]; // (in turn, as they move)
        if (a.alive) list.push(a);
      }
      for (let m = 0; m < list.length; m++) {
        for (let n = m + 1; n < list.length; n++) {
          const a = list[m];
          const b = list[n];
          let nx = b.x - a.x;
          let nz = b.z - a.z;
          const d = Math.hypot(nx, nz);
          const al = a.state === "dash", bl = b.state === "dash";
          if (d >= 2 * R + (al || bl ? REACH : 0) || d === 0) continue;
          nx /= d;
          nz /= d;
          // A dash landing: the one that took a leaf from the other, or else
          // the one going faster that way.
          if (al || bl) {
            const takes = (p, q) => p.state === "dash" && !p.leaf && q.leaf && q.safe <= 0;
            const av = a.vx * nx + a.vz * nz, bv = -(b.vx * nx + b.vz * nz);
            if (takes(a, b) || (!takes(b, a) && al && (!bl || av >= bv))) this._land(a, b, nx, nz);
            else this._land(b, a, -nx, -nz);
          }
          if (d >= 2 * R) continue;
          // Apart, half each.
          const push = (2 * R - d) / 2;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
          const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
          if (closing <= 0) continue;
          const j = ((1 + BUMP_E) * closing) / 2;
          a.vx -= j * nx;
          a.vz -= j * nz;
          b.vx += j * nx;
          b.vz += j * nz;
          if (closing > 3) this.events.push({ type: "bump", i: a.i, j: b.i, v: closing });
        }
      }
    }

    // a's dash lands on b, along n (a to b): b's knocked on and stopped a
    // moment, and a takes b's leaf if it can.
    _land(a, b, nx, nz) {
      const along = Math.max(0, a.vx * nx + a.vz * nz);
      const v = KNOCK * along;
      const bn = b.vx * nx + b.vz * nz;
      b.vx += nx * Math.max(0, v - bn);
      b.vz += nz * Math.max(0, v - bn);
      a.vx *= 0.2;
      a.vz *= 0.2;
      this._set(a, "hit");
      if (b.state !== "dash") this._set(b, "stun");
      const snatch = !a.leaf && b.leaf && b.safe <= 0 && this.phase === "chase";
      if (snatch) {
        a.leaf = true;
        b.leaf = false;
        a.safe = SAFE_T;
        this.events.push({ type: "snatch", i: a.i, j: b.i });
      } else this.events.push({ type: "shove", i: a.i, j: b.i });
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // Without a leaf, a bot picks an apple with one (near, not just taken,
  // not already chased by others, open after a missed dash) and runs it
  // down, dashing once it's in reach. With one, it runs to wherever's
  // farthest from the leafless (and the clearing's edge, where it'd be
  // cornered), and dashes clear when one comes too near. `stalk`: with the
  // wind a way off, it waits for a dash it can't miss. Normal (the default)
  // plays like someone casual on a phone, who should win about one round in
  // ten against nine of them.

  const LEVELS = [
    { think: 0.35, aim: 0.35, lead: 0, reach: 0.8, flee: 0.8, escape: 0.15, snap: 0.3, stalk: 0, spread: 0, wall: 0.3 }, // easy
    { think: 0.22, aim: 0.2, lead: 0.5, reach: 1, flee: 1, escape: 0.7, snap: 0.8, stalk: 0, spread: 0.5, wall: 1 }, // normal
    { think: 0.1, aim: 0.06, lead: 1, reach: 1, flee: 1, escape: 1, snap: 1, stalk: 1, spread: 1, wall: 1.5 }, // hard
  ];

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, next: rng() * 0.3, move: { x: 0, z: 0 }, press: false, target: -1 };
  }

  function botThink(round, a) {
    const b = a.bot;
    const p = b.p;
    b.next -= DT;
    // A press is for one step (the rules dash on the press).
    const out = { x: b.move.x, z: b.move.z, button: b.press };
    b.press = false;
    if (b.next > 0) return out;
    b.next = p.think * (0.7 + 0.6 * b.rng());
    if (a.state !== "free" && a.state !== "miss") return out;
    if (round.phase !== "chase") {
      // Between waves: off to somewhere open.
      const to = openSpot(round, a, p);
      b.move = to;
      return { x: to.x, z: to.z, button: false };
    }
    if (a.leaf) flee(round, a, b, p);
    else chase(round, a, b, p);
    return { x: b.move.x, z: b.move.z, button: b.press };
  }

  // After a leaf: the best apple to take one from, run at, dashed at once in reach.
  function chase(round, a, b, p) {
    let best = null, bestScore = Infinity, near = null, nd = Infinity;
    for (const o of round.apples) {
      if (o === a || !o.alive || !o.leaf) continue;
      const d = Math.hypot(o.x - a.x, o.z - a.z);
      if (o.safe < 0.1 && d < nd) (nd = d), (near = o);
      // How many of the others after a leaf are nearer it.
      let crowd = 0;
      for (const c of round.apples) if (c !== a && c.alive && !c.leaf && Math.hypot(o.x - c.x, o.z - c.z) < d) crowd++;
      const score = d + 4 * o.safe + p.spread * 2 * crowd - (open(o) ? 3 : 0) + (o.i === b.target ? -1 : 0);
      if (score < bestScore) (bestScore = score), (best = o);
    }
    if (!best) return (b.move = { x: 0, z: 0 });
    // Any in reach (as it judges it) is worth a dash, chased or not.
    const reach = (DASH_REACH + 2 * R) * p.reach;
    const late = round.cutAt - round.t < 1.5; // the wind's coming: no time to be choosy
    if (near && nd < reach * (late ? 1.15 : 1) && b.rng() < p.snap) best = near;
    b.target = best.i;
    const d = Math.hypot(best.x - a.x, best.z - a.z);
    const lead = (p.lead * d) / 10;
    const dx = best.x + best.vx * lead - a.x, dz = best.z + best.vz * lead - a.z;
    const l = Math.hypot(dx, dz) || 1;
    const err = (b.rng() * 2 - 1) * p.aim;
    const c = Math.cos(err), s = Math.sin(err);
    const ux = (dx * c - dz * s) / l, uz = (dx * s + dz * c) / l;
    b.move = { x: ux, z: uz };
    // In reach, and its leaf takeable by the time it's there.
    // A patient one, with the wind a way off, waits for one it can't miss:
    // near, or caught out by its own dash.
    const sure = l < reach * 0.6 || open(best) || best.cool > 0.4;
    const patient = round.cutAt - round.t > SAFE_T + 1 && b.rng() < p.stalk;
    if (a.state === "free" && a.cool <= 0 && l < reach * (late ? 1.15 : 1) && best.safe < 0.1 && (sure || !patient)) b.press = true;
  }

  // With a leaf: away to open ground; a dash clear of one that's too near.
  function flee(round, a, b, p) {
    const to = openSpot(round, a, p);
    b.move = { x: to.x * p.flee, z: to.z * p.flee };
    // The nearest without a leaf, and whether it could dash onto us.
    let near = null, nd = Infinity;
    for (const o of round.apples) {
      if (o === a || !o.alive || o.leaf) continue;
      const d = Math.hypot(o.x - a.x, o.z - a.z);
      if (d < nd) (nd = d), (near = o);
    }
    if (!near || a.state !== "free" || a.cool > 0 || a.safe > 0.3) return;
    if (nd < DASH_REACH + 2 * R + 0.8 && b.rng() < p.escape) {
      b.press = true;
      b.move = openSpot(round, a, p, 4.5); // (where the dash would land)
    }
  }

  // Which way's most open, from a: of sixteen ways, the one whose spot a
  // few steps on is farthest from the leafless (or everyone, between
  // waves) and from the edge.
  function openSpot(round, a, p, ahead = 3) {
    let best = { x: 0, z: 0 }, bestC = Infinity;
    for (let k = 0; k < 16; k++) {
      const ux = Math.cos((k * TAU) / 16), uz = Math.sin((k * TAU) / 16);
      let x = a.x + ux * ahead, z = a.z + uz * ahead;
      const d = Math.hypot(x, z);
      const max = CLEAR_R - R;
      if (d > max) (x *= max / d), (z *= max / d);
      let c = p.wall * Math.max(0, Math.hypot(x, z) - (CLEAR_R - 4)) ** 2;
      for (const o of round.apples) {
        if (o === a || !o.alive || (round.phase === "chase" && o.leaf)) continue;
        const od = Math.hypot(o.x - x, o.z - z);
        c += 12 / (od * od + 1);
      }
      if (c < bestC) (bestC = c), (best = { x: ux, z: uz });
    }
    return best;
  }

  // A bot in the lobby: stands a while, strolls somewhere else in the
  // clearing, stands a while… (first waiting for everyone to drop in).
  function wander(round, a) {
    const rng = round.lobbyRng;
    const w = (a.bot.stroll = a.bot.stroll || { x: a.x, z: a.z, wait: 1.5 + rng() });
    const still = { x: 0, z: 0, button: false };
    if ((w.wait -= DT) > 0) return still;
    const dx = w.x - a.x, dz = w.z - a.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.5) {
      const r = 7 * Math.sqrt(rng()), t = rng() * TAU;
      Object.assign(w, { x: r * Math.cos(t), z: r * Math.sin(t), wait: 0.5 + 2 * rng() });
      return still;
    }
    return { x: (dx / d) * 0.5, z: (dz / d) * 0.5, button: false };
  }

  // The round modes/digest.js plays for this game's rules fingerprint (the
  // page's and the server's must match to play online): ten apples played
  // by its made-up pads, moved on a step by press(), each step's outcome
  // mixed in.
  function fingerprint({ mix, press, pads }) {
    const round = new Round(12345, pads.map(() => null));
    const inputs = () => pads.map((p) => ({ x: p.x, z: p.z, button: p.b }));
    for (let k = 0; k < 120; k++) press(), round.lobby(inputs());
    round.start();
    for (let k = 0; k < 60 * 60 && !round.over; k++) {
      press();
      round.step(inputs());
      for (const a of round.apples) mix(a.x), mix(a.z), mix(a.state), mix(a.leaf);
    }
    mix(round.winner);
  }

  // The lists online3d.js mirrors (snatch-online.js) are the server's
  // (drawvidverse's games/appleroyale/sims/snatch.ts), by index: an apple's
  // states, and what m3 brings of yours.
  const STATES = ["free", "dash", "hit", "miss", "stun", "out", "wind"];
  const ME = ["x", "z", "vx", "vz", "fx", "fz", "st", "cool", "want", "held", "leaf", "safe"];

  const Rules = { Round, DT, N, R, LEAD, CLEAR_R, WAVE, BREAK, SAFE_T, DASH_REACH, LEVELS, mulberry32, fingerprint, STATES, ME };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else window.LeafSnatch = { Rules };
})();
