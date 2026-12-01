// Stump Sumo: ten apples on the sawn top of a huge old stump in an orchard,
// shoving each other off it (Mario Party's Bumper Balls). Hold the button to
// wind up a lunge, let go to charge; one that lands sends the other apple
// flying, one that misses can carry you over the edge. The stump's outer
// rings crack off piece by piece as the round goes on. The last apple on it
// wins.

// The rules (apples, the stump, bots) come first and touch neither Babylon
// nor the page, so they run headless in node (module.exports); the drawing
// after them only when there's a BABYLON. Needs common.js, grass.js and arena3d.js.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // The stump's top is the plane y = 0, x right and z away from the camera.

  const DT = 1 / 60;
  const N = 10;
  const R = 0.85; // an apple, as a circle (common.js APPLE_R)
  const LEAD = 3; // seconds of 3-2-1 before anyone moves
  const SPAWN_R = 5.6;

  // Moving: pushed by the stick, slowed by the wood. A little slidey: the
  // speed takes about a third of a second to come and go.
  const ACC = 19;
  const DRAG = 3.2; // 1/s; top speed ACC / DRAG
  const BUMP_E = 0.5; // how bouncy two apples are, walking into each other
  const FLY_E = 0.15; // …and with one of them knocked flying: they share it, no billiards

  // The lunge: hold to wind up (slowed to a crawl, aiming with the stick),
  // let go to charge. Its speed from how long it was wound; it carries you
  // with no steering for LUNGE_T, then you get your feet back over RECOVER_T.
  const WIND_MIN = 0.25; // seconds held before it starts to build (let go sooner: no lunge)
  const FEINT = true;
  const FEINT_COOL = 0.3; // after letting go too soon, before the next wind-up
  const WIND_FULL = 0.6; // …and then to full
  const WIND_SLOW = 0.3; // what's left of your pace meanwhile
  const LUNGE_V = [5, 16]; // its speed, untwound to full
  const LUNGE_T = 0.4;
  const LUNGE_DRAG = 3.5;
  const RECOVER_T = 0.6; // after a miss
  const RECOVER_HIT = 0.25; // after one that landed
  const RECOVER_GRIP = 0.3; // of your pace, getting your feet back
  const COOL_T = 1; // after that, before the next wind-up
  // A lunge that lands: the one hit flies off the way it was going, as fast
  // as KNOCK of the lunge, and can't steer for up to STUN_T (a full lunge's
  // worth); the lunger stops dead.
  const KNOCK = 0.45;
  const STUN_T = 0.45;
  const PLANT = 0.15; // what the lunger keeps of its speed
  const CLASH_V = 7; // two lunges head on: both bounce back this fast…
  const CLASH_WIN = 1.4; // …unless one's this much the faster: it lands
  // An apple winding up (squashed back) or getting its feet back after a
  // miss is off balance: a lunge that lands on it knocks it this much
  // further. So a lunge at nothing is an opening for whoever's watching.
  const OFF_BALANCE = 1.5;
  // And every lunge an apple takes bruises it: each one sends it this much
  // further the next time, so there's no sitting in the middle soaking them up.
  const BRUISE = 0.03;
  // And lunging tires you: a lunge sends whoever it lands on less far the
  // sooner it comes after your last (down to TIRED of the way, straight
  // after; all of it from TIRE_T on), so jabbing away at whoever's near
  // doesn't pay; a lunge picked with care does.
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

  // An apple's look as bots see it: where its lunge would carry it.
  const lungeV = (charge) => LUNGE_V[0] + (LUNGE_V[1] - LUNGE_V[0]) * charge;
  const travel = (charge) => {
    const v = lungeV(charge);
    const k = Math.exp(-LUNGE_DRAG * LUNGE_T);
    return (v / LUNGE_DRAG) * (1 - k) + (v * k) / DRAG;
  };

  const offBalance = (a) => a.state === "wind" || (a.state === "recover" && !a.landed);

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
  const angleOf = (x, z) => ((Math.atan2(z, x) % TAU) + TAU) % TAU;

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
      this.heart = { x: PITH * Math.cos(h), z: PITH * Math.sin(h) };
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
        const x = SPAWN_R * Math.cos(a);
        const z = SPAWN_R * Math.sin(a);
        return {
          i,
          x, z, vx: 0, vz: 0, y: 0, vy: 0,
          fx: -x / SPAWN_R, fz: -z / SPAWN_R, // facing: the middle
          state: "free", // free, wind, lunge, recover, stun, fall, out
          st: 0, // seconds in that state
          charge: 0,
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
      const r = Math.hypot(dx, dz);
      if (r <= CORE_R) return r <= this.coreR;
      const p = this.pieceAt(x, z);
      return !!p && p.state !== "gone";
    }

    // The ring piece at (x, z), if it's over one.
    pieceAt(x, z) {
      const dx = x - this.heart.x, dz = z - this.heart.z;
      const r = Math.hypot(dx, dz);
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
    // (A round played straight through, as headless, never comes here.)
    lobby(inputs = []) {
      this.turn = ((this.turn || 0) + 1) % N;
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N];
        this._move(a, a.bot ? wander(this, a) : inputs[a.i] || { x: 0, z: 0, button: false });
      }
      this._collide();
      const edge = RINGS[0].r - R;
      for (const a of this.apples) {
        const d = Math.hypot(a.x, a.z);
        if (d <= edge) continue;
        const ux = a.x / d, uz = a.z / d;
        const out = a.vx * ux + a.vz * uz;
        a.x = ux * edge;
        a.z = uz * edge;
        if (out > 0) (a.vx -= out * ux), (a.vz -= out * uz);
      }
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
      const len = Math.hypot(input.x, input.z);
      let grip = 1;
      if (a.state === "free" && input.button && a.cool <= 0 && !this.over) this._set(a, "wind");
      if (a.state === "wind") {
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
        } else if (!input.button) {
          a.lv = lungeV(a.charge);
          a.vx = a.fx * a.lv;
          a.vz = a.fz * a.lv;
          this.events.push({ type: "lunge", i: a.i, charge: a.charge }); // (before _set lets the charge go)
          this._set(a, "lunge");
          a.landed = false;
          a.punch = punchOf(a, this.t);
          a.lungedAt = this.t;
          return this._slide(a, LUNGE_DRAG);
        }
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
      if (this.over) grip = 0;
      a.vx += input.x * ACC * grip * DT;
      a.vz += input.z * ACC * grip * DT;
      if (a.state !== "wind" && len > 0.2 && grip > 0) {
        a.fx = input.x / len;
        a.fz = input.z / len;
      }
      this._slide(a, DRAG);
    }

    _slide(a, drag) {
      const k = Math.exp(-drag * DT);
      a.vx *= k;
      a.vz *= k;
      a.x += a.vx * DT;
      a.z += a.vz * DT;
    }

    _set(a, state) {
      a.state = state;
      a.st = 0;
      if (state !== "wind") a.charge = 0;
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
          const d = Math.hypot(nx, nz);
          if (d >= 2 * R || d === 0) continue;
          nx /= d;
          nz /= d;
          // Apart, half each.
          const push = (2 * R - d) / 2;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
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
            const e = a.state === "stun" || b.state === "stun" ? FLY_E : BUMP_E;
            const j = ((1 + e) * closing) / 2;
            a.vx -= j * nx;
            a.vz -= j * nz;
            b.vx += j * nx;
            b.vz += j * nz;
            // A shove counts as a knock if it's the harder one.
            if (closing > 2) {
              const aOn = a.vx * nx + a.vz * nz + j > -(b.vx * nx + b.vz * nz) + j ? a : b;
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
      const along = Math.max(0, a.vx * nx + a.vz * nz);
      const v = KNOCK * along * a.punch * (offBalance(b) ? OFF_BALANCE : 1) * (1 + BRUISE * b.bruises);
      b.bruises++;
      const bn = b.vx * nx + b.vz * nz;
      b.vx += nx * (v - Math.min(bn, v));
      b.vz += nz * (v - Math.min(bn, v));
      a.vx *= PLANT;
      a.vz *= PLANT;
      this._set(a, "recover");
      a.landed = true;
      this._set(b, "stun");
      b.stunT = STUN_T * Math.min(1, v / (KNOCK * LUNGE_V[1])); // a tap's a shove, no more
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
      if (going.length && going.length >= this.left) {
        going.sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z));
        going.shift(); // stays up, and wins
      }
      const place = this.left;
      for (const a of going) {
        const piece = this.pieceAt(a.x, a.z);
        const recent = a.by && this.t - a.by.t < 2 ? a.by : null;
        a.cause = recent ? recent.how : a.state === "lunge" || a.state === "recover" ? "own lunge" : piece && this.t - piece.crackAt - WARN < 2 * DT ? "crack" : "walked";
        a.killer = recent ? recent.j : -1;
        this._set(a, "fall");
        a.alive = false;
        a.place = place;
        this.left--;
        this.events.push({ type: "fall", i: a.i, place });
      }
      if (this.left <= 1 && !this.over) {
        const w = this.apples.find((a) => a.alive);
        w.place = 1;
        this.winner = w.i;
        this.over = true;
        this.events.push({ type: "win", i: w.i });
      }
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
  // of the way of a lunge being wound up at it. Levels differ in how often
  // they look, how well they aim and judge reach, how much room they leave
  // the edge and how often they dodge. Normal (the default) is about as
  // quick and as rough as someone playing casually on a phone, who should
  // win about one round in ten against nine of them; Hard is for the good.

  const LEVELS = [
    { think: 0.4, aim: 0.3, pace: 0.7, margin: 1.2, dodge: 0.2, reach: 0.75, crackSeen: 1.2, lead: 0, risk: 0.5, edgeEye: 1.5, wary: false, heart: 0 },
    { think: 0.4, aim: 0.3, pace: 0.9, margin: 1.5, dodge: 0.4, reach: 0.85, crackSeen: 1.2, lead: 0.3, risk: 0.35, edgeEye: 1, wary: false, heart: 0.5 },
    { think: 0.1, aim: 0.05, pace: 1, margin: 1.9, dodge: 0.9, reach: 1.05, crackSeen: 0, lead: 1, risk: 0.1, edgeEye: 0.7, wary: true, heart: 1 },
  ];

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, next: rng() * 0.3, move: { x: 0, z: 0 }, hold: false, want: 0, target: -1, dodgeT: 0 };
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
      const ax = Math.cos((k * TAU) / 12);
      const az = Math.sin((k * TAU) / 12);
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
    const steer = () => ({ x: b.move.x, z: b.move.z, button: b.hold });
    if (a.state === "wind") {
      // Aim as it winds, and let go once wound enough.
      const t = round.apples[b.target];
      if (t && t.alive) {
        const lead = p.lead * 0.25;
        const dx = t.x + t.vx * lead - a.x;
        const dz = t.z + t.vz * lead - a.z;
        const d = Math.hypot(dx, dz);
        const err = b.err || 0;
        const c = Math.cos(err), s = Math.sin(err);
        b.move = { x: ((dx * c - dz * s) / d) * 0.3, z: ((dx * s + dz * c) / d) * 0.3 };
        b.want = Math.min(1, Math.max(b.want, chargeFor(d / p.reach)));
      }
      b.hold = (a.st < WIND_MIN + DT || a.charge < b.want) && a.st < WIND_MIN + WIND_FULL + 0.3;
      // A dodge beats finishing the wind-up, for a bot that sees it coming.
      return steer();
    }
    if (b.next > 0) return steer();
    b.next = p.think * (0.7 + 0.6 * b.rng());
    b.hold = false;
    if (a.state !== "free" && a.state !== "recover") return steer();

    const room = edgeRoom(round, a.x, a.z, p);
    // In: to the middle of what's left, or for a bot that can read the
    // rings, the heart.
    // (A share of a level's bots, `heart`, can read them; the rest go by
    // the middle of what's left, so neither spot is left to whoever stands
    // there.)
    const mid = ((a.i * 0.618) % 1) < p.heart ? round.heart : round.middle();
    const r = Math.hypot(mid.x - a.x, mid.z - a.z) || 1;
    const inward = { x: (mid.x - a.x) / r, z: (mid.z - a.z) / r };
    let mx = 0, mz = 0;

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

    // Too near an edge (and sliding towards it): back to the middle.
    const ahead = { x: a.x + a.vx * 0.35, z: a.z + a.vz * 0.35 };
    if (room < p.margin || !safe(round, ahead.x, ahead.z, p)) {
      b.move = { x: inward.x * p.pace, z: inward.z * p.pace };
      return steer();
    }

    // A target: near, near an edge, bruised, off balance.
    let best = null, bestScore = Infinity;
    for (const o of round.apples) {
      if (o === a || !o.alive || o.state === "fall") continue;
      const d = Math.hypot(o.x - a.x, o.z - a.z);
      const score = d + p.edgeEye * edgeRoom(round, o.x, o.z, p) - 0.8 * o.bruises - (offBalance(o) ? 3 : 0) + (o.i === b.target ? -1 : 0);
      if (score < bestScore) (bestScore = score), (best = o);
    }
    if (!best) {
      b.move = { x: inward.x * 0.3, z: inward.z * 0.3 };
      return steer();
    }
    b.target = best.i;
    const dx = best.x - a.x, dz = best.z - a.z;
    const d = Math.hypot(dx, dz);
    const ux = dx / d, uz = dz / d;
    // Where a knock along a→target would put it, and where a miss would put us.
    const tr = Math.hypot(best.x - mid.x, best.z - mid.z) || 1;
    const outx = (best.x - mid.x) / tr, outz = (best.z - mid.z) / tr;
    const lined = ux * outx + uz * outz; // 1: pushing it straight out
    const charge = chargeFor(d / p.reach + 0.6);
    const reach = travel(1) * p.reach;
    const miss = { x: a.x + ux * travel(charge), z: a.z + uz * travel(charge) };
    const missSafe = safe(round, miss.x, miss.z, p);
    const open = offBalance(best);
    const knock = (KNOCK * lungeV(charge) * punchOf(a, round.t) * (open ? OFF_BALANCE : 1) * (1 + BRUISE * best.bruises)) / DRAG;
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
      const gm = Math.hypot(gx - mid.x, gz - mid.z);
      if (gm > hold) (gx = mid.x + ((gx - mid.x) * hold) / gm), (gz = mid.z + ((gz - mid.z) * hold) / gm);
    }
    let wx = gx - a.x, wz = gz - a.z;
    const wl = Math.hypot(wx, wz) || 1;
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
    const d = Math.hypot(dx, dz);
    if (d < 0.5) {
      const r = 6 * Math.sqrt(rng()), t = rng() * TAU;
      Object.assign(w, { x: r * Math.cos(t), z: r * Math.sin(t), wait: 0.5 + 2 * rng() });
      return still;
    }
    return { x: (dx / d) * 0.5, z: (dz / d) * 0.5, button: false };
  }

  // The charge whose lunge goes d.
  function chargeFor(d) {
    for (let c = 0; c <= 1; c += 0.05) if (travel(c) >= d) return c;
    return 1;
  }

  // An apple winding up or lunging with a at the end of its aim.
  function threatTo(round, a) {
    for (const o of round.apples) {
      if (o === a || !o.alive || (o.state !== "wind" && o.state !== "lunge")) continue;
      const wx = a.x - o.x, wz = a.z - o.z;
      const along = wx * o.fx + wz * o.fz;
      const side = Math.abs(wx * o.fz - wz * o.fx);
      if (along > 0 && along < travel(1) + R && side < 2 * R + 0.2) return o;
    }
    return null;
  }

  const Rules = { Round, DT, N, R, LEAD, RINGS, CORE_R, WARN, GROUND_Y, LEVELS, travel, lungeV, mulberry32 };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  if (typeof BABYLON === "undefined") return;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "stump sumo";
  const HOW_TO = "knock them off the stump!";
  const KEYS = "WASD or arrows to move · hold Space, let go to lunge";
  const GESTURES = "drag to move · tap to shove\nhold, pull back and let go to lunge"; // on a touch screen (arena3d.js Stick)
  const LOBBY_TIME = 8; // seconds on the stump, nothing cracking, before the round (royale.js's)
  const GO_T = 0.6; // "go!" up this long as it starts (royale.js GO_BANNER_TIME)
  const PITCH = 1; // the camera, looking down this far from level (radians)
  const FOV = 0.8;
  const TOP_ROOM = 0.8; // of the screen's top half kept for the stump (the HUD over the rest)
  const SIDE_ROOM = 0.94;
  const ZOOM = 1.5; // 1/s, the camera easing in as the stump shrinks
  const FALL_IN = 1.1; // seconds of the camera tipping down from the sky, coming in
  const OVER_WAIT = 1; // before a tap plays again
  const DROP_GAP = 0.12; // seconds between apples dropping onto the stump, in the lobby
  const CRACK = new BABYLON.Color3(0.15, 0.03, 0);
  const lerp = (a, b, t) => a + (b - a) * t;

  // The stump is stump.glb, the foot of Apple Toss's tree, big: its bark's edge is the outermost ring's, its top the plane y = 0,
  // its roots' flare going into the ground (GROUND_Y). Its shape as modelled (it's
  // round): the bark, from the flare up to the top, as [radius, height, the
  // bark texture's v], and its normals there (out, up); the cut top's edge,
  // inside a lip of bark; how wide its dark rings are. Each round it's cut
  // up into that round's rings (pieceShape), in its own materials.
  const STUMP_K = RINGS[0].r / 3.5;
  const STUMP_H = 1.5;
  const BARK = [[4.6, 0, 1], [3.96, 0.71, 0.913], [3.5, 1.5, 0.816]];
  const BARK_N = [[0.74, 0.67], [0.8, 0.59], [0.86, 0.5]];
  const CUT_R = 3.22;
  const BAND = 0.18;
  const FOOT = -STUMP_H * STUMP_K;
  const BARK_U = 3 / TAU; // the bark texture's u, a radian round
  const [M_BARK, M_CUT, M_SHADE, M_RING, M_TORN] = [0, 1, 2, 3, 4]; // its materials (Sumo._stumpLook)

  // How far out the bark is at height y (0 at the top, down to FOOT).
  function barkR(y) {
    const h = y / STUMP_K + STUMP_H;
    for (let j = 1; j < BARK.length; j++) {
      if (h <= BARK[j][1]) return STUMP_K * lerp(BARK[j - 1][0], BARK[j][0], (h - BARK[j - 1][1]) / (BARK[j][1] - BARK[j - 1][1]));
    }
    return STUMP_K * BARK[BARK.length - 1][0];
  }

  // One ring's piece of the stump (or the core: ring RINGS.length), as
  // plain triangles round its own top middle, in groups by material: its
  // top the cut wood (every other ring a touch darker), with a dark ring
  // at its edge as the model's; the outermost ring's top a lip of bark at
  // the edge, and its outside the model's bark, down the flare; inside
  // and between pieces, wood broken open. Angles are round the heart.
  function pieceShape(round, k, a0, a1) {
    const heart = round.heart;
    const core = k === RINGS.length;
    const steps = Math.max(2, Math.ceil((a1 - a0) / 0.1));
    // How far from the heart, at angle a, a circle's edge is.
    const reach = (c, a) => {
      const ux = Math.cos(a), uz = Math.sin(a);
      const wx = heart.x - c.x, wz = heart.z - c.z;
      const b = wx * ux + wz * uz;
      return -b + Math.sqrt(b * b - (wx * wx + wz * wz - c.r * c.r));
    };
    const outer = (a) => reach(round.circles[k], a);
    const inner = (a) => (core ? 0 : reach(round.circles[k + 1], a));
    const lip = (a) => reach({ x: 0, z: 0, r: CUT_R * STUMP_K }, a);
    const at = (a, r, y) => [heart.x + r * Math.cos(a), y, heart.z + r * Math.sin(a)];
    // Its top middle, which it's drawn round, so it can tip about it.
    const am = (a0 + a1) / 2;
    const mid = core ? [heart.x, 0, heart.z] : at(am, (inner(am) + outer(am)) / 2, 0);
    // The bark at angle t round the stump's middle, at point j of its shape.
    const bark = (t, j) => [STUMP_K * BARK[j][0] * Math.cos(t), (BARK[j][1] - STUMP_H) * STUMP_K, STUMP_K * BARK[j][0] * Math.sin(t)];
    const groups = Array.from({ length: 5 }, () => ({ pos: [], nor: [], uv: [] }));
    const tri = (g, vs, ns, uvs) => {
      const G = groups[g];
      // No normals given: the triangle's own, facing out of the piece
      // (away from its top middle). (Both sides are drawn, lit by these.)
      if (!ns) {
        const [p, q, r] = vs;
        const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const out = [0, 1, 2].reduce((d, c) => d + n[c] * ((p[c] + q[c] + r[c]) / 3 - mid[c]), 0);
        const l = (out < 0 ? -1 : 1) * (Math.hypot(...n) || 1);
        ns = [0, 1, 2].map(() => n.map((c) => c / l));
      }
      for (let i = 0; i < 3; i++) {
        G.pos.push(...vs[i]);
        G.nor.push(...ns[i]);
        G.uv.push(...(uvs ? uvs[i] : [0.5, 0.5]));
      }
    };
    const quad = (g, vs, ns, uvs) => {
      const pick = (arr, ids) => arr && ids.map((i) => arr[i]);
      tri(g, pick(vs, [0, 1, 2]), pick(ns, [0, 1, 2]), pick(uvs, [0, 1, 2]));
      tri(g, pick(vs, [0, 2, 3]), pick(ns, [0, 2, 3]), pick(uvs, [0, 2, 3]));
    };
    const UP = [0, 1, 0];
    const top = (g, a, b, ra, rb, rc, rd) => quad(g, [at(a, ra, 0), at(b, rb, 0), at(b, rc, 0), at(a, rd, 0)], [UP, UP, UP, UP]);
    const angle = (a) => Math.atan2(at(a, outer(a), 0)[2], at(a, outer(a), 0)[0]); // round the middle, of its edge at a
    const cut = k % 2 ? M_SHADE : M_CUT;
    let tp = angle(a0);
    for (let j = 0; j < steps; j++) {
      const p = a0 + ((a1 - a0) * j) / steps;
      const q = a0 + ((a1 - a0) * (j + 1)) / steps;
      const [po, qo, pi, qi] = [outer(p), outer(q), inner(p), inner(q)];
      if (k === 0) {
        // The top: cut wood, then the lip of bark; the outside the bark,
        // down the flare to its foot.
        top(cut, p, q, pi, qi, lip(q), lip(p));
        top(M_BARK, p, q, lip(p), lip(q), qo, po);
        let tq = angle(q);
        tq = tp + Math.atan2(Math.sin(tq - tp), Math.cos(tq - tp));
        for (let s = BARK.length - 1; s > 0; s--) {
          const n = (t, s) => [BARK_N[s][0] * Math.cos(t), BARK_N[s][1], BARK_N[s][0] * Math.sin(t)];
          const uv = (t, s) => [BARK_U * t, BARK[s][2]];
          quad(M_BARK, [bark(tp, s), bark(tq, s), bark(tq, s - 1), bark(tp, s - 1)], [n(tp, s), n(tq, s), n(tq, s - 1), n(tp, s - 1)], [uv(tp, s), uv(tq, s), uv(tq, s - 1), uv(tp, s - 1)]);
        }
        tp = tq;
      } else {
        // The top: cut wood, then the dark ring at its edge; the outside
        // broken open (seen once the ring outside it's gone).
        const band = Math.min(BAND * STUMP_K, (po - pi) / 4);
        top(cut, p, q, pi, qi, qo - band, po - band);
        top(M_RING, p, q, po - band, qo - band, qo, po);
        quad(M_TORN, [at(p, po, 0), at(q, qo, 0), at(q, qo, FOOT), at(p, po, FOOT)]);
      }
      if (!core) quad(M_TORN, [at(p, pi, 0), at(q, qi, 0), at(q, qi, FOOT), at(p, pi, FOOT)]);
    }
    // Its ends, broken open: the outermost ring's out to the bark's shape.
    if (!core) {
      for (const a of [a0, a1]) {
        const i0 = at(a, inner(a), 0);
        const t = angle(a);
        const rim = k === 0 ? BARK.map((_, s) => bark(t, BARK.length - 1 - s)) : [at(a, outer(a), 0), at(a, outer(a), FOOT)];
        const edge = [...rim, at(a, inner(a), FOOT)];
        for (let s = 0; s + 1 < edge.length; s++) tri(M_TORN, [i0, edge[s], edge[s + 1]]);
      }
    }
    for (const G of groups) for (let i = 0; i < G.pos.length; i += 3) for (let c = 0; c < 3; c++) G.pos[i + c] -= mid[c];
    return { groups, mid };
  }

  class Sumo {
    static async create(engine, canvas) {
      const sumo = new Sumo(engine, canvas);
      await sumo._init();
      return sumo;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.jolt = new Jolt();
      // Hold still to wind up, pull back to aim, let go to lunge; a tap
      // holds the button long enough for the smallest lunge.
      this.stick = new Stick(canvas, { hold: true, sling: true, minHold: WIND_MIN + 2 * DT });
      this.shake = 0;
      this.clock = 0;
      this.acc = 0;
      this.pieceViews = [];
      this.puffs = [];
      this.view = { x: 0, z: 0, r: RINGS[0].r + 1 };
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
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
      const [apple, tree, stump] = await Promise.all([
        BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "apple.glb", scene),
        BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "tosstree.glb", scene),
        BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "stump.glb", scene),
        this.burst.preload(),
      ]);
      this._buildOrchard(tree);
      this._stumpLook(stump);
      this._buildMarks();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, fewer pixels.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.sumo = this; // handy for debugging in the console
    }

    // The orchard round the stump: grass (grass.js: tufts, as it says for
    // a steep camera, swaying in a breeze) from the stump's foot out, and
    // apple trees round about, as tall as Apple Toss's against an apple
    // (some fifteen to twenty apples), far enough back that the camera's
    // never in one. The trees are one tree drawn thirty times (instances:
    // a draw for each of its parts, not for each tree, and only the trees
    // in view, most of them out of it, each some 70k vertices).
    _buildOrchard(tree) {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateGround("ground", { width: 400, height: 400 }, scene);
      ground.position.y = GROUND_Y;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      this.grass = Grass.field(scene, { y: GROUND_Y, r0: barkR(GROUND_Y) - 0.3, r1: 30 });
      const far = new Float32Array(16 * 15000);
      for (let i = 0; i < 15000; i++) {
        const r = Math.sqrt(lerp(30 * 30, 110 * 110, Math.random()));
        const a = TAU * Math.random();
        Grass.blade(far, i, r * Math.cos(a), GROUND_Y, r * Math.sin(a), 0.18 + 0.08 * Math.random(), 0.5 + 0.4 * Math.random());
      }
      this.grass.addLayer(far, 1);
      // Where the trees stand: two rounds, staggered.
      const places = [];
      for (let i = 0; i < 30; i++) {
        const outer = i >= 13;
        const k = outer ? i - 13 : i;
        const n = outer ? 17 : 13;
        const a = ((k + (outer ? 0.5 : 0)) / n) * TAU + 0.15 * Math.sin(i * 7);
        const r = (outer ? 66 : 48) + 6 * ((i * 0.618) % 1);
        const size = 1.2 + 0.4 * ((i * 0.37) % 1); // (the tree is 27 high as modelled, an apple 2.5)
        places.push({ size, yaw: a * 5, at: new V3(r * Math.cos(a), GROUND_Y, r * Math.sin(a)) });
      }
      const root = tree.instantiateModelsToScene((n) => `tree_${n}`, false).rootNodes[0];
      root.computeWorldMatrix(true);
      for (const m of root.getChildMeshes(false)) {
        if (!m.getTotalVertices()) continue;
        m.setParent(null);
        m.bakeCurrentTransformIntoVertices();
        m.isPickable = false;
        m.isVisible = false; // (drawn only as its instances)
        places.forEach(({ size, yaw, at }, k) => {
          const inst = m.createInstance(`${m.name}_${k}`);
          inst.position.copyFrom(at);
          inst.rotation.y = yaw;
          inst.scaling.setAll(size);
          inst.isPickable = false;
          inst.freezeWorldMatrix(); // (they never move)
        });
      }
      root.dispose();
    }

    // stump.glb's materials, for the stump's pieces (_buildStump): its bark,
    // its cut top (and a touch darker), its dark rings; and wood broken
    // open, the cut's, lighter. (The model itself isn't drawn whole.)
    _stumpLook(container) {
      container.addAllToScene();
      for (const m of container.meshes) m.setEnabled(false);
      // (Copies lit by the normals as given, both sides: the model's light
      // its back faces as their backs, and these pieces aren't the model's
      // way round.)
      const mat = (name) => {
        const m = container.materials.find((m) => m.name === name).clone(`sumo_${name}`);
        m.twoSidedLighting = false;
        return m;
      };
      const cut = mat("tt_cut");
      const shade = cut.clone("tt_cut_shade");
      shade.albedoColor = cut.albedoColor.scale(0.93);
      const torn = cut.clone("tt_torn");
      torn.albedoColor = new BABYLON.Color3(0.8, 0.62, 0.4);
      const mats = [];
      [mats[M_BARK], mats[M_CUT], mats[M_SHADE], mats[M_RING], mats[M_TORN]] = [mat("tt_bark"), cut, shade, mat("tt_cut_ring"), torn];
      this.stumpMat = new BABYLON.MultiMaterial("stump", this.scene);
      this.stumpMat.subMaterials = mats;
    }

    // What's drawn on the stump: a shadow under each apple, the arrow of a
    // lunge being wound, the ring under yours, the puffs of a hit or a
    // thump on the grass.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.isVisible = false;
      // An arrow along +z, 0 to 1 long.
      const arrow = new BABYLON.Mesh("arrow", scene);
      const data = new BABYLON.VertexData();
      data.positions = [-0.18, 0, 0, 0.18, 0, 0, 0.18, 0, 0.62, -0.18, 0, 0.62, -0.45, 0, 0.62, 0.45, 0, 0.62, 0, 0, 1];
      data.indices = [0, 2, 1, 0, 3, 2, 4, 6, 5];
      data.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
      data.applyToMesh(arrow);
      const am = new BABYLON.StandardMaterial("arrowMat", scene);
      am.disableLighting = true;
      am.emissiveColor = new BABYLON.Color3(1, 1, 1);
      am.alpha = 0.75;
      am.backFaceCulling = false;
      arrow.material = am;
      arrow.isVisible = false;
      this.arrow = arrow;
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

    // An apple, as Royale's: the model (squashed from its feet), its own
    // face, its shadow and its arrow; yours with the yellow cone over it.
    _addApple(container, i) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`sumo${i}`, scene);
      const yaw = new BABYLON.TransformNode(`sumoYaw${i}`, scene);
      const lean = new BABYLON.TransformNode(`sumoLean${i}`, scene);
      const squash = new BABYLON.TransformNode(`sumoSquash${i}`, scene);
      yaw.parent = node;
      lean.parent = yaw;
      squash.parent = lean;
      const inst = container.instantiateModelsToScene((n) => `s${i}_${n}`, false);
      const root = inst.rootNodes[0];
      root.parent = squash;
      for (const ag of inst.animationGroups) ag.stop();
      const idle = inst.animationGroups.find((ag) => /idle/i.test(ag.name));
      if (idle) {
        idle.start(true, 1.8 + 0.5 * Math.random());
        idle.goToFrame(idle.from + Math.random() * (idle.to - idle.from));
      }
      const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
      const v = {
        i, node, yaw, lean, squash, root, body,
        red: body.material,
        face: new Face(root, this.faces, `sumoFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`shadow${i}`), { rotation: new V3(Math.PI / 2, 0, 0) }),
        arrow: this.arrow.createInstance(`arrow${i}`),
        tall: 1, tallV: 0, tilt: 0, heading: 0, hurt: 0, hop: 0,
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
      document.getElementById("soloHud").textContent = "";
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

    // A new round, from its lobby: everyone dropping onto the stump, free
    // to mill about (the stump holding them) till it starts.
    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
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
        v.tallV = v.tilt = v.hurt = 0;
        v.node.setEnabled(true);
        v.shadow.setEnabled(true);
        v.root.setEnabled(true);
        v.face.set(null);
        v.drop.start(DROP_FROM + 3);
        v.dropAt = DROP_GAP * ((i * 3) % N); // not round in order
        v.out = false;
      });
      this._buildStump();
      const m = this.round.middle();
      this.view = { x: m.x, z: m.z, r: m.r + 1.2 };
      for (const p of this.puffs) p.mesh.setEnabled(false);
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      if (this.active) showBanner(`${NAME}\n${HOW_TO}\n${touch ? GESTURES : KEYS}`, true);
      this._hud();
    }

    // The stump for this round's rings (the heart moves round to round).
    _buildStump() {
      for (const pv of this.pieceViews) if (pv.mesh) pv.mesh.dispose();
      if (this.core) this.core.dispose();
      const r = this.round;
      this.pieceViews = r.pieces.map((piece) => {
        const { groups, mid } = pieceShape(r, piece.ring, piece.a0, piece.a1);
        return { piece, groups, home: new V3(...mid), mesh: null, vy: 0, tip: 0, gone: false, landed: false };
      });
      const core = pieceShape(r, RINGS.length, 0, TAU);
      this.core = this._stumpMesh("core", [{ groups: core.groups, at: [0, 0, 0] }]);
      this.core.position.set(...core.mid);
      this._wholeStump();
    }

    // The pieces still whole, as one mesh (a draw for each material, not
    // for each piece): made again as each comes loose and gets its own.
    _wholeStump() {
      if (this.whole) this.whole.dispose();
      const whole = this.pieceViews.filter((pv) => !pv.mesh);
      this.whole = whole.length ? this._stumpMesh("stump", whole.map((pv) => ({ groups: pv.groups, at: pv.home.asArray() }))) : null; // (none once they've all come loose)
    }

    // A mesh of pieces of the stump (pieceShape's groups, each moved by
    // `at`), in a part for each of stump.glb's materials.
    _stumpMesh(name, shapes) {
      const pos = [], nor = [], uv = [], parts = [];
      for (let m = 0; m < 5; m++) {
        const from = pos.length / 3;
        for (const { groups, at } of shapes) {
          const g = groups[m];
          for (let i = 0; i < g.pos.length; i++) pos.push(g.pos[i] + at[i % 3]);
          for (const n of g.nor) nor.push(n);
          for (const u of g.uv) uv.push(u);
        }
        parts.push([m, from, pos.length / 3 - from]);
      }
      const mesh = new BABYLON.Mesh(name, this.scene);
      const data = new BABYLON.VertexData();
      Object.assign(data, { positions: pos, normals: nor, uvs: uv, indices: Array.from({ length: pos.length / 3 }, (_, i) => i) });
      data.applyToMesh(mesh);
      mesh.subMeshes = [];
      for (const [m, from, n] of parts) if (n) new BABYLON.SubMesh(m, from, n, from, n, mesh);
      mesh.material = this.stumpMat;
      mesh.isPickable = false;
      mesh.overlayColor = CRACK;
      return mesh;
    }

    // Royale's status line, top left (royale.js _updateHUD, _aliveStatus).
    _hud() {
      const el = document.getElementById("hud");
      const left = this.round.left;
      let text = "";
      if (!this.active) text = "";
      else if (this.online) text = this.online.status();
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(this.lobbyT))}`;
      else if (this.state === "play") text = this.youOut ? `you're out · ${left} left` : `${left} apples left`;
      if (el.textContent !== text) el.textContent = text;
    }

    // ─── A frame ─────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      this.grass.update(dt, 1 + 0.5 * Math.sin(0.25 * this.clock) + 0.3 * Math.sin(0.61 * this.clock)); // a breeze, rising and falling
      const r = this.round;
      if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else if (this.state === "lobby" || this.state === "play") {
        const s = this.stick.read();
        const you = [{ x: s.x, z: s.y, button: s.button }];
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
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
            if (this.active) showBanner("go!");
          }
        } else if (this.goT > 0 && (this.goT -= dt) <= 0 && this.active && this.state === "play") showBanner("");
      } else {
        // Over: the rules run on for apples still falling and the winner's
        // last slide.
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
      this._drawStump(dt);
      this._drawPuffs(dt);
      this._aim(dt);
      this._hud();
      // The names under the apples, as Royale's.
      this.tags.update(this.apples.map((v) => (this.active && !v.out && v.node.position.y < 25 ? this.spots[v.i].copyFrom(v.node.position) : null)));
      // The grass giving way under an apple come down onto it.
      this.grass.press(this.apples.map((v) => (!v.out && r.apples[v.i].state === "fall" && v.node.position.y < GROUND_Y + 1.5 ? { x: v.node.position.x, y: GROUND_Y, z: v.node.position.z, r: 1.2 } : null)));
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "crack") {
          // (drawn by _drawStump)
        } else if (e.type === "lunge") {
          v.tallV += 4;
        } else if (e.type === "hit" || e.type === "clash") {
          const w = this.apples[e.j];
          w.hurt = 0.7;
          w.tallV -= 9;
          v.tallV -= 4;
          if (e.type === "clash") v.hurt = 0.5;
          const a = r.apples[e.i], b = r.apples[e.j];
          this._puff((a.x + b.x) / 2, 0.5, (a.z + b.z) / 2, 0.5, 1.6, 0.3);
          if (e.i === 0 || e.j === 0) {
            this.shake = Math.max(this.shake, e.j === 0 ? 0.03 : 0.015);
            navigator.vibrate?.(e.j === 0 ? 40 : 20); // and the phone, harder for the one hit
          }
        } else if (e.type === "bump") {
          this.apples[e.j].tallV -= 3;
        } else if (e.type === "fall") {
          v.face.set("woah");
          if (e.i === 0) {
            this.youOut = true;
            this.stick.enable(false);
            this.jolt.start();
          }
        } else if (e.type === "thump") {
          // Down on the grass: a puff of dust, and it bursts, as Royale's.
          const a = r.apples[e.i];
          this._puff(a.x, GROUND_Y + 0.05, a.z, 0.4, 3, 0.8);
          this._burst(v, a);
          v.node.setEnabled(false);
          v.shadow.setEnabled(false);
          v.out = true;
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
    _burst(v, a) {
      this.burst.burst({
        center: new V3(a.x, GROUND_Y + 0.6, a.z),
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
      let x = lerp(v.px, a.x, alpha);
      let z = lerp(v.pz, a.z, alpha);
      let y = a.y;
      // Going over the edge: down the bark's flare, not through it.
      if (a.state === "fall" && y < 0) {
        const d = Math.hypot(x, z);
        const rim = RINGS[0].r - 0.3;
        const p0 = d > RINGS[0].r - R && r.pieceAt((x / d) * rim, (z / d) * rim);
        const clear = barkR(y) + 0.9 * R * Math.min(1, -y / R);
        if (p0 && p0.state !== "gone" && d < clear) (x *= clear / d), (z *= clear / d);
      }
      // Dropping in, through the 3-2-1.
      if (this.state === "lobby" || v.drop.y > 0 || v.drop.t < 0.3) {
        if (LOBBY_TIME - this.lobbyT < v.dropAt) y = 30;
        else {
          const was = v.drop.landed;
          v.drop.update(dt);
          y = v.drop.y;
          if (!was && v.drop.landed) this._puff(x, 0.03, z, 0.6, 1.5, 0.25);
        }
      }
      v.node.position.set(x, y, z);

      // Turned the way it faces (its face is its -z).
      const want = Math.atan2(-a.fx, -a.fz);
      let d = want - v.heading;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      v.heading += d * (1 - Math.exp(-14 * dt));
      v.yaw.rotation.y = v.heading;

      // Squash: a spring for its height, aimed by what it's doing; a lean
      // back winding up, forward lunging; a hop as it walks.
      let tall = 1;
      let tilt = 0;
      const speed = Math.hypot(a.vx, a.vz);
      if (a.state === "wind") {
        tall = 1 - 0.32 * a.charge - 0.05;
        tilt = 0.12 + 0.3 * a.charge;
      } else if (a.state === "lunge") {
        tall = 1.12;
        tilt = -0.35;
      } else if (a.state === "stun") {
        tilt = 0.25 * Math.sin(a.st * 30);
      } else if (a.state === "fall") {
        tilt = v.tilt + 6 * dt;
      }
      v.tallV += (90 * (tall - v.tall) - 9 * v.tallV) * dt;
      v.tall += v.tallV * dt;
      if (a.state === "fall") v.tilt = tilt;
      else v.tilt += (tilt - v.tilt) * (1 - Math.exp(-12 * dt));
      const tl = v.tall * (this.state === "lobby" ? v.drop.tall : 1);
      const wide = 1 / Math.sqrt(Math.max(0.4, tl));
      v.squash.scaling.set(wide, tl, wide);
      v.lean.rotation.x = v.tilt;
      const walking = (a.state === "free" || a.state === "recover") && speed > 1.2 && a.y === 0;
      v.hop = walking ? v.hop + dt * (6 + speed) : 0;
      v.squash.position.y = walking ? 0.18 * Math.abs(Math.sin(v.hop)) : 0;
      if (r.over && v.i === r.winner) {
        // The winner jumps for joy.
        v.hop += dt * 7;
        v.squash.position.y = 0.9 * Math.abs(Math.sin(v.hop));
      }

      // Its shadow, on the wood or the grass; its arrow, winding up.
      const onWood = r.holds(x, z);
      const ground = onWood && a.y > -0.5 ? 0.03 : GROUND_Y + 0.03;
      v.shadow.position.set(x, ground, z);
      v.shadow.scaling.setAll(Math.max(0.3, 1 - (y - ground) * 0.08));
      v.shadow.setEnabled(y < 25);
      if (a.state === "wind" && a.st >= WIND_MIN) {
        // (Only once it's held long enough to lunge at all.)
        v.arrow.setEnabled(true);
        const len = travel(a.charge);
        v.arrow.position.set(x + a.fx * R, 0.05, z + a.fz * R);
        v.arrow.rotation.y = Math.atan2(a.fx, a.fz);
        v.arrow.scaling.set(1, 1, len);
      } else v.arrow.setEnabled(false);
      if (v.cone) {
        v.cone.position.y = 2.9 + 0.15 * Math.sin(this.clock * 4);
        this.youRing.setEnabled(a.alive && y === 0);
        this.youRing.position.set(x, 0.04, z);
      }

      // Its face: what it's doing, and where it is.
      v.hurt -= dt;
      let face = null;
      if (a.state === "fall") face = "woah";
      else if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0) face = "grimace";
      else if (a.state === "wind" || a.state === "lunge") face = "frown";
      else if (this.state === "play" && !r.holds(x + a.vx * 0.3, z + a.vz * 0.3)) face = "o";
      v.face.set(face);
    }

    // Pieces cracking (shaking, darkening in pulses), dropping and tipping
    // down to the grass (a puff as it lands) and into the earth; the core
    // crumbling at its rim.
    _drawStump(dt) {
      const r = this.round;
      let loose = false;
      for (const pv of this.pieceViews) {
        const p = pv.piece;
        if (p.state === "whole") continue;
        if (!pv.mesh) {
          pv.mesh = this._stumpMesh("piece", [{ groups: pv.groups, at: [0, 0, 0] }]);
          pv.mesh.position.copyFrom(pv.home);
          loose = true;
        }
        const m = pv.mesh;
        if (p.state === "crack") {
          const f = Math.min(1, (r.t - p.crackAt) / WARN);
          m.renderOverlay = true;
          m.overlayAlpha = (0.25 + 0.35 * f) * (0.5 + 0.5 * Math.sin(r.t * (8 + 14 * f)));
          const j = 0.03 + 0.07 * f;
          m.position.set(pv.home.x + j * Math.sin(this.clock * 61), pv.home.y - 0.12 * f, pv.home.z + j * Math.cos(this.clock * 53));
        } else if (!pv.gone) {
          m.renderOverlay = false;
          // Tipping outward from the heart as it drops.
          pv.vy -= 26 * dt;
          m.position.y += pv.vy * dt;
          pv.tip += dt * 1.6;
          const ox = pv.home.x - r.heart.x, oz = pv.home.z - r.heart.z;
          const ol = Math.hypot(ox, oz) || 1;
          m.rotationQuaternion = BABYLON.Quaternion.RotationAxis(new V3(oz / ol, 0, -ox / ol), -pv.tip);
          if (!pv.landed && m.position.y < GROUND_Y + 1) {
            pv.landed = true;
            this._puff(m.position.x, GROUND_Y + 0.05, m.position.z, 1, 4, 0.9);
          }
          if (m.position.y < GROUND_Y - 4) {
            // (Down in the earth, out of sight.)
            pv.gone = true;
            m.setEnabled(false);
          }
        }
      }
      if (loose) this._wholeStump();
      const s = r.coreR / CORE_R;
      this.core.scaling.set(s, 1, s);
    }

    // A ring spreading and fading: a hit, a landing, a thump.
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
    // enough to see what's left of the stump (and a little round it) on
    // this screen; easing in as the stump shrinks, onto the winner at the
    // end.
    _aim(dt) {
      const r = this.round;
      let want;
      if (r.over && r.winner >= 0) {
        const w = r.apples[r.winner];
        want = { x: w.x, z: w.z + 2.4, r: 3.5 }; // it low on the screen, under the words
      } else {
        const m = r.middle();
        want = { x: m.x, z: m.z, r: Math.max(m.r, 2.5) + 1.2 };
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
    // stump (and apples standing on its rim) to fit the screen.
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
  // lists are the server's (drawvidverse's games/appleroyale/sims/sumo.ts),
  // by index: an apple's states, and what m3 brings of yours.

  const STATES = ["free", "wind", "lunge", "recover", "stun", "fall", "out"];
  const ME = ["x", "z", "vx", "vz", "fx", "fz", "st", "charge", "cool", "lv", "stunT", "landed"];

  const online = {
    mine: ["lunge"],

    gone: (s, S) => !s.sa[S] || STATES[s.sa[S][7]] === "fall",

    setMe(d, st) {
      const me = d.mode.round.apples[0];
      Online3D.fill(me, ME, st, ["landed"]);
      me.state = STATES[st[ME.length]];
    },

    predict(d, input, again) {
      const r = d.mode.round;
      const me = r.apples[0];
      const from = r.events.length;
      r._move(me, input);
      if (d.phase === "lobby" || !d.phase) {
        // The lobby's stump holds whoever's on it (Round.lobby).
        const edge = RINGS[0].r - R;
        const dist = Math.hypot(me.x, me.z);
        if (dist > edge) {
          const ux = me.x / dist, uz = me.z / dist;
          const out = me.vx * ux + me.vz * uz;
          me.x = ux * edge;
          me.z = uz * edge;
          if (out > 0) (me.vx -= out * ux), (me.vz -= out * uz);
        }
      }
      if (again) r.events.length = from;
    },

    event: (d, e) => d.mode.round.events.push(e),

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r._stump(); // its cracks: the server's, by the clock
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        if (L === 0 && predicting) return;
        const S = d.seat(L);
        const q = s1.sa[S];
        if (!q) {
          // Out: kept where it was (the game's burst).
          a.state = "out";
          a.alive = false;
          return;
        }
        const p = s0.sa[S] || q;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.z, a.vx, a.vz, a.y, a.fx, a.fz] = [g(0), g(1), g(2), g(3), g(4), g(5), g(6)];
        a.state = STATES[(f < 0.5 ? p : q)[7]];
        a.st = q[8];
        a.charge = q[9];
        a.alive = a.state !== "fall" && a.state !== "out";
      });
      r.left = r.apples.filter((a) => a.alive).length;
      // The game's state: lobby → play → over (its win event says over;
      // this, if that was missed). Its lobby clock only times the drop-in
      // (on into the round, if that starts before everyone's down).
      m.lobbyT -= d.dt;
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
      }
    },

    // The events queued (the server's, and those of predicting yours), shown;
    // and yours moves once it's dropped in.
    flush(d) {
      const m = d.mode;
      m._events();
      if (m.active && !m.stick.on && !m.youOut && m.apples[0].drop.landed && d.phase !== "over") m.stick.enable(true);
    },
  };

  PARTY3D.add({ id: "stump", name: NAME, how: HOW_TO, Mode: Sumo, Rules, online });
})();
