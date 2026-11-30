// Head Stack: windfall apples rain into a clearing in the orchard, each
// laying its shadow on the grass first. Stand under one and it lands on your
// head; catch more and they pile up into a wobbling tower that sways as you
// go. Lean it too far and the top half tumbles off, for anyone to catch.
// Tap to bump a rival (a short shove that shakes their tower); hold to brace
// (you stop, and your tower steadies). Every ten seconds the two shortest
// towers are out, till one is left. Apples come faster as it goes on, and
// then the wind gets up and leans every tower.
//
// The rules (apples, towers, windfalls, bots) come first and use neither the
// engine nor the page, so they run in node too (module.exports); the drawing
// after.

// Needs common.js, grass.js, sliceBurst.js and arena3d.js (in the page).

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // The ground is x (right) and z (away from the camera); y is up. Fixed steps
  // of STEP seconds.

  const STEP = 1 / 60;
  const N = 10; // apples: you and nine bots
  const BODY_R = 0.85; // an apple's body (common.js APPLE_R)
  const CLEAR_R = 9; // the clearing; an apple's middle keeps BODY_R inside it
  const SPAWN_R = 4.5;
  const COUNTDOWN = 3;

  // Walking: towards where the stick points, the speed coming and going over
  // about 1/RESP seconds; slower the more you carry.
  const SPEED = 6.5;
  const SLOW = 0.03; // each apple carried: top speed SPEED / (1 + SLOW × apples)
  const RESP = 5;

  // The button: let go of it within TAP_T and it's a bump, a short dash the
  // way you face; hold it longer and you brace.
  const TAP_T = 0.2;
  const LUNGE_V = 11; // the dash's speed…
  const LUNGE_T = 0.2; // …and how long
  const LUNGE_COOL = 1; // before the next
  const RECOVER = 0.4; // after it, standing (so dashing about is no quicker than walking)
  // A bump that lands: the one hit is shoved (PUSH, dying away at
  // KNOCK_DECAY) and its tower shaken (HIT_KICK, radians a second, every
  // apple in it); one bracing takes BRACED of it. The bumper's own tower
  // lurches back a little (SELF_KICK) as it sets off.
  const PUSH = 6;
  const KNOCK_DECAY = 5;
  const HIT_KICK = 1.2;
  const SELF_KICK = 0.35;
  const BRACED = 0.3;

  // The tower: each apple on it an upside-down pendulum on the one under it
  // (its lean, θ, radians each way), springy where they meet, toppling under
  // its own weight (TOPPLE) when it leans. Each feels FEEL of the
  // acceleration of what it sits on; bracing, BRACE_FEEL, with stiffer,
  // better damped joints.
  const APPLE_H = 0.85; // each one up the tower
  const HEAD = 1.6; // the first sits this high (on an apple's head)
  const TOPPLE = 4; // 1/s²
  const STIFF = 80;
  const DAMP = 6;
  const FEEL = 0.22;
  const BRACE_STIFF = 110;
  const BRACE_DAMP = 22;
  const BRACE_FEEL = 0.05;
  const BEND = 0.5; // how much each one's springs hold it in line with the one under it, rather than upright
  // It goes over once its top is this far out past its foot: the top half
  // tumbles off.
  const tipAt = (n) => 0.75 + 0.06 * n;

  // Windfalls: each shows its shadow WARN seconds before it lands; caught by
  // the apple whose middle is nearest, within CATCH_R; else it's lost in the
  // grass. Tumbling apples land FLY_T after they go, up to FLY_FAR out.
  const CATCH_R = 1.0;
  const WARN = [1.3, 0.8];
  const EVERY = [0.5, 0.25]; // seconds between windfalls
  const FLY_T = 0.9;
  const FLY_FAR = [1.6, 4.5];
  const RAMP = 45; // the round gets harder from its start to this far in

  // The wind: from WIND_AT, rising to WIND (an acceleration along x, every
  // apple in a tower feeling it), now one way, now the other.
  const WIND_AT = 18;
  const WIND = 2.5;
  const WIND_TURN = [6, 10]; // seconds before it may change

  // The cuts: the first CUT_FIRST seconds in, then every CUT_EVERY, the
  // two shortest towers are out (with two left, the shorter). Ties: whoever
  // has held that height longest stays; then whoever's caught more; then
  // the dice (a number each, drawn as the round starts).
  const CUT_FIRST = 12;
  const CUT_EVERY = 10;

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // How far a tower's top is out past its foot (x, z).
  function topOff(a) {
    let x = 0;
    let z = 0;
    for (const s of a.stack) {
      x += APPLE_H * Math.sin(s.tx);
      z += APPLE_H * Math.sin(s.tz);
    }
    return [x, z];
  }

  // How near going over (0 upright, 1 going).
  function lean(a) {
    if (!a.stack.length) return 0;
    const [x, z] = topOff(a);
    return Math.hypot(x, z) / tipAt(a.stack.length);
  }

  class Round {
    // seed: the round's randomness; the apples, `n` of them, start in a ring
    // round the middle, the first nearest the camera. `count`: seconds before
    // play, the apples free to move and nothing yet falling (the lobby).
    constructor(seed, n = N, count = COUNTDOWN) {
      this.rng = mulberry32(seed);
      this.count = count;
      this.t = 0; // since the countdown began
      this.clock = 0; // since play began
      this.phase = "count"; // count → play → over
      this.winner = -1;
      this.events = []; // what happened since the drawing last looked (it empties it)
      this.apples = [];
      for (let i = 0; i < n; i++) {
        const ang = -Math.PI / 2 + (2 * Math.PI * i) / n;
        this.apples.push({
          x: SPAWN_R * Math.cos(ang),
          z: SPAWN_R * Math.sin(ang),
          vx: 0,
          vz: 0,
          kx: 0, // a shove, on top of where it's going
          kz: 0,
          ax: 0, // what its tower last felt
          az: 0,
          fx: -Math.cos(ang), // facing: the middle
          fz: -Math.sin(ang),
          press: 0, // how long the button's been held
          brace: false,
          lunge: 0, // dashing, this much longer
          cool: 0,
          hit: -1, // who its dash has bumped
          stack: [], // its tower, from the bottom: { tx, tz, wx, wz }
          since: 0, // when it came to the height it is
          caught: 0,
          dice: this.rng(),
          alive: true,
          place: 0,
        });
      }
      this.drops = []; // windfalls on their way down: { id, x, z, left, warn, from }
      this.dropId = 0;
      this.next = 0.6;
      this.cutAt = CUT_FIRST;
      this.wind = 0;
      this.windWay = this.rng() < 0.5 ? -1 : 1;
      this.windTurn = WIND_AT + lerp(WIND_TURN[0], WIND_TURN[1], this.rng());
      this.alive = n;
    }

    // How far into the ramp (0 to 1).
    get hard() {
      return clamp(this.clock / RAMP, 0, 1);
    }

    // Seconds till the next cut.
    get cutIn() {
      return Math.max(0, this.cutAt - this.clock);
    }

    // One step; inputs[i] = { x, z, button } (x, z: where it wants to go, at
    // most 1 long; button: held).
    step(inputs) {
      this.t += STEP;
      if (this.phase === "count" && this.t >= this.count) this.phase = "play";
      if (this.phase !== "count") this.clock += STEP;
      if (this.phase === "play") {
        this._windfalls();
        this._blow();
      }
      this._move(inputs);
      this._collide();
      this._land();
      if (this.phase === "play" && this.clock >= this.cutAt) this._cut();
    }

    // ─── Apples ────────────────────────────────────────────────────────

    _move(inputs) {
      const free = this.phase !== "over";
      for (let i = 0; i < this.apples.length; i++) {
        const a = this.apples[i];
        if (!a.alive) continue;
        const inp = (free && inputs[i]) || { x: 0, z: 0, button: false };
        a.cool = Math.max(0, a.cool - STEP);
        // The button: a tap bumps, a hold braces.
        if (inp.button) a.press += STEP;
        else {
          if (a.press > 0 && a.press < TAP_T && a.cool <= 0 && a.lunge <= 0) this._dash(a, i);
          a.press = 0;
        }
        a.brace = a.press >= TAP_T;
        // Walking, or stopping (bracing, dashing).
        const k = Math.min(1, Math.hypot(inp.x, inp.z));
        const top = SPEED / (1 + SLOW * a.stack.length);
        const still = a.brace || a.lunge > 0 || a.cool > LUNGE_COOL - LUNGE_T - RECOVER;
        const wx = still ? 0 : inp.x * top;
        const wz = still ? 0 : inp.z * top;
        const r = 1 - Math.exp(-RESP * STEP);
        const dvx = (wx - a.vx) * r;
        const dvz = (wz - a.vz) * r;
        a.vx += dvx;
        a.vz += dvz;
        a.ax = dvx / STEP;
        a.az = dvz / STEP;
        if (k > 0.2 && !still) {
          a.fx = inp.x / k;
          a.fz = inp.z / k;
        }
        let mx = a.vx + a.kx;
        let mz = a.vz + a.kz;
        if (a.lunge > 0) {
          a.lunge -= STEP;
          mx += a.fx * LUNGE_V;
          mz += a.fz * LUNGE_V;
        }
        const kd = Math.exp(-KNOCK_DECAY * STEP);
        a.kx *= kd;
        a.kz *= kd;
        a.x += mx * STEP;
        a.z += mz * STEP;
        // The edge of the clearing.
        const d = Math.hypot(a.x, a.z);
        const max = CLEAR_R - BODY_R;
        if (d > max) {
          const nx = a.x / d;
          const nz = a.z / d;
          a.x = nx * max;
          a.z = nz * max;
          const out = a.vx * nx + a.vz * nz;
          if (out > 0) {
            a.vx -= out * nx;
            a.vz -= out * nz;
          }
          const kout = a.kx * nx + a.kz * nz;
          if (kout > 0) {
            a.kx -= kout * nx;
            a.kz -= kout * nz;
          }
        }
        this._sway(a, i);
      }
    }

    _dash(a, i) {
      a.lunge = LUNGE_T;
      a.cool = LUNGE_COOL;
      a.hit = -1;
      this._kick(a, -a.fx * SELF_KICK, -a.fz * SELF_KICK);
      this.events.push({ type: "dash", i });
    }

    // Every apple in a's tower set swinging (radians a second, each way).
    _kick(a, x, z) {
      for (const s of a.stack) {
        s.wx += x;
        s.wz += z;
      }
    }

    // The tower, one pendulum on another from the bottom up, each feeling
    // the acceleration of what it sits on (the apple's, then each one's
    // under it); then whether it's gone over.
    _sway(a, i) {
      const n = a.stack.length;
      if (!n) return;
      const stiff = a.brace ? BRACE_STIFF : STIFF;
      const damp = a.brace ? BRACE_DAMP : DAMP;
      const feel = a.brace ? BRACE_FEEL : FEEL;
      let px = a.ax * feel;
      let pz = a.az * feel;
      let bx = 0; // the one under it: its lean and its swing
      let bz = 0;
      let bwx = 0;
      let bwz = 0;
      const wind = this.wind / APPLE_H;
      for (const s of a.stack) {
        const alx = TOPPLE * s.tx - stiff * (s.tx - BEND * bx) - damp * (s.wx - BEND * bwx) - px / APPLE_H + wind;
        const alz = TOPPLE * s.tz - stiff * (s.tz - BEND * bz) - damp * (s.wz - BEND * bwz) - pz / APPLE_H;
        s.wx += alx * STEP;
        s.wz += alz * STEP;
        s.tx = clamp(s.tx + s.wx * STEP, -1.2, 1.2);
        s.tz = clamp(s.tz + s.wz * STEP, -1.2, 1.2);
        px += APPLE_H * alx * feel;
        pz += APPLE_H * alz * feel;
        bx = s.tx;
        bz = s.tz;
        bwx = s.wx;
        bwz = s.wz;
      }
      const [ox, oz] = topOff(a);
      const off = Math.hypot(ox, oz);
      if (off > tipAt(n)) this._tumble(a, i, Math.ceil(n / 2), ox / off, oz / off);
    }

    // The top `m` of a's tower tumbling off along (dx, dz), each to land
    // somewhere farther out that way, for anyone to catch.
    _tumble(a, i, m, dx, dz) {
      const n = a.stack.length;
      const gone = a.stack.splice(n - m, m);
      for (let k = 0; k < gone.length; k++) {
        const far = lerp(FLY_FAR[0], FLY_FAR[1], (k + this.rng()) / gone.length);
        const side = (this.rng() - 0.5) * 2.2;
        let x = a.x + dx * far - dz * side;
        let z = a.z + dz * far + dx * side;
        const d = Math.hypot(x, z);
        const max = CLEAR_R - 0.6;
        if (d > max) {
          x *= max / d;
          z *= max / d;
        }
        const y = HEAD + APPLE_H * (n - m + k + 0.5);
        this._drop(x, z, FLY_T + 0.08 * k, { x: a.x + dx * APPLE_H * (n - m + k) * 0.3, y, z: a.z + dz * APPLE_H * (n - m + k) * 0.3 });
      }
      // What's left steadies a little, as the weight comes off it.
      for (const s of a.stack) {
        s.tx *= 0.5;
        s.tz *= 0.5;
        s.wx *= 0.3;
        s.wz *= 0.3;
      }
      a.since = this.clock;
      this.events.push({ type: "tumble", i, m, dx, dz });
    }

    // Apples on apples: shoved apart; a dash into one bumps it.
    _collide() {
      const as = this.apples;
      for (let i = 0; i < as.length; i++) {
        const a = as[i];
        if (!a.alive) continue;
        for (let j = i + 1; j < as.length; j++) {
          const b = as[j];
          if (!b.alive) continue;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const d = Math.hypot(dx, dz);
          if (d >= 2 * BODY_R + 0.15 || d < 1e-6) continue;
          const nx = dx / d;
          const nz = dz / d;
          if (a.lunge > 0 && a.hit !== j && a.fx * nx + a.fz * nz > 0.3) this._bump(i, j, nx, nz);
          if (b.lunge > 0 && b.hit !== i && -(b.fx * nx + b.fz * nz) > 0.3) this._bump(j, i, -nx, -nz);
          if (d >= 2 * BODY_R) continue;
          const push = (2 * BODY_R - d) / 2;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
        }
      }
    }

    // i's dash lands on j, along n (i to j).
    _bump(i, j, nx, nz) {
      const a = this.apples[i];
      const b = this.apples[j];
      a.hit = j;
      a.lunge = 0;
      a.vx *= 0.2;
      a.vz *= 0.2;
      const k = b.brace ? BRACED : 1;
      b.kx += nx * PUSH * k;
      b.kz += nz * PUSH * k;
      // Its feet go out from under it: the tower swings back.
      this._kick(b, -nx * HIT_KICK * k, -nz * HIT_KICK * k);
      this.events.push({ type: "bump", i, j, braced: b.brace });
    }

    // ─── Windfalls ─────────────────────────────────────────────────────

    _windfalls() {
      if ((this.next -= STEP) > 0) return;
      const k = this.hard;
      this.next = lerp(EVERY[0], EVERY[1], k);
      // Anywhere in the clearing, not too near the edge.
      const r = (CLEAR_R - 1.2) * Math.sqrt(this.rng());
      const ang = 2 * Math.PI * this.rng();
      this._drop(r * Math.cos(ang), r * Math.sin(ang), lerp(WARN[0], WARN[1], k), null);
    }

    // A windfall landing at (x, z) in `warn` seconds: from the sky, or
    // tumbled off a tower (`from`, where it starts).
    _drop(x, z, warn, from) {
      const d = { id: this.dropId++, x, z, left: warn, warn, from };
      this.drops.push(d);
      this.events.push({ type: "drop", drop: d });
    }

    // Windfalls landing: on the head (the tower) of the apple whose middle is
    // nearest, if one's near enough; else in the grass, lost.
    _land() {
      for (let k = this.drops.length - 1; k >= 0; k--) {
        const d = this.drops[k];
        if ((d.left -= STEP) > 0) continue;
        this.drops.splice(k, 1);
        let best = -1;
        let bestD = CATCH_R;
        for (let i = 0; i < this.apples.length; i++) {
          const a = this.apples[i];
          if (!a.alive) continue;
          const dist = Math.hypot(a.x - d.x, a.z - d.z);
          if (dist < bestD) {
            bestD = dist;
            best = i;
          }
        }
        if (best < 0 || this.phase === "over") {
          this.events.push({ type: "miss", drop: d });
          continue;
        }
        const a = this.apples[best];
        const below = a.stack[a.stack.length - 1];
        a.stack.push(below ? { tx: below.tx, tz: below.tz, wx: below.wx, wz: below.wz } : { tx: 0, tz: 0, wx: 0, wz: 0 });
        a.since = this.clock;
        a.caught++;
        this.events.push({ type: "catch", i: best, drop: d, n: a.stack.length });
      }
    }

    // The wind: once it's up, now and then turning about, rising and falling
    // in gusts.
    _blow() {
      if (this.clock < WIND_AT) return;
      if (this.clock >= this.windTurn) {
        if (this.rng() < 0.6) this.windWay = -this.windWay;
        this.windTurn = this.clock + lerp(WIND_TURN[0], WIND_TURN[1], this.rng());
      }
      const rise = clamp((this.clock - WIND_AT) / 15, 0, 1);
      const gust = 0.75 + 0.25 * Math.sin(1.3 * this.clock) * Math.sin(0.47 * this.clock + 1);
      this.wind = this.windWay * WIND * rise * gust;
    }

    // ─── The cut ───────────────────────────────────────────────────────

    // Who's ahead: the taller; of two as tall, whoever has been that tall
    // longer; then whoever's caught more; then the dice.
    ranked() {
      return this.apples
        .map((a, i) => i)
        .filter((i) => this.apples[i].alive)
        .sort((i, j) => {
          const a = this.apples[i];
          const b = this.apples[j];
          return b.stack.length - a.stack.length || a.since - b.since || b.caught - a.caught || a.dice - b.dice;
        });
    }

    // The two shortest out (with two left, the shorter); the last one left
    // wins.
    _cut() {
      this.cutAt += CUT_EVERY;
      const order = this.ranked();
      const outs = order.slice(this.alive > 2 ? -2 : -1);
      const place = this.alive;
      for (const i of outs) {
        const a = this.apples[i];
        if (a.stack.length) this._tumble(a, i, a.stack.length, -a.fx, -a.fz);
        a.alive = false;
        a.place = place;
        this.alive--;
        this.events.push({ type: "out", i });
      }
      this.events.push({ type: "cut", outs });
      if (this.alive <= 1) {
        this.phase = "over";
        this.winner = this.apples.findIndex((a) => a.alive);
        this.apples[this.winner].place = 1;
        this.events.push({ type: "over", i: this.winner });
      }
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot sees a windfall's shadow only once it's been showing `react`
  // seconds, and misjudges where it'll land by up to `err`; it picks again
  // every `think` seconds: the one it can get under soonest, leaving
  // (`rivals`: how likely) one another apple will plainly get to first. It
  // turns its stick no faster than `slew` (a second, from one way to
  // straight the other is 2), slows `ease` short of where it's going, and
  // goes slower the taller its tower (`careful`). It braces once its tower
  // leans `braceAt` of the way over, till it's back under `calm`; and now
  // and then (`bump`, each time it picks) it dashes at a taller rival near.
  const LEVELS = [
    { react: 0.45, think: 0.25, err: 0.7, rivals: 0, slew: 4, ease: 1.2, careful: 0.2, braceAt: 0.8, calm: 0.4, bump: 0.05 }, // easy
    { react: 0.3, think: 0.16, err: 0.35, rivals: 0.6, slew: 6, ease: 2, careful: 0.4, braceAt: 0.7, calm: 0.3, bump: 0.2 }, // normal: about as good as someone playing casually
    { react: 0.15, think: 0.08, err: 0.1, rivals: 1, slew: 8, ease: 2.6, careful: 0.8, braceAt: 0.45, calm: 0.2, bump: 0.4 }, // hard
  ];
  const HOLD_MIN = TAP_T + 0.1; // a brace held at least this long (let go sooner, it'd be a bump)

  class Bot {
    constructor(round, i, level, seed) {
      this.round = round;
      this.i = i;
      this.lv = LEVELS[level];
      this.rng = mulberry32(seed);
      this.nextThink = 0;
      this.goal = null; // { x, z } where it's going, and whether it's to catch one there
      this.sx = 0; // its stick
      this.sz = 0;
      this.held = 0; // bracing this long
      this.tap = 0; // steps of a tap left
      this.at = -1; // the rival it's dashing at
      this.miss = new Map(); // how far off it thinks each windfall lands
    }

    input() {
      const r = this.round;
      const a = r.apples[this.i];
      if (!a.alive || r.phase === "over") return { x: 0, z: 0, button: false };
      const lv = this.lv;
      if (this.tap > 0) {
        this.tap--;
        return { x: this.sx, z: this.sz, button: true };
      }
      // Bracing, once it leans too far; for a while at least, till it's steady.
      const l = lean(a);
      if (this.held > 0 && (this.held < HOLD_MIN || l > lv.calm)) {
        this.held += STEP;
        this.sx = this.sz = 0;
        return { x: 0, z: 0, button: true };
      }
      this.held = 0;
      if (l > lv.braceAt) {
        this.held = STEP;
        return { x: 0, z: 0, button: true };
      }
      if (r.t >= this.nextThink) {
        this.nextThink = r.t + lv.think * (0.7 + 0.6 * this.rng());
        this._think(a);
      }
      // Dashing at a rival: once it's near and facing it.
      if (this.at >= 0) {
        const b = r.apples[this.at];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (!b.alive || d > 4 || a.cool > 0) this.at = -1;
        else {
          this.goal = { x: b.x, z: b.z };
          if (d < 2.4 && (a.fx * dx + a.fz * dz) / d > 0.85) {
            this.at = -1;
            this.tap = 2;
          }
        }
      }
      // To where it's going, slowing as it nears it, the stick turned no
      // faster than it can.
      let wx = 0;
      let wz = 0;
      if (this.goal) {
        const dx = this.goal.x - a.x;
        const dz = this.goal.z - a.z;
        const d = Math.hypot(dx, dz);
        const pace = clamp(1.15 - 0.06 * lv.careful * a.stack.length, 0.35, 1);
        const k = d < 0.15 ? 0 : Math.min(pace, d / lv.ease) / d;
        wx = dx * k;
        wz = dz * k;
      }
      const ex = wx - this.sx;
      const ez = wz - this.sz;
      const e = Math.hypot(ex, ez);
      const most = lv.slew * STEP;
      if (e > most) {
        this.sx += (ex / e) * most;
        this.sz += (ez / e) * most;
      } else {
        this.sx = wx;
        this.sz = wz;
      }
      return { x: this.sx, z: this.sz, button: false };
    }

    // Where to go: under the windfall it can get under soonest, as it judges;
    // else back towards the middle.
    _think(a) {
      const r = this.round;
      const lv = this.lv;
      const speed = (SPEED / (1 + SLOW * a.stack.length)) * clamp(1.15 - 0.06 * lv.careful * a.stack.length, 0.35, 1);
      let best = null;
      let bestT = Infinity;
      for (const d of r.drops) {
        if (d.warn - d.left < lv.react) continue;
        if (!this.miss.has(d.id)) {
          const ang = 2 * Math.PI * this.rng();
          const off = lv.err * this.rng();
          this.miss.set(d.id, [off * Math.cos(ang), off * Math.sin(ang)]);
        }
        const [ox, oz] = this.miss.get(d.id);
        const x = d.x + ox;
        const z = d.z + oz;
        const far = Math.max(0, Math.hypot(x - a.x, z - a.z) - 0.5 * CATCH_R);
        const eta = far / speed + 0.15;
        if (eta > d.left) continue;
        // Another apple that'll plainly be there first.
        const theirs = r.apples.some((b, j) => j !== this.i && b.alive && Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) - 1);
        if (theirs && this.rng() < lv.rivals) continue;
        if (eta < bestT) {
          bestT = eta;
          best = { x, z };
        }
      }
      if (best) this.goal = best;
      else if (!this.goal || this.rng() < 0.1) {
        const ang = 2 * Math.PI * this.rng();
        const rad = 4 * Math.sqrt(this.rng());
        this.goal = { x: rad * Math.cos(ang), z: rad * Math.sin(ang) };
      }
      // A taller rival near enough to dash at.
      if (this.at < 0 && a.cool <= 0 && this.rng() < lv.bump) {
        let near = 3.5;
        r.apples.forEach((b, j) => {
          if (j === this.i || !b.alive || b.stack.length < a.stack.length + 2) return;
          const d = Math.hypot(b.x - a.x, b.z - a.z);
          if (d < near) {
            near = d;
            this.at = j;
          }
        });
      }
      for (const id of this.miss.keys()) if (!r.drops.some((d) => d.id === id)) this.miss.delete(id);
    }
  }

  const RULES = { STEP, N, BODY_R, CLEAR_R, APPLE_H, HEAD, CATCH_R, COUNTDOWN, TAP_T, CUT_FIRST, CUT_EVERY, Round, Bot, LEVELS, lean, topOff, tipAt, mulberry32 };
  if (typeof module !== "undefined" && module.exports) module.exports = RULES;
  if (typeof BABYLON === "undefined") return;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "Head Stack";
  const HOW_TO = "Stand under the shadows: apples land on your head\nTap to bump · hold to brace\nEvery 10 s the two shortest towers are out";
  const LEVEL_KEY = "appleRoyale.difficulty";
  const LOBBY_TIME = 8; // seconds milling about in the clearing before the first windfall (as royale.js)
  const GO_TIME = 0.6; // "GO!" stays up this long (royale.js GO_BANNER_TIME)
  const CUT_SHOW = 1.6; // who's just been cut, up this long

  // Apple Toss's tree (assets/tosstree.glb) at TREE_SCALE all round: some 23
  // tall, its round crown 18 across; a ring of them round the clearing, but
  // for the arc nearest the camera (OPEN either side of straight towards
  // it), where there are only stumps.
  const TREE_SCALE = 0.85;
  const TREE_RING = CLEAR_R + 14;
  const OPEN = 0.75;
  const STUMP_SCALE = 0.47 * TREE_SCALE; // stump.glb, made a trunk's width
  const WINDFALL = 0.55; // a windfall against an apple (the model, without its face)
  const POOL = 220; // windfalls drawn at once, at most
  const SHADOWS = 48;
  const SKY_G = 30; // how fast a windfall seems to fall from the sky (only drawn)
  const HOP = 2.2; // how high a tumbling one arcs
  const GRASS_TOP = 0.5; // a windfall's shadow lies over the grass

  const FOV = 0.6;
  const PITCH = 0.7; // the camera, tipped down from level (radians): low enough that the towers' heights show
  const VIEW_TOP = 0.72; // what it keeps in view, below the HUD…
  const VIEW_BOTTOM = -0.92; // …and above the bottom
  const WIN_ROOM = 3; // the winner's close-up
  const DESCEND = 1.1; // seconds coming down from the sky as you come in
  const OVER_WAIT = 1; // before a tap starts again

  const smooth = (f) => f * f * (3 - 2 * f);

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

  // An instance of each of `meshes` under `parent`. The models' own root
  // mirrors z (glTF's handedness); `parent` must too, so the faces wind the
  // same way.
  function instances(meshes, name, parent) {
    for (const m of meshes) {
      const inst = m.createInstance(name);
      inst.parent = parent;
      inst.isPickable = false;
    }
  }

  // The apple model without its face and eyes, as plain meshes (a part
  // each, in its own material), windfall-sized, its feet at the origin: to
  // be drawn only as instances.
  function windfallParts(container, scene) {
    const inst = container.instantiateModelsToScene((n) => `wf_${n}`, false);
    for (const ag of inst.animationGroups) ag.stop();
    const parts = [];
    for (const m of inst.rootNodes[0].getChildMeshes(false)) {
      if (!m.getTotalVertices() || /face|eyeball/.test(m.name)) continue;
      const world = m.computeWorldMatrix(true);
      const p = m.getVerticesData("position");
      const n = m.getVerticesData("normal");
      const pos = [];
      const nor = [];
      for (let i = 0; i < p.length; i += 3) {
        const q = V3.TransformCoordinates(V3.FromArray(p, i), world).scaleInPlace(WINDFALL);
        const w = V3.TransformNormal(V3.FromArray(n, i), world).normalize();
        pos.push(q.x, q.y, q.z);
        nor.push(w.x, w.y, w.z);
      }
      // (The model's root mirrors z: its triangles wound back the right way.)
      const indices = Array.from(m.getIndices());
      if (world.determinant() < 0) for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
      const mesh = new BABYLON.Mesh(`windfall_${m.name}`, scene);
      const vd = new BABYLON.VertexData();
      vd.positions = pos;
      vd.normals = nor;
      vd.uvs = m.getVerticesData("uv");
      vd.indices = indices;
      vd.applyToMesh(mesh);
      mesh.material = m.material;
      mesh.isVisible = false;
      mesh.isPickable = false;
      parts.push(mesh);
    }
    inst.dispose();
    return parts;
  }

  function darkMaterial(scene, name, alpha) {
    const m = new BABYLON.StandardMaterial(name, scene);
    m.diffuseColor = BABYLON.Color3.Black();
    m.specularColor = BABYLON.Color3.Black();
    m.emissiveColor = new BABYLON.Color3(0.02, 0.04, 0.02);
    m.disableLighting = true;
    m.alpha = alpha;
    m.backFaceCulling = false;
    return m;
  }

  // The grass (tufts, as grass.js has it for a camera looking steeply
  // down): short in the clearing, so feet and shadows show; longer out
  // under the trees; sparser and plainer far off.
  function sowGrass(scene) {
    const grass = Grass.field(scene, { r1: CLEAR_R + 0.5, tall: [0.25, 0.45] });
    const ring = (r0, r1, per, tall, wide, levels) => {
      const n = Math.round(per * Math.PI * (r1 * r1 - r0 * r0));
      const m = new Float32Array(16 * n);
      for (let i = 0; i < n; i++) {
        const r = Math.sqrt(r0 * r0 + Math.random() * (r1 * r1 - r0 * r0));
        const a = Math.random() * 2 * Math.PI;
        Grass.blade(m, i, r * Math.cos(a), 0, r * Math.sin(a), wide[0] + (wide[1] - wide[0]) * Math.random(), tall[0] + (tall[1] - tall[0]) * Math.random());
      }
      grass.addLayer(m, levels);
    };
    ring(CLEAR_R + 0.5, TREE_RING + 8, 2, [0.5, 0.95], [0.16, 0.24], 2);
    ring(TREE_RING + 8, 80, 0.35, [0.5, 0.9], [0.2, 0.3], 1);
    return grass;
  }

  class Stack {
    static async create(engine, canvas) {
      const game = new Stack(engine, canvas);
      await game._init();
      return game;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.stick = new Stick(canvas, { hold: true }); // tap to bump, hold still to brace
      this.jolt = new Jolt();
      this.state = "left"; // descend → play → over; left, once you've gone
      this.t = 0;
      this.time = 0;
      this.acc = 0;
      this.look = null; // where the camera looks, and how far back it is
      this.tall = HEAD; // the tallest tower, as the camera's eased to it
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("stackCam", V3.Zero(), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.5;
      this.camera.maxZ = 400;

      const ground = BABYLON.MeshBuilder.CreateDisc("ground", { radius: 80, tessellation: 48 }, scene);
      ground.rotation.x = Math.PI / 2;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      this.grass = sowGrass(scene);

      const [apple, tree, stump] = await Promise.all(["apple", "tosstree", "stump"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)));
      this._addTrees(tree, stump);
      this._addWindfalls(apple);
      this._addApples(apple);
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, then fewer pixels, then
      // less grass again.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5), () => this.grass.thin(0.25)]);
      await new Promise((r) => scene.executeWhenReady(r));
      window.stack = this; // handy for debugging in the console
    }

    // The trees round the clearing (instances of the tree's meshes: a draw
    // for each of its parts, not each tree), and low stumps along the open
    // arc nearest the camera.
    _addTrees(tree, stump) {
      const trees = sources(tree);
      const stumps = sources(stump);
      const n = 9;
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + OPEN + ((2 * Math.PI - 2 * OPEN) * (i + 0.5)) / n;
        const r = TREE_RING + 2.5 * Math.sin(i * 2.3);
        const node = new BABYLON.TransformNode(`stackTree${i}`, this.scene);
        node.position.set(r * Math.cos(a), 0, r * Math.sin(a));
        node.rotation.y = Math.random() * 2 * Math.PI;
        const s = TREE_SCALE * (0.9 + 0.2 * Math.random());
        node.scaling.set(s, s, -s);
        instances(trees, `stackTree${i}`, node);
      }
      for (let k = 0; k < 5; k++) {
        const a = -Math.PI / 2 + 0.6 * (k / 2 - 1);
        const node = new BABYLON.TransformNode(`stackStump${k}`, this.scene);
        node.position.set((CLEAR_R + 7) * Math.cos(a), 0, (CLEAR_R + 7) * Math.sin(a));
        node.scaling.set(STUMP_SCALE, STUMP_SCALE * (0.8 + 0.5 * Math.random()), -STUMP_SCALE);
        node.rotation.y = Math.random() * 6.28;
        instances(stumps, `stackStump${k}`, node);
      }
    }

    // The windfalls: a pool of them, each leaning (its node) and turned its
    // own way (its spin); and the shadows the coming ones lay on the grass.
    _addWindfalls(container) {
      const scene = this.scene;
      const parts = windfallParts(container, scene);
      this.pool = [];
      for (let i = 0; i < POOL; i++) {
        const node = new BABYLON.TransformNode(`windfall${i}`, scene);
        const spin = new BABYLON.TransformNode(`windfallSpin${i}`, scene);
        spin.parent = node;
        for (const p of parts) {
          const inst = p.createInstance(`windfall${i}_${p.name}`);
          inst.parent = spin;
          inst.isPickable = false;
        }
        node.setEnabled(false);
        this.pool.push({ node, spin, on: false });
      }
      const disc = BABYLON.MeshBuilder.CreateDisc("windfallShadow", { radius: CATCH_R, tessellation: 28 }, scene);
      disc.rotation.x = Math.PI / 2;
      disc.material = darkMaterial(scene, "windfallShadowMat", 0.45);
      disc.isPickable = false;
      disc.isVisible = false;
      this.shadows = [];
      for (let i = 0; i < SHADOWS; i++) {
        const s = disc.createInstance(`windfallShadow${i}`);
        s.setEnabled(false);
        this.shadows.push(s);
      }
      this.lying = []; // windfalls missed, sinking into the grass: { x, z, yaw, t }
    }

    // The ten apples (the model, with its clips, face and eyes), each in its
    // colour; yours with the yellow marker over it. Their shadows; the
    // number over each tower.
    _addApples(container) {
      const scene = this.scene;
      const textures = loadFaces(scene);
      const shadow = blobShadow(scene);
      shadow.isVisible = false;
      this.apples = [];
      for (let i = 0; i < N; i++) {
        const inst = container.instantiateModelsToScene((n) => `hs${i}_${n}`, false);
        const node = new BABYLON.TransformNode(`apple${i}`, scene);
        const yaw = new BABYLON.TransformNode(`appleYaw${i}`, scene);
        yaw.parent = node;
        const root = inst.rootNodes[0];
        root.parent = yaw;
        for (const m of root.getChildMeshes(false)) m.isPickable = false;
        const anims = {};
        for (const ag of inst.animationGroups) {
          ag.stop();
          for (const ta of ag.targetedAnimations) {
            ta.animation.enableBlending = true;
            ta.animation.blendingSpeed = 0.15;
          }
          const n = ag.name.toLowerCase();
          if (n.includes("idle")) anims.idle = ag;
          else if (n === "move.left" || (n.includes("move") && !anims.walk)) anims.walk = ag;
        }
        const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
        const blob = shadow.createInstance(`appleShadow${i}`);
        blob.position.y = 0.04;
        const tag = document.createElement("div");
        tag.style.display = "none";
        document.getElementById("names").appendChild(tag);
        this.apples.push({
          node,
          yaw,
          root,
          body,
          red: body.material,
          anims,
          playing: "",
          face: new Face(root, textures, `stackFace${i}`),
          blob,
          tag,
          turn: 0,
          squash: 0, // + flat, − tall, springing back
          squashV: 0,
          hurt: 0,
          gasp: 0,
          px: 0, // where it was a step ago
          pz: 0,
          head: new V3(), // the top of its head, as drawn
          top: new V3(), // the top of its tower, as drawn
          gone: false,
          dying: 0,
        });
      }
      const cone = BABYLON.MeshBuilder.CreateCylinder("you", { height: 1.0, diameterTop: 0, diameterBottom: 0.9, tessellation: 6 }, scene);
      const cm = new BABYLON.StandardMaterial("youMat", scene);
      cm.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
      cm.disableLighting = true;
      cone.material = cm;
      cone.rotation.x = Math.PI;
      cone.isPickable = false;
      cone.renderingGroupId = 1;
      this.cone = cone;
      this.tags = new NameTags(scene, this.camera, N); // each one's name under it, as in Royale
    }

    // Who's which colour this round: you yours, the bots' as in Royale.
    _paint() {
      const mine = appleColour();
      this.apples.forEach((v, i) => {
        v.colour = i === 0 ? mine : otherColour(i - 1, mine);
        v.body.material = appleSkin(v.red, v.colour);
      });
    }

    // ─── Coming and going ──────────────────────────────────────────────

    // Into the lobby: down from the sky into the clearing, the apples free to
    // wander it; the round starts LOBBY_TIME later.
    enter() {
      this.active = true;
      this._paint();
      this._newRound();
      this.state = "descend";
      this.t = 0;
      this.stick.enable(true);
      this._fit(0);
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.stick.enable(false);
      showBanner("");
      this._status("");
      this.tags.update([]);
      for (const v of this.apples) v.tag.style.display = "none";
    }

    // A frame while leaving (royale.js takes its picture): the camera tipping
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
      if (this.active && this.state === "over" && this.t > OVER_WAIT) {
        if (this.onAgain) return this.onAgain();
        this._newRound();
        this.state = "play";
        this.t = 0;
      }
    }

    _newRound() {
      const seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
      this.round = new Round(seed, N, LOBBY_TIME);
      const level = clamp(+store.get(LEVEL_KEY, "1") || 0, 0, 2);
      this.bots = this.round.apples.map((_, i) => (i ? new Bot(this.round, i, level, seed + 7 * i) : null));
      this.wanders = [];
      this.acc = 0;
      this.look = null;
      this.tall = HEAD;
      this.cut = null; // who was last cut, and when
      this.lying.length = 0;
      this.apples.forEach((v, i) => {
        const a = this.round.apples[i];
        v.px = a.x;
        v.pz = a.z;
        v.gone = false;
        v.dying = 0;
        v.squash = v.squashV = v.hurt = v.gasp = 0;
        v.turn = Math.atan2(a.fx, a.fz);
        v.node.setEnabled(true);
        v.blob.setEnabled(true);
        v.root.scaling.setAll(1);
      });
      this.cone.setEnabled(true);
      document.getElementById("soloHud").textContent = "";
    }

    // Royale's status line, top left (royale.js _updateHUD).
    _status(text) {
      const el = document.getElementById("hud");
      if (el.textContent !== text) el.textContent = text;
    }

    // ─── A frame ───────────────────────────────────────────────────────

    _update(dt) {
      this.t += dt;
      this.time += dt;
      if (this.state === "descend") {
        if (this.t >= DESCEND) {
          this.state = "play";
          this.t = 0;
        }
      } else if (this.state === "play" || this.state === "over") {
        this.acc += dt;
        while (this.acc >= STEP) {
          this.acc -= STEP;
          this._step();
        }
      }
      const alpha = this.acc / STEP;
      this._drawApples(dt, alpha);
      this._drawWindfalls(dt, alpha);
      // The grass leaning with the wind, once it's up; a breeze till then.
      const r = this.round;
      this.grass.update(dt, r.wind ? r.wind / 1.5 : 0.6 + 0.35 * Math.sin(0.21 * this.time));
      // Blades trodden down round the apples' feet.
      this.grass.press(r.apples.map((a, i) => (a.alive && !this.apples[i].gone ? { x: a.x, y: 0, z: a.z, r: 1.1 } : null)));
      this._text(dt);
      this._fit(dt);
      this.jolt.update(dt, this.camera);
      if (this.state === "descend") this.camera.rotation.x -= INTRO_PITCH * (1 - fallEase(this.t / DESCEND));
      this._names();
    }

    _step() {
      const r = this.round;
      this.apples.forEach((v, i) => {
        v.px = r.apples[i].x;
        v.pz = r.apples[i].z;
      });
      const s = this.state === "play" && this.active ? this.stick.read() : { x: 0, y: 0, button: false };
      const inputs = this.bots.map((b, i) => (!b ? { x: s.x, z: s.y, button: s.button } : r.phase === "count" ? this._wander(i) : b.input()));
      r.step(inputs);
      for (const e of r.events) this._event(e);
      r.events.length = 0;
    }

    // A bot in the lobby, milling about: strolling to one spot in the
    // clearing after another.
    _wander(i) {
      const r = this.round;
      const a = r.apples[i];
      let w = this.wanders[i];
      if (!w || r.t > w.until || Math.hypot(w.x - a.x, w.z - a.z) < 0.4) {
        const ang = Math.random() * 2 * Math.PI;
        const rad = (CLEAR_R - BODY_R - 1) * Math.sqrt(Math.random());
        w = this.wanders[i] = { x: rad * Math.cos(ang), z: rad * Math.sin(ang), until: r.t + 1.5 + 3 * Math.random(), pace: 0.3 + 0.35 * Math.random() };
      }
      const dx = w.x - a.x;
      const dz = w.z - a.z;
      const d = Math.hypot(dx, dz) || 1;
      return { x: (dx / d) * w.pace, z: (dz / d) * w.pace, button: false };
    }

    _event(e) {
      const v = e.i !== undefined && e.i >= 0 ? this.apples[e.i] : null;
      if (e.type === "catch") {
        this._kick(v, 0.12);
        v.gasp = 0.35;
      } else if (e.type === "tumble") {
        v.hurt = 0.7;
        if (e.i === 0 && this.round.apples[0].alive) this.jolt.start();
      } else if (e.type === "dash") this._kick(v, -0.3);
      else if (e.type === "bump") {
        this._kick(this.apples[e.j], 0.3);
        this.apples[e.j].hurt = 0.4;
      } else if (e.type === "miss") {
        this.lying.push({ x: e.drop.x, z: e.drop.z, yaw: e.drop.id * 2.4, t: 0 });
      } else if (e.type === "out") {
        v.dying = 0.25; // squashed, then in pieces
        v.hurt = 1;
        if (e.i === 0) {
          this.jolt.start();
          this.cone.setEnabled(false);
        }
      } else if (e.type === "cut") {
        this.cut = { outs: e.outs, t: 0 };
      } else if (e.type === "over") {
        this.state = "over";
        this.t = 0;
      }
    }

    _kick(v, amount) {
      v.squash = amount;
      v.squashV = 0;
    }

    // ─── Apples ────────────────────────────────────────────────────────

    _drawApples(dt, alpha) {
      const r = this.round;
      const low = r.phase === "play" && r.alive > 1 ? r.ranked().slice(r.alive > 2 ? -2 : -1) : [];
      r.apples.forEach((a, i) => {
        const v = this.apples[i];
        if (v.gone) return;
        if (!a.alive) {
          // Squashed, then burst.
          v.dying -= dt;
          v.root.scaling.set(1.6, 0.2, 1.6);
          if (v.dying <= 0) {
            v.gone = true;
            v.node.setEnabled(false);
            v.blob.setEnabled(false);
            this.sliceBurst.burst({
              center: new V3(a.x, 0.6, a.z),
              colour: v.colour,
              lifetimeMs: 2200,
              radialMin: 0.6,
              radialMax: 1.6,
              upMin: 2.5,
              upMax: 4,
              gravity: -20,
            });
          }
          return;
        }
        const winner = r.phase === "over" && r.winner === i;
        const hop = winner ? Math.abs(Math.sin(this.t * 4)) * 0.6 : 0;
        const x = lerp(v.px, a.x, alpha);
        const z = lerp(v.pz, a.z, alpha);
        v.node.position.set(x, hop, z);
        v.blob.position.set(x, 0.04, z);
        // Facing the way it's going (the model looks along +z), or the camera
        // as the winner.
        const want = winner ? Math.PI : Math.atan2(a.fx, a.fz);
        let d = want - v.turn;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        v.turn += d * Math.min(1, 12 * dt);
        v.yaw.rotation.y = v.turn;
        // Squash and stretch about its feet, springing back to round;
        // crouched while it braces.
        v.squashV += (-170 * v.squash - 14 * v.squashV) * dt;
        v.squash += v.squashV * dt;
        const sq = a.brace ? 0.14 + 0.3 * v.squash : v.squash;
        v.root.scaling.set(1 + 0.6 * sq, 1 - 0.8 * sq, 1 + 0.6 * sq);
        v.head.set(x, hop + HEAD * (1 - 0.8 * sq), z);
        const moving = Math.hypot(a.vx, a.vz) > 0.8;
        this._play(v, moving ? "walk" : "idle");
        // Its face: elated when it's won, grimace when knocked about or its
        // tower's gone, woah as it leans too far, o as one lands, a frown
        // when it's one of the two shortest.
        v.hurt -= dt;
        v.gasp -= dt;
        let face = null;
        if (winner) face = "elated";
        else if (v.hurt > 0) face = "grimace";
        else if (lean(a) > 0.6) face = "woah";
        else if (v.gasp > 0) face = "o";
        else if (low.includes(i)) face = "frown";
        v.face.set(face);
        v.low = low.includes(i);
      });
    }

    _play(v, key) {
      if (v.playing === key) return;
      const ag = v.anims[key];
      if (!ag) return;
      for (const k in v.anims) v.anims[k].stop();
      ag.start(true, key === "walk" ? 3 : 1.8);
      v.playing = key;
    }

    // ─── Windfalls ─────────────────────────────────────────────────────
    // The towers, each apple leaning on the one under it; those on their way
    // down (from the sky, or tumbling off a tower), with their shadows;
    // those missed, sinking into the grass. Each drawn by the next free one
    // of the pool.

    _drawWindfalls(dt, alpha) {
      const r = this.round;
      let used = 0;
      const put = (x, y, z, rx, rz, yaw) => {
        if (used >= POOL) return;
        const w = this.pool[used++];
        if (!w.on) {
          w.on = true;
          w.node.setEnabled(true);
        }
        w.node.position.set(x, y, z);
        w.node.rotation.set(rx, 0, rz);
        w.spin.rotation.y = yaw;
      };
      // The towers.
      r.apples.forEach((a, i) => {
        const v = this.apples[i];
        let { x, y, z } = v.head;
        if (v.gone || !a.alive) return;
        a.stack.forEach((s, k) => {
          put(x, y, z, s.tz, -s.tx, i * 1.7 + k * 2.3);
          x += APPLE_H * Math.sin(s.tx);
          z += APPLE_H * Math.sin(s.tz);
          y += APPLE_H * Math.cos(s.tx) * Math.cos(s.tz);
        });
        v.top.set(x, y, z);
        if (i === 0) this.cone.position.set(x, y + 1.2 + 0.18 * Math.sin(this.time * 4), z);
      });
      // On their way down: onto whoever's under it (its tower's top), or the
      // grass.
      let shade = 0;
      for (const d of r.drops) {
        const left = Math.max(0, d.left - alpha * STEP);
        const f = 1 - left / d.warn;
        let land = 0;
        let near = CATCH_R;
        r.apples.forEach((a, i) => {
          const g = Math.hypot(a.x - d.x, a.z - d.z);
          if (a.alive && g < near) {
            near = g;
            land = this.apples[i].top.y;
          }
        });
        if (d.from) {
          const k = smooth(f);
          put(lerp(d.from.x, d.x, k), lerp(d.from.y, land, f) + 4 * HOP * f * (1 - f), lerp(d.from.z, d.z, k), 5 * f, 3 * f, d.id * 2.4);
        } else {
          const y = land + 0.5 * SKY_G * left * left;
          if (y < 40) put(d.x, y, d.z, 0, 0, d.id * 2.4);
        }
        if (shade < SHADOWS) {
          const s = this.shadows[shade++];
          s.setEnabled(true);
          s.position.set(d.x, GRASS_TOP, d.z);
          s.scaling.setAll(0.45 + 0.55 * f + (f > 0.75 ? 0.05 * Math.sin(40 * f) : 0));
        }
      }
      for (let k = shade; k < SHADOWS; k++) if (this.shadows[k].isEnabled()) this.shadows[k].setEnabled(false);
      // Missed: a bounce, then down into the grass.
      for (let k = this.lying.length - 1; k >= 0; k--) {
        const l = this.lying[k];
        l.t += dt;
        if (l.t > 1.4) {
          this.lying.splice(k, 1);
          continue;
        }
        const y = l.t < 0.35 ? 1.6 * Math.sin((Math.PI * l.t) / 0.35) * 0.5 : -0.9 * Math.max(0, l.t - 0.8);
        put(l.x, y, l.z, 0.4, 0.3, l.yaw);
      }
      for (let k = used; k < POOL; k++) {
        const w = this.pool[k];
        if (w.on) {
          w.on = false;
          w.node.setEnabled(false);
        }
      }
    }

    // ─── Words ─────────────────────────────────────────────────────────

    // Each apple's name at its near side, under it on the screen; and over
    // its tower, how tall it is: yours gold, the two shortest red (they go
    // at the next cut). None once it's out, or when the game's not played.
    _names() {
      const r = this.round;
      this.tags.update(this.apples.map((v, i) => (this.active && r.apples[i].alive ? new V3(v.node.position.x, 0, v.node.position.z - BODY_R) : null)));
      const canvas = this.engine.getRenderingCanvas();
      const vp = this.camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
      const vpm = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true));
      this.apples.forEach((v, i) => {
        const a = r.apples[i];
        const show = this.active && a.alive && this.state !== "descend";
        v.tag.style.display = show ? "" : "none";
        if (!show) return;
        const p = BABYLON.Vector3.Project(v.top.add(new V3(0, 0.5, 0)), BABYLON.Matrix.IdentityReadOnly, vpm, vp);
        const text = String(a.stack.length);
        if (v.tag.textContent !== text) v.tag.textContent = text;
        const cls = `height${i === 0 ? " me" : ""}${v.low ? " low" : ""}`;
        if (v.tag.className !== cls) v.tag.className = cls;
        v.tag.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
      });
    }

    // In Royale's words and places: in the lobby the game and what to do,
    // then 3, 2, 1, with the round's start counted down top left; then GO!,
    // how many are left and the next cut (or who's just been cut); at the end
    // who won.
    _text(dt) {
      const r = this.round;
      if (!this.active) return;
      let banner = "";
      let how = false;
      let status = "";
      const left = r.alive;
      if (this.cut) this.cut.t += dt;
      if (this.state === "descend" || r.phase === "count") {
        const wait = Math.max(1, Math.ceil(LOBBY_TIME - (this.state === "descend" ? 0 : r.t)));
        status = `Round starts in ${wait}`;
        if (wait > COUNTDOWN) [banner, how] = [`${NAME}\n${HOW_TO}`, true];
        else banner = String(wait);
      } else if (r.phase === "play") {
        if (r.clock < GO_TIME) banner = "GO!";
        const cut = this.cut && this.cut.t < CUT_SHOW ? `${this.cut.outs.map((i) => NameTags.nameOf(i)).join(" and ")} out` : `cut in ${Math.ceil(r.cutIn)}`;
        const wind = r.wind > 0.3 ? " · wind →" : r.wind < -0.3 ? " · wind ←" : "";
        status = r.apples[0].alive ? `${left} apples left · ${cut}${wind}` : `You're out · ${left} left`;
      } else if (r.phase === "over") {
        const who = r.winner === 0 ? "You win" : `${NameTags.nameOf(r.winner)} wins`;
        banner = this.t > OVER_WAIT ? wonWords(who) : who;
      }
      showBanner(banner, how);
      this._status(status);
    }

    // ─── The camera ────────────────────────────────────────────────────
    // High over the near side, tipped down, back as far as it must be to
    // see the whole clearing and the tallest tower on it on this screen
    // (below the HUD); at the end it closes in on the winner and its tower.

    // How far back the camera must be (and how far its middle moved towards
    // the far side) to see a circle `room` round where it looks, `high`
    // above it as well as on the ground, on this screen, below the HUD.
    _frame(room, high) {
      const aspect = this.engine.getRenderWidth() / this.engine.getRenderHeight();
      const tan = Math.tan(FOV / 2);
      const sp = Math.sin(PITCH);
      const cp = Math.cos(PITCH);
      // A point's place on the screen (−1 to 1 each way), from a camera
      // `dist` back from (0, 0, tz).
      const project = (x, y, z, tz, dist) => {
        const ry = y - dist * sp;
        const rz = z - tz + dist * cp;
        const depth = -ry * sp + rz * cp;
        return [x / (depth * tan * aspect), (ry * cp + rz * sp) / (depth * tan)];
      };
      const fits = (tz, dist) => {
        for (let k = 0; k < 24; k++) {
          const ang = (2 * Math.PI * k) / 24;
          for (const y of [0, high]) {
            const [sx, sy] = project(room * Math.cos(ang), y, room * Math.sin(ang), tz, dist);
            if (Math.abs(sx) > 0.96 || sy > VIEW_TOP || sy < VIEW_BOTTOM) return false;
          }
        }
        return true;
      };
      // Back till it fits, then the middle moved to sit midway in the space
      // left, then back again.
      let tz = 0;
      let dist = 10;
      for (let pass = 0; pass < 3; pass++) {
        let lo = 3;
        let hi = 400;
        for (let it = 0; it < 30; it++) {
          dist = (lo + hi) / 2;
          if (fits(tz, dist)) hi = dist;
          else lo = dist;
        }
        dist = hi;
        const top = Math.max(project(0, high, room, tz, dist)[1], project(0, 0, room, tz, dist)[1]);
        const bottom = project(0, 0, -room, tz, dist)[1];
        const shift = (top + bottom - (VIEW_TOP + VIEW_BOTTOM)) / 2; // screen units to move it down by
        tz += shift * dist * tan * 0.9;
      }
      return [dist, tz];
    }

    _fit(dt) {
      const r = this.round;
      let room = CLEAR_R + 0.3;
      let x = 0;
      let z = 0;
      // The tallest tower (and its number over it), eased to.
      let high = HEAD + 1;
      const winner = r && r.phase === "over" && r.winner >= 0 && this.t > 0.6;
      if (r) {
        r.apples.forEach((a, i) => {
          if (a.alive && (!winner || i === r.winner)) high = Math.max(high, HEAD + APPLE_H * a.stack.length + 1.4);
        });
      }
      this.tall += (high - this.tall) * (dt ? Math.min(1, 2 * dt) : 1);
      if (winner) {
        const w = r.apples[r.winner];
        room = WIN_ROOM;
        x = w.x;
        z = w.z;
      }
      const [dist, tz] = this._frame(room, this.tall);
      const want = { x, z: z + tz, d: dist };
      const f = dt && this.look ? Math.min(1, 3 * dt) : 1;
      this.look = this.look || want;
      this.look.x += (want.x - this.look.x) * f;
      this.look.z += (want.z - this.look.z) * f;
      this.look.d += (want.d - this.look.d) * f;
      const d = this.look.d;
      const cam = this.camera;
      cam.position.set(this.look.x, d * Math.sin(PITCH), this.look.z - d * Math.cos(PITCH));
      cam.rotation.set(PITCH, 0, 0);
    }
  }

  PARTY3D.add({ id: "stack", name: NAME, how: HOW_TO, Mode: Stack });
})();
