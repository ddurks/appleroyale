// Balance: ten apples on a round slice of log balanced on a stump. It tips
// toward wherever their weight is, and down a slope an apple rolls. Drag to
// roll your way; there's no button: bump the others, and let the tilt do the
// rest. Roll off the edge and you're out. As the round goes on the slice
// tips harder as apples fall off. The last apple on it wins.
//
// This file is the rules (apples, the slice, bots): no Babylon, no page, so
// they run in node (module.exports) and on the server, which copies it.
// balance-view.js (the drawing) and balance-online.js (online3d.js's part,
// and PARTY3D) find them on window.Balance.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // The slice's middle is the origin, its top the plane y = 0 when level,
  // x right and z away from the camera. Its tilt is a slope (tx, tz): the
  // top at (x, z) is at y = -(tx x + tz z), so downhill is along (tx, tz).

  const DT = 1 / 60;
  const N = 10;
  const R = 0.85; // an apple, as a circle (common.js APPLE_R)
  const LEAD = 3; // seconds of 3-2-1 before anyone moves
  const SPAWN_R = 5.4;

  // Rolling: pushed by the stick, pulled downhill, slowed a little by the
  // wood. Pushing gives grip (the speed across your push, or against it,
  // goes quickly); let go and you roll on, a long way.
  const ACC = 8; // u/s² from a full stick
  const DRAG_PUSH = 1.4; // 1/s along your push: top speed on the level ACC / DRAG_PUSH
  const DRAG_BRAKE = 1.6; // …against it, digging in
  const DRAG_SIDE = 1.8; // …across it
  const DRAG_ROLL = 1.1; // stick let go: rolling on
  const SLOPE_G = 20; // u/s² down a slope of 1
  const BUMP_E = 0.7; // how bouncy two apples are (equal weights: momentum swaps)
  // A bump (closing faster than BUMP_V) knocks the one bumped off its feet:
  // it rolls on, no push of its own, for STUN of the closing speed (at most
  // STUN_MAX seconds). So a ram near the rim can carry an apple over.
  const BUMP_V = 2;
  const STUN = 0.05;
  const STUN_MAX = 0.5;
  const SETTLE = 4; // 1/s: the winner slowing to a stop, once it's won…
  const LEVEL_W = 3.5; // …and the slice easing back to level (critically damped, rad/s)

  // The slice: a disc on a springy joint. It leans toward the apples'
  // weight, GAIN of where their middle is over the slice's radius (so the
  // fewer of them, the more each one counts), and springs there (SPRING,
  // 1/s², damped by DAMP: it overshoots a little). GAIN and how steep it
  // can go grow through the round. The last two also face a slow rocking motion.
  const PLAT_R = 8.5;
  const GAIN = [0.9, 2.6]; // at 0 s, and from GAIN_T on
  const GAIN_T = 70;
  const SPRING = 14;
  const DAMP = 4.2;
  const TILT_MAX = [0.25, 0.42]; // the steepest it goes, at 0 s and from GAIN_T (a slope of 0.4: some 22°, nearly too steep to climb)

  // Falling: once its middle's past the rim, an apple's gone, down to the
  // grass round the stump's foot.
  const GRAVITY = 26;
  const GROUND_Y = -3.6;

  const TAU = 2 * Math.PI;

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

  const gainAt = (t) => GAIN[0] + (GAIN[1] - GAIN[0]) * Math.min(1, Math.max(0, t) / GAIN_T);
  const tiltMaxAt = (t, left = N) => {
    const max = TILT_MAX[0] + (TILT_MAX[1] - TILT_MAX[0]) * Math.min(1, Math.max(0, t) / GAIN_T);
    return max + (left === 2 ? 0.24 : left <= 4 ? 0.10 : 0);
  };

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each apple,
    // null for one played by hand. Apple 0 sits nearest the camera.
    constructor(seed, levels) {
      this.rng = mulberry32(seed);
      this.lobbyRng = mulberry32(seed ^ 0x9e3779b9); // the lobby's own, so the round's goes as it would without one
      this.t = -LEAD;
      this.over = false;
      this.winner = -1;
      this.events = []; // what happened, for the drawing: { type, i, j, v, place }
      this.left = N;
      this.radius = PLAT_R;
      this.duelTime = 0;
      this.tilt = { x: 0, z: 0, vx: 0, vz: 0 }; // the slope, and how fast it's changing
      const turn = this.rng() * TAU;
      this.apples = levels.map((level, i) => {
        const a = turn + (i * TAU) / N;
        const sr = SPAWN_R * (0.85 + 0.3 * this.rng());
        return {
          i,
          x: sr * Math.cos(a), z: sr * Math.sin(a), vx: 0, vz: 0, y: 0, vy: 0,
          state: "roll", // roll, fall, out
          stun: 0, // seconds left knocked off its feet
          alive: true,
          place: 0,
          by: null, // who last bumped it, and when: { j, t }
          bot: level === null ? null : newBot(level, this.rng),
        };
      });
      // Apple 0 nearest the camera.
      const a0 = this.apples[0];
      const turn0 = -Math.PI / 2 - Math.atan2(a0.z, a0.x);
      for (const a of this.apples) {
        const c = Math.cos(turn0), s = Math.sin(turn0);
        [a.x, a.z] = [a.x * c - a.z * s, a.x * s + a.z * c];
      }
    }

    // The top's height at (x, z).
    heightAt(x, z) {
      return -(this.tilt.x * x + this.tilt.z * z);
    }

    // One step of 1/60 s. inputs[i]: { x, z } (the stick; z away from the
    // camera) for each apple played by hand; bots think for themselves.
    step(inputs = []) {
      this.t += DT;
      if (this.t < 0) return;
      if (this.over) {
        // Won: the slice eases back to level, and the winner comes to a
        // stop on it (not rolling on down the slope, nor off).
        for (const a of this.apples) if (a.alive) this._settle(a);
        this._level();
        this._falls();
        return;
      }
      for (const a of this.apples) {
        if (!a.alive) continue;
        this._move(a, a.bot ? botThink(this, a) : inputs[a.i]);
      }
      this._collide();
      if (this.left === 2) this.duelTime += DT;
      this._tilt(gainAt(this.t) * (this.left <= 4 ? 1.45 : 1));
      this._falls();
    }

    // One step of the lobby, before the round (whose clock waits at -LEAD):
    // everyone rolls and bumps as in the round, but the slice is held level
    // and its edge holds whoever's on it; the bots just wander. start()
    // then begins the round from where they stand, with no 3-2-1.
    lobby(inputs = []) {
      for (const a of this.apples) this._move(a, a.bot ? wander(this, a) : inputs[a.i]);
      this._collide();
      this._tilt(0);
      for (const a of this.apples) this._hold(a);
    }

    // The lobby's edge, holding an apple on.
    _hold(a) {
      const edge = PLAT_R - R;
      const d = Math.hypot(a.x, a.z);
      if (d <= edge) return;
      const ux = a.x / d, uz = a.z / d;
      const out = a.vx * ux + a.vz * uz;
      a.x = ux * edge;
      a.z = uz * edge;
      if (out > 0) (a.vx -= out * ux), (a.vz -= out * uz);
      a.y = this.heightAt(a.x, a.z);
    }

    start() {
      this.t = 0;
      for (const a of this.apples) (a.by = null), (a.stun = 0);
    }

    // An apple rolling a step: its push, the slope, the wood's drag.
    // input null or { x, z } (length at most 1).
    _move(a, input) {
      if (a.state !== "roll") return;
      if (a.stun > 0) {
        a.stun = Math.max(0, a.stun - DT);
        input = null;
      }
      const ix = input ? input.x || 0 : 0;
      const iz = input ? input.z || 0 : 0;
      const len = Math.hypot(ix, iz);
      a.vx += (ix * ACC + SLOPE_G * this.tilt.x) * DT;
      a.vz += (iz * ACC + SLOPE_G * this.tilt.z) * DT;
      if (len > 0.1) {
        const ux = ix / len, uz = iz / len;
        let along = a.vx * ux + a.vz * uz;
        let sx = a.vx - along * ux, sz = a.vz - along * uz;
        along *= Math.exp(-(along >= 0 ? DRAG_PUSH : DRAG_BRAKE) * DT);
        const k = Math.exp(-DRAG_SIDE * len * DT);
        sx *= k;
        sz *= k;
        a.vx = along * ux + sx;
        a.vz = along * uz + sz;
      } else {
        const k = Math.exp(-DRAG_ROLL * DT);
        a.vx *= k;
        a.vz *= k;
      }
      a.x += a.vx * DT;
      a.z += a.vz * DT;
      a.y = this.heightAt(a.x, a.z);
    }

    // The winner, once it's won: slowing to a stop, no slope's pull, its
    // middle drawn in off the rim to where it stands wholly on.
    _settle(a) {
      const k = Math.exp(-SETTLE * DT);
      a.vx *= k;
      a.vz *= k;
      a.x += a.vx * DT;
      a.z += a.vz * DT;
      const d = Math.hypot(a.x, a.z);
      const edge = Math.max(0, this.radius - R);
      if (d > edge) {
        const f = ((d - edge) / d) * (1 - k);
        a.x -= a.x * f;
        a.z -= a.z * f;
      }
      a.y = this.heightAt(a.x, a.z);
    }

    // Two apples touching: apart, half each, and their speeds along the
    // line between swapped (bouncy, BUMP_E). A hard one's a bump, the one
    // knocked the slower.
    _collide() {
      const list = this.apples.filter((a) => a.state === "roll");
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
          const push = (2 * R - d) / 2;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
          const an = a.vx * nx + a.vz * nz;
          const bn = b.vx * nx + b.vz * nz;
          const closing = an - bn;
          if (closing <= 0) continue;
          const j = ((1 + BUMP_E) * closing) / 2;
          a.vx -= j * nx;
          a.vz -= j * nz;
          b.vx += j * nx;
          b.vz += j * nz;
          // The one coming harder did the bumping (or the shoving).
          const [hit, by] = an > -bn ? [b, a] : [a, b];
          if (closing > 0.2) hit.by = { j: by.i, t: this.t };
          if (closing > BUMP_V) {
            hit.stun = Math.max(hit.stun, Math.min(STUN_MAX, STUN * closing));
            this.events.push({ type: "bump", i: by.i, j: hit.i, v: Math.round(closing * 10) / 10 });
          }
        }
      }
    }

    // The slice springing toward where the weight is.
    _tilt(gain) {
      let sx = 0, sz = 0, n = 0;
      for (const a of this.apples) {
        if (a.state !== "roll") continue;
        sx += a.x;
        sz += a.z;
        n++;
      }
      n = Math.max(n, 2);
      let wx = (gain * sx) / (PLAT_R * n), wz = (gain * sz) / (PLAT_R * n);
      if (gain && this.left === 2) {
        const rock = Math.min(0.58, this.duelTime * 0.018);
        const angle = this.duelTime * 0.52;
        wx += rock * Math.cos(angle);
        wz += rock * Math.sin(angle);
      }
      const most = tiltMaxAt(this.t, this.left);
      const w = Math.hypot(wx, wz);
      if (w > most) (wx *= most / w), (wz *= most / w);
      const T = this.tilt;
      T.vx += (SPRING * (wx - T.x) - DAMP * T.vx) * DT;
      T.vz += (SPRING * (wz - T.z) - DAMP * T.vz) * DT;
      T.x += T.vx * DT;
      T.z += T.vz * DT;
      const s = Math.hypot(T.x, T.z);
      if (s > most) (T.x *= most / s), (T.z *= most / s);
    }

    // The slice once it's won: easing back to level, no overshoot.
    _level() {
      const T = this.tilt;
      T.vx += (-LEVEL_W * LEVEL_W * T.x - 2 * LEVEL_W * T.vx) * DT;
      T.vz += (-LEVEL_W * LEVEL_W * T.z - 2 * LEVEL_W * T.vz) * DT;
      T.x += T.vx * DT;
      T.z += T.vz * DT;
    }

    // Whoever's middle is past the rim now goes over (all at once, so
    // apples going together share a place); the last one left wins, or of
    // the last ones going over together, the one nearest the middle.
    _falls() {
      const going = this.apples.filter((a) => a.alive && Math.hypot(a.x, a.z) > this.radius);
      if (going.length && going.length >= this.left) {
        going.sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z));
        going.shift(); // stays up, and wins
      }
      const place = this.left;
      for (const a of going) {
        const recent = a.by && this.t - a.by.t < 2 ? a.by : null;
        a.cause = recent ? "bump" : "rolled";
        a.killer = recent ? recent.j : -1;
        a.state = "fall";
        a.vy = 0;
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
        a.x += a.vx * DT;
        a.z += a.vz * DT;
        if (a.y < GROUND_Y) {
          a.state = "out";
          this.events.push({ type: "thump", i: a.i });
        }
      }
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot wants a velocity and steers toward it ("arrive": the stick is the
  // difference, less what the slope adds, so it brakes and corrects a slide
  // instead of pushing on through it). Every step it looks ahead: if
  // pushing home flat out from here, at its speed, on this slope, would
  // still carry it near the rim, it heads home (the middle, up the slope a
  // little) now. Otherwise, every so often, it may pick an apple to ram
  // (near it, near the rim, on the low side but not far down it, one not
  // already set on, and one a ram would likely send over), gets round to
  // its inside and rolls through it outward, but only where what's left of
  // its speed after the bump won't carry it over too. Something rolling at
  // it fast from further in, it may step out of the way of. With nothing
  // worth doing, it keeps to its own side, a step up the slope. Normal (the
  // default) plays like someone casual on a phone; Hard is for the good.
  //   think  seconds between rethinks     look, margin  how far ahead it looks for the rim, and how near it lets it come
  //   ram    the speed it rams at         reach   how far off a target can be
  //   aim    how far off its rams go      pace    of its speed, getting about
  //   keen   the chance it rams, given a target, at a rethink
  //   care   how much of the slope's pull it allows for
  //   slack  how far short of the rim a ram may leave its target (more: rams that don't send it over)
  //   dodge  the chance it gets out of a ram's way

  const LEVELS = [
    { think: 0.5, look: 0.45, margin: 0.9, ram: 4.5, reach: 4.5, aim: 0.35, pace: 0.7, keen: 0.6, care: 0.5, slack: 6, dodge: 0 },
    { think: 0.3, look: 0.7, margin: 1.3, ram: 5.5, reach: 6, aim: 0.18, pace: 0.85, keen: 0.5, care: 0.75, slack: 2.5, dodge: 0.35 },
    { think: 0.15, look: 1.1, margin: 1.7, ram: 6.5, reach: 7.5, aim: 0.06, pace: 1, keen: 0.5, care: 1, slack: 1.5, dodge: 0.85 },
  ];
  const RAM_T = 1.6; // seconds a bot keeps at one ram before it thinks again
  const LOW_REACH = 0.5; // of the rim: how far down the slope a bot goes to ram from

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, next: rng() * 0.3, want: { x: 0, z: 0 }, target: -1, ramT: 0 };
  }

  // How far from the middle an apple at (x, z) going (vx, vz) gets, at the
  // most, pushing home flat out for `look` seconds on the slope as it is.
  function reachOut(round, x, z, vx, vz, look) {
    const h = 1 / 15;
    const tx = round.tilt.x, tz = round.tilt.z;
    let most = Math.hypot(x, z);
    for (let t = 0; t < look; t += h) {
      const d = Math.hypot(x, z) || 1;
      vx += (-(x / d) * ACC + SLOPE_G * tx) * h;
      vz += (-(z / d) * ACC + SLOPE_G * tz) * h;
      const k = Math.exp(-DRAG_SIDE * h);
      vx *= k;
      vz *= k;
      x += vx * h;
      z += vz * h;
      most = Math.max(most, Math.hypot(x, z));
    }
    return most;
  }

  // Too near the rim for this bot (from where it is, going as it is).
  const atRisk = (round, p, x, z, vx, vz) => reachOut(round, x, z, vx, vz, p.look) > round.radius - p.margin * Math.min(1, round.radius / PLAT_R + 0.3);

  function botThink(round, a) {
    const b = a.bot;
    const p = b.p;
    const T = round.tilt;
    b.next -= DT;
    b.ramT -= DT;
    if (atRisk(round, p, a.x, a.z, a.vx, a.vz)) {
      // Home: up the slope from the middle a little, each bot to a spot of
      // its own round there (so they don't all pile onto one).
      b.target = -1;
      const k = (((a.i * 0.618) % 1) - 0.5) * 0.8;
      const c = Math.cos(k), s = Math.sin(k);
      const wx = -(T.x * c - T.z * s) * 4 - a.x, wz = -(T.x * s + T.z * c) * 4 - a.z;
      const l = Math.hypot(wx, wz) || 1;
      b.want = { x: (wx / l) * 6, z: (wz / l) * 6 };
      b.next = Math.min(b.next, p.think);
    } else if (b.target >= 0 && b.ramT > 0) {
      // Ramming: kept aimed at it till it's hit (then off, and think
      // again: a ram, not a shove), or RAM_T's up.
      const o = round.apples[b.target];
      if (o.state === "roll" && Math.hypot(o.x - a.x, o.z - a.z) > 2 * R + 0.05) b.want = ramWant(round, a, o);
      else {
        b.target = -1;
        b.want = { x: 0, z: 0 };
        b.next = p.think;
      }
    } else if (b.next <= 0) {
      b.next = p.think * (0.7 + 0.6 * b.rng());
      b.want = plan(round, a);
    }
    // The stick: the speed wanted less the speed had, and less the slope's pull.
    let sx = (b.want.x - a.vx) / (ACC * 0.3) - ((SLOPE_G * T.x) / ACC) * p.care;
    let sz = (b.want.z - a.vz) / (ACC * 0.3) - ((SLOPE_G * T.z) / ACC) * p.care;
    const sl = Math.hypot(sx, sz);
    if (sl > 1) (sx /= sl), (sz /= sl);
    return { x: sx, z: sz };
  }

  // The speed a bot wants, at a rethink.
  function plan(round, a) {
    const b = a.bot;
    const p = b.p;
    const T = round.tilt;
    const rim = round.radius;
    // Something coming at it fast from further in: out of its way (to the
    // inside of its line), if it sees it.
    const threat = threatTo(round, a);
    if (threat && b.rng() < p.dodge) {
      b.target = -1;
      let sx = -threat.vz, sz = threat.vx;
      if (sx * a.x + sz * a.z > 0) (sx = -sx), (sz = -sz);
      const l = Math.hypot(sx, sz) || 1;
      return { x: (sx / l) * 5, z: (sz / l) * 5 };
    }
    // A target: near, near the rim, on the low side, not already set on;
    // one it can ram without going over after it.
    let best = null, bestScore = Infinity;
    for (const o of round.apples) {
      if (o === a || o.state !== "roll") continue;
      const dist = Math.hypot(o.x - a.x, o.z - a.z);
      if (dist > p.reach) continue;
      const or = Math.hypot(o.x, o.z) || 1;
      const ox = o.x / or, oz = o.z / or;
      // After the bump: where it is, rolling on outward with a share of the ram.
      if (atRisk(round, p, o.x - ox * 2 * R, o.z - oz * 2 * R, ox * p.ram * 0.3, oz * p.ram * 0.3)) continue;
      const low = ox * T.x + oz * T.z;
      // How far it'd go, knocked (its speed after, braking against the slope's pull): worth it?
      const kv = ((1 + BUMP_E) / 2) * p.ram;
      if (rim - or > kv * 0.3 + (kv * kv) / (2 * Math.max(1, ACC - SLOPE_G * low)) + p.slack) continue;
      if (round.apples.some((c) => c !== a && c.bot && c.bot.target === o.i)) continue; // (someone's on it)
      // Not down the slope after it, though (where it's a ram from, well down: the low side's no place to be).
      const sl = Math.hypot(T.x, T.z);
      if (sl > 0.08 && ((o.x - ox * 2.6) * T.x + (o.z - oz * 2.6) * T.z) / sl > rim * LOW_REACH) continue;
      const score = dist * 0.5 + (rim - or) * 1.2 - low * 4 + (o.i === b.target ? -1 : 0);
      if (score < bestScore) (bestScore = score), (best = o);
    }
    if (best && b.rng() < p.keen) {
      b.ramT = RAM_T;
      b.target = best.i;
      return ramWant(round, a, best);
    }
    b.target = -1;
    // Nothing worth it: somewhere on its own side, in from the rim, and a
    // step up the slope from there (wandering about, so it isn't still, and
    // not where everyone else is going).
    const s = Math.hypot(T.x, T.z);
    const ang = Math.atan2(a.z, a.x) + (b.rng() - 0.5) * 1.2;
    const gr = rim * (0.3 + 0.35 * b.rng());
    let gx = gr * Math.cos(ang), gz = gr * Math.sin(ang);
    if (s > 0.06) (gx -= (T.x / s) * 2.5), (gz -= (T.z / s) * 2.5);
    const wx = gx - a.x, wz = gz - a.z;
    const wl = Math.hypot(wx, wz) || 1;
    const v = Math.min(1, wl / 2) * 3.5 * p.pace;
    return { x: (wx / wl) * v, z: (wz / wl) * v };
  }

  // An apple rolling at a fast, from further in, and about to hit.
  function threatTo(round, a) {
    for (const o of round.apples) {
      if (o === a || o.state !== "roll") continue;
      const dx = a.x - o.x, dz = a.z - o.z;
      const d = Math.hypot(dx, dz) || 1;
      const closing = ((o.vx - a.vx) * dx + (o.vz - a.vz) * dz) / d;
      if (closing > 3 && (d - 2 * R) / closing < 0.6 && Math.hypot(o.x, o.z) < Math.hypot(a.x, a.z)) return o;
    }
    return null;
  }

  // The speed to ram o outward: round to its inside, then through it.
  function ramWant(round, a, o) {
    const b = a.bot;
    const p = b.p;
    const or = Math.hypot(o.x, o.z) || 1;
    const ox = o.x / or, oz = o.z / or; // out, through it
    const dx = o.x - a.x, dz = o.z - a.z;
    const dl = Math.hypot(dx, dz) || 1;
    if ((dx * ox + dz * oz) / dl > 0.75) {
      // In line: through it, a little off as a thumb would be.
      const err = (b.err = b.err ?? (b.rng() * 2 - 1) * p.aim);
      const c = Math.cos(err), s = Math.sin(err);
      const ux = dx / dl, uz = dz / dl;
      return { x: (ux * c - uz * s) * p.ram, z: (ux * s + uz * c) * p.ram };
    }
    b.err = undefined;
    // Its inside: in from it toward the middle, gone round it (not through).
    let gx = o.x - ox * 2.6, gz = o.z - oz * 2.6;
    if (dl < 2.4 * R) {
      const side = Math.sign(dx * oz - dz * ox) || 1;
      gx -= oz * side * 1.5;
      gz += ox * side * 1.5;
    }
    const wx = gx - a.x, wz = gz - a.z;
    const wl = Math.hypot(wx, wz) || 1;
    const v = Math.min(1, wl / 1.5) * 5 * p.pace;
    return { x: (wx / wl) * v, z: (wz / wl) * v };
  }

  // A bot in the lobby: stands a while, strolls somewhere else on the
  // slice, stands a while…
  function wander(round, a) {
    const rng = round.lobbyRng;
    const w = (a.bot.stroll = a.bot.stroll || { x: a.x, z: a.z, wait: 1.5 + rng() });
    if ((w.wait -= DT) > 0) return { x: -a.vx / ACC, z: -a.vz / ACC };
    const dx = w.x - a.x, dz = w.z - a.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.6) {
      const r = 5.5 * Math.sqrt(rng()), t = rng() * TAU;
      Object.assign(w, { x: r * Math.cos(t), z: r * Math.sin(t), wait: 0.5 + 2 * rng() });
      return { x: 0, z: 0 };
    }
    return { x: (dx / d) * 0.5 - a.vx / ACC, z: (dz / d) * 0.5 - a.vz / ACC };
  }

  // The round modes/digest.js plays for this game's rules fingerprint (the
  // page's and the server's must match to play online): ten apples played
  // by its made-up pads, moved on a step by press(), each step's outcome
  // mixed in. Then a round of bots, played through.
  function fingerprint({ mix, press, pads }) {
    const round = new Round(12345, pads.map(() => null));
    const inputs = () => pads.map((p) => ({ x: p.x, z: p.z }));
    for (let k = 0; k < 120; k++) press(), round.lobby(inputs());
    round.start();
    for (let k = 0; k < 60 * 120 && !round.over; k++) {
      press();
      round.step(inputs());
      for (const a of round.apples) mix(a.x), mix(a.z), mix(a.y), mix(a.state);
      mix(round.tilt.x), mix(round.tilt.z);
    }
    mix(round.winner);
    // And on past the win: the slice levelling, the winner settling on it.
    for (let k = 0; k < 60 * 3; k++) round.step(inputs());
    for (const a of round.apples) if (a.alive) mix(a.x), mix(a.z), mix(a.y);
    mix(round.tilt.x), mix(round.tilt.z);
    const bots = new Round(54321, [2, 2, 2, 1, 1, 1, 0, 0, 0, 2]);
    for (let k = 0; k < 60 * 150 && !bots.over; k++) {
      bots.step();
      if (k % 30 === 0) for (const a of bots.apples) mix(a.x), mix(a.z), mix(a.state);
    }
    mix(bots.winner);
  }

  // The lists online3d.js mirrors (balance-online.js), the server's too
  // (sims/balance.ts), by index: an apple's states, and what m3 brings of
  // yours.
  const STATES = ["roll", "fall", "out"];
  const ME = ["x", "z", "vx", "vz", "stun"];

  const Rules = { Round, DT, N, R, LEAD, BUMP_E, PLAT_R, GROUND_Y, LEVELS, mulberry32, fingerprint, STATES, ME, gainAt, tiltMaxAt };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else window.Balance = { Rules };
})();
