// Stump Sumo: ten apples on a huge stump, shoving each other off it (Mario
// Party's Bumper Balls). Swipe to lunge: one that lands sends the other apple
// flying, one that misses can carry you over the edge. The stump's rings
// crack off piece by piece. The last apple on it wins.
//
// This file is the rules (apples, the stump, bots): no Babylon, no page, so
// they run in node (module.exports) and on the server, which copies it.
// sumo-view.js (the drawing) and sumo-online.js (online3d.js's part, and
// PARTY3D) find them on window.StumpSumo.

(function () {
  "use strict";

  // Maths alike in every engine, and the dice (rules-util.js).
  const { hypot, exp, sin, cos, atan2, mulberry32, knockOut } = typeof module !== "undefined" && module.exports ? require("./rules-util.js") : window.RULES_UTIL;

  // ─── The rules ───────────────────────────────────────────────────────
  // The stump's top is the plane y = 0, x right and z away from the camera.

  const DT = 1 / 60;
  const N = 10;
  const R = 0.85; // an apple, as a circle (common.js APPLE_R)
  const LEAD = 3; // seconds of 3-2-1 before anyone moves
  const SPAWN_R = 5.6;

  // Moving: an apple has weight. The stick pushes it (ACC), and the wood
  // slows it by what its feet are doing: rolling on the way it's pushed,
  // a little (GLIDE: speed builds over a second and keeps); pushed against
  // the way it's going, digging in (BRAKE); across it, gripping, as a tyre
  // does (SIDE), so it turns without skating; the stick let go, feet
  // planted (IDLE).
  const ACC = 11.5;
  const DRAG_GLIDE = 1.9; // 1/s; top speed ACC / DRAG_GLIDE
  const DRAG_BRAKE = 5;
  const DRAG_SIDE = 4;
  const DRAG_IDLE = 2.6;
  const STUN_DRAG = 2.6; // knocked flying
  // Its weight in a shove is its stance's: still with the stick let go,
  // braced (heavier); winding up, or getting its feet back after a miss,
  // off balance (lighter), so a lunge at nothing is an opening for
  // whoever's watching. Each lunge it's taken bruises it lighter (BRUISE),
  // so there's no sitting in the middle soaking them up.
  const M_BRACED = 1.3;
  const BRACED_V = 1.5; // (only this slow)
  const M_OFF = 0.7;
  const BRUISE = 0.03;
  const BUMP_E = 0.4; // how bouncy two apples are, walking into each other
  const FLY_E = 0.15; // …and with one of them knocked flying: they share it, no billiards

  // Players swipe to set direction and power. Bots aim as they wind up.
  // A lunge carries you without steering for LUNGE_T, then you recover.
  const SWIPE_WIND = [0.12, 0.55]; // shorter swipes wind up faster
  const WIND_MIN = 0.25; // seconds held before it starts to build (let go sooner: no lunge)
  const FEINT = true;
  const FEINT_COOL = 0.3; // after letting go too soon, before the next wind-up
  const WIND_FULL = 0.6; // …and then to full
  const WIND_SLOW = 0.3; // what's left of your pace meanwhile
  const LUNGE_V = [5, 15]; // its speed, unwound to full…
  const CARRY = 0.6; // …and this much of your run-up along it, as you swiped
  const LUNGE_T = 0.4;
  const LUNGE_DRAG = 3.5;
  const RECOVER_T = 0.6; // after a miss
  const RECOVER_HIT = 0.25; // after one that landed
  const RECOVER_GRIP = 0.3; // of your pace, getting your feet back
  const COOL_T = 1; // after that, before the next wind-up
  // A lunge that lands: the two trade momentum, by weight (a lunger's is 1),
  // E_HIT bouncy. Against its own weight the one hit flies off at 0.575 of
  // the speed they met at, and can't steer for up to STUN_T (as long as
  // STUN_FULL's worth); the lunger carries on at the rest, so a lunge
  // landed at the edge can follow it over.
  const E_HIT = 0.15;
  const STUN_T = 0.45;
  const STUN_FULL = 7;
  const CLASH_V = 7; // two lunges head on: both bounce back this fast…
  const CLASH_WIN = 1.4; // …unless one's this much the faster: it lands
  // Lunging tires you: a lunge lands weaker the sooner it follows your last
  // (TIRED of full straight after, full from TIRE_T on), so jabbing doesn't pay.
  const TIRE_T = 4;
  const TIRED = 0.25;
  const punchOf = (a, t) => Math.min(1, TIRED + ((1 - TIRED) * (t - a.lungedAt)) / TIRE_T);

  // Falling: once its middle's over the edge, an apple's gone, tumbling
  // down to the grass round the stump's foot.
  const GRAVITY = 26;
  const GROUND_Y = -3.2; // under the stump's top (how long a fall takes: a falling bot still thinks, rolling the round's dice)

  // The stump: a core and rings round it, each ring cut into pieces that
  // crack (WARN seconds of shaking) and drop, in a random order, one every
  // GAP seconds, each ring from its `at`. Then the core crumbles from its rim
  // until there's only room for one. The rings grew lopsided, as a tree's
  // do: the heart (the core's middle) is PITH off the stump's middle, a new
  // way each round, so where it'll be safest at the end isn't where it's
  // safest at the start, and sitting in the middle doesn't last.
  const RINGS = [
    { r: 8.6, pieces: 10, at: 8 },
    { r: 7.1, pieces: 8, at: 19 },
    { r: 5.6, pieces: 7, at: 30 },
    { r: 4.2, pieces: 6, at: 41 },
  ];
  const CORE_R = 2.8;
  const CORE_MIN = 0.75; // room for one apple: two can't both have their middles on it
  const GAP = 0.7;
  const WARN = 2;
  const CRUMBLE_AT = 54;
  const CRUMBLE_V = 0.2; // the core's rim, crumbling (units a second)
  const PITH = 2.4;

  // An apple's look as bots see it: where its lunge would carry it, from a
  // run-up of `run` along it (then its feet planted).
  const lungeV = (charge) => LUNGE_V[0] + (LUNGE_V[1] - LUNGE_V[0]) * charge;
  const travel = (charge, run = 0) => {
    const v = lungeV(charge) + CARRY * run;
    const k = exp(-LUNGE_DRAG * LUNGE_T);
    return (v / LUNGE_DRAG) * (1 - k) + (v * k) / DRAG_IDLE;
  };

  const winding = (a) => a.state === "wind" || a.state === "swipe";
  const offBalance = (a) => winding(a) || (a.state === "recover" && !a.landed);
  const mass = (a) => (offBalance(a) ? M_OFF : a.state === "free" && !a.pushing && hypot(a.vx, a.vz) < BRACED_V ? M_BRACED : 1) / (1 + BRUISE * a.bruises);

  const TAU = 2 * Math.PI;
  const angleOf = (x, z) => ((atan2(z, x) % TAU) + TAU) % TAU;

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each apple,
    // null for one played by hand. Apple 0 sits nearest the camera.
    constructor(seed, levels) {
      this.rng = mulberry32(seed);
      this.lobbyRng = mulberry32(seed ^ 0x9e3779b9); // the lobby's own, so the round's goes as it would without one
      this.t = -LEAD;
      this.over = false;
      this.winner = -1;
      this.events = []; // what happened, for the drawing: { type, i, j, piece, ... }
      this.left = N;
      this.coreR = CORE_R;
      // The rings' circles, outermost first, the core's last: the outermost
      // round the stump's middle (the origin), the core round the heart.
      const h = this.rng() * TAU;
      this.heart = { x: PITH * cos(h), z: PITH * sin(h) };
      this.circles = [...RINGS.map((ring) => ring.r), CORE_R].map((r, k) => {
        const f = k / RINGS.length;
        return { x: this.heart.x * f, z: this.heart.z * f, r };
      });
      this.pieces = [];
      this.rings = RINGS.map((ring, k) => {
        const turn = this.rng() * TAU;
        const order = [...Array(ring.pieces).keys()];
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(this.rng() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        const pieces = [];
        for (let i = 0; i < ring.pieces; i++) {
          pieces.push({
            ring: k,
            a0: turn + (i * TAU) / ring.pieces, // angles round the heart
            a1: turn + ((i + 1) * TAU) / ring.pieces,
            crackAt: ring.at + order[i] * GAP,
            state: "whole", // → "crack" → "gone"
          });
        }
        this.pieces.push(...pieces);
        return { turn, pieces };
      });
      this.apples = levels.map((level, i) => {
        const a = (-Math.PI / 2) + (i * TAU) / N;
        const x = SPAWN_R * cos(a);
        const z = SPAWN_R * sin(a);
        return {
          i,
          x, z, vx: 0, vz: 0, y: 0, vy: 0,
          fx: 0 - x / SPAWN_R, fz: 0 - z / SPAWN_R, // facing: the middle (never -0, which JSON turns to 0)
          state: "free", // free, wind, swipe, lunge, recover, stun, fall, out
          st: 0, // seconds in that state
          charge: 0,
          runV: 0, // its run-up as it swiped
          held: false,
          pushing: false, // its stick held (so not braced)
          bruises: 0, // lunges taken
          lungedAt: -Infinity, // when it last lunged (punchOf)
          lv: 0, // the lunge's speed, while lunging
          cool: 0,
          alive: true,
          place: 0,
          by: null, // who last knocked it, and how: { j, how, t }
          bot: level === null ? null : newBot(level, this.rng),
        };
      });
    }

    // Whether the stump holds up whatever's at (x, z).
    holds(x, z) {
      const dx = x - this.heart.x, dz = z - this.heart.z;
      const r = hypot(dx, dz);
      if (r <= CORE_R) return r <= this.coreR;
      const p = this.pieceAt(x, z);
      return !!p && p.state !== "gone";
    }

    // The ring piece at (x, z), if it's over one.
    pieceAt(x, z) {
      const dx = x - this.heart.x, dz = z - this.heart.z;
      const r = hypot(dx, dz);
      if (r <= CORE_R) return null;
      const ux = dx / r, uz = dz / r;
      for (let k = RINGS.length - 1; k >= 0; k--) {
        if (r > this.reach(k, ux, uz)) continue;
        const ring = this.rings[k];
        const n = ring.pieces.length;
        const a = (((angleOf(dx, dz) - ring.turn) % TAU) + TAU) % TAU;
        return ring.pieces[Math.min(n - 1, Math.floor((a * n) / TAU))];
      }
      return null;
    }

    // How far from the heart, along (ux, uz), circle k's edge is.
    reach(k, ux, uz) {
      const c = this.circles[k];
      const wx = this.heart.x - c.x, wz = this.heart.z - c.z;
      const b = wx * ux + wz * uz;
      return -b + Math.sqrt(b * b - (wx * wx + wz * wz - c.r * c.r));
    }

    // The middle of what's left: the outermost circle with wood on it.
    middle() {
      for (let k = 0; k < RINGS.length; k++) {
        if (this.rings[k].pieces.some((p) => p.state !== "gone")) return this.circles[k];
      }
      return { x: this.heart.x, z: this.heart.z, r: this.coreR };
    }

    // One step of 1/60 s. inputs[i]: { x, z, button } for each apple played by
    // hand (x, z the stick, z away from the camera); bots think for
    // themselves.
    step(inputs = []) {
      this.t += DT;
      if (this.t < 0 || this.over) {
        if (this.over) {
          for (const a of this.apples) if (a.alive) this._move(a, { x: 0, z: 0, button: false });
          this._falls();
        }
        return;
      }
      this._stump();
      // Each apple in turn, starting from a different one each step, so none
      // always moves (and sees the others move) first.
      this.turn = ((this.turn || 0) + 1) % N;
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N];
        if (a.state === "out") continue;
        const input = a.bot ? botThink(this, a) : inputs[a.i] || { x: 0, z: 0, button: false };
        this._move(a, input);
      }
      this._collide();
      this._falls();
    }

    // One step of the lobby, before the round (whose clock waits at -LEAD):
    // everyone moves, shoves and lunges as in the round, but nothing cracks
    // and the stump's edge holds whoever's on it; the bots just wander.
    // start() then begins the round from where they stand, with no 3-2-1.
    lobby(inputs = []) {
      this.turn = ((this.turn || 0) + 1) % N;
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N];
        this._move(a, a.bot ? wander(this, a) : inputs[a.i] || { x: 0, z: 0, button: false });
      }
      this._collide();
      for (const a of this.apples) this._hold(a);
    }

    // The lobby's edge, holding an apple on.
    _hold(a) {
      const edge = RINGS[0].r - R;
      const d = hypot(a.x, a.z);
      if (d <= edge) return;
      const ux = a.x / d, uz = a.z / d;
      const out = a.vx * ux + a.vz * uz;
      a.x = ux * edge;
      a.z = uz * edge;
      if (out > 0) (a.vx -= out * ux), (a.vz -= out * uz);
    }

    start() {
      this.t = 0;
      for (const a of this.apples) {
        this._set(a, "free");
        Object.assign(a, { cool: 0, bruises: 0, by: null, landed: false, lungedAt: -Infinity });
      }
    }

    _stump() {
      for (const p of this.pieces) {
        if (p.state === "whole" && this.t >= p.crackAt) {
          p.state = "crack";
          this.events.push({ type: "crack", piece: p });
        } else if (p.state === "crack" && this.t >= p.crackAt + WARN) {
          p.state = "gone";
          this.events.push({ type: "drop", piece: p });
        }
      }
      if (this.t > CRUMBLE_AT) this.coreR = Math.max(CORE_MIN, CORE_R - CRUMBLE_V * (this.t - CRUMBLE_AT));
    }

    _move(a, input) {
      a.st += DT;
      a.cool = Math.max(0, a.cool - DT);
      if (a.state === "fall") return;
      const len = hypot(input.x, input.z);
      const swiped = !a.bot && input.button && !a.held && len >= 0.15;
      a.held = !!input.button;
      a.pushing = len > 0.2;
      let grip = 1;
      if (a.state === "free" && a.cool <= 0 && !this.over) {
        if (swiped) {
          this._set(a, "swipe");
          a.charge = Math.min(1, len);
          a.fx = input.x / len;
          a.fz = input.z / len;
          a.runV = Math.max(0, a.vx * a.fx + a.vz * a.fz);
        } else if (a.bot && input.button) this._set(a, "wind");
      }
      if (a.state === "swipe") {
        grip = WIND_SLOW;
        if (a.st >= SWIPE_WIND[0] + (SWIPE_WIND[1] - SWIPE_WIND[0]) * a.charge) return this._launch(a);
      } else if (a.state === "wind") {
        grip = WIND_SLOW;
        a.charge = Math.min(1, Math.max(0, (a.st - WIND_MIN) / WIND_FULL));
        if (len > 0.2) {
          a.fx = input.x / len;
          a.fz = input.z / len;
        }
        if (!input.button && FEINT && a.st < WIND_MIN) {
          // Let go too soon: no lunge, just a flinch.
          this._set(a, "free");
          a.cool = FEINT_COOL;
        } else if (!input.button) return this._launch(a);
      } else if (a.state === "lunge") {
        if (a.st >= LUNGE_T) this._set(a, "recover");
        else return this._slide(a, LUNGE_DRAG);
      } else if (a.state === "stun") {
        grip = 0;
        if (a.st >= a.stunT) this._set(a, "free");
      }
      if (a.state === "recover") {
        grip = RECOVER_GRIP;
        if (a.st >= (a.landed ? RECOVER_HIT : RECOVER_T)) {
          this._set(a, "free");
          a.cool = COOL_T;
        }
      }
      if (this.over || (!a.bot && input.button)) grip = 0;
      a.vx += input.x * ACC * grip * DT;
      a.vz += input.z * ACC * grip * DT;
      if (!winding(a) && len > 0.2 && grip > 0) {
        a.fx = input.x / len;
        a.fz = input.z / len;
      }
      if (len > 0.2 && grip > 0) {
        // Pushed: along the stick it glides on, or digs in going against
        // it; across it, it grips.
        const ux = input.x / len, uz = input.z / len;
        const along = a.vx * ux + a.vz * uz;
        const k = exp(-(along >= 0 ? DRAG_GLIDE : DRAG_BRAKE) * DT);
        const ks = exp(-DRAG_SIDE * DT);
        a.vx = along * k * ux + (a.vx - along * ux) * ks;
        a.vz = along * k * uz + (a.vz - along * uz) * ks;
        return this._slide(a, 0);
      }
      // Winding up, it rolls on into the lunge.
      this._slide(a, a.state === "stun" ? STUN_DRAG : winding(a) ? DRAG_GLIDE : DRAG_IDLE);
    }

    _launch(a) {
      a.lv = lungeV(a.charge) + CARRY * (a.state === "swipe" ? a.runV : Math.max(0, a.vx * a.fx + a.vz * a.fz));
      a.vx = a.fx * a.lv;
      a.vz = a.fz * a.lv;
      this.events.push({ type: "lunge", i: a.i, charge: a.charge });
      this._set(a, "lunge");
      a.landed = false;
      a.punch = punchOf(a, this.t);
      a.lungedAt = this.t;
      return this._slide(a, LUNGE_DRAG);
    }

    _slide(a, drag) {
      const k = exp(-drag * DT);
      a.vx *= k;
      a.vz *= k;
      a.x += a.vx * DT;
      a.z += a.vz * DT;
    }

    _set(a, state) {
      a.state = state;
      a.st = 0;
      if (!winding(a)) a.charge = 0;
    }

    _collide() {
      const list = [];
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N]; // (in turn, as they move)
        if (a.alive && a.state !== "fall") list.push(a);
      }
      for (let m = 0; m < list.length; m++) {
        for (let n = m + 1; n < list.length; n++) {
          const a = list[m];
          const b = list[n];
          let nx = b.x - a.x;
          let nz = b.z - a.z;
          const d = hypot(nx, nz);
          if (d >= 2 * R || d === 0) continue;
          nx /= d;
          nz /= d;
          // Apart, the lighter moved the more.
          const ma = mass(a), mb = mass(b);
          const push = (2 * R - d) / (ma + mb);
          a.x -= nx * push * mb;
          a.z -= nz * push * mb;
          b.x += nx * push * ma;
          b.z += nz * push * ma;
          const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
          if (closing <= 0) continue;
          const al = a.state === "lunge";
          const bl = b.state === "lunge";
          // Two lunges meeting: the much harder one wins, else both bounce.
          const av = a.vx * nx + a.vz * nz, bv = -(b.vx * nx + b.vz * nz);
          if (al && bl && av > CLASH_WIN * bv) this._hit(a, b, nx, nz);
          else if (al && bl && bv > CLASH_WIN * av) this._hit(b, a, -nx, -nz);
          else if (al && bl) this._clash(a, b, nx, nz);
          else if (al) this._hit(a, b, nx, nz);
          else if (bl) this._hit(b, a, -nx, -nz);
          else {
            // Momentum traded, by weight: a run into a braced apple is a
            // shove, one into an apple off balance a knock.
            const e = a.state === "stun" || b.state === "stun" ? FLY_E : BUMP_E;
            const j = ((1 + e) * closing) / (1 / ma + 1 / mb);
            // A shove counts as a knock on whoever brought less into it.
            const aOn = ma * (a.vx * nx + a.vz * nz) > -mb * (b.vx * nx + b.vz * nz) ? a : b;
            a.vx -= (j / ma) * nx;
            a.vz -= (j / ma) * nz;
            b.vx += (j / mb) * nx;
            b.vz += (j / mb) * nz;
            if (closing > 2) {
              const on = aOn === a ? b : a;
              on.by = { j: aOn.i, how: "bump", t: this.t };
              this.events.push({ type: "bump", i: aOn.i, j: on.i, v: closing });
            }
          }
        }
      }
    }

    // a's lunge lands on b, along n (a to b).
    _hit(a, b, nx, nz) {
      const mb = mass(b);
      const closing = Math.max(0, (a.vx - b.vx) * nx + (a.vz - b.vz) * nz) * a.punch;
      const v = ((1 + E_HIT) * closing) / (1 + mb); // b's knock…
      const back = v * mb; // …and what a loses
      b.bruises++;
      b.vx += nx * v;
      b.vz += nz * v;
      a.vx -= nx * back;
      a.vz -= nz * back;
      this._set(a, "recover");
      a.landed = true;
      this._set(b, "stun");
      b.stunT = STUN_T * Math.min(1, v / STUN_FULL); // a tap's a shove, no more
      b.by = { j: a.i, how: "lunge", t: this.t };
      this.events.push({ type: "hit", i: a.i, j: b.i, v });
    }

    _clash(a, b, nx, nz) {
      a.vx = -nx * CLASH_V;
      a.vz = -nz * CLASH_V;
      b.vx = nx * CLASH_V;
      b.vz = nz * CLASH_V;
      this._set(a, "stun");
      this._set(b, "stun");
      a.stunT = b.stunT = STUN_T;
      this.events.push({ type: "clash", i: a.i, j: b.i });
    }

    // Whoever's middle is off the wood now goes over (all at once, so
    // apples going together share a place); the last one left wins, or of
    // the last ones going over together, the one nearest the middle.
    _falls() {
      const going = this.apples.filter((a) => a.alive && !this.holds(a.x, a.z));
      knockOut(this, going, (p, q) => hypot(p.x, p.z) - hypot(q.x, q.z), (a, place) => {
        const piece = this.pieceAt(a.x, a.z);
        const recent = a.by && this.t - a.by.t < 2 ? a.by : null;
        a.cause = recent ? recent.how : a.state === "lunge" || a.state === "recover" ? "own lunge" : piece && this.t - piece.crackAt - WARN < 2 * DT ? "crack" : "walked";
        a.killer = recent ? recent.j : -1;
        this._set(a, "fall");
        a.alive = false;
        a.place = place;
        this.events.push({ type: "fall", i: a.i, place });
      });
      for (const a of this.apples) {
        if (a.state !== "fall") continue;
        a.vy -= GRAVITY * DT;
        a.y += a.vy * DT;
        a.x += a.vx * DT * 0.5;
        a.z += a.vz * DT * 0.5;
        if (a.y < GROUND_Y) {
          a.state = "out";
          this.events.push({ type: "thump", i: a.i });
        }
      }
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot picks the apple it can most likely push off (near it, near an
  // edge), gets round to its middle side, and lunges at it once it's lined
  // up and in reach; it keeps clear of edges and cracking wood, and steps out
  // of the way of a lunge being wound up at it. Normal (the default) plays
  // like someone casual on a phone, who should win about one round in ten
  // against nine of them; Hard is for the good.

  const LEVELS = [
    { think: 0.4, aim: 0.3, pace: 0.7, margin: 1.2, dodge: 0.2, reach: 0.75, crackSeen: 1.2, lead: 0, risk: 0.5, edgeEye: 1.5, wary: false, heart: 0 },
    { think: 0.4, aim: 0.3, pace: 0.9, margin: 1.5, dodge: 0.4, reach: 0.85, crackSeen: 1.2, lead: 0.3, risk: 0.35, edgeEye: 1, wary: false, heart: 0.5 },
    { think: 0.1, aim: 0.05, pace: 1, margin: 1.9, dodge: 0.9, reach: 1.05, crackSeen: 0, lead: 1, risk: 0.1, edgeEye: 0.7, wary: true, heart: 1 },
  ];

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, next: rng() * 0.3, move: { x: 0, z: 0 }, hold: false, want: 0, target: -1 };
  }

  // Whether a bot thinks (x, z) is safe to stand on: held up, and not on
  // cracking wood it's noticed.
  function safe(round, x, z, p) {
    if (!round.holds(x, z)) return false;
    const piece = round.pieceAt(x, z);
    return !(piece && piece.state === "crack" && round.t - piece.crackAt >= p.crackSeen);
  }

  // How far from (x, z) to the nearest place that isn't safe (up to 4).
  function edgeRoom(round, x, z, p) {
    let room = 4;
    for (let k = 0; k < 12; k++) {
      const ax = cos((k * TAU) / 12);
      const az = sin((k * TAU) / 12);
      for (let s = 0; s < room; s += 0.35) {
        if (!safe(round, x + ax * s, z + az * s, p)) {
          room = s;
          break;
        }
      }
    }
    return room;
  }

  function botThink(round, a) {
    const b = a.bot;
    const p = b.p;
    b.next -= DT;
    // (Its stick: where it wants to go, as a velocity to arrive at.)
    const steer = () => (b.hold || (a.state !== "free" && a.state !== "recover") ? { x: b.move.x, z: b.move.z, button: b.hold } : arrive(a, b.move));
    if (a.state === "wind") {
      // Aim as it winds, and let go once wound enough.
      const t = round.apples[b.target];
      if (t && t.alive) {
        const lead = p.lead * 0.25;
        const dx = t.x + t.vx * lead - a.x;
        const dz = t.z + t.vz * lead - a.z;
        const d = hypot(dx, dz);
        const err = b.err || 0;
        const c = cos(err), s = sin(err);
        b.move = { x: ((dx * c - dz * s) / d) * 0.3, z: ((dx * s + dz * c) / d) * 0.3 };
        b.want = Math.min(1, Math.max(b.want, chargeFor(d / p.reach, Math.max(0, (a.vx * dx + a.vz * dz) / d))));
      }
      b.hold = (a.st < WIND_MIN + DT || a.charge < b.want) && a.st < WIND_MIN + WIND_FULL + 0.3;
      return steer();
    }
    if (b.next > 0) return steer();
    b.next = p.think * (0.7 + 0.6 * b.rng());
    b.hold = false;
    if (a.state !== "free" && a.state !== "recover") return steer();

    const room = edgeRoom(round, a.x, a.z, p);
    // In: to the heart for the share of a level's bots (`heart`) that read
    // the rings, else the middle of what's left, so neither spot is left to
    // whoever stands there.
    const mid = ((a.i * 0.618) % 1) < p.heart ? round.heart : round.middle();
    const r = hypot(mid.x - a.x, mid.z - a.z) || 1;
    const inward = { x: (mid.x - a.x) / r, z: (mid.z - a.z) / r };

    // A lunge coming its way.
    const threat = threatTo(round, a);
    if (threat && b.rng() < p.dodge) {
      let sx = -threat.fz, sz = threat.fx;
      if (sx * (a.x - threat.x) + sz * (a.z - threat.z) < 0) (sx = -sx), (sz = -sz);
      // Not off the edge, though.
      if (!safe(round, a.x + sx * 2, a.z + sz * 2, p)) (sx = -sx), (sz = -sz);
      b.move = { x: sx * p.pace, z: sz * p.pace };
      return steer();
    }

    // Too near an edge (or sliding towards one, as far as it takes to
    // stop): back to the middle.
    const ahead = { x: a.x + a.vx / DRAG_IDLE, z: a.z + a.vz / DRAG_IDLE };
    if (room < p.margin || !safe(round, ahead.x, ahead.z, p)) {
      b.move = { x: inward.x * p.pace, z: inward.z * p.pace };
      return steer();
    }

    // A target: near, near an edge, bruised, off balance.
    let best = null, bestScore = Infinity;
    for (const o of round.apples) {
      if (o === a || !o.alive || o.state === "fall") continue;
      const d = hypot(o.x - a.x, o.z - a.z);
      const score = d + p.edgeEye * edgeRoom(round, o.x, o.z, p) - 0.8 * o.bruises - (offBalance(o) ? 3 : 0) + (o.i === b.target ? -1 : 0);
      if (score < bestScore) (bestScore = score), (best = o);
    }
    if (!best) {
      b.move = { x: inward.x * 0.3, z: inward.z * 0.3 };
      return steer();
    }
    b.target = best.i;
    const dx = best.x - a.x, dz = best.z - a.z;
    const d = hypot(dx, dz);
    const ux = dx / d, uz = dz / d;
    // Where a knock along a→target would put it, and where a miss would put us.
    const tr = hypot(best.x - mid.x, best.z - mid.z) || 1;
    const outx = (best.x - mid.x) / tr, outz = (best.z - mid.z) / tr;
    const lined = ux * outx + uz * outz; // 1: pushing it straight out
    const run = Math.max(0, a.vx * ux + a.vz * uz); // its run-up, carried into a lunge
    const charge = chargeFor(d / p.reach + 0.6, run);
    const reach = travel(1, run) * p.reach;
    const miss = { x: a.x + ux * travel(charge, run), z: a.z + uz * travel(charge, run) };
    const missSafe = safe(round, miss.x, miss.z, p);
    const open = offBalance(best);
    const knock = ((1 + E_HIT) * (lungeV(charge) + CARRY * run) * punchOf(a, round.t)) / (1 + mass(best)) / STUN_DRAG;
    const sends = !round.holds(best.x + ux * knock, best.z + uz * knock);
    // Armed: free to lunge, facing us, and us in its reach.
    const armed = p.wary && best.state === "free" && best.cool <= 0 && d < travel(1) + R && -(ux * best.fx + uz * best.fz) > 0.5;
    // (Armed, it's lunged at from as far off as ours goes: out of its reach.)
    const outranged = armed && d > travel(0.75);
    // And one that's just lunged can't lunge back for a while.
    const spent = p.wary && best.cool > 0.3;
    // Or one that's come too close.
    const close = p.wary && d < 2 * R + travel(0.3);
    if (a.state === "free" && a.cool <= 0 && d < reach && d > 2 * R - 0.2 && (sends || open || spent || close || outranged || (lined > 0.3 && !armed)) && (missSafe || b.rng() < p.risk)) {
      b.hold = true;
      b.want = charge;
      b.err = (b.rng() * 2 - 1) * p.aim;
      b.move = { x: ux * 0.3, z: uz * 0.3 };
      return steer();
    }
    // Get round to its middle side, a lunge's reach from it, but holding on
    // to the middle (a bot that's wary of armed apples knows whoever has the
    // middle has the edge).
    let gx = best.x - outx * Math.min(3, reach * 0.6);
    let gz = best.z - outz * Math.min(3, reach * 0.6);
    if (p.wary) {
      const hold = 0.3 * round.middle().r;
      const gm = hypot(gx - mid.x, gz - mid.z);
      if (gm > hold) (gx = mid.x + ((gx - mid.x) * hold) / gm), (gz = mid.z + ((gz - mid.z) * hold) / gm);
    }
    let wx = gx - a.x, wz = gz - a.z;
    const wl = hypot(wx, wz) || 1;
    wx /= wl;
    wz /= wl;
    // Not through the edge to get there.
    if (!safe(round, a.x + wx * 1.5, a.z + wz * 1.5, p)) (wx = inward.x), (wz = inward.z);
    const pace = Math.min(1, wl / 1.5) * p.pace;
    b.move = { x: wx * pace, z: wz * pace };
    return steer();
  }

  // A bot in the lobby: stands a while, strolls somewhere else on the
  // stump, stands a while… (first waiting for everyone to drop in).
  function wander(round, a) {
    const rng = round.lobbyRng;
    const w = (a.bot.stroll = a.bot.stroll || { x: a.x, z: a.z, wait: 1.5 + rng() });
    const still = { x: 0, z: 0, button: false };
    if ((w.wait -= DT) > 0) return still;
    const dx = w.x - a.x, dz = w.z - a.z;
    const d = hypot(dx, dz);
    if (d < 0.5) {
      const r = 6 * Math.sqrt(rng()), t = rng() * TAU;
      Object.assign(w, { x: r * cos(t), z: r * sin(t), wait: 0.5 + 2 * rng() });
      return still;
    }
    return { x: (dx / d) * 0.5, z: (dz / d) * 0.5, button: false };
  }

  // The charge whose lunge goes d (from a run-up of `run` along it).
  function chargeFor(d, run = 0) {
    for (let c = 0; c <= 1; c += 0.05) if (travel(c, run) >= d) return c;
    return 1;
  }

  // A bot's stick: its wanted pace and way (move, as a share of top speed)
  // taken as the velocity it wants, and pushed for by what it's short of,
  // so it brakes and corrects a slide instead of pushing on through it.
  const ARRIVE_T = 0.12; // seconds it means to get there in
  function arrive(a, move) {
    const top = ACC / DRAG_GLIDE;
    const ex = (move.x * top - a.vx) / (ACC * ARRIVE_T);
    const ez = (move.z * top - a.vz) / (ACC * ARRIVE_T);
    const l = Math.max(1, hypot(ex, ez));
    return { x: ex / l, z: ez / l, button: false };
  }

  // An apple winding up or lunging with a at the end of its aim.
  function threatTo(round, a) {
    for (const o of round.apples) {
      if (o === a || !o.alive || (!winding(o) && o.state !== "lunge")) continue;
      const wx = a.x - o.x, wz = a.z - o.z;
      const along = wx * o.fx + wz * o.fz;
      const side = Math.abs(wx * o.fz - wz * o.fx);
      const run = winding(o) ? Math.max(0, o.vx * o.fx + o.vz * o.fz) : 0;
      if (along > 0 && along < travel(1, run) + R && side < 2 * R + 0.2) return o;
    }
    return null;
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
    for (let k = 0; k < 60 * 30 && !round.over; k++) {
      press();
      round.step(inputs());
      for (const a of round.apples) mix(a.x), mix(a.z), mix(a.y), mix(a.state);
    }
    mix(round.winner);
  }

  // The lists online3d.js mirrors (sumo-online.js), the server's too (sims/sumo.ts), by
  // index: an apple's states, and what m3 brings of yours.
  const STATES = ["free", "wind", "lunge", "recover", "stun", "fall", "out", "swipe"];
  const ME = ["x", "z", "vx", "vz", "fx", "fz", "st", "charge", "cool", "lv", "stunT", "landed", "held", "runV"];

  const Rules = { Round, DT, N, R, LEAD, WIND_MIN, RINGS, CORE_R, WARN, GROUND_Y, LEVELS, travel, winding, lungeV, mulberry32, fingerprint, STATES, ME };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else window.StumpSumo = { Rules };
})();
