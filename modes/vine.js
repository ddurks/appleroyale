// Vine Line: an orchard clearing seen from high above, and every apple on the
// move, never stopping (you steer it), a vine growing out behind it. Touch a
// vine, your own too, or the logs round the clearing's edge, and you're out.
// Each vine has short gaps now and then to slip through, and a tap hops you
// over one (then a wait before the next). Faster as the round goes on; the
// last apple left wins.
//
// The rules (apples, vines, bots) come first and use neither the engine nor
// the page, so they run in node too (module.exports); the drawing after.

// Needs common.js, grass.js, sliceBurst.js and arena3d.js (in the page).

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // The ground is x (right) and z (away from the camera); y is up. Fixed steps
  // of STEP seconds. A heading h is the way (cos h, sin h) in x and z.

  const STEP = 1 / 60;
  const N = 10; // apples: you and nine bots
  const BODY_R = 0.85; // an apple's body (common.js APPLE_R)
  // The clearing: an oval, longer along z (up a portrait phone), ringed by
  // a border of logs. An apple's middle may come within EDGE of it.
  const AX = 21;
  const AZ = 34;
  const EDGE = 0.75;
  // A vine: VINE_R round; an apple whose middle comes within HIT of one's
  // middle line is out (its body overlapping it a little: it's touched it).
  const VINE_R = 0.3;
  const HIT = 0.55 + VINE_R;
  const SEG = 0.45; // a vine is laid in pieces this long
  const OWN = 1.8; // your own vine, this far back from you along it, can't catch you yet
  // How long a vine is (from its tip back to where it's withered away): LEN
  // at the start, longer by LEN_GROW every second. An apple out, its vine
  // withers away behind it WITHER times as fast as it was growing.
  const LEN = 12;
  const LEN_GROW = 2.2;
  const WITHER = 2;
  const MEET = 1.3; // two apples' middles this near have met: one running into the other is out
  // How fast an apple goes (from the start to RAMP seconds in, then slowly
  // on up), and how tight it turns (the same at any speed).
  const SPEED = [4.5, 8];
  const RAMP = 50;
  const OVERTIME = 0.06; // more speed a second past RAMP
  const TURN_R = 1.9;
  const AIR_TURN = 0.6; // turning in the air, of on the ground
  // Gaps: one now and then (after GAP_EVERY of vine), GAP_LEN long, enough to
  // slip an apple through.
  const GAP_EVERY = [10, 22];
  const GAP_LEN = 2.3;
  // A hop: HOP_T in the air (no vine laid, none can catch you), HOP_H high
  // at the top; the next one HOP_WAIT after.
  const HOP_T = 0.5;
  const HOP_H = 1.6;
  const HOP_WAIT = 4;
  // The lobby: walking freely, nothing lethal; then, its last GATHER seconds,
  // everyone carried to their start.
  const WALK = 6;
  const WALK_ACCEL = 40;
  const GATHER = 2;
  const START = 0.62; // the start spots: round the oval, this far out
  const COUNTDOWN = 3;

  // The vines are found by a grid: each piece listed in every cell within
  // REACH of it, so a point's own cell holds all those that can touch it.
  const CELL = 2;
  const REACH = HIT + 1.2; // (the bots look this much farther out, at most)
  const GW = Math.ceil((2 * AX) / CELL) + 2;
  const GH = Math.ceil((2 * AZ) / CELL) + 2;

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const smooth = (f) => f * f * (3 - 2 * f);

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // How far p is from the piece a → b, squared.
  function dist2(px, pz, ax, az, bx, bz) {
    const dx = bx - ax;
    const dz = bz - az;
    const l = dx * dx + dz * dz;
    const s = l > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l, 0, 1) : 0;
    const ex = px - ax - s * dx;
    const ez = pz - az - s * dz;
    return ex * ex + ez * ez;
  }

  // Whether (x, z) is past the edge, for a middle that must keep `m` inside it.
  function outside(x, z, m = 0) {
    const ex = AX - EDGE - m;
    const ez = AZ - EDGE - m;
    return (x / ex) ** 2 + (z / ez) ** 2 > 1;
  }

  class Round {
    // seed: the round's randomness; the apples, `n` of them, start round the
    // oval, the first nearest the camera, each heading round it the same way
    // (anticlockwise, seen from above), give or take. `count`: seconds before
    // play, the apples walking freely (the lobby).
    constructor(seed, n = N, count = COUNTDOWN) {
      this.rng = mulberry32(seed);
      this.count = count;
      this.t = 0; // since the countdown began
      this.clock = 0; // since play began
      this.phase = "count"; // count → play → over
      this.winner = -1;
      this.events = []; // what happened since the drawing last looked (it empties it)
      this.segs = []; // every piece of vine: { ax, az, bx, bz, i (whose), arc (its far end, along the vine), born, first (a vine's first piece, after a gap) }
      this.grid = Array.from({ length: GW * GH }, () => []);
      this.apples = [];
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
        const sx = START * AX * Math.cos(a);
        const sz = START * AZ * Math.sin(a);
        const h = Math.atan2(AZ * Math.cos(a), -AX * Math.sin(a)) + (this.rng() - 0.5) * 0.8;
        this.apples.push({
          x: sx,
          z: sz,
          y: 0,
          vx: 0, // walking, in the lobby
          vz: 0,
          h, // heading
          sx, // its start
          sz,
          sh: h,
          from: null, // where the gather to its start began
          alive: true,
          place: 0,
          cause: "",
          by: -1, // whose vine it touched
          hop: 0, // time left in the air
          wait: 0, // till it can hop again
          held: false,
          dist: 0, // how far it's gone (laying or not)
          run: lerp(GAP_EVERY[0], GAP_EVERY[1], this.rng()), // till its next gap
          gap: 0, // of a gap left to go
          laying: false,
          lx: 0, // where its vine's last piece ended (the vine grows on from there)
          lz: 0,
          segs: [], // its pieces, in order
        });
      }
      this.alive = n;
    }

    // How fast the apples go now.
    get speed() {
      return lerp(SPEED[0], SPEED[1], clamp(this.clock / RAMP, 0, 1)) + OVERTIME * Math.max(0, this.clock - RAMP);
    }

    // How long each vine is now (from its tip, along it).
    get len() {
      return LEN + LEN_GROW * this.clock;
    }

    // One step; inputs[i] = { x, z, hop } (x, z: the way it wants to head,
    // at most 1 long; under a third of that, straight on; hop: the button
    // held).
    step(inputs) {
      const from = this.events.length;
      this.t += STEP;
      if (this.phase === "count" && this.t >= this.count) this._go();
      if (this.phase === "count") this._walk(inputs);
      else if (this.phase === "play") {
        this.clock += STEP;
        for (let i = 0; i < this.apples.length; i++) {
          const a = this.apples[i];
          if (a.alive) this._move(i, inputs[i]);
          else a.dist += WITHER * this.speed * STEP; // (its vine withering)
        }
        this._collide();
      }
      // The last ones all out at once: one of them, by the dice, is spared,
      // so there's always a winner.
      if (this.phase === "play" && this.alive === 0) {
        const outs = this.events.filter((e, k) => k >= from && e.type === "out");
        const last = outs[Math.floor(this.rng() * outs.length)];
        Object.assign(this.apples[last.i], { alive: true, place: 0, cause: "", by: -1 });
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

    // The lobby: walking where it likes (the edge holds it in); then, for
    // the last GATHER seconds, carried to its start, turning to set off.
    _walk(inputs) {
      const left = this.count - this.t;
      for (let i = 0; i < this.apples.length; i++) {
        const a = this.apples[i];
        if (left < GATHER) {
          if (!a.from) a.from = { x: a.x, z: a.z, h: a.h };
          const f = smooth(clamp(1 - left / GATHER, 0, 1));
          const px = a.x;
          const pz = a.z;
          a.x = lerp(a.from.x, a.sx, f);
          a.z = lerp(a.from.z, a.sz, f);
          a.h = a.from.h + wrap(a.sh - a.from.h) * f;
          a.vx = (a.x - px) / STEP;
          a.vz = (a.z - pz) / STEP;
          continue;
        }
        const inp = inputs[i] || { x: 0, z: 0 };
        const k = Math.min(1, Math.hypot(inp.x, inp.z));
        const ex = inp.x * WALK - a.vx;
        const ez = inp.z * WALK - a.vz;
        const e = Math.hypot(ex, ez);
        const acc = WALK_ACCEL * STEP;
        if (e > acc) {
          a.vx += (ex / e) * acc;
          a.vz += (ez / e) * acc;
        } else {
          a.vx = inp.x * WALK;
          a.vz = inp.z * WALK;
        }
        if (k > 0.2) a.h = Math.atan2(inp.z, inp.x);
        a.x += a.vx * STEP;
        a.z += a.vz * STEP;
        if (outside(a.x, a.z, 0.2)) {
          // Back in along the oval's normal.
          const nx = a.x / (AX - EDGE) ** 2;
          const nz = a.z / (AZ - EDGE) ** 2;
          const nl = Math.hypot(nx, nz);
          for (let it = 0; it < 8 && outside(a.x, a.z, 0.2); it++) {
            a.x -= (nx / nl) * 0.05;
            a.z -= (nz / nl) * 0.05;
          }
          const out = (a.vx * nx + a.vz * nz) / nl;
          if (out > 0) {
            a.vx -= (out * nx) / nl;
            a.vz -= (out * nz) / nl;
          }
        }
      }
    }

    // Off they go, from their starts, their vines growing.
    _go() {
      this.phase = "play";
      for (const a of this.apples) {
        a.x = a.sx;
        a.z = a.sz;
        a.h = a.sh;
        a.vx = a.vz = 0;
        a.laying = true;
        a.lx = a.x;
        a.lz = a.z;
      }
      this.events.push({ type: "go" });
    }

    // An apple on the move: turning towards where it's steered, as fast as
    // it can; hopping; on; laying its vine, but in a gap or the air.
    _move(i, inp) {
      const a = this.apples[i];
      inp = inp || { x: 0, z: 0, hop: false };
      const v = this.speed;
      if (Math.hypot(inp.x, inp.z) > 0.3) {
        const turn = (v / TURN_R) * STEP * (a.hop > 0 ? AIR_TURN : 1);
        a.h = wrap(a.h + clamp(wrap(Math.atan2(inp.z, inp.x) - a.h), -turn, turn));
      }
      if (inp.hop && !a.held && a.hop <= 0 && a.wait <= 0) {
        a.hop = HOP_T;
        a.wait = HOP_WAIT;
        this.events.push({ type: "hop", i });
      }
      a.held = !!inp.hop;
      if (a.wait > 0) a.wait -= STEP;
      const d = v * STEP;
      a.vx = Math.cos(a.h) * v;
      a.vz = Math.sin(a.h) * v;
      a.x += a.vx * STEP;
      a.z += a.vz * STEP;
      a.dist += d;
      if (a.hop > 0) {
        a.hop -= STEP;
        const u = 1 - Math.max(0, a.hop) / HOP_T;
        a.y = 4 * HOP_H * u * (1 - u);
        if (a.hop <= 0) {
          a.y = 0;
          this.events.push({ type: "land", i });
        }
      }
      if (a.gap > 0) a.gap -= d;
      else if ((a.run -= d) <= 0) {
        a.gap = GAP_LEN;
        a.run = lerp(GAP_EVERY[0], GAP_EVERY[1], this.rng());
      }
      const lay = a.hop <= 0 && a.gap <= 0;
      if (lay && !a.laying) {
        a.laying = true;
        a.lx = a.x;
        a.lz = a.z;
        a.fresh = true; // its next piece starts a new length of vine
      } else if (a.laying) {
        const len = Math.hypot(a.x - a.lx, a.z - a.lz);
        if (!lay) {
          if (len > 0.05) this._lay(i);
          a.laying = false;
        } else if (len >= SEG) this._lay(i);
      }
    }

    // A piece of vine, from where the last one ended to the apple.
    _lay(i) {
      const a = this.apples[i];
      const s = { ax: a.lx, az: a.lz, bx: a.x, bz: a.z, i, arc: a.dist, born: this.t, first: !!a.fresh || !a.segs.length };
      a.fresh = false;
      const k = this.segs.length;
      this.segs.push(s);
      a.segs.push(k);
      a.lx = a.x;
      a.lz = a.z;
      const gx0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - REACH + AX) / CELL) + 1);
      const gx1 = Math.min(GW - 1, Math.floor((Math.max(s.ax, s.bx) + REACH + AX) / CELL) + 1);
      const gz0 = Math.max(0, Math.floor((Math.min(s.az, s.bz) - REACH + AZ) / CELL) + 1);
      const gz1 = Math.min(GH - 1, Math.floor((Math.max(s.az, s.bz) + REACH + AZ) / CELL) + 1);
      for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) this.grid[gz * GW + gx].push(k);
    }

    // The pieces of vine that may be within REACH of (x, z).
    near(x, z) {
      const gx = clamp(Math.floor((x + AX) / CELL) + 1, 0, GW - 1);
      const gz = clamp(Math.floor((z + AZ) / CELL) + 1, 0, GH - 1);
      return this.grid[gz * GW + gx];
    }

    // Whose vine (x, z) is within `r` of, for apple i (its own only well
    // back along it), counting only pieces laid `seen` seconds ago or more
    // and, if `tips`, the length each apple's growing now (not yet laid);
    // -1 for none.
    vineAt(x, z, i, r = HIT, seen = 0, tips = true) {
      const r2 = r * r;
      const me = this.apples[i];
      const born = this.t - seen;
      for (const k of this.near(x, z)) {
        const s = this.segs[k];
        if (s.born > born) continue;
        const o = this.apples[s.i];
        if (s.arc < o.dist - this.len) continue; // withered away
        if (s.i === i && me.dist - s.arc < OWN) continue;
        if (dist2(x, z, s.ax, s.az, s.bx, s.bz) < r2) return s.i;
      }
      if (tips) {
        for (let j = 0; j < this.apples.length; j++) {
          const b = this.apples[j];
          if (j === i || !b.laying || (!b.alive && this.phase !== "count")) continue;
          if (dist2(x, z, b.lx, b.lz, b.x, b.z) < r2) return j;
        }
      }
      return -1;
    }

    // Who's out this step: into the edge, or a vine (not in the air), or
    // running into another apple (both, head on); all at once.
    _collide() {
      const as = this.apples;
      const outs = [];
      for (let i = 0; i < as.length; i++) {
        const a = as[i];
        if (!a.alive) continue;
        if (outside(a.x, a.z)) {
          outs.push([i, "edge", -1]);
          continue;
        }
        if (a.hop > 0) continue;
        const by = this.vineAt(a.x, a.z, i);
        if (by >= 0) {
          outs.push([i, "vine", by]);
          continue;
        }
        for (let j = 0; j < as.length; j++) {
          const b = as[j];
          if (j === i || !b.alive || b.hop > 0) continue;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          if (dx * dx + dz * dz < MEET * MEET && dx * Math.cos(a.h) + dz * Math.sin(a.h) > 0) {
            outs.push([i, "apple", j]);
            break;
          }
        }
      }
      const before = this.alive;
      for (const [i, cause, by] of outs) {
        const a = as[i];
        a.alive = false;
        a.place = before; // those going out together share a place
        a.cause = cause;
        a.by = by;
        if (a.laying && Math.hypot(a.x - a.lx, a.z - a.lz) > 0.05) this._lay(i); // its vine up to where it stopped
        a.laying = false;
        this.alive--;
        this.events.push({ type: "out", i, cause, by });
      }
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot thinks every `think` seconds: for each of a fan of ways to steer,
  // it runs on ahead (up to `ahead` seconds, turning as fast as it can) to
  // see how long that stays clear of the edge (`margin` to spare) and every
  // vine laid `react` seconds ago or more (and, `tips`, the ones growing
  // now; `others`, the other apples where they're headed); of the ways
  // clear all the way, it likes those ending in the most open ground (up to
  // `room` squares of it), and less (`wall`) those near the edge and
  // (`crowd`) other apples. A hop, if one's ready and it's boxed in, `hop` of
  // the time. `wobble`: its steering, off by up to this much.

  const LEVELS = [
    { think: 0.15, ahead: 1.2, react: 0.2, margin: 0.0, tips: true, others: true, room: 0, wall: 0.2, crowd: 0.15, hop: 0.3, wobble: 0.3, fan: 9 }, // easy
    { think: 0.2, ahead: 1.1, react: 0.3, margin: 0.15, tips: true, others: true, room: 20, wall: 0, crowd: 0.1, hop: 0.75, wobble: 0.3, fan: 9 }, // normal: about as good as someone playing casually
    { think: 0.07, ahead: 1.6, react: 0.12, margin: 0.3, tips: true, others: true, room: 150, wall: 0.5, crowd: 0.3, hop: 1, wobble: 0.05, fan: 13 }, // hard
  ];
  const DT = 0.08; // a bot's step, running on ahead
  const ROOM_STEP = 2;
  const CROWD = 8;

  class Bot {
    constructor(round, i, level, seed) {
      this.round = round;
      this.i = i;
      this.lv = LEVELS[level];
      this.rng = mulberry32(seed);
      this.nextThink = 0;
      this.aim = round.apples[i].h;
      this.hop = false;
    }

    input() {
      const r = this.round;
      const a = r.apples[this.i];
      if (!a.alive || r.phase !== "play") return { x: 0, z: 0, hop: false };
      if (r.t >= this.nextThink) {
        this.nextThink = r.t + this.lv.think * (0.7 + 0.6 * this.rng());
        this._think(a);
      }
      const hop = this.hop;
      this.hop = false;
      return { x: Math.cos(this.aim), z: Math.sin(this.aim), hop };
    }

    // Whether (x, z) is somewhere it'd be out, t seconds from now.
    _blocked(x, z, t) {
      const r = this.round;
      const lv = this.lv;
      if (outside(x, z, lv.margin)) return true;
      if (r.vineAt(x, z, this.i, HIT + lv.margin, lv.react, lv.tips) >= 0) return true;
      if (lv.others && t < 0.7) {
        for (let j = 0; j < r.apples.length; j++) {
          const b = r.apples[j];
          if (j === this.i || !b.alive) continue;
          const bx = b.x + b.vx * t;
          const bz = b.z + b.vz * t;
          if ((bx - x) ** 2 + (bz - z) ** 2 < (MEET + 0.3) ** 2) return true;
        }
      }
      return false;
    }

    // How long steering for heading `aim` from (x, z, h) stays clear (up to
    // `ahead`), and where it ends.
    _run(x, z, h, aim, ahead, v, t0 = 0) {
      const turn = (v / TURN_R) * DT;
      let t = 0;
      while (t < ahead) {
        h += clamp(wrap(aim - h), -turn, turn);
        x += Math.cos(h) * v * DT;
        z += Math.sin(h) * v * DT;
        t += DT;
        if (this._blocked(x, z, t0 + t)) return { t, x, z, h };
      }
      return { t: ahead, x, z, h };
    }

    // How much open ground there is to get to from (x, z): squares of it,
    // ROOM_STEP across, spreading out from there round vines and the edge,
    // up to `room` of them (as a share of that).
    _room(x, z) {
      const lv = this.lv;
      const seen = new Set([0]);
      const queue = [[0, 0]];
      for (let q = 0; q < queue.length && queue.length < lv.room; q++) {
        const [gx, gz] = queue[q];
        for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = gx + sx;
          const nz = gz + sz;
          const key = nx * 1000 + nz;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!this._blocked(x + nx * ROOM_STEP, z + nz * ROOM_STEP, 1)) queue.push([nx, nz]);
        }
      }
      return Math.min(1, queue.length / lv.room);
    }

    _think(a) {
      const r = this.round;
      const lv = this.lv;
      const v = r.speed;
      let best = null;
      for (let k = 0; k < lv.fan; k++) {
        const off = lv.fan > 1 ? -Math.PI + ((k + 0.5) * 2 * Math.PI) / lv.fan : 0;
        const aim = a.h + off;
        const run = this._run(a.x, a.z, a.h, aim, lv.ahead, v);
        let score = run.t / lv.ahead - 0.03 * Math.abs(off) + 0.02 * this.rng();
        if (run.t >= lv.ahead && lv.room) score += this._room(run.x, run.z);
        // Away from the edge, where vines pen you in against it.
        const q = Math.hypot(run.x / (AX - EDGE), run.z / (AZ - EDGE));
        score -= (lv.wall * Math.max(0, q - 0.75)) / 0.25;
        // And away from the others, heading where they are.
        for (const b of r.apples) {
          if (b === a || !b.alive) continue;
          const d = Math.hypot(b.x + b.vx * lv.ahead - run.x, b.z + b.vz * lv.ahead - run.z);
          score -= (lv.crowd * Math.max(0, CROWD - d)) / CROWD;
        }
        if (!best || score > best.score) best = { score, aim, t: run.t };
      }
      this.aim = best.aim + (this.rng() - 0.5) * 2 * lv.wobble * (best.t < lv.ahead ? 0.3 : 1);
      // Boxed in: over it, if a hop clears it (landing somewhere clear).
      if (best.t < 0.45 && a.wait <= 0 && a.hop <= 0 && this.rng() < lv.hop) {
        const l = this._run(a.x, a.z, a.h, best.aim, HOP_T + 0.12, v);
        const x = a.x + Math.cos(a.h) * v * (HOP_T + 0.1);
        const z = a.z + Math.sin(a.h) * v * (HOP_T + 0.1);
        if (!outside(x, z, 0.2) && !this._blocked(x, z, HOP_T)) {
          const on = this._run(x, z, a.h, best.aim, 0.4, v, HOP_T);
          if (on.t >= 0.4 || l.t > best.t) this.hop = true;
        }
      }
    }
  }

  const RULES = { STEP, N, BODY_R, AX, AZ, EDGE, HIT, VINE_R, SEG, HOP_T, HOP_H, HOP_WAIT, COUNTDOWN, GATHER, Round, Bot, LEVELS, outside, mulberry32 };
  if (typeof module !== "undefined" && module.exports) module.exports = RULES;
  if (typeof BABYLON === "undefined") return;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "Vine Line";
  const HOW_TO = "Steer: you can't stop, and a vine grows behind you\nTouch a vine or the edge and you're out\nSlip through the gaps, or tap to hop one";
  const LEVEL_KEY = "appleRoyale.difficulty";
  const LOBBY_TIME = 8; // seconds walking about the clearing before the round (as royale.js)
  const GO_TIME = 0.6; // "GO!" stays up this long (royale.js GO_BANNER_TIME)
  const DESCEND = 1.1; // seconds coming down from the sky as you come in
  const OVER_WAIT = 1; // before a tap starts again

  // The camera: high over the clearing and tipped steeply down, back as far
  // as it must be to see all of it (below the HUD); on a screen wider than
  // tall, turned to look along x, so the oval's long way is across it.
  const FOV = 0.5;
  const PITCH = 1.22;
  const VIEW_TOP = 0.74;
  const VIEW_BOTTOM = -0.96;
  const SEEN = 0.9; // kept in view past the edge (its logs)

  const TREE_SCALE = [0.85, 1.05]; // Apple Toss's tree, 23 to 28 tall: 14 to 17 apples
  const TREES = 20;
  const LOG_R = 0.42; // the logs round the edge

  // A vine: a half-round of PROFILE points across, along each piece. Each
  // apple's is one mesh holding up to VINE_CAP pieces, written into as they
  // come (never made again), drawn from its withered end to its tip.
  const VINE_CAP = 2200;
  const DRAW_R = 0.4; // its half-width, drawn (a little more than the rules' VINE_R, to read on a phone)
  const PROFILE = 5;
  const GROW_T = 0.8; // a new piece swelling to its full thickness
  const THIN = 0.35; // the thickness it starts at (and a gap's ends)
  const TAPER = 3; // the withering end thins over this much of it
  const LEAF_EVERY = 1.1; // a sprig of leaf along the vine, about this far apart
  const LEAF_CAP = 1100;
  const LEAF_SIZE = 0.34; // the leaf model (3.7 long) to about three quarters of an apple
  const LEAF_GROW = 0.5;

  // Each apple colour's vine (APPLE_COLOURS' order: the model's own red
  // first): bright, so it reads on the grass (green paler, or it's lost in
  // it); a second apple of a colour a shade paler.
  const VINE_TINT = [
    [0.95, 0.25, 0.18],
    [0.8, 0.12, 0.32],
    [1.0, 0.52, 0.12],
    [1.0, 0.86, 0.25],
    [0.8, 1.0, 0.5],
  ];

  const HOP_SEGS = 28; // the ring round your feet: how near your next hop is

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

  // ─── A vine, drawn ───────────────────────────────────────────────────

  class VineView {
    constructor(scene, i, bark, leafContainer) {
      const P = PROFILE;
      this.pos = new Float32Array(VINE_CAP * 2 * P * 3);
      this.nor = new Float32Array(VINE_CAP * 2 * P * 3);
      this.uv = new Float32Array(VINE_CAP * 2 * P * 2);
      const idx = new Uint32Array(VINE_CAP * (P - 1) * 6);
      let k = 0;
      for (let s = 0; s < VINE_CAP; s++) {
        const a = s * 2 * P;
        const b = a + P;
        for (let p = 0; p < P - 1; p++) {
          idx[k++] = a + p;
          idx[k++] = b + p;
          idx[k++] = b + p + 1;
          idx[k++] = a + p;
          idx[k++] = b + p + 1;
          idx[k++] = a + p + 1;
        }
      }
      const mesh = new BABYLON.Mesh(`vine${i}`, scene);
      const vd = new BABYLON.VertexData();
      Object.assign(vd, { positions: this.pos, normals: this.nor, uvs: this.uv, indices: idx });
      vd.applyToMesh(mesh, true);
      mesh.alwaysSelectAsActiveMesh = true; // (its bounds are of nothing, as made)
      mesh.isPickable = false;
      this.mat = new BABYLON.StandardMaterial(`vineMat${i}`, scene);
      this.mat.diffuseTexture = bark;
      this.mat.specularColor = BABYLON.Color3.Black();
      this.mat.backFaceCulling = false;
      mesh.material = this.mat;
      this.mesh = mesh;
      // Its leaves: the leaf model, flat on the grass, a thin instance each.
      const inst = leafContainer.instantiateModelsToScene((n) => `vineLeaf${i}_${n}`, false);
      const root = inst.rootNodes[0];
      root.computeWorldMatrix(true);
      const leaf = root.getChildMeshes(false).find((m) => m.getTotalVertices() > 0);
      leaf.setParent(null);
      leaf.makeGeometryUnique(); // (shared, the instances' places would be the last vine's for all)
      leaf.bakeCurrentTransformIntoVertices();
      root.dispose();
      leaf.isPickable = false;
      leaf.alwaysSelectAsActiveMesh = true;
      this.leafMats = new Float32Array(16 * LEAF_CAP);
      leaf.thinInstanceSetBuffer("matrix", this.leafMats, 16, false);
      leaf.thinInstanceCount = 0;
      this.leaf = leaf;
      this.m = new BABYLON.Matrix();
      this.q = new BABYLON.Quaternion();
      this.reset();
    }

    // In apple colour `colour` (the `shade`-th apple of it).
    paint(colour, shade) {
      const t = VINE_TINT[colour] || VINE_TINT[0];
      const c = t.map((v) => lerp(v, 1, 0.22 * shade));
      this.mat.diffuseColor = new BABYLON.Color3(c[0] * 1.3, c[1] * 1.3, c[2] * 1.3);
      this.mat.emissiveColor = new BABYLON.Color3(c[0] * 0.45, c[1] * 0.45, c[2] * 0.45);
    }

    reset() {
      this.n = 0; // pieces written for good
      this.from = 0; // the first not withered away
      this.leaves = []; // { arc, born, x, z, yaw }
      this.leafFrom = 0;
      this.leafArc = LEAF_EVERY * Math.random();
      this.side = 1;
      this.mesh.subMeshes[0].indexCount = 0;
      this.mesh.setEnabled(false);
      this.leaf.thinInstanceCount = 0;
    }

    // One end of piece `slot` (end 0 or 1): at (x, z), along (dx, dz), w
    // round, v along the bark's picture.
    _ring(slot, end, x, z, dx, dz, w, v) {
      const P = PROFILE;
      const base = (slot * 2 + end) * P;
      for (let p = 0; p < P; p++) {
        const th = (Math.PI * p) / (P - 1);
        const c = Math.cos(th);
        const s = Math.sin(th);
        const o = 3 * (base + p);
        this.pos[o] = x + dz * c * w;
        this.pos[o + 1] = 0.04 + s * w * 0.9;
        this.pos[o + 2] = z - dx * c * w;
        this.nor[o] = dz * c;
        this.nor[o + 1] = s;
        this.nor[o + 2] = -dx * c;
        this.uv[2 * (base + p)] = p / (P - 1);
        this.uv[2 * (base + p) + 1] = v;
      }
    }

    // Brought up to the rules: apple i's vine, its tip at (tx, tz) (where
    // the apple's drawn).
    update(r, i, tx, tz) {
      const a = r.apples[i];
      const segs = a.segs;
      const total = Math.min(segs.length, VINE_CAP - 1);
      const cut = a.dist - r.len; // withered behind this, along it
      const S = (k) => r.segs[segs[k]];
      while (this.from < total && S(this.from).arc < cut) this.from++;
      const tip = a.laying && total < VINE_CAP - 1;
      // How thick it is at a point `arc` along it, laid at `born`; and
      // where pieces join, which way it's going (between the two).
      const width = (arc, born, end) => {
        const g = end ? THIN : THIN + (1 - THIN) * smooth(clamp((r.t - born) / GROW_T, 0, 1));
        return DRAW_R * g * clamp((arc - cut) / TAPER, 0.05, 1);
      };
      const dir = (s) => {
        const l = Math.hypot(s.bx - s.ax, s.bz - s.az) || 1;
        return [(s.bx - s.ax) / l, (s.bz - s.az) / l];
      };
      const write = (k) => {
        const s = k < total ? S(k) : { ax: a.lx, az: a.lz, bx: tx, bz: tz, arc: a.dist, born: r.t, first: a.fresh || !total, tip: true };
        const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
        const prev = !s.first && k > 0 ? S(k - 1) : null;
        const next = k + 1 < total ? S(k + 1) : k + 1 === total && tip ? null : undefined;
        const last = s.tip || (k + 1 < total ? S(k + 1).first : !tip);
        const [dx, dz] = dir(s);
        let [ax, az] = [dx, dz];
        if (prev) {
          const [px, pz] = dir(prev);
          const l = Math.hypot(px + dx, pz + dz) || 1;
          [ax, az] = [(px + dx) / l, (pz + dz) / l];
        }
        let [bx, bz] = [dx, dz];
        if (next && !next.first) {
          const [nx, nz] = dir(next);
          const l = Math.hypot(nx + dx, nz + dz) || 1;
          [bx, bz] = [(nx + dx) / l, (nz + dz) / l];
        } else if (next === null && !a.fresh) {
          const l = Math.hypot(tx - s.bx, tz - s.bz);
          if (l > 0.02) {
            const [nx, nz] = [(tx - s.bx) / l, (tz - s.bz) / l];
            const m = Math.hypot(nx + dx, nz + dz) || 1;
            [bx, bz] = [(nx + dx) / m, (nz + dz) / m];
          }
        }
        const a0 = s.arc - len;
        const wa = prev ? width(a0, prev.born) : width(a0, s.born) * (s.first ? THIN / 0.6 : 1);
        const wb = width(s.arc, s.born, s.tip) * (last && !s.tip ? THIN / 0.6 : 1);
        this._ring(k, 0, s.ax, s.az, ax, az, Math.min(DRAW_R, wa), a0 / 1.6);
        this._ring(k, 1, s.bx, s.bz, bx, bz, Math.min(DRAW_R, wb), s.arc / 1.6);
      };
      // Rewritten: the new pieces (and the one before, now it's joined), the
      // young ones still swelling, the tip; and the withering end.
      let h0 = Math.max(this.from, this.n - 1);
      while (h0 > this.from && r.t - S(h0 - 1).born < GROW_T + STEP) h0--;
      const h1 = total + (tip ? 1 : 0);
      for (let k = h0; k < h1; k++) write(k);
      this._flush(h0, h1);
      let t1 = this.from;
      while (t1 < Math.min(h0, total) && S(t1).arc - cut < TAPER + SEG) t1++;
      for (let k = this.from; k < t1; k++) write(k);
      this._flush(this.from, t1);
      // Leaves along the new pieces.
      for (let k = this.n; k < total; k++) this._sprout(S(k));
      this.n = total;
      const sub = this.mesh.subMeshes[0];
      sub.indexStart = this.from * (PROFILE - 1) * 6;
      sub.indexCount = (h1 - this.from) * (PROFILE - 1) * 6;
      this.mesh.setEnabled(h1 > this.from);
      this._leaves(r, cut);
    }

    _flush(s0, s1) {
      if (s1 <= s0) return;
      const per = 2 * PROFILE;
      this.mesh.getVertexBuffer("position").updateDirectly(this.pos.subarray(s0 * per * 3, s1 * per * 3), s0 * per * 3);
      this.mesh.getVertexBuffer("normal").updateDirectly(this.nor.subarray(s0 * per * 3, s1 * per * 3), s0 * per * 3);
      this.mesh.getVertexBuffer("uv").updateDirectly(this.uv.subarray(s0 * per * 2, s1 * per * 2), s0 * per * 2);
    }

    // A sprig wherever one falls along piece s, either side by turns,
    // pointing on back along the vine.
    _sprout(s) {
      const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
      const a0 = s.arc - len;
      if (s.first) this.leafArc = Math.max(this.leafArc, a0 + 0.4);
      while (this.leafArc <= s.arc && this.leaves.length < LEAF_CAP) {
        const f = len > 0 ? clamp((this.leafArc - a0) / len, 0, 1) : 0;
        const yaw = Math.atan2(s.ax - s.bx, s.az - s.bz) + this.side * (0.9 + 0.4 * Math.random());
        this.leaves.push({ arc: this.leafArc, born: s.born, x: lerp(s.ax, s.bx, f), z: lerp(s.az, s.bz, f), yaw, size: LEAF_SIZE * (0.75 + 0.5 * Math.random()) });
        this.side = -this.side;
        this.leafArc += LEAF_EVERY * (0.7 + 0.6 * Math.random());
      }
    }

    _leaves(r, cut) {
      const ls = this.leaves;
      const setAt = (k) => {
        const l = ls[k];
        const g = smooth(clamp((r.t - l.born) / LEAF_GROW, 0, 1)) * clamp((l.arc - cut) / TAPER, 0, 1);
        const size = l.size * g;
        BABYLON.Quaternion.RotationYawPitchRollToRef(l.yaw, Math.PI / 2 - 0.3, 0, this.q);
        // The leaf's stem (1.5 back from its middle, as modelled) at the vine.
        const out = 1.4 * size;
        BABYLON.Matrix.ComposeToRef(new V3(size, size, size), this.q, new V3(l.x + Math.sin(l.yaw) * out, 0.12 + 0.4 * size, l.z + Math.cos(l.yaw) * out), this.m);
        this.m.copyToArray(this.leafMats, 16 * k);
      };
      while (this.leafFrom < ls.length && ls[this.leafFrom].arc < cut) {
        this.leafMats.fill(0, 16 * this.leafFrom, 16 * this.leafFrom + 16);
        this.leafFrom++;
      }
      let y0 = ls.length;
      while (y0 > this.leafFrom && r.t - ls[y0 - 1].born < LEAF_GROW + STEP) y0--;
      let w1 = this.leafFrom;
      while (w1 < y0 && ls[w1].arc - cut < TAPER) w1++;
      for (let k = y0; k < ls.length; k++) setAt(k);
      for (let k = this.leafFrom; k < w1; k++) setAt(k);
      const leaf = this.leaf;
      if (leaf.thinInstanceCount !== ls.length) leaf.thinInstanceCount = ls.length;
      if (!ls.length) return;
      const lo = Math.max(0, this.leafFrom - 1);
      if (w1 > lo) leaf.thinInstancePartialBufferUpdate("matrix", w1 - lo, lo);
      if (ls.length > y0) leaf.thinInstancePartialBufferUpdate("matrix", ls.length - y0, y0);
    }
  }

  // ─── The game ────────────────────────────────────────────────────────

  class Vine {
    static async create(engine, canvas) {
      const game = new Vine(engine, canvas);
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
      this.yaw = 0; // the camera's turn: 0, or a quarter round on a wide screen
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("vineCam", V3.Zero(), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 1;
      this.camera.maxZ = 500;

      const ground = BABYLON.MeshBuilder.CreateDisc("ground", { radius: 120, tessellation: 48 }, scene);
      ground.rotation.x = Math.PI / 2;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      this.grass = this._sowGrass();

      const [apple, tree, leaf] = await Promise.all(["apple", "tosstree", "leaf"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)));
      this.bark = new BABYLON.Texture("./assets/bark.png", scene);
      this.vineBark = this.bark.clone();
      this.vineBark.level = 2.2; // (bark.png is dark: lightened, so the vines' colours show)
      this._addTrees(tree);
      this._addEdge();
      this.vines = Array.from({ length: N }, (_, i) => new VineView(scene, i, this.vineBark, leaf));
      this._addApples(apple);
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, then fewer pixels, then
      // less grass again.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5), () => this.grass.thin(0.25)]);
      await new Promise((r) => scene.executeWhenReady(r));
      window.vine = this; // handy for debugging in the console
    }

    // The grass: kept short in the clearing, so the vines show over it;
    // longer out under the trees.
    _sowGrass() {
      const inOval = (x, z, m) => (x / (AX + m)) ** 2 + (z / (AZ + m)) ** 2 < 1;
      const grass = Grass.field(this.scene, { r1: AZ + 1, per: 3, tall: [0.12, 0.24], wide: [0.12, 0.18], skip: (x, z) => !inOval(x, z, 0) });
      const ring = (r1, per, tall, wide, levels) => {
        const n = Math.round(per * (Math.PI * r1 * r1 - Math.PI * AX * AZ));
        const m = new Float32Array(16 * n);
        let k = 0;
        for (let tries = 0; k < n && tries < 4 * n; tries++) {
          const r = r1 * Math.sqrt(Math.random());
          const a = Math.random() * 2 * Math.PI;
          const x = r * Math.cos(a);
          const z = r * Math.sin(a);
          if (inOval(x, z, 0.3)) continue;
          Grass.blade(m, k++, x, 0, z, wide[0] + (wide[1] - wide[0]) * Math.random(), tall[0] + (tall[1] - tall[0]) * Math.random());
        }
        grass.addLayer(m.slice(0, 16 * k), levels);
      };
      ring(AZ + 14, 1.6, [0.45, 0.9], [0.16, 0.24], 2);
      return grass;
    }

    // Apple Toss's tree round the clearing, far enough out that its crown
    // doesn't hide the edge; one tree drawn many times (instances).
    _addTrees(container) {
      const meshes = sources(container);
      for (let i = 0; i < TREES; i++) {
        const a = (2 * Math.PI * (i + 0.3 * Math.sin(i * 7))) / TREES;
        const out = 12 + 4 * ((i * 0.618) % 1);
        const node = new BABYLON.TransformNode(`vineTree${i}`, this.scene);
        node.position.set((AX + out) * Math.cos(a), 0, (AZ + out) * Math.sin(a));
        const size = lerp(TREE_SCALE[0], TREE_SCALE[1], (i * 0.37) % 1);
        node.scaling.set(size, size, -size); // (the model's root mirrors z: glTF's handedness)
        node.rotation.y = i * 2.3;
        for (const m of meshes) {
          const inst = m.createInstance(`vineTree${i}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
      }
    }

    // The clearing's edge: a ring of logs, end to end round the oval.
    _addEdge() {
      const n = 22;
      const path = (a) => new V3((AX + LOG_R * 0.6) * Math.cos(a), LOG_R * 0.75, (AZ + LOG_R * 0.6) * Math.sin(a));
      const mat = new BABYLON.StandardMaterial("vineLogs", this.scene);
      const tex = this.bark.clone();
      tex.uScale = 1;
      tex.vScale = 3;
      mat.diffuseTexture = tex;
      mat.specularColor = BABYLON.Color3.Black();
      for (let k = 0; k < n; k++) {
        const a0 = (2 * Math.PI * k) / n + 0.012;
        const a1 = (2 * Math.PI * (k + 1)) / n - 0.012;
        const pts = Array.from({ length: 7 }, (_, j) => path(lerp(a0, a1, j / 6)));
        const log = BABYLON.MeshBuilder.CreateTube(`vineLog${k}`, { path: pts, radius: LOG_R * (0.9 + 0.2 * ((k * 0.618) % 1)), tessellation: 10, cap: BABYLON.Mesh.CAP_ALL }, this.scene);
        log.material = mat;
        log.isPickable = false;
        log.freezeWorldMatrix();
      }
    }

    // The ten apples (the model, with its clips, face and eyes), each in its
    // colour; yours with the yellow marker over it and the ring at its feet.
    _addApples(container) {
      const scene = this.scene;
      const textures = loadFaces(scene);
      const shadow = blobShadow(scene);
      shadow.isVisible = false;
      this.apples = [];
      for (let i = 0; i < N; i++) {
        const inst = container.instantiateModelsToScene((n) => `v${i}_${n}`, false);
        const node = new BABYLON.TransformNode(`vineApple${i}`, scene);
        const yaw = new BABYLON.TransformNode(`vineAppleYaw${i}`, scene);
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
        const blob = shadow.createInstance(`vineShadow${i}`);
        blob.position.y = 0.05;
        this.apples.push({ node, yaw, root, body, red: body.material, anims, playing: "", rate: 0, face: new Face(root, textures, `vineFace${i}`), blob, turn: 0, squash: 0, squashV: 0, px: 0, py: 0, pz: 0, gone: false, dying: 0 });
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
      this._addHopRing();
      this.tags = new NameTags(scene, this.camera, N); // each one's name under it, as in Royale
    }

    // A flat ring round your feet in HOP_SEGS pieces, as many shown as your
    // next hop is near; gold, and whole, once it's ready.
    _addHopRing() {
      const pos = [];
      const idx = [];
      for (let k = 0; k < HOP_SEGS; k++) {
        const a0 = Math.PI / 2 - (2 * Math.PI * k) / HOP_SEGS;
        const a1 = Math.PI / 2 - (2 * Math.PI * (k + 0.82)) / HOP_SEGS;
        const b = pos.length / 3;
        for (const [a, r] of [[a0, 1.15], [a0, 1.4], [a1, 1.4], [a1, 1.15]]) pos.push(r * Math.cos(a), 0, r * Math.sin(a));
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const ring = new BABYLON.Mesh("hopRing", this.scene);
      const vd = new BABYLON.VertexData();
      Object.assign(vd, { positions: pos, indices: idx, normals: pos.map((_, k) => (k % 3 === 1 ? 1 : 0)) });
      vd.applyToMesh(ring);
      const m = new BABYLON.StandardMaterial("hopRingMat", this.scene);
      m.disableLighting = true;
      m.backFaceCulling = false;
      ring.material = m;
      ring.isPickable = false;
      ring.renderingGroupId = 1;
      this.hopRing = ring;
    }

    // Who's which colour this round: you yours, the bots' as in Royale; the
    // vines to match.
    _paint() {
      const mine = appleColour();
      const seen = {};
      this.apples.forEach((v, i) => {
        v.colour = i === 0 ? mine : otherColour(i - 1, mine);
        v.body.material = appleSkin(v.red, v.colour);
        seen[v.colour] = (seen[v.colour] || 0) + 1;
        this.vines[i].paint(v.colour, seen[v.colour] - 1);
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
      this._fit();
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
      this.apples.forEach((v, i) => {
        const a = this.round.apples[i];
        v.px = a.x;
        v.py = a.y;
        v.pz = a.z;
        v.turn = Math.atan2(Math.cos(a.h), Math.sin(a.h));
        v.gone = false;
        v.dying = 0;
        v.squash = v.squashV = 0;
        v.node.setEnabled(true);
        v.blob.setEnabled(true);
        v.root.scaling.setAll(1);
        this.vines[i].reset();
      });
      this.cone.setEnabled(true);
      this.hopRing.setEnabled(true);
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
      this.grass.update(dt, 0.6 + 0.35 * Math.sin(0.21 * this.time) + 0.2 * Math.sin(0.53 * this.time + 1)); // a breeze, rising and falling
      // Blades trodden down round the apples' feet (not in the air, or gone).
      this.grass.press(this.round.apples.map((a) => (a.alive && a.y < 0.3 ? { x: a.x, y: 0, z: a.z, r: 1.1 } : null)));
      this._text();
      this._fit();
      this.jolt.update(dt, this.camera);
      if (this.state === "descend") this.camera.rotation.x -= INTRO_PITCH * (1 - fallEase(this.t / DESCEND));
      this._names();
    }

    // Each apple's name at its near side, under it on the screen; none once
    // it's out, or when the game's not being played.
    _names() {
      const r = this.round;
      const sx = Math.sin(this.yaw);
      const sz = Math.cos(this.yaw);
      this.tags.update(this.apples.map((v, i) => (this.active && r.apples[i].alive ? new V3(v.node.position.x - sx * BODY_R, 0, v.node.position.z - sz * BODY_R) : null)));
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
      // The stick's way on the screen, as a way on the ground.
      const c = Math.cos(this.yaw);
      const sn = Math.sin(this.yaw);
      const you = { x: s.x * c + s.y * sn, z: -s.x * sn + s.y * c, hop: s.button };
      const inputs = this.bots.map((b, i) => (!b ? you : r.phase === "count" ? this._wander(i) : b.input()));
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
        const rad = 0.85 * Math.sqrt(Math.random());
        w = this.wanders[i] = { x: rad * (AX - 2) * Math.cos(ang), z: rad * (AZ - 2) * Math.sin(ang), until: r.t + 1.5 + 3 * Math.random(), pace: 0.35 + 0.4 * Math.random() };
      }
      const dx = w.x - a.x;
      const dz = w.z - a.z;
      const d = Math.hypot(dx, dz) || 1;
      return { x: (dx / d) * w.pace, z: (dz / d) * w.pace, hop: false };
    }

    _event(e) {
      const v = e.i !== undefined && e.i >= 0 ? this.apples[e.i] : null;
      if (e.type === "hop") this._kick(v, -0.35);
      else if (e.type === "land") this._kick(v, 0.3);
      else if (e.type === "out") {
        v.dying = 0.22; // squashed, then in pieces
        if (e.i === 0) {
          this.jolt.start();
          this.cone.setEnabled(false);
          this.hopRing.setEnabled(false);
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

    // ─── Apples ────────────────────────────────────────────────────────

    _drawApples(dt, alpha) {
      const r = this.round;
      r.apples.forEach((a, i) => {
        const v = this.apples[i];
        const vine = this.vines[i];
        const x = lerp(v.px, a.x, alpha);
        const z = lerp(v.pz, a.z, alpha);
        vine.update(r, i, a.alive ? x : a.x, a.alive ? z : a.z);
        if (v.gone) return;
        if (!a.alive) {
          // Squashed against what it ran into, then burst.
          v.dying -= dt;
          v.root.scaling.set(1.5, 0.3, 1.5);
          if (v.dying <= 0) {
            v.gone = true;
            v.node.setEnabled(false);
            v.blob.setEnabled(false);
            this.sliceBurst.burst({ center: new V3(a.x, 0.6, a.z), colour: v.colour, lifetimeMs: 2000, radialMin: 0.6, radialMax: 1.6, upMin: 2.5, upMax: 4, gravity: -20 });
          }
          return;
        }
        const winner = r.phase === "over" && r.winner === i;
        const hop = winner ? Math.abs(Math.sin(this.t * 5)) * 1.2 : 0;
        const y = lerp(v.py, a.y, alpha) + hop;
        v.node.position.set(x, y, z);
        v.blob.position.set(x, 0.05, z);
        v.blob.scaling.setAll(Math.max(0.4, 1 - 0.15 * y));
        // Facing the way it's going (the model looks along +z), or the camera
        // as the winner.
        const want = winner ? this.yaw + Math.PI : Math.atan2(Math.cos(a.h), Math.sin(a.h));
        let d = want - v.turn;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        v.turn += d * Math.min(1, 16 * dt);
        v.yaw.rotation.y = v.turn;
        // Squash and stretch about its feet, springing back to round.
        v.squashV += (-170 * v.squash - 14 * v.squashV) * dt;
        v.squash += v.squashV * dt;
        if (winner && hop < 0.05) v.squash = 0.25;
        v.root.scaling.set(1 + 0.6 * v.squash, 1 - 0.8 * v.squash, 1 + 0.6 * v.squash);
        // Walking (faster the faster it goes) or standing.
        const speed = r.phase === "play" ? r.speed : r.phase === "count" ? Math.hypot(a.vx, a.vz) : 0;
        this._play(v, speed > 0.8 && a.y <= 0 && !winner ? "walk" : "idle", speed);
        // Its face: woah heading into something, o in the air, elated when
        // it's won.
        let face = null;
        if (winner) face = "elated";
        else if (a.y > 0) face = "o";
        else if (r.phase === "play" && this._trouble(i)) face = "woah";
        v.face.set(face);
        if (i === 0) {
          this.cone.position.set(x, y + 3.3 + 0.18 * Math.sin(this.time * 4), z);
          // How near the next hop is.
          const ready = a.wait <= 0;
          const f = ready ? 1 : 1 - a.wait / HOP_WAIT;
          this.hopRing.position.set(x, 0.08, z);
          this.hopRing.subMeshes[0].indexCount = 6 * Math.max(1, Math.floor(f * HOP_SEGS));
          const pulse = ready ? 0.85 + 0.15 * Math.sin(this.time * 6) : 0.55;
          this.hopRing.material.emissiveColor.set(ready ? pulse : pulse, ready ? 0.82 * pulse : pulse, ready ? 0.1 : pulse);
          this.hopRing.material.alpha = ready ? 1 : 0.7;
          this.hopRing.setEnabled(r.phase === "play");
        }
      });
    }

    // Whether apple i is about to run into something (a vine or the edge,
    // just ahead).
    _trouble(i) {
      const r = this.round;
      const a = r.apples[i];
      for (const d of [1, 2]) {
        const x = a.x + Math.cos(a.h) * d;
        const z = a.z + Math.sin(a.h) * d;
        if (outside(x, z) || r.vineAt(x, z, i) >= 0) return true;
      }
      return false;
    }

    _play(v, key, speed) {
      const ag = v.anims[key];
      if (!ag) return;
      const rate = key === "walk" ? 0.5 * speed : 1.8;
      if (v.playing === key) {
        if (Math.abs(rate - v.rate) > 0.2) ag.speedRatio = v.rate = rate;
        return;
      }
      for (const k in v.anims) v.anims[k].stop();
      ag.start(true, rate);
      v.playing = key;
      v.rate = rate;
    }

    // ─── Words ─────────────────────────────────────────────────────────

    // In Royale's words and places: in the lobby the game and what to do,
    // then 3, 2, 1, with the round's start counted down top left; then GO!,
    // how many are left; at the end who won.
    _text() {
      const r = this.round;
      if (!this.active) return;
      let banner = "";
      let how = false;
      let status = "";
      const left = r.apples.filter((a) => a.alive).length;
      if (this.state === "descend" || r.phase === "count") {
        const wait = Math.max(1, Math.ceil(LOBBY_TIME - (this.state === "descend" ? 0 : r.t)));
        status = `Round starts in ${wait}`;
        if (wait > COUNTDOWN) [banner, how] = [`${NAME}\n${HOW_TO}`, true];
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
    // High over the clearing, tipped steeply down, back as far as it must
    // be to see all of it on this screen (below the HUD); turned a quarter
    // round on a wide screen.

    _fit() {
      const w = this.engine.getRenderWidth();
      const h = this.engine.getRenderHeight();
      if (!this.fitted || this.fitted.w !== w || this.fitted.h !== h) this.fitted = { w, h, ...this._frame(w / h) };
      const { yaw, dist, tz } = this.fitted;
      this.yaw = yaw;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const sp = Math.sin(PITCH);
      const cp = Math.cos(PITCH);
      this.camera.position.set(fx * (tz - dist * cp), dist * sp, fz * (tz - dist * cp));
      this.camera.rotation.set(PITCH, yaw, 0);
    }

    // How far back the camera must be, and how far its middle's moved
    // along the way it looks, to see the whole oval (and its logs) below the
    // HUD; and which way it looks.
    _frame(aspect) {
      const yaw = aspect > 1.15 ? Math.PI / 2 : 0;
      const tan = Math.tan(FOV / 2);
      const sp = Math.sin(PITCH);
      const cp = Math.cos(PITCH);
      // The oval's rim, as the camera sees the ground: across (x) and along
      // (z) the way it looks.
      const rim = [];
      for (let k = 0; k < 48; k++) {
        const a = (2 * Math.PI * k) / 48;
        const x = (AX + SEEN) * Math.cos(a);
        const z = (AZ + SEEN) * Math.sin(a);
        rim.push([x * Math.cos(yaw) - z * Math.sin(yaw), x * Math.sin(yaw) + z * Math.cos(yaw)]);
      }
      const project = (x, y, z, tz, dist) => {
        const ry = y - dist * sp;
        const rz = z - tz + dist * cp;
        const depth = -ry * sp + rz * cp;
        return [x / (depth * tan * aspect), (ry * cp + rz * sp) / (depth * tan)];
      };
      const fits = (tz, dist) => {
        for (const [x, z] of rim) {
          for (const y of [0, 1.5]) {
            const [sx, sy] = project(x, y, z, tz, dist);
            if (Math.abs(sx) > 0.97 || sy > VIEW_TOP || sy < VIEW_BOTTOM) return false;
          }
        }
        return true;
      };
      let tz = 0;
      let dist = 10;
      for (let pass = 0; pass < 3; pass++) {
        let lo = 5;
        let hi = 600;
        for (let it = 0; it < 30; it++) {
          dist = (lo + hi) / 2;
          if (fits(tz, dist)) hi = dist;
          else lo = dist;
        }
        dist = hi;
        let top = -Infinity;
        let bottom = Infinity;
        for (const [x, z] of rim) {
          const sy = project(x, 0, z, tz, dist)[1];
          top = Math.max(top, sy);
          bottom = Math.min(bottom, sy);
        }
        const shift = (top + bottom - (VIEW_TOP + VIEW_BOTTOM)) / 2;
        tz += shift * dist * tan * 0.9;
      }
      return { yaw, dist, tz };
    }
  }

  PARTY3D.add({ id: "vine", name: NAME, how: HOW_TO, Mode: Vine, Rules: RULES });
})();
