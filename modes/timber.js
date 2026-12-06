// Timber!: a clearing ringed by trees that fall into it. Each one shakes
// first and lays its shadow where it will land; then it falls, flattening
// any apple under it. Some roll on across the clearing as logs, to be
// hopped. More fall at once, sooner, the longer it goes on; the last apple
// standing wins.
//
// This file is the rules (apples, trees, logs, bots): no Babylon, no page,
// so they run in node (module.exports) and on the server, which copies it.
// timber-view.js (the drawing) and timber-online.js (online3d.js's part, and
// PARTY3D) find them on window.Timber.

(function () {
  "use strict";

  // Maths alike in every engine, and the dice (rules-util.js).
  const { hypot, exp, sin, cos, atan2, acos, lerp, clamp, mulberry32 } = typeof module !== "undefined" && module.exports ? require("./rules-util.js") : window.RULES_UTIL;

  // ─── The rules ───────────────────────────────────────────────────────
  // The ground is x (right) and z (away from the camera); y is up. Fixed steps
  // of STEP seconds.

  const STEP = 1 / 60;
  const N = 10; // apples: you and nine bots
  const BODY_R = 0.85; // an apple's body (common.js APPLE_R)
  // The tree is Apple Toss's (assets/tosstree.glb), at TREE_SCALE all
  // round: 23 tall, its round canopy 20 across. Speeds and the like below
  // are times K, as if the apples were K times bigger; the clearing and the
  // trees are the tree's own size.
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


  // How far p (x, z) is inside capsule seg along d from foot b (negative:
  // inside), and its distance along.
  function capsule(px, pz, bx, bz, dx, dz, seg) {
    const rx = px - bx;
    const rz = pz - bz;
    const s = clamp(rx * dx + rz * dz, seg.s0, seg.s1);
    return hypot(rx - s * dx, rz - s * dz) - seg.r;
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
          x: SPAWN_R * cos(a),
          z: SPAWN_R * sin(a),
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
        this.trees.push({ a, bx: RING_R * cos(a), bz: RING_R * sin(a), state: "stand", t: 0, dx: 0, dz: 0, warn: 0, roll: false });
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
        const k = Math.min(1, hypot(inp.x, inp.z));
        const wx = can ? inp.x * SPEED : 0;
        const wz = can ? inp.z * SPEED : 0;
        const acc = (a.grounded ? ACCEL : AIR_ACCEL) * STEP;
        const ex = wx - a.vx;
        const ez = wz - a.vz;
        const e = hypot(ex, ez);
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
        const kd = exp(-KNOCK_DECAY * STEP);
        a.kx *= kd;
        a.kz *= kd;
        a.x += (a.vx + a.kx) * STEP;
        a.z += (a.vz + a.kz) * STEP;
        const d = hypot(a.x, a.z);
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
          const d = hypot(dx, dz);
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
            // Both pushed apart alike: charging into another apple throws
            // you back as far as it.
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
          const d = hypot(ox, oz);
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
          const d = hypot(rx, rz);
          const off = acos(clamp(-(rx * t.bx + rz * t.bz) / (d * RING_R), -1, 1));
          return d < CANOPY.s1 + CANOPY.r * 0.5 && off <= AIM_AT;
        });
        if (!can.length) continue;
        const i = can[Math.floor(this.rng() * can.length)];
        const t = this.trees[i];
        const ang = atan2(a.z - t.bz, a.x - t.bx) + (this.rng() - 0.5) * 0.3;
        return { i, dx: cos(ang), dz: sin(ang), target };
      }
      const i = stand[Math.floor(this.rng() * stand.length)];
      const t = this.trees[i];
      const ang = atan2(-t.bz, -t.bx) + (2 * this.rng() - 1) * aim;
      return { i, dx: cos(ang), dz: sin(ang), target: -1 };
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
          if (hypot(x, z) > max) continue;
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
        if (hypot(log.x, log.z) > CLEAR_R + log.half + 1) {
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
      const d = hypot(x, z);
      const k = d < 0.15 * K ? 0 : Math.min(1, d / (0.8 * K)) / d;
      return { x: x * k, z: z * k, jump };
    }

    // Which way to an apple near and charging at it, if one is.
    _charger(a) {
      for (const b of this.round.apples) {
        if (b === a || !b.alive) continue;
        const ox = a.x - b.x;
        const oz = a.z - b.z;
        const d = hypot(ox, oz);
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
        const d = hypot(ux, uz);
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
          const g = hypot(gx, gz);
          if (g < 1e-6) continue;
          gx /= g;
          gz /= g;
          if ((ux * gx + uz * gz) / d > 0.6) return { x: ux / d, z: uz / d };
          const sx = b.x - gx * 1.6 * K;
          const sz = b.z - gz * 1.6 * K;
          const to = hypot(sx - a.x, sz - a.z);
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
        this.home = { x: rad * cos(ang), z: rad * sin(ang) };
        this.homeT = r.t + lv.roam * (1 + 1.5 * this.rng());
      }
      const danger = (x, z) => {
        let c = 0;
        // Farther from a shadow's edge with another apple by, that could shove it in.
        const near = lv.wary && r.apples.some((b, j) => j !== this.i && b.alive && hypot(b.x - x, b.z - z) < 2.5 * K);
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
          c += Math.max(0, (2.5 * K - hypot(b.x - x, b.z - z)) / K);
        }
        return lv.crowd * c;
      };
      const here = danger(a.x, a.z);
      let best = null;
      let bestC = Infinity;
      const tryAt = (x, z) => {
        const d = hypot(x, z);
        if (d > max) {
          x *= max / d;
          z *= max / d;
        }
        const travel = hypot(x - a.x, z - a.z) / K;
        let c = danger(x, z) + crowd(x, z) + (here > 0 ? 1.5 : 0.25) * travel;
        if (!here) c += (0.15 * hypot(x - this.home.x, z - this.home.z)) / K;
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
          tryAt(a.x + rad * cos(ang), a.z + rad * sin(ang));
        }
      }
      [this.tx, this.tz] = best;
    }
  }

  // The round modes/digest.js plays for this game's rules fingerprint (the
  // page's and the server's must match to play online): ten apples played
  // by its made-up pads, moved on a step by press(), each step's outcome
  // mixed in.
  function fingerprint({ mix, press, pads }) {
    const round = new Round(12345, N, 2);
    for (let k = 0; k < 60 * 30 && round.phase !== "over"; k++) {
      press();
      round.step(pads.map((p) => ({ x: p.x, z: p.z, jump: p.b })));
      for (const a of round.apples) mix(a.x), mix(a.z), mix(a.y), mix(a.alive);
      for (const t of round.trees) mix(t.state);
      mix(round.logs.length);
    }
    mix(round.winner);
  }

  // Online, the server's lists (drawvidverse's games/appleroyale/sims/timber.ts),
  // by index: a tree's states, and what m3 brings of yours.
  const TREE_STATES = ["stand", "shake", "fall", "down", "sink", "gone", "grow"];
  const ME = ["x", "z", "y", "vx", "vz", "vy", "kx", "kz", "fx", "fz", "stun", "want", "held", "grounded"];

  const Rules = { STEP, N, BODY_R, CLEAR_R, RING_R, SPOTS, TRUNK, CANOPY, LOG, FALL_T, LIE_T, SINK_T, GROW_T, COUNTDOWN, UNDER, Round, Bot, LEVELS, shade, mulberry32, fingerprint, K, TREE_SCALE, TREE_STATES, ME };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else window.Timber = { Rules };
})();
