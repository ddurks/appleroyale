// Timber!: a clearing ringed by trees, and the trees come down into it. Each
// one shakes first and lays its shadow on the grass where it will land; then
// it falls, and any apple under it is flattened. Some of the fallen roll on
// across the clearing as logs, to be hopped. More fall at once, sooner, the
// longer it goes on; the last apple standing wins.
//
// The rules (apples, trees, logs, bots) come first and use neither the engine
// nor the page, so they run in node too (module.exports); the drawing after.

// Needs common.js, grass.js, sliceBurst.js and arena3d.js (in the page).

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // The ground is x (right) and z (away from the camera); y is up. Fixed steps
  // of STEP seconds.

  const STEP = 1 / 60;
  const N = 10; // apples: you and nine bots
  const BODY_R = 0.85; // an apple's body (common.js APPLE_R)
  // The woods' size against an apple. The tree is Apple Toss's
  // (assets/tosstree.glb), at TREE_SCALE all round: 23 tall, some thirteen
  // apples on each other's heads, its round canopy 20 across. Speeds and
  // the like below are times K, as if the apples were K times bigger; the
  // clearing and the trees are the tree's own size.
  const K = 2.5;
  const TREE_SCALE = 0.85;
  // A fallen tree, as it lies: its trunk and its leaves, each a capsule along
  // the way it fell, from its foot (s from s0 to s1, radius r): the model's
  // trunk (1.3 round) and its canopy's outline (from 7 up to 27, 11 or 12
  // round in the middle). The shadow shown before it falls is exactly this.
  const TRUNK = { s0: 0, s1: 7 * TREE_SCALE, r: 1.3 * TREE_SCALE };
  const CANOPY = { s0: 15.5 * TREE_SCALE, s1: 18 * TREE_SCALE, r: 10.5 * TREE_SCALE };
  // Where the trees stand: just far enough out that one falling straight in
  // comes down just short of the middle. The clearing inside them, their
  // crowns hanging over its edge a little.
  const RING_R = CANOPY.s1 + CANOPY.r + 0.5;
  const CLEAR_R = RING_R - 7 * TREE_SCALE; // an apple's middle keeps BODY_R inside it
  const SPOTS = 12;
  // No trees in the near arc (this far either side of straight towards the
  // camera): stumps there, so nothing tall stands between you and the camera.
  const OPEN = 0.8;

  const SPEED = 6 * K;
  const ACCEL = 45 * K; // on the ground
  const AIR_ACCEL = 12 * K; // in the air: a jump is a commitment
  const JUMP_V = 10 * K;
  const GRAVITY = 28 * K;
  const JUMP_BUFFER = 0.1; // a press this long before landing still jumps
  const KNOCK_DECAY = 5; // 1/s, how fast a shove dies away
  const BUMP = 0.9; // a shove, per unit of the speed two apples meet at
  const BUMP_MIN = 2.2 * K;
  const STOMP_UP = 7 * K; // landing on a head: back up this fast…
  const STUN = 0.6; // …and the one under it can't move for this long

  const UNDER = 0.35; // past the shadow's edge an apple's middle may be and still be caught (more than half of it under)
  const FALL_T = 0.6; // from upright to down, speeding up as it goes
  const LIE_T = 0.7; // lying there, in the way, before it rolls or sinks
  const SINK_T = 0.4;
  const REGROW_T = 3; // a gap in the ring, then a new tree springing up
  const GROW_T = 0.8;

  // A log: a fallen tree, its leaves knocked off, rolling across the
  // clearing. It rocks first, then rolls, faster and faster; hop it or
  // get out of its way. It flattens any apple whose feet are lower than
  // CLEAR as it passes.
  const LOG = { r: 0.45 * K, s0: 1, s1: CLEAR_R, rock: 1.0, speed: 7 * K, accel: 20 * K, clear: 0.6 * K, hit: 0.4 };

  // The round gets harder from the first crash to RAMP seconds in.
  const GRACE = 1.2; // seconds before the first tree shakes
  const RAMP = 55;
  const WARN = [2.0, 1.15]; // seconds from a tree's first shake to its crash
  const EVERY = [2.7, 1.4]; // seconds between waves
  const MANY = [1, 3.6]; // up to how many trees a wave
  const OVERTIME = 12; // past RAMP, seconds for each one more a wave may hold (and waves come closer together)
  const STAGGER = 0.3; // seconds between the trees of a wave
  const AIM = [0.35, 1.0]; // how far off straight in (radians) a tree may fall, at random
  const AIM_AT = 1.15; // …or at an apple: so nowhere near the edge is out of reach
  const ROLL = [0.15, 0.6]; // the chance a fallen tree rolls on as a log
  // A wave is only let fall if wherever you are, you could be out from under
  // all of it in time, having taken REACT to notice.
  const REACT = 0.4;
  const CELL = 0.5 * K; // the grid that's checked on

  const SPAWN_R = 4.5 * K;
  const COUNTDOWN = 3;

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

  // How far p (x, z) is inside capsule seg along d from foot b (negative:
  // inside), and its distance along.
  function capsule(px, pz, bx, bz, dx, dz, seg) {
    const rx = px - bx;
    const rz = pz - bz;
    const s = clamp(rx * dx + rz * dz, seg.s0, seg.s1);
    return Math.hypot(rx - s * dx, rz - s * dz) - seg.r;
  }

  // How far p is from a fallen tree's shadow (negative: under it).
  function shade(px, pz, t) {
    return Math.min(capsule(px, pz, t.bx, t.bz, t.dx, t.dz, TRUNK), capsule(px, pz, t.bx, t.bz, t.dx, t.dz, CANOPY));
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
      this.winner = -1; // once over: who
      this.events = []; // what happened since the drawing last looked (it empties it)
      this.apples = [];
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
        this.apples.push({
          x: SPAWN_R * Math.cos(a),
          z: SPAWN_R * Math.sin(a),
          y: 0,
          vx: 0,
          vz: 0,
          vy: 0,
          kx: 0, // a shove, on top of where it's going
          kz: 0,
          grounded: true,
          stun: 0,
          want: 0, // how long ago the button was pressed (Infinity: not since landing)
          held: false,
          alive: true,
          place: 0,
          cause: "",
          aimed: -1, // when a tree was last aimed at it
          fx: 0, // facing
          fz: -1,
        });
      }
      this.trees = [];
      for (let i = 0; i < SPOTS; i++) {
        // Round the ring but for the open arc nearest the camera (−z).
        const a = -Math.PI / 2 + OPEN + ((2 * Math.PI - 2 * OPEN) * (i + 0.5)) / SPOTS;
        this.trees.push({ a, bx: RING_R * Math.cos(a), bz: RING_R * Math.sin(a), state: "stand", t: 0, dx: 0, dz: 0, warn: 0, roll: false });
      }
      this.logs = [];
      this.next = GRACE; // till the next wave
      this.alive = n;
    }

    // How far into the ramp (0 to 1).
    get hard() {
      return clamp(this.clock / RAMP, 0, 1);
    }

    // One step; inputs[i] = { x, z, jump } (x, z: where it wants to go, at
    // most 1 long; jump: the button held).
    step(inputs) {
      const from = this.events.length; // this step's events start here
      this.t += STEP;
      if (this.phase === "count" && this.t >= this.count) this.phase = "play";
      if (this.phase !== "count") this.clock += STEP;
      if (this.phase === "play" && (this.next -= STEP) <= 0) this._wave();
      this._moveApples(inputs);
      this._trees();
      this._logs();
      this._collide();
      // The last ones all flattened at once: one of them, by the dice, is
      // spared (it squeezed out from under), so there's always a winner.
      if (this.phase === "play" && this.alive === 0) {
        const outs = this.events.filter((e, k) => k >= from && e.type === "out");
        const last = outs[Math.floor(this.rng() * outs.length)];
        Object.assign(this.apples[last.i], { alive: true, place: 0, cause: "" });
        this.alive = 1;
        this.events.splice(this.events.indexOf(last), 1);
      }
      if (this.phase === "play" && this.alive <= 1) {
        this.phase = "over";
        this.winner = this.apples.findIndex((a) => a.alive);
        if (this.winner >= 0) this.apples[this.winner].place = 1;
        this.events.push({ type: "over", i: this.winner });
      }
    }

    _moveApples(inputs) {
      const free = this.phase !== "over"; // the winner's own hops are the drawing's
      for (let i = 0; i < this.apples.length; i++) {
        const a = this.apples[i];
        if (!a.alive) continue;
        const inp = (free && inputs[i]) || { x: 0, z: 0, jump: false };
        if (a.stun > 0) a.stun -= STEP;
        const can = a.stun <= 0;
        // Steering: towards the wanted speed, slowly in the air.
        const k = Math.min(1, Math.hypot(inp.x, inp.z));
        const wx = can ? inp.x * SPEED : 0;
        const wz = can ? inp.z * SPEED : 0;
        const acc = (a.grounded ? ACCEL : AIR_ACCEL) * STEP;
        const ex = wx - a.vx;
        const ez = wz - a.vz;
        const e = Math.hypot(ex, ez);
        if (e > acc) {
          a.vx += (ex / e) * acc;
          a.vz += (ez / e) * acc;
        } else {
          a.vx = wx;
          a.vz = wz;
        }
        if (k > 0.2 && can) {
          a.fx = inp.x / k;
          a.fz = inp.z / k;
        }
        // Jumping: on a press (held down doesn't hop on and on), or one made
        // just before landing.
        if (inp.jump && !a.held) a.want = 0;
        else a.want += STEP;
        a.held = !!inp.jump;
        if (a.grounded && can && a.want <= JUMP_BUFFER) {
          a.vy = JUMP_V;
          a.grounded = false;
          a.want = Infinity;
          this.events.push({ type: "jump", i });
        }
        if (!a.grounded) {
          a.vy -= GRAVITY * STEP;
          a.y += a.vy * STEP;
          if (a.y <= 0) {
            this.events.push({ type: "land", i, v: -a.vy });
            a.y = 0;
            a.vy = 0;
            a.grounded = true;
          }
        }
        const kd = Math.exp(-KNOCK_DECAY * STEP);
        a.kx *= kd;
        a.kz *= kd;
        a.x += (a.vx + a.kx) * STEP;
        a.z += (a.vz + a.kz) * STEP;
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
            a.kx -= 1.5 * kout * nx;
            a.kz -= 1.5 * kout * nz;
          }
        }
      }
    }

    // Apples on apples: shoved apart (the faster they meet, the harder), or
    // one landing on another's head, bouncing off it and stunning it.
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
          if (d >= 2 * BODY_R || d < 1e-6) continue;
          const [top, low] = a.y > b.y ? [a, b] : [b, a];
          if (top.y - low.y > 1.0) {
            // On its head.
            if (top.vy < 0) {
              top.vy = STOMP_UP;
              low.stun = STUN;
              this.events.push({ type: "stomp", i: as.indexOf(top), j: as.indexOf(low) });
            }
            continue;
          }
          if (top.y - low.y > 0.6) continue;
          const nx = dx / d;
          const nz = dz / d;
          const push = (2 * BODY_R - d) / 2;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
          const meet = (a.vx + a.kx - b.vx - b.kx) * nx + (a.vz + a.kz - b.vz - b.kz) * nz;
          if (meet > 0) {
            // Both pushed apart alike, by how fast they met (as two balls
            // of a weight would be): charging into another apple throws you
            // back as far as it.
            const kb = BUMP_MIN * Math.min(1, meet / K) + (BUMP * meet) / 2;
            const ka = kb;
            b.kx += nx * kb;
            b.kz += nz * kb;
            a.kx -= nx * ka;
            a.kz -= nz * ka;
            if (meet > 2 * K) this.events.push({ type: "bump", i, j, v: meet });
          }
        }
      }
    }

    // ─── Trees ─────────────────────────────────────────────────────────

    _trees() {
      for (let i = 0; i < this.trees.length; i++) {
        const t = this.trees[i];
        t.t += STEP;
        if (t.state === "shake" && t.t >= t.warn - FALL_T) this._set(t, "fall");
        else if (t.state === "fall" && t.t >= FALL_T) {
          this._crash(t, i);
          this._set(t, "down");
        } else if (t.state === "down") {
          this._solid(t);
          if (t.t >= LIE_T) {
            if (t.roll) {
              this._log(t, i);
              this._set(t, "gone");
            } else this._set(t, "sink");
          }
        } else if (t.state === "sink" && t.t >= SINK_T) this._set(t, "gone");
        else if (t.state === "gone" && t.t >= REGROW_T) this._set(t, "grow");
        else if (t.state === "grow" && t.t >= GROW_T) this._set(t, "stand");
      }
    }

    _set(t, state) {
      t.state = state;
      t.t = 0;
    }

    // A crash: every apple under it flattened, whether on the ground or in
    // the air (the leaves stand far higher than a hop).
    _crash(t, i) {
      this.events.push({ type: "crash", tree: i });
      const before = this.alive;
      for (let j = 0; j < this.apples.length; j++) {
        const a = this.apples[j];
        if (a.alive && shade(a.x, a.z, t) < UNDER) this._out(j, before, "tree");
      }
    }

    _out(j, before, cause) {
      if (this.phase === "over") return; // the winner's won
      const a = this.apples[j];
      a.alive = false;
      a.place = before; // those going out together share a place
      a.cause = cause;
      this.alive--;
      this.events.push({ type: "out", i: j, cause });
    }

    // A tree lying there: apples can't walk into it.
    _solid(t) {
      for (const a of this.apples) {
        if (!a.alive) continue;
        for (const seg of [TRUNK, CANOPY]) {
          const rx = a.x - t.bx;
          const rz = a.z - t.bz;
          const s = clamp(rx * t.dx + rz * t.dz, seg.s0, seg.s1);
          const ox = rx - s * t.dx;
          const oz = rz - s * t.dz;
          const d = Math.hypot(ox, oz);
          const min = seg.r + BODY_R * 0.8;
          if (d < min && d > 1e-6) {
            a.x += (ox / d) * (min - d);
            a.z += (oz / d) * (min - d);
          }
        }
      }
    }

    // A wave: one or more trees shaking, each falling where an apple is
    // (the one aimed at least lately), each a little after the last. Only
    // let go if it can be got out from under (_fair); else fewer trees.
    _wave() {
      const k = this.hard;
      const warn = lerp(WARN[0], WARN[1], k);
      const over = Math.max(0, this.clock - RAMP); // overtime
      this.next = Math.max(0.8, lerp(EVERY[0], EVERY[1], k) - over / 60);
      let n = 1 + Math.floor(this.rng() * (lerp(MANY[0], MANY[1], k) + over / OVERTIME));
      const aim = lerp(AIM[0], AIM[1], k);
      const roll = lerp(ROLL[0], ROLL[1], k);
      for (; n > 0; n--) {
        for (let tries = 0; tries < 6; tries++) {
          const plan = [];
          const used = new Set();
          for (let w = 0; w < n; w++) {
            const p = this._pick(aim, used);
            if (!p) break;
            used.add(p.i);
            plan.push({ ...p, warn: warn + w * STAGGER });
          }
          if (!plan.length) return;
          if (!this._fair(plan, warn)) continue;
          for (const p of plan) {
            const t = this.trees[p.i];
            Object.assign(t, { state: "shake", t: 0, dx: p.dx, dz: p.dz, warn: p.warn, roll: this.rng() < roll });
            if (p.target >= 0) this.apples[p.target].aimed = this.clock;
            this.events.push({ type: "shake", tree: p.i });
          }
          return;
        }
      }
    }

    // A standing tree and the way it falls: at the apple aimed at least
    // lately that one can reach (turning no more than `aim` off straight
    // in), else anywhere.
    _pick(aim, used) {
      const stand = this.trees.map((t, i) => i).filter((i) => this.trees[i].state === "stand" && !used.has(i));
      if (!stand.length) return null;
      const targets = this.apples
        .map((a, i) => ({ i, key: a.aimed + 0.01 * this.rng() })) // ties broken at random
        .filter((o) => this.apples[o.i].alive)
        .sort((p, q) => p.key - q.key);
      for (const { i: target } of targets) {
        const a = this.apples[target];
        const can = stand.filter((i) => {
          const t = this.trees[i];
          const rx = a.x - t.bx;
          const rz = a.z - t.bz;
          const d = Math.hypot(rx, rz);
          const off = Math.acos(clamp(-(rx * t.bx + rz * t.bz) / (d * RING_R), -1, 1));
          return d < CANOPY.s1 + CANOPY.r * 0.5 && off <= AIM_AT;
        });
        if (!can.length) continue;
        const i = can[Math.floor(this.rng() * can.length)];
        const t = this.trees[i];
        const ang = Math.atan2(a.z - t.bz, a.x - t.bx) + (this.rng() - 0.5) * 0.3;
        return { i, dx: Math.cos(ang), dz: Math.sin(ang), target };
      }
      const i = stand[Math.floor(this.rng() * stand.length)];
      const t = this.trees[i];
      const ang = Math.atan2(-t.bz, -t.bx) + (2 * this.rng() - 1) * aim;
      return { i, dx: Math.cos(ang), dz: Math.sin(ang), target: -1 };
    }

    // Whether, with these trees (and those already shaking) coming down,
    // every spot in the clearing is near enough a spot none of them will
    // hit to get there in time (warn, less REACT to notice, at full speed).
    _fair(plan, warn) {
      const falling = this.trees.filter((t) => t.state === "shake" || t.state === "fall");
      const all = falling.concat(plan.map((p) => ({ bx: this.trees[p.i].bx, bz: this.trees[p.i].bz, dx: p.dx, dz: p.dz })));
      const reach = SPEED * (warn - REACT);
      const m = Math.ceil(CLEAR_R / CELL);
      const w = 2 * m + 1;
      const max = CLEAR_R - BODY_R;
      const dist = new Float32Array(w * w).fill(Infinity);
      const inside = new Uint8Array(w * w);
      const queue = [];
      for (let gz = 0; gz < w; gz++) {
        for (let gx = 0; gx < w; gx++) {
          const x = (gx - m) * CELL;
          const z = (gz - m) * CELL;
          if (Math.hypot(x, z) > max) continue;
          const c = gz * w + gx;
          inside[c] = 1;
          if (all.every((t) => shade(x, z, t) >= UNDER + 0.1)) {
            dist[c] = 0;
            queue.push(c);
          }
        }
      }
      if (!queue.length) return false;
      // Out from the safe cells, a step at a time (diagonals √2), until no
      // shorter way is found.
      const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
      for (let q = 0; q < queue.length; q++) {
        const c = queue[q];
        const gx = c % w;
        const gz = (c - gx) / w;
        for (const [sx, sz, len] of steps) {
          const nx = gx + sx;
          const nz = gz + sz;
          if (nx < 0 || nz < 0 || nx >= w || nz >= w) continue;
          const n = nz * w + nx;
          if (!inside[n]) continue;
          const d = dist[c] + len * CELL;
          if (d < dist[n] - 1e-6) {
            dist[n] = d;
            queue.push(n);
          }
        }
      }
      for (let c = 0; c < w * w; c++) if (inside[c] && dist[c] > reach) return false;
      return true;
    }

    // ─── Logs ──────────────────────────────────────────────────────────

    // A fallen tree rolling on as a log, across the clearing (whichever side
    // of it has more of the clearing).
    _log(t, i) {
      const mid = (LOG.s0 + LOG.s1) / 2;
      const cx = t.bx + t.dx * mid;
      const cz = t.bz + t.dz * mid;
      let rx = -t.dz;
      let rz = t.dx;
      const across = -(cx * rx + cz * rz);
      if (across < 0 || (Math.abs(across) < 0.5 * K && this.rng() < 0.5)) {
        rx = -rx;
        rz = -rz;
      }
      const log = { tree: i, x: cx, z: cz, dx: t.dx, dz: t.dz, rx, rz, half: (LOG.s1 - LOG.s0) / 2, t: 0, v: 0, turned: 0 };
      this.logs.push(log);
      this.events.push({ type: "log", log });
    }

    _logs() {
      for (const log of this.logs.slice()) {
        log.t += STEP;
        if (log.t > LOG.rock) {
          log.v = Math.min(LOG.speed, log.v + LOG.accel * STEP);
          log.x += log.rx * log.v * STEP;
          log.z += log.rz * log.v * STEP;
          log.turned += (log.v * STEP) / LOG.r;
          const before = this.alive;
          for (let j = 0; j < this.apples.length; j++) {
            const a = this.apples[j];
            if (!a.alive || a.y >= LOG.clear) continue;
            const ox = a.x - log.x;
            const oz = a.z - log.z;
            const ahead = ox * log.rx + oz * log.rz;
            const along = ox * log.dx + oz * log.dz;
            if (Math.abs(ahead) < LOG.r + LOG.hit && Math.abs(along) < log.half + 0.3) this._out(j, before, "log");
          }
        }
        if (Math.hypot(log.x, log.z) > CLEAR_R + log.half + 1) {
          this.logs.splice(this.logs.indexOf(log), 1);
          this.events.push({ type: "logGone", log });
        }
      }
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot sees a tree's shadow only once it's been shaking `react` seconds
  // (a log, once it's been rolling that long), thinks again every `think`,
  // misjudges a shadow's edge by `margin` (less: it cuts it fine), times
  // its hops to within `hop` seconds and now and then forgets one (`miss`).

  // How likely, each time it thinks, it is to be watching for an apple
  // charging at it (`brace`: it meets it head on, so the charger's shoved as
  // hard as it shoves) and to look for one to shove under a tree (`shove`);
  // how much farther from a shadow it keeps with another apple near (`wary`);
  // how often, at least, it's off somewhere new (`roam`, seconds: a tree's
  // aimed where an apple is, so one that keeps moving is harder to hit).
  const LEVELS = [
    { react: 0.55, think: 0.18, margin: 0.0, hop: 0.12, miss: 0.3, logs: false, crowd: 0.5, brace: 0, shove: 0, wary: 0, roam: 2 }, // easy
    { react: 0.4, think: 0.16, margin: 0.1, hop: 0.06, miss: 0.08, logs: true, crowd: 0, brace: 0.9, shove: 0.5, wary: 1.6 * K, roam: 1 }, // normal: about as good as someone playing casually
    { react: 0.22, think: 0.06, margin: 0.45, hop: 0.03, miss: 0.0, logs: true, crowd: 2, brace: 1, shove: 1, wary: 2 * K, roam: 0.6 }, // hard
  ];
  const HOP_MID = JUMP_V / GRAVITY; // seconds from a hop to its top: when a log should pass under

  // Seconds till a log reaches `ahead` in front of it (rocking, then
  // speeding up to its top speed).
  function logEta(log, ahead) {
    let t = Math.max(0, LOG.rock - log.t);
    const v = log.v;
    const toTop = (LOG.speed - v) / LOG.accel; // seconds till top speed
    const gained = v * toTop + 0.5 * LOG.accel * toTop * toTop;
    if (ahead <= gained) t += (-v + Math.sqrt(v * v + 2 * LOG.accel * Math.max(0, ahead))) / LOG.accel;
    else t += toTop + (ahead - gained) / LOG.speed;
    return t;
  }

  class Bot {
    constructor(round, i, level, seed) {
      this.round = round;
      this.i = i;
      this.lv = LEVELS[level];
      this.rng = mulberry32(seed);
      this.nextThink = 0;
      this.tx = round.apples[i].x;
      this.tz = round.apples[i].z;
      this.home = null; // where it idles
      this.homeT = 0;
      this.hopped = new Set(); // logs already hopped
      this.slack = (this.rng() - 0.5) * 2 * this.lv.hop;
    }

    input() {
      const r = this.round;
      const a = r.apples[this.i];
      if (!a.alive || r.phase === "over") return { x: 0, z: 0, jump: false };
      const lv = this.lv;
      if (r.t >= this.nextThink) {
        this.nextThink = r.t + lv.think * (0.7 + 0.6 * this.rng());
        this._think(a);
        this.alert = this.rng() < lv.brace;
        this.mean = this.rng() < lv.shove;
      }
      let jump = false;
      // Hopping logs coming at it.
      for (const log of r.logs) {
        if (log.t < lv.react || this.hopped.has(log)) continue;
        const ox = a.x - log.x;
        const oz = a.z - log.z;
        const ahead = ox * log.rx + oz * log.rz;
        const along = ox * log.dx + oz * log.dz;
        if (Math.abs(along) > log.half + 0.6 * K || ahead < -0.5 * K) continue;
        if (logEta(log, ahead) <= HOP_MID + this.slack) {
          this.hopped.add(log);
          this.slack = (this.rng() - 0.5) * 2 * lv.hop;
          if (this.rng() >= lv.miss) jump = true;
        }
      }
      // Out from under every tree it's seen: meeting a charger, or
      // shoving another under one.
      const seen = r.trees.filter((t) => (t.state === "shake" && t.t >= lv.react) || t.state === "fall");
      const safe = (x, z, m) => seen.every((t) => shade(x, z, t) >= UNDER + m);
      if (safe(a.x, a.z, 0.4 * K)) {
        const go = (this.alert && this._charger(a)) || (this.mean && this._mark(a, seen, safe));
        if (go) return { x: go.x, z: go.z, jump };
      }
      let x = this.tx - a.x;
      let z = this.tz - a.z;
      const d = Math.hypot(x, z);
      const k = d < 0.15 * K ? 0 : Math.min(1, d / (0.8 * K)) / d;
      return { x: x * k, z: z * k, jump };
    }

    // Which way to an apple near and charging at it, if one is.
    _charger(a) {
      for (const b of this.round.apples) {
        if (b === a || !b.alive) continue;
        const ox = a.x - b.x;
        const oz = a.z - b.z;
        const d = Math.hypot(ox, oz);
        if (d > 2.4 * K || d < 1e-6) continue;
        if (((b.vx + b.kx) * ox + (b.vz + b.kz) * oz) / d > 0.6 * SPEED) return { x: -ox / d, z: -oz / d };
      }
      return null;
    }

    // Which way to go to shove an apple under a tree it's just outside,
    // timed so it's still under it when it comes down: at it, if from
    // here that's into the shadow; else round behind it, if that's safe.
    _mark(a, seen, safe) {
      for (const b of this.round.apples) {
        if (b === a || !b.alive || b.y > 0.3) continue;
        const ux = b.x - a.x;
        const uz = b.z - a.z;
        const d = Math.hypot(ux, uz);
        if (d > 4 * K || d < 1e-6) continue;
        for (const t of seen) {
          const out = shade(b.x, b.z, t) - UNDER;
          if (out <= 0 || out > 1.5 * K) continue;
          const left = t.state === "shake" ? t.warn - t.t : FALL_T - t.t;
          const travel = d / SPEED;
          if (left < travel + 0.15 || left > travel + 0.8) continue;
          // The way into its shadow, from where it stands.
          const e = 0.05 * K;
          let gx = shade(b.x - e, b.z, t) - shade(b.x + e, b.z, t);
          let gz = shade(b.x, b.z - e, t) - shade(b.x, b.z + e, t);
          const g = Math.hypot(gx, gz);
          if (g < 1e-6) continue;
          gx /= g;
          gz /= g;
          if ((ux * gx + uz * gz) / d > 0.6) return { x: ux / d, z: uz / d };
          const sx = b.x - gx * 1.6 * K;
          const sz = b.z - gz * 1.6 * K;
          const to = Math.hypot(sx - a.x, sz - a.z);
          if (to > 1e-6 && safe(sx, sz, 0.6 * K) && to / SPEED < left - 0.4) return { x: (sx - a.x) / to, z: (sz - a.z) / to };
        }
      }
      return null;
    }

    // Where to go: the nearest good place out from under every shadow it
    // has seen, not in a seen log's way, and as far as its level's `crowd`
    // has it (none for normal), away from the others.
    _think(a) {
      const r = this.round;
      const lv = this.lv;
      const seen = r.trees.filter((t) => (t.state === "shake" && t.t >= lv.react) || t.state === "fall");
      const logs = lv.logs ? r.logs.filter((l) => l.t >= lv.react) : [];
      const max = CLEAR_R - BODY_R - 0.2;
      if (!this.home || r.t > this.homeT) {
        const ang = this.rng() * 2 * Math.PI;
        const rad = (0.3 + 0.5 * this.rng()) * max;
        this.home = { x: rad * Math.cos(ang), z: rad * Math.sin(ang) };
        this.homeT = r.t + lv.roam * (1 + 1.5 * this.rng());
      }
      const danger = (x, z) => {
        let c = 0;
        // Farther from a shadow's edge with another apple by, that could shove it in.
        const near = lv.wary && r.apples.some((b, j) => j !== this.i && b.alive && Math.hypot(b.x - x, b.z - z) < 2.5 * K);
        const m = lv.margin + (near ? lv.wary : 0);
        for (const t of seen) {
          const s = shade(x, z, t) - UNDER - m;
          if (s < 0) c += 50 + (20 * -s) / K;
        }
        for (const l of logs) {
          const ox = x - l.x;
          const oz = z - l.z;
          const ahead = ox * l.rx + oz * l.rz;
          const along = ox * l.dx + oz * l.dz;
          if (ahead > -1.2 * K && Math.abs(along) < l.half + K) c += ahead < 2 * K ? 20 : 8;
        }
        return c;
      };
      const crowd = (x, z) => {
        let c = 0;
        for (let j = 0; j < r.apples.length; j++) {
          const b = r.apples[j];
          if (j === this.i || !b.alive) continue;
          c += Math.max(0, (2.5 * K - Math.hypot(b.x - x, b.z - z)) / K);
        }
        return lv.crowd * c;
      };
      const here = danger(a.x, a.z);
      let best = null;
      let bestC = Infinity;
      const tryAt = (x, z) => {
        const d = Math.hypot(x, z);
        if (d > max) {
          x *= max / d;
          z *= max / d;
        }
        const travel = Math.hypot(x - a.x, z - a.z) / K;
        let c = danger(x, z) + crowd(x, z) + (here > 0 ? 1.5 : 0.25) * travel;
        if (!here) c += (0.15 * Math.hypot(x - this.home.x, z - this.home.z)) / K;
        if (c < bestC) {
          bestC = c;
          best = [x, z];
        }
      };
      tryAt(a.x, a.z);
      tryAt(this.home.x, this.home.z);
      for (const rad of [0.8 * K, 1.6 * K, 2.6 * K, 3.8 * K, 5.2 * K]) {
        for (let k = 0; k < 12; k++) {
          const ang = ((k + this.rng()) / 12) * 2 * Math.PI;
          tryAt(a.x + rad * Math.cos(ang), a.z + rad * Math.sin(ang));
        }
      }
      [this.tx, this.tz] = best;
    }
  }

  const RULES = { STEP, N, BODY_R, CLEAR_R, RING_R, SPOTS, TRUNK, CANOPY, LOG, FALL_T, LIE_T, SINK_T, GROW_T, COUNTDOWN, UNDER, Round, Bot, LEVELS, shade, mulberry32 };
  if (typeof module !== "undefined" && module.exports) module.exports = RULES;
  if (typeof BABYLON === "undefined") return;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "Timber!";
  const HOW_TO = "Dodge the falling trees: watch for their shadows\nJump the rolling logs";
  const KEYS = "WASD or arrows to move · Space to jump";
  const GESTURES = "drag to move · tap to jump"; // on a touch screen (arena3d.js Stick)
  const LEVEL_KEY = "appleRoyale.difficulty";
  const LOBBY_TIME = 8; // seconds milling about in the clearing before the first tree shakes (as royale.js)
  const GO_TIME = 0.6; // "GO!" stays up this long (royale.js GO_BANNER_TIME)

  // stump.glb, sawn 3.2 round, flaring to 4.6 at the ground: made the
  // trunk's width (1.3 round, 2.3 at its foot).
  const STUMP_SCALE = 0.47 * TREE_SCALE;
  const LEAF_SCALE = 0.45; // a leaf about an apple long
  const LEAVES = 90; // loose leaves at once, at most

  const FOV = 0.5; // narrow, from far back: the tall trees not looming over the camera
  const PITCH = 1.05; // the camera, tipped down from level (radians)
  const ROOM = CLEAR_R + 0.4; // what it keeps in view round the middle, watching (you're out)
  const VIEW = 5.2 * K; // what it keeps in view round you, playing
  const FOLLOW = CLEAR_R - 0.6 * VIEW; // how far from the middle it follows you
  const WIN_ROOM = 2.4 * K; // the winner's close-up
  const GRASS_TOP = 0.5; // a shadow or a log's track lies over the grass in the clearing
  const VIEW_TOP = 0.74; // and below this much of the way up (the HUD's over the rest)
  const VIEW_BOTTOM = -0.95;
  const DESCEND = 1.1; // seconds coming down from the sky as you come in
  const OVER_WAIT = 1; // before a tap starts again

  const SHADE = [0.16, 0.6]; // a shadow's darkness, first shake to falling
  const SHAKE_FALL = 0.012; // the camera's kick at a crash, at its nearest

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

  // A fallen tree's shadow, flat, its foot at the origin, falling along +z:
  // the outline of the rules' capsules, round a point inside both.
  function shadowMesh(scene, name) {
    const t = { bx: 0, bz: 0, dx: 0, dz: 1 };
    const px = 0;
    const pz = 6 * TREE_SCALE; // in the trunk and the canopy both
    const pos = [px, 0, pz];
    const RAYS = 72;
    for (let k = 0; k <= RAYS; k++) {
      const a = (2 * Math.PI * k) / RAYS;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      let lo = 0;
      let hi = 12 * K;
      for (let it = 0; it < 30; it++) {
        const mid = (lo + hi) / 2;
        if (shade(px + cx * mid, pz + cz * mid, t) < 0) lo = mid;
        else hi = mid;
      }
      pos.push(px + cx * lo, 0, pz + cz * lo);
    }
    const indices = [];
    for (let k = 1; k <= RAYS; k++) indices.push(0, k + 1, k);
    const mesh = new BABYLON.Mesh(name, scene);
    const vd = new BABYLON.VertexData();
    vd.positions = pos;
    vd.indices = indices;
    vd.normals = pos.map((_, i) => (i % 3 === 1 ? 1 : 0));
    vd.applyToMesh(mesh);
    mesh.isPickable = false;
    return mesh;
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
    const grass = Grass.field(scene, { r1: CLEAR_R, tall: [0.25, 0.45] });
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
    ring(CLEAR_R, RING_R + 10, 2, [0.5, 0.95], [0.16, 0.24], 2); // mostly under the trees: fewer, plainer
    ring(RING_R + 10, 80, 0.35, [0.5, 0.9], [0.2, 0.3], 1);
    return grass;
  }

  class Timber {
    static async create(engine, canvas) {
      const game = new Timber(engine, canvas);
      await game._init();
      return game;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.stick = new Stick(canvas);
      this.jolt = new Jolt();
      this.state = "left"; // descend → play → over; left, once you've gone
      this.t = 0;
      this.time = 0;
      this.acc = 0;
      this.shake = 0;
      this.look = null; // where the camera looks, and how far back it is
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("timberCam", V3.Zero(), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.5;
      this.camera.maxZ = 400;

      const ground = BABYLON.MeshBuilder.CreateDisc("ground", { radius: 80, tessellation: 48 }, scene);
      ground.rotation.x = Math.PI / 2;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      this.grass = sowGrass(scene);

      const [apple, tree, leaf, stump] = await Promise.all(
        ["apple", "tosstree", "leaf", "stump"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)),
      );
      this._addTrees(tree);
      this._addStumps(stump);
      this._addLeaves(leaf);
      this._addLogs();
      this._addApples(apple);
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, then fewer pixels, then
      // less grass again.
      this.quality = new Quality([
        () => this.grass.thin(0.5),
        () => this.engine.setHardwareScalingLevel(1.5),
        () => this.grass.thin(0.25),
      ]);
      await new Promise((r) => scene.executeWhenReady(r));
      window.timber = this; // handy for debugging in the console
    }

    // The ring of trees, each an instance of the tree's meshes (one draw for
    // them all, a mesh at a time), on a pivot at its foot to fall about,
    // each turned its own way; and the shadow each lays down before it falls.
    _addTrees(container) {
      const meshes = sources(container);
      this.trees = [];
      for (let i = 0; i < SPOTS; i++) {
        const pivot = new BABYLON.TransformNode(`tree${i}`, this.scene);
        pivot.rotationQuaternion = BABYLON.Quaternion.Identity();
        const body = new BABYLON.TransformNode(`treeBody${i}`, this.scene);
        body.parent = pivot;
        body.rotation.y = Math.random() * 2 * Math.PI;
        instances(meshes, `tree${i}`, body);
        const shadow = shadowMesh(this.scene, `treeShadow${i}`);
        shadow.material = darkMaterial(this.scene, `treeShadowMat${i}`, 0);
        shadow.setEnabled(false);
        this.trees.push({ pivot, body, shadow, sway: Math.random() * 6.28, seen: "" });
      }
    }

    // Low stumps along the open arc (the trees there are long gone), and a
    // stump for each tree, left standing once it's fallen till it grows again.
    _addStumps(container) {
      const meshes = sources(container);
      this.trees.forEach((tv, i) => {
        tv.stump = new BABYLON.TransformNode(`treeStump${i}`, this.scene);
        tv.stump.scaling.set(STUMP_SCALE, STUMP_SCALE, -STUMP_SCALE);
        tv.stump.rotation.y = Math.random() * 6.28;
        tv.stump.setEnabled(false);
        instances(meshes, `treeStump${i}`, tv.stump);
      });
      for (let k = 0; k < 5; k++) {
        const a = -Math.PI / 2 + 0.68 * (k / 2 - 1);
        const node = new BABYLON.TransformNode(`stump${k}`, this.scene);
        node.position.set(RING_R * Math.cos(a), 0, RING_R * Math.sin(a));
        node.scaling.set(STUMP_SCALE, STUMP_SCALE * (0.8 + 0.5 * Math.random()), -STUMP_SCALE);
        node.rotation.y = Math.random() * 6.28;
        instances(meshes, `stump${k}`, node);
      }
    }

    // Loose leaves (the tree's own), knocked off by a crash or a shake.
    _addLeaves(container) {
      const [src] = sources(container);
      this.leaves = [];
      for (let i = 0; i < LEAVES; i++) {
        const mesh = src.createInstance(`leaf${i}`);
        mesh.isPickable = false;
        mesh.scaling.set(LEAF_SCALE, LEAF_SCALE, -LEAF_SCALE);
        mesh.rotationQuaternion = BABYLON.Quaternion.Identity();
        mesh.setEnabled(false);
        this.leaves.push({ mesh, life: 0, v: new V3(), spin: new V3() });
      }
      this.leafNext = 0;
    }

    // `n` leaves flung from about (x, y, z), up to `spread` round it, as fast
    // as `speed`.
    _fling(n, x, y, z, spread, speed) {
      for (let k = 0; k < n; k++) {
        const l = this.leaves[this.leafNext];
        this.leafNext = (this.leafNext + 1) % LEAVES;
        l.mesh.setEnabled(true);
        l.mesh.position.set(x + (Math.random() - 0.5) * 2 * spread, y + Math.random() * spread * 0.6, z + (Math.random() - 0.5) * 2 * spread);
        l.v.set((Math.random() - 0.5) * speed, (0.4 + Math.random()) * speed, (Math.random() - 0.5) * speed);
        l.spin.set(Math.random() * 6 - 3, Math.random() * 6 - 3, Math.random() * 6 - 3);
        l.life = 3.5 + 1.5 * Math.random();
      }
    }

    _updateLeaves(dt) {
      for (const l of this.leaves) {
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

    // The logs (a bark cylinder, rolled on its own axis) and the track each
    // will roll down, shown while it rocks and rolls.
    _addLogs() {
      const scene = this.scene;
      const len = LOG.s1 - LOG.s0;
      const log = BABYLON.MeshBuilder.CreateCylinder("log", { diameter: 2 * LOG.r, height: len, tessellation: 14 }, scene);
      const bark = new BABYLON.StandardMaterial("logBark", scene);
      const tex = new BABYLON.Texture("./assets/bark.png", scene);
      tex.uScale = 2 * K;
      tex.vScale = 4 * K;
      bark.diffuseTexture = tex;
      bark.specularColor = BABYLON.Color3.Black();
      log.material = bark;
      log.isVisible = false;
      log.isPickable = false;
      const track = BABYLON.MeshBuilder.CreateGround("track", { width: 1, height: 1 }, scene);
      track.material = darkMaterial(scene, "trackMat", 0.2);
      track.isVisible = false;
      track.isPickable = false;
      this.logViews = [];
      for (let i = 0; i < 8; i++) {
        const node = new BABYLON.TransformNode(`log${i}`, scene);
        const roll = new BABYLON.TransformNode(`logRoll${i}`, scene);
        roll.parent = node;
        const inst = log.createInstance(`log${i}`);
        inst.parent = roll;
        inst.rotation.z = Math.PI / 2; // along x
        const tr = track.createInstance(`track${i}`);
        node.setEnabled(false);
        tr.setEnabled(false);
        this.logViews.push({ node, roll, track: tr, log: null });
      }
    }

    // The ten apples (the model, with its clips, face and eyes), each in its
    // colour; yours with the yellow marker over it. Their shadows.
    _addApples(container) {
      const scene = this.scene;
      const textures = loadFaces(scene);
      const shadow = blobShadow(scene);
      shadow.isVisible = false;
      this.apples = [];
      for (let i = 0; i < N; i++) {
        const inst = container.instantiateModelsToScene((n) => `t${i}_${n}`, false);
        const node = new BABYLON.TransformNode(`apple${i}`, scene);
        const yaw = new BABYLON.TransformNode(`appleYaw${i}`, scene);
        yaw.parent = node;
        const root = inst.rootNodes[0];
        root.parent = yaw;
        for (const m of root.getChildMeshes(false)) {
          m.isPickable = false;
          if (i === 0) m.renderingGroupId = 1; // yours, never hidden under a tree
        }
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
        this.apples.push({
          node,
          yaw,
          root,
          body,
          red: body.material,
          anims,
          playing: "",
          face: new Face(root, textures, `timberFace${i}`),
          blob,
          turn: 0,
          squash: 0, // + flat, − tall, springing back
          squashV: 0,
          hurt: 0,
          px: 0, // where it was a step ago
          py: 0,
          pz: 0,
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
    // wander it, the trees all standing; the round starts LOBBY_TIME later.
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
        this.stick.enable(true);
        this.state = "play";
        this.t = 0;
      }
    }

    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0) {
      this.round = new Round(seed, N, LOBBY_TIME);
      const level = clamp(+store.get(LEVEL_KEY, "1") || 0, 0, 2);
      this.bots = this.round.apples.map((_, i) => (i ? new Bot(this.round, i, level, seed + 7 * i) : null));
      this.wanders = [];
      this.acc = 0;
      this.look = null;
      this.apples.forEach((v, i) => {
        const a = this.round.apples[i];
        v.px = a.x;
        v.py = a.y;
        v.pz = a.z;
        v.gone = false;
        v.dying = 0;
        v.squash = v.squashV = v.hurt = 0;
        v.turn = 0;
        v.node.setEnabled(true);
        v.blob.setEnabled(true);
        v.root.scaling.setAll(1);
      });
      this.cone.setEnabled(true);
      for (const tv of this.trees) tv.seen = "";
      for (const lv of this.logViews) {
        lv.log = null;
        lv.node.setEnabled(false);
        lv.track.setEnabled(false);
      }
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
      } else if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else if (this.state === "play" || this.state === "over") {
        this.acc += dt;
        while (this.acc >= STEP) {
          this.acc -= STEP;
          this._step();
        }
      }
      const alpha = this.acc / STEP;
      this._drawTrees(dt);
      this._drawLogs();
      this._drawApples(dt, alpha);
      this._updateLeaves(dt);
      this.grass.update(dt, 0.6 + 0.35 * Math.sin(0.21 * this.time) + 0.2 * Math.sin(0.53 * this.time + 1)); // a breeze, rising and falling
      // Blades trodden down round the apples' feet (not in the air, or gone).
      this.grass.press(this.round.apples.map((a) => (a.alive && a.y < 0.3 ? { x: a.x, y: 0, z: a.z, r: 1.1 } : null)));
      this._text();
      this._fit(dt);
      this.jolt.update(dt, this.camera);
      if (this.shake > 0.0003) {
        this.camera.rotation.x += this.shake * Math.cos(53 * this.time);
        this.camera.rotation.y += this.shake * Math.sin(67 * this.time);
        this.shake *= Math.exp(-10 * dt);
      }
      const descendTime = this.online ? this.online.fallT : this.state === "descend" ? this.t : DESCEND;
      if (descendTime < DESCEND) this.camera.rotation.x -= INTRO_PITCH * (1 - fallEase(descendTime / DESCEND));
      this._names();
    }

    // Each apple's name at its near side, under it on the screen; none once
    // it's out, or when the game's not being played.
    _names() {
      const r = this.round;
      this.tags.update(this.apples.map((v, i) => (this.active && r.apples[i].alive ? new V3(v.node.position.x, 0, v.node.position.z - BODY_R) : null)));
    }

    _step() {
      const r = this.round;
      this.apples.forEach((v, i) => {
        const a = r.apples[i];
        v.px = a.x;
        v.py = a.y;
        v.pz = a.z;
      });
      const s = this.state === "play" && this.active ? this.stick.read() : { x: 0, y: 0, button: false };
      const inputs = this.bots.map((b, i) => (!b ? { x: s.x, z: s.y, jump: s.button } : r.phase === "count" ? this._wander(i) : b.input()));
      r.step(inputs);
      for (const e of r.events) this._event(e);
      r.events.length = 0;
    }

    // A bot in the lobby, milling about: strolling to one spot in the
    // clearing after another, now and then a hop.
    _wander(i) {
      const r = this.round;
      const a = r.apples[i];
      let w = this.wanders[i];
      if (!w || r.t > w.until || Math.hypot(w.x - a.x, w.z - a.z) < 0.4) {
        const ang = Math.random() * 2 * Math.PI;
        const rad = (CLEAR_R - BODY_R - 1) * Math.sqrt(Math.random());
        w = this.wanders[i] = { x: rad * Math.cos(ang), z: rad * Math.sin(ang), until: r.t + 1.5 + 3 * Math.random(), pace: 0.35 + 0.4 * Math.random() };
      }
      const dx = w.x - a.x;
      const dz = w.z - a.z;
      const d = Math.hypot(dx, dz) || 1;
      return { x: (dx / d) * w.pace, z: (dz / d) * w.pace, jump: Math.random() < 0.004 };
    }

    _event(e) {
      const r = this.round;
      const v = e.i !== undefined && e.i >= 0 ? this.apples[e.i] : null;
      if (e.type === "jump") this._kick(v, -0.35);
      else if (e.type === "land") this._kick(v, Math.min(0.45, 0.04 * e.v));
      else if (e.type === "stomp") {
        this._kick(this.apples[e.j], 0.55);
        this.apples[e.j].hurt = 0.6;
      } else if (e.type === "bump") {
        for (const k of [e.i, e.j]) {
          this._kick(this.apples[k], 0.15);
          this.apples[k].hurt = 0.3;
        }
      } else if (e.type === "crash") {
        const t = r.trees[e.tree];
        const mid = (CANOPY.s0 + CANOPY.s1) / 2;
        this._fling(22, t.bx + t.dx * mid, K, t.bz + t.dz * mid, CANOPY.r, 6);
        const me = r.apples[0];
        const d = me.alive ? Math.max(0, shade(me.x, me.z, t)) : 6 * K;
        this.shake = Math.max(this.shake, SHAKE_FALL / (1 + (0.25 * d) / K));
      } else if (e.type === "out") {
        v.dying = 0.22; // flattened, then in pieces
        v.hurt = 1;
        if (e.i === 0) {
          this.jolt.start();
          this.cone.setEnabled(false);
          this.stick.enable(false); // nothing to steer: the controls go
        }
      } else if (e.type === "log") {
        const t = r.trees[e.log.tree];
        const mid = (CANOPY.s0 + CANOPY.s1) / 2;
        this._fling(16, t.bx + t.dx * mid, K, t.bz + t.dz * mid, CANOPY.r, 5);
        const lv = this.logViews.find((l) => !l.log);
        if (lv) {
          lv.log = e.log;
          lv.node.setEnabled(true);
          lv.track.setEnabled(true);
        }
      } else if (e.type === "logGone") {
        const lv = this.logViews.find((l) => l.log === e.log);
        if (lv) {
          lv.log = null;
          lv.node.setEnabled(false);
          lv.track.setEnabled(false);
        }
      } else if (e.type === "over") {
        this.state = "over";
        this.t = 0;
      }
    }

    _kick(v, amount) {
      v.squash = amount;
      v.squashV = 0;
    }

    // ─── Trees ─────────────────────────────────────────────────────────

    _drawTrees(dt) {
      const r = this.round;
      r.trees.forEach((t, i) => {
        const tv = this.trees[i];
        const { pivot, body, shadow } = tv;
        let fall = 0; // how far over it is (radians)
        let scale = 1;
        let sink = 0;
        let shown = true;
        if (t.state !== tv.seen) {
          // Leaves shaken off as it sinks away.
          if (t.state === "sink") this._fling(14, t.bx + t.dx * CANOPY.s0, K, t.bz + t.dz * CANOPY.s0, CANOPY.r, 5);
          tv.seen = t.state;
        }
        const crash = t.warn - FALL_T;
        if (t.state === "stand") {
          fall = 0.012 * Math.sin(0.9 * this.time + tv.sway);
        } else if (t.state === "shake") {
          // Shaking, harder and faster as its time comes, a leaf or two coming
          // down.
          const u = t.t / crash;
          fall = (0.02 + 0.07 * u) * Math.sin(t.t * (16 + 22 * u)) + 0.04 * u * u;
          if (Math.random() < dt * (2 + 8 * u)) this._fling(1, t.bx + t.dx * 1.5 * K, 6 * K, t.bz + t.dz * 1.5 * K, 1.5 * K, 1.5);
        } else if (t.state === "fall") {
          fall = 0.04 + (Math.PI / 2 - 0.04) * (t.t / FALL_T) ** 2;
        } else if (t.state === "down") {
          fall = Math.PI / 2 - 0.12 * Math.exp(-7 * t.t) * Math.abs(Math.sin(13 * t.t));
        } else if (t.state === "sink") {
          fall = Math.PI / 2;
          sink = 3.2 * (t.t / SINK_T) ** 2;
        } else if (t.state === "grow") {
          const f = t.t / GROW_T;
          scale = 1 - Math.cos(f * Math.PI * 1.5) * (1 - f) ** 2; // springing up, past full and back
          scale = Math.min(1.15, Math.max(0.01, f < 0.25 ? (f / 0.25) * 0.6 : scale));
        } else shown = false;
        pivot.setEnabled(shown);
        const felled = t.state === "fall" || t.state === "down" || t.state === "sink" || t.state === "gone";
        tv.stump.setEnabled(felled);
        if (felled) tv.stump.position.set(t.bx, 0, t.bz);
        if (shown) {
          pivot.position.set(t.bx, -sink, t.bz);
          // Over towards (dx, dz), or in the ring, towards the middle.
          const dx = t.state === "stand" || t.state === "grow" ? -t.bx / RING_R : t.dx;
          const dz = t.state === "stand" || t.state === "grow" ? -t.bz / RING_R : t.dz;
          BABYLON.Quaternion.RotationAxisToRef(new V3(dz, 0, -dx), fall, pivot.rotationQuaternion);
          body.scaling.set(TREE_SCALE * scale, TREE_SCALE * scale, -TREE_SCALE * scale);
        }
        // The shadow where it will land, darkening as its time comes.
        const warned = t.state === "shake" || t.state === "fall";
        shadow.setEnabled(warned);
        if (warned) {
          const u = t.state === "fall" ? 1 : t.t / crash;
          const pulse = u > 0.7 ? 0.08 * Math.sin(t.t * 30) : 0;
          shadow.material.alpha = lerp(SHADE[0], SHADE[1], u) + pulse;
          shadow.position.set(t.bx, GRASS_TOP, t.bz);
          shadow.rotation.y = Math.atan2(t.dx, t.dz);
        }
      });
    }

    _drawLogs() {
      for (const lv of this.logViews) {
        const l = lv.log;
        if (!l) continue;
        const yaw = Math.atan2(l.rx, l.rz); // local z the way it rolls, x along it
        lv.node.position.set(l.x, LOG.r, l.z);
        lv.node.rotation.y = yaw;
        lv.roll.rotation.x = l.t < LOG.rock ? 0.18 * Math.sin(l.t * 16) * (l.t / LOG.rock) : l.turned;
        // Its track, from where it is to the edge.
        const c = l.x * l.rx + l.z * l.rz;
        const len = Math.max(0.01, -c + Math.sqrt(Math.max(0, c * c - (l.x * l.x + l.z * l.z) + (CLEAR_R + 0.5) ** 2)));
        lv.track.position.set(l.x + (l.rx * len) / 2, GRASS_TOP, l.z + (l.rz * len) / 2);
        lv.track.rotation.y = yaw;
        lv.track.scaling.set(2 * l.half, 1, len);
      }
    }

    // ─── Apples ────────────────────────────────────────────────────────

    _drawApples(dt, alpha) {
      const r = this.round;
      const danger = r.trees.filter((t) => t.state === "shake" || t.state === "fall");
      r.apples.forEach((a, i) => {
        const v = this.apples[i];
        if (v.gone) return;
        if (!a.alive) {
          // Flattened, then burst.
          v.dying -= dt;
          v.root.scaling.set(1.7, 0.12, 1.7);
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
        const hop = winner ? Math.abs(Math.sin(this.t * 5)) * 1.2 : 0;
        const x = lerp(v.px, a.x, alpha);
        const y = lerp(v.py, a.y, alpha) + hop;
        const z = lerp(v.pz, a.z, alpha);
        v.node.position.set(x, y, z);
        v.blob.position.set(x, 0.04, z);
        v.blob.scaling.setAll(Math.max(0.4, 1 - 0.12 * y));
        // Facing the way it's going (the model looks along +z), or the camera
        // as the winner.
        const want = winner ? Math.PI : Math.atan2(a.fx, a.fz);
        let d = want - v.turn;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        v.turn += d * Math.min(1, 12 * dt);
        v.yaw.rotation.y = v.turn;
        // Squash and stretch about its feet, springing back to round.
        v.squashV += (-170 * v.squash - 14 * v.squashV) * dt;
        v.squash += v.squashV * dt;
        if (winner && hop < 0.05) v.squash = 0.25;
        const sq = a.stun > 0 ? 0.45 : v.squash;
        v.root.scaling.set(1 + 0.6 * sq, 1 - 0.8 * sq, 1 + 0.6 * sq);
        // Walking or standing.
        const moving = Math.hypot(a.vx, a.vz) > 0.8 && a.grounded;
        this._play(v, moving ? "walk" : "idle");
        // Its face: woah under a shadow or in a log's way, o in the air,
        // grimace when knocked about, elated when it's won.
        v.hurt -= dt;
        let face = null;
        if (winner) face = "elated";
        else if (v.hurt > 0 || a.stun > 0) face = "grimace";
        else if (danger.some((t) => shade(a.x, a.z, t) < UNDER + 0.4) || this._inLogWay(a)) face = "woah";
        else if (!a.grounded) face = "o";
        v.face.set(face);
        if (i === 0) this.cone.position.set(x, y + 3.3 + 0.18 * Math.sin(this.time * 4), z);
      });
    }

    _inLogWay(a) {
      return this.round.logs.some((l) => {
        const ox = a.x - l.x;
        const oz = a.z - l.z;
        const ahead = ox * l.rx + oz * l.rz;
        return ahead > -0.5 * K && ahead < 3 * K && Math.abs(ox * l.dx + oz * l.dz) < l.half + 0.5 * K;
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

    // ─── Words ─────────────────────────────────────────────────────────

    // In Royale's words and places: in the lobby the game and what to do,
    // then 3, 2, 1, with the round's start counted down top left; then GO!,
    // how many are left; at the end who won.
    _text() {
      const r = this.round;
      if (!this.active) return;
      if (this.online) return this._status(this.online.status()); // (and its words: online3d.js)
      let banner = "";
      let how = false;
      let status = "";
      const left = r.apples.filter((a) => a.alive).length;
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      if (this.state === "descend" || r.phase === "count") {
        const wait = Math.max(1, Math.ceil(LOBBY_TIME - (this.state === "descend" ? 0 : r.t)));
        status = `Round starts in ${wait}`;
        if (wait > COUNTDOWN) [banner, how] = [`${NAME}\n${HOW_TO}\n${touch ? GESTURES : KEYS}`, true];
        else banner = String(wait);
      } else if (r.phase === "play") {
        if (r.clock < GO_TIME) banner = "GO!";
        status = r.apples[0].alive ? `${left} apples left` : `You're out · ${left} left`;
      } else if (r.phase === "over") {
        const who = r.winner === 0 ? "You win" : `${NameTags.nameOf(r.winner)} wins`; // there's always one (Round.step)
        banner = this.t > OVER_WAIT ? wonWords(who) : who;
      }
      showBanner(banner, how);
      this._status(status);
    }

    // ─── The camera ────────────────────────────────────────────────────
    // High over the near side, tipped down, back as far as it must be to
    // see round you on this screen (below the HUD), following you about
    // (but not out past the clearing's edge); the whole clearing once
    // you're out; at the end it closes in on the winner.

    // How far back the camera must be (and how far its middle moved towards
    // the far side) to see a circle `room` round where it looks on this
    // screen, below the HUD.
    _frame(room) {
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
          for (const y of [0, 2]) {
            const [sx, sy] = project(room * Math.cos(ang), y, room * Math.sin(ang), tz, dist);
            if (Math.abs(sx) > 0.97 || sy > VIEW_TOP || sy < VIEW_BOTTOM) return false;
          }
        }
        return true;
      };
      // Back till it fits, then the middle moved to sit midway in the space
      // left, then back again.
      let tz = 0;
      let dist = 10;
      for (let pass = 0; pass < 3; pass++) {
        let lo = 5;
        let hi = 400;
        for (let it = 0; it < 30; it++) {
          dist = (lo + hi) / 2;
          if (fits(tz, dist)) hi = dist;
          else lo = dist;
        }
        dist = hi;
        const top = project(0, 0, room, tz, dist)[1];
        const bottom = project(0, 0, -room, tz, dist)[1];
        const shift = (top + bottom - (VIEW_TOP + VIEW_BOTTOM)) / 2; // screen units to move it down by
        tz += shift * dist * tan * 0.9;
      }
      return [dist, tz];
    }

    _fit(dt) {
      const r = this.round;
      const me = r && r.apples[0];
      let room = VIEW;
      let x = 0;
      let z = 0;
      if (r && r.phase === "over" && r.winner >= 0 && this.t > 0.6) {
        const w = r.apples[r.winner];
        room = WIN_ROOM;
        x = w.x;
        z = w.z + 0.8 * WIN_ROOM; // under the words
      } else if (!me || !me.alive || r.phase === "over") room = ROOM;
      else {
        const d = Math.hypot(me.x, me.z);
        const k = d > FOLLOW ? FOLLOW / d : 1;
        x = me.x * k;
        z = me.z * k;
      }
      const [dist, tz] = this._frame(room);
      const want = { x, z: z + (room === WIN_ROOM ? 0 : tz), d: dist };
      const f = dt && this.look ? Math.min(1, 4 * dt) : 1;
      this.look = this.look || want;
      this.look.x += (want.x - this.look.x) * f;
      this.look.z += (want.z - this.look.z) * f;
      this.look.d += (want.d - this.look.d) * f;
      const d = this.look.d;
      const sp = Math.sin(PITCH);
      const cp = Math.cos(PITCH);
      const cam = this.camera;
      cam.position.set(this.look.x, d * sp, this.look.z - d * cp);
      cam.rotation.set(PITCH, 0, 0);
    }
  }

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). The
  // lists are the server's (drawvidverse's games/appleroyale/sims/timber.ts),
  // by index: a tree's states, and what m3 brings of yours.

  const TREE_STATES = ["stand", "shake", "fall", "down", "sink", "gone", "grow"];
  const ME = ["x", "z", "y", "vx", "vz", "vy", "kx", "kz", "fx", "fz", "stun", "want", "held", "grounded"];

  const online = {
    fall: true, // (no drop-in of its own: online3d.js draws the apples falling in)
    mine: ["jump", "land"],
    amounts: ["land"],

    begin(d, s) {
      const m = d.mode;
      m.state = "play";
      m.t = 0;
      d.scratch = new Round(s.seed, 1, Infinity); // to predict ours with (predict)
      d.trees = m.round.trees.map((t) => t.state);
    },

    gone: (s, S) => !s.ta[S],

    setMe: (d, st) => Online3D.fill(d.mode.round.apples[0], ME, st, ["held", "grounded"]),

    // On a round of one (the rules move every apple at once).
    predict(d, input, again) {
      const r = d.mode.round;
      const me = r.apples[0];
      const sc = d.scratch;
      const a = sc.apples[0];
      for (const k of ME) a[k] = me[k];
      a.alive = true;
      sc.phase = r.phase === "count" ? "count" : "play";
      sc.events.length = 0;
      sc._moveApples([{ x: input.x, z: input.z, jump: input.button }]);
      for (const k of ME) me[k] = a[k];
      if (!again) for (const e of sc.events) d.mode._event(e); // (its jumps and landings: i is 0, ours)
    },

    event: (d, e) => d.mode._event(e),

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.phase = s1.ph === "countdown" ? "count" : s1.ph === "playing" ? "play" : "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        if (L === 0 && predicting) return;
        const S = d.seat(L);
        const q = s1.ta[S];
        if (!q) {
          a.alive = false;
          return;
        }
        const p = s0.ta[S] || q;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.z, a.y, a.vx, a.vz, a.fx, a.fz, a.stun] = [g(0), g(1), g(2), g(3), g(4), g(5), g(6), g(7)];
        a.grounded = !!q[8];
        a.alive = true;
      });
      // The trees: each one's state and time; a crash as one comes down.
      r.trees.forEach((t, i) => {
        const p = s0.tr[i];
        const q = s1.tr[i];
        const u = f < 0.5 ? p : q;
        t.state = TREE_STATES[u[0]];
        t.t = p[0] === q[0] ? lerp(p[1], q[1], f) : u[1];
        [t.dx, t.dz, t.warn] = [q[2], q[3], q[4]];
        if (t.state === "down" && d.trees[i] !== "down") m._event({ type: "crash", tree: i });
        d.trees[i] = t.state;
      });
      // The logs rolling, by the tree each was: new ones in, gone ones out.
      const half = (LOG.s1 - LOG.s0) / 2;
      const seen = new Set();
      for (const q of s1.lg) {
        const p = s0.lg.find((l) => l[0] === q[0]) || q;
        let log = r.logs.find((l) => l.tree === q[0]);
        if (!log) {
          log = { tree: q[0], half, v: 0 };
          r.logs.push(log);
          Object.assign(log, { x: q[1], z: q[2] });
          m._event({ type: "log", log });
        }
        const g = (n) => lerp(p[n], q[n], f);
        [log.x, log.z, log.dx, log.dz, log.rx, log.rz, log.t, log.turned] = [g(1), g(2), q[3], q[4], q[5], q[6], g(7), g(8)];
        seen.add(log);
      }
      for (const log of r.logs.filter((l) => !seen.has(l))) {
        r.logs.splice(r.logs.indexOf(log), 1);
        m._event({ type: "logGone", log });
      }
    },
  };

  PARTY3D.add({ id: "timber", name: "Timber!", how: HOW_TO, Mode: Timber, Rules: RULES, online });
})();
