// Leaf Snatch: ten apples in a clearing in the orchard, and only some of
// them with a big leaf on the stem. Swipe to dash; dash into an apple with a
// leaf to take it. Every so often the wind comes through: every apple
// without a leaf is out, and fewer leaves are given out again. A leaf
// weighs you down a little, and a dash that misses leaves you open. The
// last apple left wins.

// The rules (apples, leaves, bots) come first and touch neither Babylon
// nor the page, so they run headless in node (module.exports); the drawing
// after them only when there's a BABYLON. Needs common.js, grass.js,
// sliceBurst.js and arena3d.js.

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
    // they stand. (A round played straight through, as headless, never comes
    // here.)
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
  // cornered), and dashes clear when one comes too near. Levels differ in
  // how often they look, how well they aim and lead, how well they judge
  // reach, how often they dash clear, and whether they wait, with the wind
  // a way off, for a dash they can't miss (`stalk`). Normal (the default) is
  // about as quick and as rough as someone playing casually on a phone, who
  // should win about one round in ten against nine of them.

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

  const Rules = { Round, DT, N, R, LEAD, CLEAR_R, WAVE, BREAK, SAFE_T, DASH_REACH, LEVELS, mulberry32, fingerprint };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  if (typeof BABYLON === "undefined") return;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "leaf snatch";
  const HOW_TO = "swipe to dash and steal a leaf · longer swipes wind up longer and hit harder\nno leaf when the wind comes? you're out!";
  const LOBBY_TIME = 8; // seconds in the clearing, no leaves yet, before the round (royale.js's)
  const GO_T = 0.6; // "go!" up this long as it starts (royale.js GO_BANNER_TIME)
  const WIND_T = 0.9; // "wind!" up this long, at a cut
  const PITCH = 1; // the camera, looking down this far from level (radians)
  const FOV = 0.8;
  const TOP_ROOM = 0.8; // of the screen's top half kept for the clearing (the HUD over the rest)
  const SIDE_ROOM = 0.94;
  const ZOOM = 1.5; // 1/s, the camera easing onto the winner
  const FALL_IN = 1.1; // seconds of the camera tipping down from the sky, coming in
  const OVER_WAIT = 1; // before a tap plays again
  const DROP_GAP = 0.12; // seconds between apples dropping into the clearing, in the lobby
  const BLOW_T = 0.5; // an apple caught leafless, blown up and away before it bursts
  // A leaf on a stem: leaf.glb (3.7 long as modelled, its stalk's end 1.53
  // under its origin) at about an apple long, leaning back.
  const HELD = 0.7;
  const LEAN = 0.85; // back from upright, so it shows from above whichever way the apple faces
  const LOOSE = 48; // loose leaves at once, at most
  const LEAF_GLOW = new BABYLON.Color3(0.12, 0.32, 0);
  const lerp = (a, b, t) => a + (b - a) * t;

  // A model's meshes, added to the scene to be drawn only as instances.
  function sources(container) {
    container.addAllToScene();
    const meshes = container.meshes.filter((m) => m.getTotalVertices() > 0);
    for (const m of meshes) {
      m.isVisible = false;
      m.isPickable = false;
    }
    return meshes;
  }

  class Snatch {
    static async create(engine, canvas) {
      const game = new Snatch(engine, canvas);
      await game._init();
      return game;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.jolt = new Jolt();
      this.stick = new Stick(canvas, { swipe: true });
      this.shake = 0;
      this.clock = 0;
      this.acc = 0;
      this.puffs = [];
      this.loose = [];
      this.looseNext = 0;
      this.view = { x: 0, z: 0, r: CLEAR_R + 0.6 };
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
      this.windT = 0;
      this.spots = Array.from({ length: N }, () => new V3());
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", new V3(0, 20, -20), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.5;
      this.camera.maxZ = 400;
      this.faces = loadFaces(scene);
      this.burst = new AppleSliceBurstEffect(scene);
      this.tags = new NameTags(scene, this.camera, N);
      const [apple, tree, leaf, stump] = await Promise.all([
        ...["apple", "tosstree", "leaf", "stump"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)),
        this.burst.preload(),
      ]);
      this._buildOrchard(tree, stump);
      this._buildMarks();
      this._leafLook(leaf);
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, fewer pixels.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.snatch = this; // handy for debugging in the console
    }

    // The clearing: a round patch of bare earth, the grass at its edge
    // where an apple stops, long out under the trees (grass.js tufts, as it
    // says for a steep camera, and its bare patch); Apple
    // Toss's tree, as tall as it is there against an apple, round about
    // but for the near side (nothing tall between you and the camera; a
    // few stumps there). The trees are one tree drawn many times
    // (instances: a draw for each of its parts, not for each tree).
    _buildOrchard(tree, stump) {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateDisc("ground", { radius: 120, tessellation: 48 }, scene);
      ground.rotation.x = Math.PI / 2;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      this.grass = Grass.field(scene, { r0: CLEAR_R - 0.5, r1: 28, per: 2.5, tall: [0.5, 0.9], wide: [0.16, 0.24], levels: 2 });
      this.grass.bare({ x: 0, z: 0, rx: CLEAR_R, rz: CLEAR_R, oval: true }, ground.material);
      const ring = (r0, r1, per, tall, wide, levels) => {
        const n = Math.round(per * Math.PI * (r1 * r1 - r0 * r0));
        const m = new Float32Array(16 * n);
        for (let i = 0; i < n; i++) {
          const r = Math.sqrt(lerp(r0 * r0, r1 * r1, Math.random()));
          const a = TAU * Math.random();
          Grass.blade(m, i, r * Math.cos(a), 0, r * Math.sin(a), lerp(wide[0], wide[1], Math.random()), lerp(tall[0], tall[1], Math.random()));
        }
        this.grass.addLayer(m, levels);
      };
      ring(28, 90, 0.3, [0.5, 0.9], [0.2, 0.3], 1);

      // The trees: a ring just out from the clearing, another behind, and
      // more far off, none on the near side.
      const places = [];
      const round = (n, r, spread, open) => {
        for (let k = 0; k < n; k++) {
          const a = -Math.PI / 2 + open + ((TAU - 2 * open) * (k + 0.5)) / n + 0.1 * Math.sin(k * 7 + r);
          const d = r + spread * ((k * 0.618 + r) % 1);
          places.push({ size: 0.85 + 0.3 * ((k * 0.37 + r * 0.1) % 1), yaw: a * 5 + r, at: new V3(d * Math.cos(a), 0, d * Math.sin(a)) });
        }
      };
      round(8, 21, 2, 1);
      round(11, 33, 4, 0.8);
      round(14, 52, 8, 0.5);
      const meshes = sources(tree);
      places.forEach(({ size, yaw, at }, k) => {
        const node = new BABYLON.TransformNode(`tree${k}`, scene);
        node.position.copyFrom(at);
        node.rotation.y = yaw;
        node.scaling.set(size, size, -size); // (mirrored in z, as the model's own root: glTF's handedness)
        for (const m of meshes) {
          const inst = m.createInstance(`tree${k}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
        node.getChildMeshes().forEach((m) => m.freezeWorldMatrix());
      });
      // Stumps on the near side, where trees once stood.
      const stumps = sources(stump);
      [[-2.2, 17], [-1.5, 19], [-0.9, 16]].forEach(([a, r], k) => {
        const node = new BABYLON.TransformNode(`stump${k}`, scene);
        node.position.set(r * Math.cos(a), 0, r * Math.sin(a));
        const s = 0.3 + 0.05 * k;
        node.scaling.set(s, s * (0.8 + 0.2 * k), -s);
        node.rotation.y = k * 2.1;
        for (const m of stumps) {
          const inst = m.createInstance(`stump${k}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
      });
    }

    // What's drawn on the grass: a shadow under each apple, a glow under
    // each with a leaf, the ring under yours, the puffs of a dash landing.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.isVisible = false;
      // The glow: a soft disc of light, brightest in the middle.
      const tex = new BABYLON.DynamicTexture("glowTex", 128, scene, false);
      const ctx = tex.getContext();
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.5, "rgba(255,255,255,0.7)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      tex.hasAlpha = true;
      tex.update();
      const glow = BABYLON.MeshBuilder.CreateGround("glow", { width: 1, height: 1 }, scene);
      const gm = new BABYLON.StandardMaterial("glowMat", scene);
      gm.disableLighting = true;
      gm.emissiveColor = new BABYLON.Color3(1, 0.92, 0.35);
      gm.diffuseTexture = tex;
      gm.opacityTexture = tex;
      gm.backFaceCulling = false;
      glow.material = gm;
      glow.isVisible = false;
      glow.isPickable = false;
      this.glow = glow;
      // A thin ring lying flat, for puffs and for yours.
      const ring = BABYLON.MeshBuilder.CreateTorus("puff", { diameter: 2, thickness: 0.12, tessellation: 32 }, scene);
      const pm = new BABYLON.StandardMaterial("puffMat", scene);
      pm.disableLighting = true;
      pm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      ring.material = pm;
      ring.setEnabled(false);
      for (let i = 0; i < 10; i++) {
        const m = ring.clone(`puff${i}`);
        m.setEnabled(false);
        this.puffs.push({ mesh: m, t: 1, life: 1, grow: 1 });
      }
      this.youRing = BABYLON.MeshBuilder.CreateTorus("youRing", { diameter: 2 * R + 0.3, thickness: 0.1, tessellation: 32 }, scene);
      const ym = new BABYLON.StandardMaterial("youRingMat", scene);
      ym.disableLighting = true;
      ym.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
      this.youRing.material = ym;
    }

    // leaf.glb: the big leaf on a stem (its own material, lit up a little so
    // it shows bright against the grass), and loose leaves, flung about.
    _leafLook(container) {
      const [src] = sources(container);
      const bright = src.material.clone("heldLeaf");
      bright.emissiveColor = LEAF_GLOW;
      this.leafSrc = src;
      this.heldMat = bright;
      for (let i = 0; i < LOOSE; i++) {
        const mesh = src.createInstance(`loose${i}`);
        mesh.isPickable = false;
        mesh.scaling.set(0.22, 0.22, -0.22);
        mesh.rotationQuaternion = BABYLON.Quaternion.Identity();
        mesh.setEnabled(false);
        this.loose.push({ mesh, life: 0, v: new V3(), spin: new V3() });
      }
    }

    // An apple, as Royale's: the model (squashed from its feet), its own
    // face, its shadow; its leaf, on its stem, and the glow under it; yours
    // with the yellow cone over it. The model's own little leaves are taken
    // off, so a bare stem reads as no leaf.
    _addApple(container, i) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`snatch${i}`, scene);
      const yaw = new BABYLON.TransformNode(`snatchYaw${i}`, scene);
      const lean = new BABYLON.TransformNode(`snatchLean${i}`, scene);
      const squash = new BABYLON.TransformNode(`snatchSquash${i}`, scene);
      yaw.parent = node;
      lean.parent = yaw;
      squash.parent = lean;
      const inst = container.instantiateModelsToScene((n) => `n${i}_${n}`, false);
      const root = inst.rootNodes[0];
      root.parent = squash;
      for (const ag of inst.animationGroups) ag.stop();
      const idle = inst.animationGroups.find((ag) => /idle/i.test(ag.name));
      if (idle) {
        idle.start(true, 1.8 + 0.5 * Math.random());
        idle.goToFrame(idle.from + Math.random() * (idle.to - idle.from));
      }
      const meshes = root.getChildMeshes(false);
      const body = meshes.find((m) => /body$/.test(m.name));
      for (const m of meshes) if (/leaves$/.test(m.name)) m.setEnabled(false);
      // The leaf, at the stem's top, leaning out; it sways on its node.
      const stalk = new BABYLON.TransformNode(`snatchStalk${i}`, scene);
      stalk.parent = squash;
      stalk.position.y = 2.45;
      const leaf = this.leafSrc.clone(`snatchLeaf${i}`);
      leaf.isVisible = true;
      leaf.material = this.heldMat;
      leaf.parent = stalk;
      leaf.scaling.set(HELD, HELD, -HELD);
      leaf.position.set(0, 1.53 * HELD * 0.9, 0);
      stalk.setEnabled(false);
      const glow = this.glow.createInstance(`glow${i}`);
      glow.setEnabled(false);
      const v = {
        i, node, yaw, lean, squash, root, body, stalk, glow,
        red: body.material,
        face: new Face(root, this.faces, `snatchFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`shadow${i}`), { rotation: new V3(Math.PI / 2, 0, 0) }),
        tall: 1, tallV: 0, tilt: 0, heading: 0, hurt: 0, glad: 0, hop: 0,
        had: false, pop: 1, blow: 0,
        drop: new DropIn(40),
      };
      if (i === 0) {
        const cone = BABYLON.MeshBuilder.CreateCylinder("you", { height: 0.9, diameterTop: 0, diameterBottom: 0.8, tessellation: 6 }, scene);
        const cm = new BABYLON.StandardMaterial("youMat", scene);
        cm.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
        cm.disableLighting = true;
        cone.material = cm;
        cone.rotation.x = Math.PI;
        cone.parent = node;
        cone.renderingGroupId = 1; // over everything: yours is never lost
        v.cone = cone;
      }
      return v;
    }

    // ─── Rounds ──────────────────────────────────────────────────────

    enter() {
      this.active = true;
      this.fallIn = 0;
      document.getElementById("soloHud").textContent = this.mine = "";
      this._newRound();
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.stick.enable(false);
      showBanner("");
      this._hud();
      this.tags.update([]);
    }

    // A frame while leaving (royale.js takes its picture): the camera tipped
    // up to the sky, f (0 to 1) of the way.
    out(dt, f) {
      this._update(dt);
      this.camera.rotation.x -= INTRO_PITCH * fallEase(f);
    }

    frame(dt, over) {
      this._update(dt);
      this.scene.render();
      over();
    }

    _again() {
      if (this.active && this.state === "over" && this.overT > OVER_WAIT) this.onAgain ? this.onAgain() : this._newRound();
    }

    // A new round, from its lobby: everyone dropping into the clearing,
    // free to mill about (no leaves yet) till it starts.
    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.goT = this.windT = 0;
      this.acc = 0;
      this.youOut = false;
      this.stick.enable(false);
      // Colours: yours as picked on the title, the bots' as in Royale.
      const yours = appleColour();
      this.apples.forEach((v, i) => {
        v.colour = i === 0 ? yours : otherColour(i - 1, yours);
        v.body.material = appleSkin(v.red, v.colour);
        const a = this.round.apples[i];
        v.px = a.x;
        v.pz = a.z;
        v.heading = Math.atan2(-a.fx, -a.fz);
        v.tall = 1;
        v.tallV = v.tilt = v.hurt = v.glad = v.blow = 0;
        v.had = false;
        v.node.setEnabled(true);
        v.shadow.setEnabled(true);
        v.face.set(null);
        v.drop.start(DROP_FROM + 3);
        v.dropAt = DROP_GAP * ((i * 3) % N); // not round in order
        v.out = false;
      });
      for (const p of this.puffs) p.mesh.setEnabled(false);
      for (const l of this.loose) (l.life = 0), l.mesh.setEnabled(false);
      this.view = { x: 0, z: 0, r: CLEAR_R + 0.6 };
      if (this.active) showBanner(`${NAME}\n${HOW_TO}`, true);
      this._hud();
    }

    // Royale's status line, top left (royale.js _updateHUD, _aliveStatus);
    // the time till the wind and whether you've a leaf, top right.
    _hud() {
      const el = document.getElementById("hud");
      const r = this.round;
      const left = r.left;
      let text = "";
      let mine = "";
      if (!this.active) text = "";
      else if (this.online) text = this.online.status();
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(this.lobbyT))}`;
      else if (this.state === "play") text = this.youOut ? `you're out · ${left} left` : `${left} apples left`;
      if (this.active && this.state === "play" && r.phase === "chase") {
        mine = `wind in ${Math.max(0, Math.ceil(r.cutAt - r.t))}`;
        if (!this.youOut) mine += `<br>${r.apples[0].leaf ? "keep your leaf!" : "snatch a leaf!"}`;
      }
      if (el.textContent !== text) el.textContent = text;
      const hud = document.getElementById("soloHud");
      if (this.mine !== mine) hud.innerHTML = this.mine = mine;
    }

    // The big words mid-screen while playing: "go!", the last three
    // seconds before the wind, "wind!".
    _words(dt) {
      const r = this.round;
      if (!this.active || this.state !== "play") return;
      let text = "";
      if (this.goT > 0) text = "go!";
      else if (this.windT > 0) text = "wind!";
      else if (r.phase === "chase" && r.cutAt - r.t < 3) text = String(Math.ceil(r.cutAt - r.t));
      this.goT -= dt;
      this.windT -= dt;
      showBanner(text);
    }

    // ─── A frame ─────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      const r = this.round;
      // A breeze, rising and falling; a gale as the wind comes.
      const coming = r.phase === "chase" ? Math.max(0, 1 - (r.cutAt - r.t) / 3) : 0;
      this.grass.update(dt, 0.8 + 0.4 * Math.sin(0.25 * this.clock) + 2.4 * coming * coming + (this.windT > 0 ? 2 : 0));
      if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else if (this.state === "lobby" || this.state === "play") {
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          const s = this.stick.read();
          const you = [{ x: s.x, z: s.y, button: s.button }];
          for (const v of this.apples) {
            v.px = r.apples[v.i].x;
            v.pz = r.apples[v.i].z;
          }
          if (this.state === "lobby") r.lobby(you);
          else r.step(you);
          this._events();
        }
        if (this.state === "lobby") {
          // Yours moves once it's dropped in; at the end, the round starts
          // from where everyone stands.
          if (!this.stick.on && this.apples[0].drop.landed) this.stick.enable(this.active);
          this.lobbyT -= dt;
          if (this.lobbyT <= 0) {
            r.start();
            this.state = "play";
            this.goT = GO_T;
          }
        }
        this._words(dt);
      } else {
        // Over: the rules run on for the winner's last slide.
        if (this.state === "over") this.overT += dt;
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          for (const v of this.apples) {
            v.px = r.apples[v.i].x;
            v.pz = r.apples[v.i].z;
          }
          r.step([]);
          this._events();
        }
      }
      const alpha = this.acc / DT;
      for (const v of this.apples) this._drawApple(v, dt, alpha);
      this._drawPuffs(dt);
      this._drawLoose(dt);
      this._aim(dt);
      this._hud();
      // The names under the apples, as Royale's.
      this.tags.update(this.apples.map((v) => (this.active && !v.out && v.blow <= 0 && v.node.position.y < 25 ? this.spots[v.i].copyFrom(v.node.position) : null)));
      // The grass giving way round the apples' feet.
      this.grass.press(this.apples.map((v) => (!v.out && v.blow <= 0 && v.node.position.y < 1 ? { x: v.node.position.x, y: 0, z: v.node.position.z, r: 1.1 } : null)));
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "dash") {
          v.tallV += 4;
          if (e.i === 0) navigator.vibrate && navigator.vibrate(15);
        } else if (e.type === "snatch" || e.type === "shove") {
          const w = this.apples[e.j];
          w.hurt = 0.7;
          w.tallV -= 8;
          v.tallV -= 3;
          const a = r.apples[e.i], b = r.apples[e.j];
          this._puff((a.x + b.x) / 2, 0.5, (a.z + b.z) / 2, 0.5, 1.6, 0.3);
          if (e.type === "snatch") {
            v.glad = 0.8;
            this._fling(5, b.x, 2.8, b.z, 0.5, 2.5);
            if (e.i === 0 || e.j === 0) navigator.vibrate && navigator.vibrate(e.i === 0 ? 30 : [40, 40, 40]);
          }
          if (e.i === 0 || e.j === 0) this.shake = Math.max(this.shake, e.j === 0 && e.type === "snatch" ? 0.03 : 0.012);
        } else if (e.type === "bump") {
          this.apples[e.j].tallV -= 3;
        } else if (e.type === "cut") {
          // The wind: every leaf blown off.
          this.windT = WIND_T;
          for (const a of r.apples) {
            const w = this.apples[a.i];
            if (w.had) this._fling(4, a.x, 3, a.z, 0.6, 4);
          }
        } else if (e.type === "out") {
          // Caught without one: blown up and away, then in pieces.
          v.blow = BLOW_T;
          v.face.set("woah");
          if (e.i === 0) {
            this.youOut = true;
            this.youRing.setEnabled(false);
            this.stick.enable(false);
            this.jolt.start();
          }
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active) showBanner(wonWords(e.i === 0 ? "you win" : `${NameTags.nameOf(e.i)} wins`));
        }
      }
      r.events.length = 0;
    }

    // The apple burst into slices, in its own colour.
    _burst(v, x, y, z) {
      this.burst.burst({
        center: new V3(x, y, z),
        colour: v.colour,
        lifetimeMs: 1800,
        radialMin: 0.6,
        radialMax: 1.6,
        upMin: 3.5,
        upMax: 5.5,
        gravity: -26,
      });
    }

    _drawApple(v, dt, alpha) {
      if (v.out) return;
      const r = this.round;
      const a = r.apples[v.i];
      const x = lerp(v.px, a.x, alpha);
      const z = lerp(v.pz, a.z, alpha);
      let y = 0;
      // Dropping in, through the lobby.
      if (this.state === "lobby" || v.drop.y > 0 || v.drop.t < 0.3) {
        if (LOBBY_TIME - this.lobbyT < v.dropAt) y = 30;
        else {
          const was = v.drop.landed;
          v.drop.update(dt);
          y = v.drop.y;
          if (!was && v.drop.landed) this._puff(x, 0.03, z, 0.6, 1.5, 0.25);
        }
      }
      // Blown away: up and out, spinning, then burst.
      if (v.blow > 0) {
        v.blow -= dt;
        const f = 1 - v.blow / BLOW_T;
        const d = Math.hypot(x, z) || 1;
        v.node.position.set(x + (x / d) * 3 * f, 4 * f * (2 - f), z + (z / d) * 3 * f);
        v.yaw.rotation.y += 14 * dt;
        v.stalk.setEnabled(false);
        v.glow.setEnabled(false);
        if (v.blow <= 0) {
          this._burst(v, v.node.position.x, v.node.position.y + 0.6, v.node.position.z);
          v.node.setEnabled(false);
          v.shadow.setEnabled(false);
          v.out = true;
        }
        return;
      }
      v.node.position.set(x, y, z);

      // Turned the way it faces (its face is its -z).
      const want = Math.atan2(-a.fx, -a.fz);
      let d = want - v.heading;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      v.heading += d * (1 - Math.exp(-14 * dt));
      v.yaw.rotation.y = v.heading;

      // Squash: a spring for its height; stretched and leaning in a dash,
      // crouched and wobbling after a miss; a hop as it walks.
      let tall = 1;
      let tilt = 0;
      const speed = Math.hypot(a.vx, a.vz);
      if (a.state === "dash") {
        tall = 1.12;
        tilt = -0.4;
      } else if (a.state === "wind") {
        tall = 0.78;
        tilt = 0.2;
      } else if (a.state === "miss") {
        tall = 0.85;
        tilt = 0.2 * Math.sin(a.st * 18);
      } else if (a.state === "stun") {
        tilt = 0.25 * Math.sin(a.st * 30);
      }
      v.tallV += (90 * (tall - v.tall) - 9 * v.tallV) * dt;
      v.tall += v.tallV * dt;
      v.tilt += (tilt - v.tilt) * (1 - Math.exp(-12 * dt));
      const tl = v.tall * (this.state === "lobby" ? v.drop.tall : 1);
      const wide = 1 / Math.sqrt(Math.max(0.4, tl));
      v.squash.scaling.set(wide, tl, wide);
      v.lean.rotation.x = v.tilt;
      const walking = (a.state === "free" || a.state === "hit") && speed > 1.2 && y === 0;
      v.hop = walking ? v.hop + dt * (6 + speed) : 0;
      v.squash.position.y = walking ? 0.18 * Math.abs(Math.sin(v.hop)) : 0;
      if (r.over && v.i === r.winner) {
        // The winner jumps for joy.
        v.hop += dt * 7;
        v.squash.position.y = 0.9 * Math.abs(Math.sin(v.hop));
      }

      // Its leaf: popping on as it gets one (springing past full size and
      // back), swaying as it goes; blinking while it's just been taken and
      // can't be again. The glow under it.
      if (a.leaf && !v.had) v.pop = 0;
      v.had = a.leaf;
      v.stalk.setEnabled(a.leaf);
      v.glow.setEnabled(a.leaf && y < 1);
      if (a.leaf) {
        v.pop = Math.min(1, v.pop + dt / 0.35);
        const s = 1 + Math.sin(v.pop * Math.PI * 1.5) * (1 - v.pop) * 1.2 - (1 - v.pop) ** 3;
        const blink = a.safe > 0 ? 1 + 0.18 * Math.sin(this.clock * 30) : 1;
        v.stalk.scaling.setAll(Math.max(0.01, s * blink));
        v.stalk.rotation.z = 0.12 * Math.sin(this.clock * 3 + v.i) - 0.25 * v.tilt;
        v.stalk.rotation.x = LEAN - 0.04 * speed + 0.08 * Math.sin(this.clock * 2.3 + v.i);
        const pulse = 3.6 + 0.4 * Math.sin(this.clock * 5 + v.i) + (a.safe > 0 ? 0.6 : 0);
        v.glow.position.set(x, 0.05, z);
        v.glow.scaling.set(pulse, 1, pulse);
      }

      // Its shadow.
      v.shadow.position.set(x, 0.03, z);
      v.shadow.scaling.setAll(Math.max(0.3, 1 - y * 0.08));
      v.shadow.setEnabled(y < 25);
      if (v.cone) {
        v.cone.position.y = (a.leaf ? 4.9 : 3) + 0.15 * Math.sin(this.clock * 4);
        this.youRing.setEnabled(a.alive && y === 0);
        this.youRing.position.set(x, 0.04, z);
      }

      // Its face: what it's doing, and how it's doing.
      v.hurt -= dt;
      v.glad -= dt;
      const left = r.cutAt - r.t;
      let face = null;
      if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0) face = "grimace";
      else if (v.glad > 0) face = "elated";
      else if (a.state === "dash" || a.state === "wind") face = "frown";
      else if (a.state === "miss") face = "o";
      else if (r.phase === "chase" && !a.leaf && left < 3) face = "woah";
      v.face.set(face);
    }

    // `n` loose leaves flung from about (x, y, z), up to `spread` round it,
    // as fast as `speed` (timber!'s).
    _fling(n, x, y, z, spread, speed) {
      for (let k = 0; k < n; k++) {
        const l = this.loose[this.looseNext];
        this.looseNext = (this.looseNext + 1) % LOOSE;
        l.mesh.setEnabled(true);
        l.mesh.position.set(x + (Math.random() - 0.5) * 2 * spread, y + Math.random() * spread * 0.6, z + (Math.random() - 0.5) * 2 * spread);
        l.v.set((Math.random() - 0.5) * speed, (0.4 + Math.random()) * speed, (Math.random() - 0.5) * speed);
        l.spin.set(Math.random() * 6 - 3, Math.random() * 6 - 3, Math.random() * 6 - 3);
        l.life = 2 + Math.random();
      }
    }

    _drawLoose(dt) {
      for (const l of this.loose) {
        if (l.life <= 0) continue;
        l.life -= dt;
        // Falling as a leaf does: slowly, drifting, rocking.
        l.v.y = Math.max(l.v.y - 14 * dt, -2.6);
        l.v.x *= Math.exp(-1.5 * dt);
        l.v.z *= Math.exp(-1.5 * dt);
        const p = l.mesh.position;
        p.addInPlace(l.v.scale(dt));
        p.x += Math.sin(3 * l.life + l.spin.x) * 0.6 * dt;
        if (p.y < 0.05) {
          p.y = 0.05;
          l.v.set(0, 0, 0);
        } else {
          const q = BABYLON.Quaternion.RotationYawPitchRoll(l.spin.y * dt, l.spin.x * dt, l.spin.z * dt);
          l.mesh.rotationQuaternion.multiplyInPlace(q);
        }
        if (l.life <= 0) l.mesh.setEnabled(false);
      }
    }

    // A ring spreading and fading: a dash landing, a landing.
    _puff(x, y, z, size, grow, life) {
      const p = this.puffs.find((q) => q.t >= q.life) || this.puffs[0];
      p.t = 0;
      p.life = life;
      p.size = size;
      p.grow = grow;
      p.mesh.position.set(x, y, z);
      p.mesh.setEnabled(true);
    }

    _drawPuffs(dt) {
      for (const p of this.puffs) {
        if (p.t >= p.life) continue;
        p.t += dt;
        const f = Math.min(1, p.t / p.life);
        p.mesh.scaling.setAll(p.size + p.grow * (1 - (1 - f) ** 2));
        p.mesh.visibility = 1 - f;
        if (f >= 1) p.mesh.setEnabled(false);
      }
    }

    // The camera: fixed, looking down at a steep three-quarter, back far
    // enough to see the whole clearing on this screen; onto the winner at
    // the end.
    _aim(dt) {
      const r = this.round;
      let want = { x: 0, z: 0, r: CLEAR_R + 0.6 };
      if (r.over && r.winner >= 0) {
        const w = r.apples[r.winner];
        want = { x: w.x, z: w.z + 2.4, r: 3.5 }; // it low on the screen, under the words
      }
      const k = 1 - Math.exp(-ZOOM * dt);
      const v = this.view;
      v.x += (want.x - v.x) * k;
      v.z += (want.z - v.z) * k;
      v.r += (want.r - v.r) * k;
      const D = this._fit(v.r);
      const cam = this.camera;
      cam.position.set(v.x, D * Math.sin(PITCH), v.z - D * Math.cos(PITCH));
      cam.rotation.set(PITCH, 0, 0);
      if (this.fallIn < FALL_IN) {
        this.fallIn += dt;
        cam.rotation.x -= INTRO_PITCH * (1 - fallEase(Math.min(1, this.fallIn / FALL_IN)));
      }
      this.shake *= Math.exp(-10 * dt);
      cam.rotation.x += this.shake * Math.cos(47 * this.clock);
      cam.rotation.y += this.shake * Math.sin(61 * this.clock);
      this.jolt.update(dt, cam);
    }

    // How far back the camera has to be for a circle of radius rad on the
    // ground (and apples, and their leaves, standing on its rim) to fit
    // the screen (sumo's).
    _fit(rad) {
      const aspect = this.engine.getAspectRatio(this.camera);
      const tanV = Math.tan(FOV / 2);
      const tanH = tanV * aspect;
      const sp = Math.sin(PITCH), cp = Math.cos(PITCH);
      const fits = (D) => {
        for (let i = 0; i < 16; i++) {
          const px = rad * Math.cos((i * Math.PI) / 8);
          const pz = rad * Math.sin((i * Math.PI) / 8);
          for (const py of [0, 2.4]) {
            // From the camera (looking at the origin from D back).
            const dx = px, dy = py - D * sp, dz = pz + D * cp;
            const depth = -dy * sp + dz * cp;
            const up = dy * cp + dz * sp;
            if (Math.abs(dx) > SIDE_ROOM * tanH * depth) return false;
            if (up > TOP_ROOM * tanV * depth || up < -SIDE_ROOM * tanV * depth) return false;
          }
        }
        return true;
      };
      let lo = 3, hi = 300;
      for (let n = 0; n < 24; n++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) hi = mid;
        else lo = mid;
      }
      return hi;
    }
  }

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). The
  // lists are the server's (drawvidverse's games/appleroyale/sims/snatch.ts),
  // by index: an apple's states, and what m3 brings of yours.

  const STATES = ["free", "dash", "hit", "miss", "stun", "out", "wind"];
  const ME = ["x", "z", "vx", "vz", "fx", "fz", "st", "cool", "want", "held", "leaf", "safe"];

  const online = {
    mine: ["dash"],

    begin(d) {
      d.out = []; // the apples shown going out
      d.wears = d.wore = false; // yours has a leaf, as the apples drawn have it: this frame, and the last
    },

    // (No `gone`: yours goes out with the others, as the wind's shown.)

    setMe(d, st) {
      const me = d.mode.round.apples[0];
      Online3D.fill(me, ME, st, ["held", "leaf"]);
      me.state = STATES[st[ME.length]];
    },

    // (The clearing's edge is in the move; whether a dash lands is the
    // server's to say.)
    predict(d, input, again) {
      const r = d.mode.round;
      const from = r.events.length;
      r._move(r.apples[0], input);
      if (again) r.events.length = from;
    },

    event(d, e) {
      // Yours is ahead of the apples drawn (it's predicted), its leaf gone
      // already as the wind's shown: blown off it as off the others.
      if (e.type === "cut" && d.wore) d.mode.apples[0].had = true;
      d.mode.round.events.push(e);
    },

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      // The wind's on its way while the server says when (lc).
      r.phase = r.over ? "over" : s0.lc !== undefined ? "chase" : "break";
      r.cutAt = s0.lc ?? Infinity;
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        const S = d.seat(L);
        const p = s0.la[S];
        const q = s1.la[S] || p;
        if (L === 0) d.wears = !!p && !!p[8];
        if (!p) {
          // Out, as the apples drawn reach the wind: the game's own "out"
          // (blown up and away from where it was).
          if (!d.out[L]) r.events.push({ type: "out", i: L });
          d.out[L] = true;
          Object.assign(a, { alive: false, state: "out", leaf: false });
          return;
        }
        if (L === 0 && predicting) return;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.z, a.vx, a.vz, a.fx, a.fz] = [g(0), g(1), g(2), g(3), g(4), g(5)];
        // What it's doing and whether it has a leaf: as of s0, so a leaf is
        // never gone before the wind that took it is shown.
        a.state = STATES[p[6]];
        a.st = p[6] === q[6] ? g(7) : p[7];
        a.leaf = !!p[8];
        a.safe = p[9];
      });
      r.left = r.apples.filter((a) => a.alive).length;
      // The game's state: lobby → play → over. Its lobby clock only times
      // the drop-in (so it runs on, should the round start before all are
      // down).
      m.lobbyT -= d.dt;
      m.windT -= d.dt;
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
        m.stick.enable(false);
      }
    },

    // The events queued (the server's, and those of predicting yours), shown;
    // and yours moves once it's dropped in.
    flush(d) {
      const m = d.mode;
      m._events();
      d.wore = d.wears;
      if (m.active && !m.stick.on && !m.youOut && m.apples[0].drop.landed && d.phase !== "over") m.stick.enable(true);
    },

    // "wind!", and the last three seconds before it (the game's _words).
    words(d) {
      const m = d.mode;
      const r = m.round;
      if (m.windT > 0) return "wind!";
      return r.phase === "chase" && r.cutAt - r.t < 3 ? String(Math.ceil(r.cutAt - r.t)) : "";
    },
  };

  PARTY3D.add({ id: "snatch", name: NAME, how: HOW_TO, Mode: Snatch, Rules, online });
})();
