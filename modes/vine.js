// VineTron: an orchard clearing seen from high above, and every apple on the
// move, never stopping (you steer it), a vine growing out behind it. Touch a
// vine, your own too, or the grass round the clearing's edge, and you're out.
// Each vine has short gaps now and then to slip through, and a tap hops you
// over one (then a wait before the next). Faster as the round goes on; the
// last apple left wins.
//
// This file is the rules (apples, vines, bots): no Babylon, no page, so
// they run in node (module.exports) and on the server, which copies it.
// vine-view.js (the drawing) and vine-online.js (online3d.js's part, and
// PARTY3D) find them on window.VineLine.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // The ground is x (right) and z (away from the camera); y is up. Fixed steps
  // of STEP seconds. A heading h is the way (cos h, sin h) in x and z.

  const STEP = 1 / 60;
  const N = 10; // apples: you and nine bots
  const BODY_R = 1.1;
  // The clearing: a rectangle of bare earth, longer along z (up a portrait
  // phone), the grass round it its edge. An apple's middle may come within
  // EDGE of it.
  const AX = 21;
  const AZ = 34;
  const EDGE = BODY_R;
  const FOUR_SCALE = 0.78;
  const FINAL_SCALE = 0.58;
  const ARENA_WARNING = 1.5;
  const ARENA_SPEED = 0.12; // fraction of full size per second during a transition
  // A vine: VINE_R round; an apple whose middle comes within HIT of one's
  // middle line is out (its body overlapping it a little: it's touched it).
  const VINE_R = 0.3;
  const HIT = BODY_R - 0.3 + VINE_R;
  const SEG = 0.45; // a vine is laid in pieces this long
  const OWN = 1.8; // your own vine, this far back from you along it, can't catch you yet
  // How long a vine is (from its tip back to where it's withered away): LEN
  // at the start, longer by LEN_GROW every second. An apple out, its vine
  // withers away behind it WITHER times as fast as it was growing.
  const LEN = 12;
  const LEN_GROW = 2.2;
  const WITHER = 2;
  const MEET = 1.7; // two apples' middles this near have met: one running into the other is out
  // How fast an apple goes, from the start to RAMP seconds in, then slowly up.
  const SPEED = [4.5, 8];
  const RAMP = 50;
  const OVERTIME = 0.06; // more speed a second past RAMP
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
  const START = 0.62; // the start spots: round the clearing, this far out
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
  const QUARTER = Math.PI / 2;
  function heading(x, z) {
    if (Math.abs(x) >= Math.abs(z)) return x < 0 ? Math.PI : 0;
    return z < 0 ? -QUARTER : QUARTER;
  }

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
  function outside(x, z, m = 0, scale = 1) {
    const ex = AX * scale - EDGE - m;
    const ez = AZ * scale - EDGE - m;
    return Math.abs(x) > ex || Math.abs(z) > ez;
  }

  class Round {
    // seed: the round's randomness; the apples, `n` of them, start round the
    // clearing, heading anticlockwise. `count`: seconds before play, the
    // apples walking about the lobby.
    constructor(seed, n = N, count = COUNTDOWN) {
      this.rng = mulberry32(seed);
      this.count = count;
      this.t = 0; // since the countdown began
      this.clock = 0; // since play began
      this.phase = "count"; // count → play → over
      this.winner = -1;
      this.events = []; // what happened since the drawing last looked (it empties it)
      this.segs = []; // every piece of vine: { ax, az, bx, bz, i (whose), arc (its far end, along the vine), born, first (a vine's first piece, after a gap) }
      this.grid = Array.from({ length: GW * GH }, () => new Set());
      this.apples = [];
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
        const sx = START * AX * Math.cos(a);
        const sz = START * AZ * Math.sin(a);
        const h = heading(-Math.sin(a), Math.cos(a));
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
          live: 0, // the first piece still in the collision grid
        });
      }
      this.alive = n;
      this.arenaScale = this.arenaTarget = 1;
      this.resizeAt = Infinity;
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
        this._resizeArena();
        for (let i = 0; i < this.apples.length; i++) {
          const a = this.apples[i];
          if (a.alive) this._move(i, inputs[i]);
          else a.dist += WITHER * this.speed * STEP; // (its vine withering)
        }
        this._wither();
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

    _resizeArena() {
      if (this.arenaScale === this.arenaTarget) {
        const target = this.alive <= 2 ? FINAL_SCALE : this.alive <= 4 ? FOUR_SCALE : 1;
        if (target < this.arenaTarget) {
          this.arenaTarget = target;
          this.resizeAt = this.clock + ARENA_WARNING;
        }
      }
      if (this.clock >= this.resizeAt) this.arenaScale = Math.max(this.arenaTarget, this.arenaScale - ARENA_SPEED * STEP);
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
        const h = heading(inp.x, inp.z);
        const xAxis = h % Math.PI === 0;
        const wx = k > 0.2 && xAxis ? inp.x * WALK : 0;
        const wz = k > 0.2 && !xAxis ? inp.z * WALK : 0;
        if (k > 0.2) {
          if (xAxis) a.vz = 0;
          else a.vx = 0;
          a.h = h;
        }
        const ex = wx - a.vx;
        const ez = wz - a.vz;
        const e = Math.hypot(ex, ez);
        const acc = WALK_ACCEL * STEP;
        if (e > acc) {
          a.vx += (ex / e) * acc;
          a.vz += (ez / e) * acc;
        } else {
          a.vx = wx;
          a.vz = wz;
        }
        a.x += a.vx * STEP;
        a.z += a.vz * STEP;
        this._keep(a);
      }
    }

    // Back inside the edge, if it's past it.
    _keep(a) {
      const x = clamp(a.x, -AX + EDGE + 0.2, AX - EDGE - 0.2);
      const z = clamp(a.z, -AZ + EDGE + 0.2, AZ - EDGE - 0.2);
      if (x !== a.x) a.vx = 0;
      if (z !== a.z) a.vz = 0;
      a.x = x;
      a.z = z;
    }

    // The lobby online: a step of apple i moving as in the round (from when
    // it's first steered or hopped), laying nothing, the edge holding it in.
    warmup(i, inp) {
      const a = this.apples[i];
      if (!a.dist && Math.hypot(inp.x, inp.z) <= 0.3 && !inp.hop) return;
      this._move(i, inp);
      a.laying = false;
      this._keep(a);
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

    // Turn onto the stick's dominant axis. A reversal would run straight
    // back into the apple's own vine, so keep going in that case.
    _move(i, inp) {
      const a = this.apples[i];
      inp = inp || { x: 0, z: 0, hop: false };
      const v = this.speed;
      if (Math.hypot(inp.x, inp.z) > 0.3) {
        const h = heading(inp.x, inp.z);
        if ((h - a.h) % Math.PI !== 0) {
          // End the current piece at the corner before laying along the new axis.
          if (a.laying && (a.x !== a.lx || a.z !== a.lz)) this._lay(i, this.t - STEP);
          a.h = h;
        }
      }
      if (inp.hop && !a.held && a.hop <= 0 && a.wait <= 0) {
        a.hop = HOP_T;
        a.wait = HOP_WAIT;
        this.events.push({ type: "hop", i });
      }
      a.held = !!inp.hop;
      if (a.wait > 0) a.wait -= STEP;
      const d = v * STEP;
      a.vx = a.h % Math.PI === 0 ? Math.cos(a.h) * v : 0;
      a.vz = a.h % Math.PI === 0 ? 0 : Math.sin(a.h) * v;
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
    _lay(i, born = this.t) {
      const a = this.apples[i];
      const s = { ax: a.lx, az: a.lz, bx: a.x, bz: a.z, i, arc: a.dist, born, first: !!a.fresh || !a.segs.length };
      a.fresh = false;
      const k = this.segs.length;
      this.segs.push(s);
      a.segs.push(k);
      a.lx = a.x;
      a.lz = a.z;
      this._index(s, k, true);
    }

    _index(s, k, add) {
      const gx0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - REACH + AX) / CELL) + 1);
      const gx1 = Math.min(GW - 1, Math.floor((Math.max(s.ax, s.bx) + REACH + AX) / CELL) + 1);
      const gz0 = Math.max(0, Math.floor((Math.min(s.az, s.bz) - REACH + AZ) / CELL) + 1);
      const gz1 = Math.min(GH - 1, Math.floor((Math.max(s.az, s.bz) + REACH + AZ) / CELL) + 1);
      for (let gz = gz0; gz <= gz1; gz++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const cell = this.grid[gz * GW + gx];
          if (add) cell.add(k);
          else cell.delete(k);
        }
      }
    }

    _wither() {
      const len = this.len;
      // Even at the slowest speed, dist advances faster than len grows.
      for (const a of this.apples) {
        const cut = a.dist - len;
        while (a.live < a.segs.length) {
          const k = a.segs[a.live];
          const s = this.segs[k];
          if (s.arc >= cut) break;
          this._index(s, k, false);
          a.live++;
        }
      }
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
        if (outside(a.x, a.z, 0, this.arenaScale)) {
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
  // A bot thinks every `think` seconds: for each legal direction,
  // it runs straight ahead (up to `ahead` seconds) to
  // see how long that stays clear of the edge (`margin` to spare) and every
  // vine laid `react` seconds ago or more (and, `tips`, the ones growing
  // now; `others`, the other apples where they're headed); of the ways
  // clear all the way, it likes those ending in the most open ground (up to
  // `room` squares of it), and less (`wall`) those near the edge and
  // (`crowd`) other apples. A hop, if one's ready and it's boxed in, `hop` of
  // the time.

  const LEVELS = [
    { think: 0.15, ahead: 1.2, react: 0.2, margin: 0.0, tips: true, others: true, room: 0, wall: 0.2, crowd: 0.15, hop: 0.3 }, // easy
    { think: 0.2, ahead: 1.1, react: 0.3, margin: 0.15, tips: true, others: true, room: 20, wall: 0, crowd: 0.1, hop: 0.75 }, // normal: about as good as someone playing casually
    { think: 0.07, ahead: 1.6, react: 0.12, margin: 0.3, tips: true, others: true, room: 150, wall: 0.5, crowd: 0.3, hop: 1 }, // hard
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
      if (outside(x, z, lv.margin, r.arenaScale)) return true;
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
    _run(x, z, aim, ahead, v, t0 = 0) {
      const dx = Math.cos(aim) * v * DT;
      const dz = Math.sin(aim) * v * DT;
      let t = 0;
      while (t < ahead) {
        x += dx;
        z += dz;
        t += DT;
        if (this._blocked(x, z, t0 + t)) return { t, x, z };
      }
      return { t: ahead, x, z };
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
      for (const off of [0, -QUARTER, QUARTER]) {
        const aim = a.h + off;
        const run = this._run(a.x, a.z, aim, lv.ahead, v);
        let score = run.t / lv.ahead - 0.03 * Math.abs(off) + 0.02 * this.rng();
        if (run.t >= lv.ahead && lv.room) score += this._room(run.x, run.z);
        // Away from the edge, where vines pen you in against it.
        const q = Math.max(Math.abs(run.x) / (AX * r.arenaScale - EDGE), Math.abs(run.z) / (AZ * r.arenaScale - EDGE));
        score -= (lv.wall * Math.max(0, q - 0.75)) / 0.25;
        // And away from the others, heading where they are.
        for (const b of r.apples) {
          if (b === a || !b.alive) continue;
          const d = Math.hypot(b.x + b.vx * lv.ahead - run.x, b.z + b.vz * lv.ahead - run.z);
          score -= (lv.crowd * Math.max(0, CROWD - d)) / CROWD;
        }
        if (!best || score > best.score) best = { score, aim, t: run.t };
      }
      this.aim = best.aim;
      // Boxed in: hop straight over the obstacle if there's room to land.
      if (best.t < 0.45 && a.wait <= 0 && a.hop <= 0 && this.rng() < lv.hop) {
        const x = a.x + Math.cos(best.aim) * v * (HOP_T + 0.1);
        const z = a.z + Math.sin(best.aim) * v * (HOP_T + 0.1);
        this.hop = !this._blocked(x, z, HOP_T) && this._run(x, z, best.aim, 0.4, v, HOP_T).t >= 0.4;
      }
    }
  }

  // ─── The vines, sent ─────────────────────────────────────────────────
  // Online the server plays the round and a page draws a copy of it, the
  // same vines in it: sent in rows, each a few pieces of one vine, as whole
  // numbers (places in hundredths):
  //
  //   [i, k, first, from, step, x, z,  dx, dz,  dx, dz, …]
  //
  // apple i's pieces from its k-th on, each on from the last: the k-th from
  // (x, z), laid `step` steps into play, starting a new length of vine
  // (after a gap) if `first`; each one's end as (dx, dz) from its start. No
  // row runs across a gap. `from`: the first piece of that vine anyone has
  // need of now (those before it have withered away). Both ends of it are
  // here, to be kept alike; which rows go to whom, and when, is the server's
  // to say (drawvidverse's games/appleroyale/sims/vine.ts).

  const cm = (v) => Math.round(v * 100);

  // Apple i's vine from piece k0 on, as its lengths between gaps: each
  // [its first piece, one past its last].
  function vineLengths(round, i, k0) {
    const segs = round.apples[i].segs;
    const out = [];
    for (let k = k0 + 1; k <= segs.length; k++) {
      if (k < segs.length && !round.segs[segs[k]].first) continue;
      out.push([k0, k]);
      k0 = k;
    }
    return out;
  }

  // The server's end: pieces k0 up to k1 of apple i's vine, as a row.
  // began: the round's t a step before play began (its t less its clock,
  // while it plays).
  function vineRow(round, i, k0, k1, from, began) {
    const piece = (k) => round.segs[round.apples[i].segs[k]];
    const s = piece(k0);
    let [x, z] = [cm(s.ax), cm(s.az)];
    const row = [i, k0, s.first ? 1 : 0, from, Math.round((s.born - began) / STEP), x, z];
    for (let k = k0; k < k1; k++) {
      const [bx, bz] = [cm(piece(k).bx), cm(piece(k).bz)];
      row.push(bx - x, bz - z);
      [x, z] = [bx, bz];
    }
    return row;
  }

  // A page's end: how much of each vine it has, and out of a row the pieces
  // that are news to it.
  class Rows {
    constructor() {
      this.have = new Array(N).fill(0); // of each apple's vine: the piece it's to have next
      this.far = [0]; // how far an apple's gone, k steps into play
      this.pace = new Round(0, 1); // (the rules' own speed, step by step)
    }

    // How far an apple's gone k steps into play, as the rules add it up (the
    // same for every apple still in).
    gone(k) {
      while (this.far.length <= k) {
        this.pace.clock += STEP;
        this.far.push(this.far[this.far.length - 1] + this.pace.speed * STEP);
      }
      return this.far[k];
    }

    // A row's pieces that follow on from what's been taken of that vine (the
    // rest it has already, or can't place yet: the server sends every length
    // of vine again in turn), as Round._lay makes them: { i, ax, az, bx, bz,
    // arc, born (since play began), first }.
    take(row) {
      const [i, k0, first, from, step0, x0, z0] = row;
      if (this.have[i] < from) this.have[i] = from;
      const out = [];
      if (k0 > this.have[i] || k0 + (row.length - 7) / 2 <= this.have[i]) return out;
      let [step, x, z, arc] = [step0, x0, z0, 0];
      for (let n = 7, k = k0; n < row.length; n += 2, k++) {
        const [bx, bz] = [x + row[n], z + row[n + 1]];
        // (Each was laid the step its apple had gone that much farther.)
        const to = arc + Math.hypot(row[n], row[n + 1]) / 100;
        while (k > k0 && Math.abs(this.gone(step + 1) - to) < Math.abs(this.gone(step) - to)) step++;
        arc = this.gone(step);
        if (k === this.have[i]) {
          out.push({ i, ax: x / 100, az: z / 100, bx: bx / 100, bz: bz / 100, arc, born: step * STEP, first: k === k0 && !!first });
          this.have[i]++;
        }
        [x, z] = [bx, bz];
      }
      return out;
    }
  }

  // The round modes/digest.js plays for this game's rules fingerprint (the
  // page's and the server's must match to play online): ten apples steered
  // by its made-up pads, moved on a step by press(), each step's outcome
  // mixed in; then a vine as it's sent, and as a page takes it.
  function fingerprint({ mix, press, pads }) {
    const round = new Round(12345, N, 2);
    for (let k = 0; k < 60 * 60 && round.phase !== "over"; k++) {
      press();
      round.step(pads.map((p) => ({ x: p.x, z: p.z, hop: p.b })));
      for (const a of round.apples) mix(a.x), mix(a.z), mix(a.y), mix(a.alive);
      mix(round.segs.length);
      mix(round.arenaScale);
    }
    mix(round.winner);
    const rows = new Rows();
    round.apples.forEach((a, i) => {
      for (const [k0, k1] of vineLengths(round, i, 0)) {
        const row = vineRow(round, i, k0, k1, 0, round.t - round.clock);
        row.forEach(mix);
        for (const p of rows.take(row)) mix(p.bx), mix(p.bz), mix(p.arc), mix(p.born), mix(p.first);
      }
    });
  }

  // What m3 brings of yours, by index: the server's list (vine-online.js).
  const ME = ["x", "z", "y", "vx", "vz", "h", "hop", "wait", "held", "dist", "run", "gap", "laying", "lx", "lz", "fresh"];

  const RULES = { STEP, N, BODY_R, AX, AZ, EDGE, FINAL_SCALE, HIT, VINE_R, SEG, HOP_T, HOP_H, HOP_WAIT, COUNTDOWN, GATHER, Round, Bot, LEVELS, outside, mulberry32, vineLengths, vineRow, Rows, fingerprint, ME };
  if (typeof module !== "undefined" && module.exports) module.exports = RULES;
  else window.VineLine = { Rules: RULES };
})();
