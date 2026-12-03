// Keepy Uppy: ten apples, each juggling its own. Every player has a ball
// (a plain apple in their colour) and a bumper (their own apple, face and
// all) that's there only while they press, under the finger, following it.
// A ball bounces off its own bumper where the two circles meet, with the
// bumper's own speed added (flick up to send it high); it touches no other
// bumper. Balls bounce off each other and the sides and the top, and
// tumble (a glancing hit spins one). A ball that falls off the bottom puts
// its player out. Gravity creeps up as the round goes on. The last ball
// still up wins.
//
// This file is the rules (balls, bumpers, bots): no Babylon, no page, so
// they run in node (module.exports) and could on the server.
// juggle-view.js (the drawing) and juggle-online.js (PARTY3D) find them on
// window.Juggle.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // Side on, the screen's xy: x across, y up. The box is the rules' (the
  // camera fits it): from LEFT to RIGHT, FLOOR (the bottom of the screen:
  // a ball under it is out) up to TOP.

  const DT = 1 / 60;
  const SUB = 4; // collision steps a step (a quick bumper can't pass through a ball)
  const N = 10;
  const LEAD = 3; // seconds of 3-2-1 before anyone moves (online)
  const LEFT = -8;
  const RIGHT = 8;
  const FLOOR = 0;
  const TOP = 22;
  const R = 0.7; // a ball
  const BR = 1.0; // a bumper
  // On a touch screen the bumper is drawn this far over the finger, so the
  // thumb doesn't hide it (the page adds it; the rules get the bumper).
  const LIFT = 1.5; // (Pogo Peter's 70 px of 960)
  // Gravity, from G[0] to G[1] over HARD_T seconds, and on, to G_MAX.
  const G = [11, 26];
  const HARD_T = 50;
  const G_MAX = 40;
  const HIT_E = 0.75; // ball off its bumper (against the bumper's own speed)
  const BALL_E = 0.85; // ball off ball
  const WALL_E = 0.75; // off the sides and the top
  const MU = 0.35; // friction at every contact (what spins a ball)
  const SPIN_DAMP = 0.3; // 1/s
  const SPIN_MAX = 30; // rad/s
  const V_MAX = 24; // a ball's speed, at most
  // A bumper follows the finger no faster than this (Pogo Peter's 1000 px/s
  // on 540 across): a finger jumping doesn't teleport it through a ball, and
  // its speed (what a ball feels) is how far it moved in the step.
  const BUMP_V_MAX = 30;
  const I = 0.4 * R * R; // a ball's moment of inertia (a solid sphere, mass 1)

  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  // Maths that comes out the same in every browser and on the server:
  // Math.hypot, exp, sin and cos may differ in the last digit from engine
  // to engine (Safari's to Chrome's), and rules mustn't, so only + − × ÷
  // and sqrt (exact everywhere) here.
  const hypot = (x, y) => Math.sqrt(x * x + y * y);
  function exp(x) {
    const k = Math.round(x / 0.6931471805599453); // e^x = 2^k e^r, |r| ≤ ln 2 / 2
    const r = x - k * 0.6931471805599453;
    let term = 1, sum = 1;
    for (let i = 1; i < 18; i++) sum += term *= r / i;
    for (let i = Math.abs(k); i > 0; i--) sum *= k < 0 ? 0.5 : 2;
    return sum;
  }
  function sin(x) {
    x -= Math.round(x / (2 * Math.PI)) * 2 * Math.PI; // (to within ±π)
    let term = x, sum = x;
    for (let i = 1; i < 12; i++) sum += term *= (-x * x) / (2 * i * (2 * i + 1));
    return sum;
  }
  const cos = (x) => sin(x + Math.PI / 2);
  const lerp = (a, b, t) => a + (b - a) * t;
  const gravityAt = (t) => Math.min(G_MAX, lerp(G[0], G[1], Math.max(0, t) / HARD_T));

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

  // A ball against something that doesn't give (a bumper, a wall), moving
  // at (ux, uy), touching it on the side n points from (n: unit, from it to
  // the ball): bounced (e), and rubbed (friction, which spins it).
  // Returns how hard it hit (the closing speed), 0 if it wasn't closing.
  function bounce(a, nx, ny, ux, uy, e) {
    const rx = -nx * R, ry = -ny * R; // the touching point, from the ball's middle
    const vx = a.vx - a.w * ry - ux;
    const vy = a.vy + a.w * rx - uy;
    const vn = vx * nx + vy * ny;
    if (vn >= 0) return 0;
    const jn = -(1 + e) * vn;
    const tx = -ny, ty = nx;
    const jt = clamp(-(vx * tx + vy * ty) / (1 + (R * R) / I), -MU * jn, MU * jn);
    a.vx += jn * nx + jt * tx;
    a.vy += jn * ny + jt * ty;
    a.w += (rx * jt * ty - ry * jt * tx) / I;
    return -vn;
  }

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each apple,
    // null for one played by hand.
    constructor(seed, levels) {
      this.rng = mulberry32(seed);
      this.t = -LEAD;
      this.n = 0; // steps, lobby and all (the bots' clock)
      this.g = G[0];
      this.over = false;
      this.winner = -1;
      this.events = []; // what happened, for the drawing: { type, i, j, v, x, y, place }
      this.left = N;
      // Spread across, in an order of their own, at heights in turn.
      const slots = Array.from({ length: N }, (_, k) => k);
      for (let k = N - 1; k > 0; k--) {
        const j = Math.floor(this.rng() * (k + 1));
        [slots[k], slots[j]] = [slots[j], slots[k]];
      }
      this.apples = levels.map((level, i) => {
        const a = {
          i,
          home: LEFT + 1 + ((RIGHT - LEFT - 2) * slots[i]) / (N - 1),
          high: 0.5 * TOP + 0.12 * TOP * (slots[i] % 3),
          x: 0, y: 0, vx: 0, vy: 0, a: 0, w: 0, // the ball: where, how fast, turned, spinning
          on: false, bx: 0, by: 0, bvx: 0, bvy: 0, // the bumper: there, where, how fast
          state: "play", // play, out
          alive: true,
          place: 0,
          hits: 0,
          bot: level === null ? null : newBot(level, mulberry32(seed ^ Math.imul(i + 1, 0x9e3779b9))),
        };
        this._drop(a);
        return a;
      });
    }

    // A ball held still at its spot, high up, to fall from.
    _drop(a) {
      Object.assign(a, { x: a.home, y: a.high, vx: 0, vy: 0, a: 0, w: 0 });
    }

    // One step of 1/60 s. inputs[i]: { x, y, button } for each apple played
    // by hand: while the button's held, its bumper is at x, y. Bots think
    // for themselves.
    step(inputs = []) {
      this.t += DT;
      if (this.t < 0) return;
      this.n++;
      this.g = gravityAt(this.over ? HARD_T * 0.5 : this.t);
      this._move(inputs);
      this._outs();
    }

    // One step of the lobby: everyone juggling, nobody out (a ball that
    // falls comes down again from its spot). start() then begins the round.
    lobby(inputs = []) {
      this.n++;
      this.g = G[0];
      this._move(inputs);
      for (const a of this.apples) {
        if (a.y >= FLOOR - R) continue;
        this._drop(a);
        this.events.push({ type: "drop", i: a.i });
      }
    }

    // Everyone's ball back at its spot, high up, falling: go.
    start() {
      this.t = 0;
      for (const a of this.apples) {
        this._drop(a);
        if (a.bot) a.bot.roll = true;
      }
    }

    // The bumpers where they're held, then the balls in SUB small steps:
    // gravity, each one's bumper (moving from where it was to where it is),
    // the sides and the top, the others.
    _move(inputs) {
      const playing = this.apples.filter((a) => a.state === "play");
      for (const a of playing) {
        const auto = this.over && a.i === this.winner;
        this._hold(a, a.bot || auto ? botThink(this, a, auto) : inputs[a.i]);
      }
      const h = DT / SUB;
      for (let s = 1; s <= SUB; s++) {
        for (const a of playing) {
          a.vy -= this.g * h;
          a.x += a.vx * h;
          a.y += a.vy * h;
          a.a += a.w * h;
          if (a.on) {
            const f = s / SUB;
            this._bump(a, lerp(a.bx0, a.bx, f), lerp(a.by0, a.by, f));
          }
          this._walls(a);
        }
        this._collide(playing);
      }
      for (const a of playing) {
        a.w = clamp(a.w * exp(-SPIN_DAMP * DT), -SPIN_MAX, SPIN_MAX);
        const v = hypot(a.vx, a.vy);
        if (v > V_MAX) (a.vx *= V_MAX / v), (a.vy *= V_MAX / v);
        a.hitNow = false;
      }
    }

    // An apple's bumper for this step: there while the button's held,
    // going to x, y (within the box) no faster than BUMP_V_MAX; its speed
    // how far it went (none the step it comes: it comes where it's put).
    _hold(a, input) {
      const on = !!(input && input.button);
      a.bx0 = a.bx;
      a.by0 = a.by;
      if (on) {
        let x = clamp(+input.x || 0, LEFT, RIGHT);
        let y = clamp(+input.y || 0, FLOOR - BR, TOP - BR);
        if (a.on) {
          const dx = x - a.bx, dy = y - a.by;
          const d = hypot(dx, dy);
          const most = BUMP_V_MAX * DT;
          if (d > most) (x = a.bx + (dx * most) / d), (y = a.by + (dy * most) / d);
        } else (a.bx0 = x), (a.by0 = y);
        a.bx = x;
        a.by = y;
      }
      a.bvx = (a.bx - a.bx0) / DT;
      a.bvy = (a.by - a.by0) / DT;
      a.on = on;
    }

    // A ball against its own bumper (at x, y): out of it, bounced off it
    // where they meet, the bumper's speed added.
    _bump(a, x, y) {
      let nx = a.x - x, ny = a.y - y;
      const d = hypot(nx, ny);
      if (d >= R + BR) return;
      if (d < 1e-6) (nx = 0), (ny = 1);
      else (nx /= d), (ny /= d);
      a.x = x + nx * (R + BR);
      a.y = y + ny * (R + BR);
      const v = bounce(a, nx, ny, a.bvx, a.bvy, HIT_E);
      if (v > 0 && !a.hitNow) {
        a.hitNow = true;
        a.hits++;
        this.events.push({ type: "hit", i: a.i, v: Math.round(v * 10) / 10, x: x + nx * BR, y: y + ny * BR });
      }
    }

    // The sides and the top (the bottom's open: that's out).
    _walls(a) {
      if (a.x - R < LEFT) (a.x = LEFT + R), bounce(a, 1, 0, 0, 0, WALL_E);
      if (a.x + R > RIGHT) (a.x = RIGHT - R), bounce(a, -1, 0, 0, 0, WALL_E);
      if (a.y + R > TOP) (a.y = TOP - R), bounce(a, 0, -1, 0, 0, WALL_E);
    }

    // Two balls touching: apart, half each, bounced, and rubbed (both spun).
    _collide(list) {
      for (let m = 0; m < list.length; m++) {
        for (let k = m + 1; k < list.length; k++) {
          const a = list[m];
          const b = list[k];
          let nx = b.x - a.x;
          let ny = b.y - a.y;
          const d = hypot(nx, ny);
          if (d >= 2 * R || d === 0) continue;
          nx /= d;
          ny /= d;
          const push = (2 * R - d) / 2;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
          // Each one's touching point's speed (a's at +n R, b's at -n R).
          const ux = a.vx - a.w * ny * R - (b.vx + b.w * ny * R);
          const uy = a.vy + a.w * nx * R - (b.vy - b.w * nx * R);
          const vn = ux * nx + uy * ny;
          if (vn <= 0) continue;
          const jn = ((1 + BALL_E) * vn) / 2;
          const tx = -ny, ty = nx;
          const jt = clamp((ux * tx + uy * ty) / (2 + (2 * R * R) / I), -MU * jn, MU * jn);
          a.vx -= jn * nx + jt * tx;
          a.vy -= jn * ny + jt * ty;
          b.vx += jn * nx + jt * tx;
          b.vy += jn * ny + jt * ty;
          // Torque, r × F: a's r is +n R with -jt t on it, b's -n R with +jt t.
          const spin = (R * jt * (nx * ty - ny * tx)) / I;
          a.w -= spin;
          b.w -= spin;
          if (vn > 1.5) this.events.push({ type: "knock", i: a.i, j: b.i, v: Math.round(vn * 10) / 10, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        }
      }
    }

    // A ball fallen off the bottom: out (all at once, so balls going
    // together share a place). The last one up wins; of the last ones going
    // together, the one least far down stays up (and comes down again from
    // its spot). After the round, the winner's ball does the same.
    _outs() {
      const going = this.apples.filter((a) => a.state === "play" && a.y < FLOOR - R);
      if (this.over) {
        for (const a of going) this._drop(a);
        return;
      }
      if (going.length && going.length >= this.left) {
        going.sort((p, q) => q.y - p.y);
        this._drop(going.shift());
      }
      const place = this.left;
      for (const a of going) {
        a.state = "out";
        a.alive = false;
        a.on = false;
        a.place = place;
        this.left--;
        this.events.push({ type: "out", i: a.i, x: a.x, place });
      }
      if (this.left <= 1 && !this.over) {
        const w = this.apples.find((a) => a.alive);
        w.place = 1;
        this.winner = w.i;
        this.over = true;
        this.events.push({ type: "win", i: w.i });
      }
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot meets its ball on the way down as high as it can: at the first
  // place along its fall, under a height of its own (`high`, a little off
  // each time), that its finger (no faster than `speed`) gets to in time;
  // failing that, the last before the bottom (so a ball knocked away is
  // chased, and met wherever it can be). It meets it on the line it wants
  // to hit it along: from the ball's way in to the way out it wants, up to
  // a height of its own and back over a place across with the most room
  // round it, near its own spot. Its finger waits back along that line,
  // presses just before they meet and flicks along it as fast as that
  // takes, then lets go. Its plan is looked at again every `every` steps
  // (a slow reaction: another ball knocking its own throws it out till
  // then).
  //   every  steps between looks
  //   speed  its finger's fastest, u/s
  //   high   the most it likes to meet its ball at (a share of the box)
  //   aim    how far off its line is (radians, either way)
  //   off    how far off the height it meets at is
  //   slip   the chance a hit is missed altogether (more as gravity grows)

  const LEVELS = [
    { every: 8, speed: 19, high: 0.35, aim: 0.25, off: 1.0, slip: 0.025 },
    { every: 4, speed: 24, high: 0.42, aim: 0.12, off: 0.6, slip: 0.01 },
    { every: 2, speed: 28, high: 0.55, aim: 0.07, off: 0.3, slip: 0.004 },
  ];
  const APEX = 0.75 * TOP; // the height a bot likes to send its ball up to
  const WIND = 0.14; // seconds of flick before they meet
  const AFTER = 0.12; // …and after

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, k: Math.floor(rng() * 9), plan: null, roll: true, fx: 0, fy: 0, hits: -1 };
  }

  // Where a ball going from x at vx is after t, off the sides (as many
  // times as it takes); and which way it's going then.
  function across(x, vx, t) {
    const lo = LEFT + R, w = RIGHT - R - lo;
    let p = (x - lo + vx * t) % (2 * w);
    if (p < 0) p += 2 * w;
    return p > w ? [lo + 2 * w - p, -vx * WALL_E] : [lo + p, vx];
  }

  // Where across to send it: of a few places round its own spot, the one
  // furthest from the other balls.
  function room(round, a) {
    let best = a.home, most = -1;
    for (const dx of [-2.5, -1.2, 0, 1.2, 2.5]) {
      const x = clamp(a.home + dx, LEFT + 1, RIGHT - 1);
      let near = Infinity;
      for (const o of round.apples) if (o !== a && o.state === "play") near = Math.min(near, Math.abs(o.x - x));
      const score = near - 0.15 * Math.abs(dx);
      if (score > most) (most = score), (best = x);
    }
    return best;
  }

  // A plan: the first place on the ball's way down, under the bot's
  // height, its finger gets to in time (else the last before the bottom).
  function plan(round, a, b, p, auto) {
    const g = round.g;
    if (b.roll) {
      // Each hit its own mistakes.
      b.roll = false;
      b.high = p.high * TOP + (2 * b.rng() - 1) * p.off;
      b.aim = (2 * b.rng() - 1) * p.aim;
      b.apex = APEX + (2 * b.rng() - 1) * 2;
      b.miss = !auto && b.rng() < p.slip * (g / G[0]) ** 2;
      b.to = room(round, a);
    }
    let best = null;
    for (let t = DT; t < 5; t += 2 * DT) {
      const y = a.y + a.vy * t - 0.5 * g * t * t;
      if (y < FLOOR + 0.6) break;
      if (a.vy - g * t > 0 || y > b.high) continue;
      best = meet(round, a, b, p, t);
      const back = best.un * WIND + 0.5;
      const far = hypot(best.x - best.nx * back - b.fx, best.y - best.ny * back - b.fy);
      if (far / p.speed <= t - WIND) break;
    }
    return best || meet(round, a, b, p, DT);
  }

  // Meeting the ball t from now: when (on the bot's clock, steps) and where
  // its bumper meets it, the line it flicks along (n) and how fast (un).
  function meet(round, a, b, p, t) {
    const g = round.g;
    const y = a.y + a.vy * t - 0.5 * g * t * t;
    const [x, vx] = across(a.x, a.vx, t);
    const vy = a.vy - g * t;
    // The way out: up to its apex, back down over b.to.
    const up = Math.sqrt(2 * g * Math.max(1, Math.min(b.apex, TOP - R - 0.5) - y));
    const wx = clamp((b.to - x) / ((2 * up) / g), -5, 5);
    let nx = wx - vx, ny = up - vy;
    const d = hypot(nx, ny);
    nx /= d;
    ny /= d;
    const c = cos(b.aim), s = sin(b.aim);
    [nx, ny] = [c * nx - s * ny, s * nx + c * ny];
    if (ny < 0.4) (ny = 0.4), (nx = Math.sign(nx) * Math.sqrt(1 - 0.16));
    const un = clamp(d / (1 + HIT_E) + vx * nx + vy * ny, 0, p.speed);
    return { at: round.n + t / DT, x: x - nx * (R + BR), y: y - ny * (R + BR), nx, ny, un };
  }

  // The bot's input for a step. `auto`: the winner, played on.
  function botThink(round, a, auto) {
    const b = a.bot || (a.bot = newBot(2, mulberry32(a.i + 1)));
    const p = auto ? LEVELS[2] : b.p;
    if (a.hits !== b.hits) (b.hits = a.hits), (b.roll = true);
    // (Once a flick's begun it's seen through: looked at again after.)
    const was = b.plan ? (b.plan.at - round.n) * DT : 0;
    const flicking = was <= WIND && was >= -AFTER;
    if (!b.plan || was < -AFTER || (++b.k % p.every === 0 && !flicking)) {
      if (b.miss && b.plan && was < -AFTER) b.roll = true; // (that one missed: the next, its own mistakes)
      b.plan = plan(round, a, b, p, auto);
    }
    const pl = b.plan;
    const tau = (pl.at - round.n) * DT;
    // Waiting back along the line, then the flick along it.
    const back = tau > WIND ? pl.un * WIND + 0.5 : pl.un * tau;
    const tx = clamp(pl.x - pl.nx * back, LEFT, RIGHT);
    const ty = clamp(pl.y - pl.ny * back, FLOOR - BR, TOP - BR);
    const dx = tx - b.fx, dy = ty - b.fy;
    const d = hypot(dx, dy);
    const most = p.speed * DT;
    if (d > most) (b.fx += (dx * most) / d), (b.fy += (dy * most) / d);
    else (b.fx = tx), (b.fy = ty);
    const press = !b.miss && tau < WIND + 0.2 && tau > -AFTER && (a.on || d < 1);
    return { x: b.fx, y: b.fy, button: press };
  }

  // The round modes/digest.js plays for this game's rules fingerprint: ten
  // apples played by its made-up pads (pressed on a step by press()), each
  // step's outcome mixed in. Then a round of bots, played through.
  function fingerprint({ mix: m, press, pads }) {
    const round = new Round(12345, pads.map(() => null));
    const inputs = () => pads.map((p) => ({ x: p.x * RIGHT, y: ((p.z + 1) / 2) * TOP * 0.6, button: p.b }));
    for (let k = 0; k < 120; k++) press(), round.lobby(inputs());
    round.start();
    for (let k = 0; k < 60 * 120 && !round.over; k++) {
      press();
      round.step(inputs());
      for (const a of round.apples) m(a.x), m(a.y), m(a.a), m(a.state);
    }
    m(round.winner);
    for (let k = 0; k < 60 * 3; k++) round.step(inputs());
    for (const a of round.apples) if (a.alive) m(a.x), m(a.y);
    const bots = new Round(54321, [2, 2, 2, 1, 1, 1, 0, 0, 0, 2]);
    for (let k = 0; k < 60 * 300 && !bots.over; k++) {
      bots.step();
      if (k % 30 === 0) for (const a of bots.apples) m(a.x), m(a.y), m(a.w), m(a.state);
    }
    m(bots.winner);
    m(bots.t);
  }

  // What online3d.js would mirror, by index: an apple's states, and what
  // m3 brings of yours.
  const STATES = ["play", "out"];
  const ME = ["x", "y", "vx", "vy", "a", "w"];

  // Online, where your bumper's held goes as the other games' stick does
  // (each part -1..1): x across the box, y over the bumper's reach (as
  // _hold keeps it). The server turns it back with fromStick.
  const X_MID = (LEFT + RIGHT) / 2, X_HALF = (RIGHT - LEFT) / 2;
  const Y_MID = (FLOOR + TOP) / 2 - BR, Y_HALF = (TOP - FLOOR) / 2;
  const toStick = (x, y) => [clamp((x - X_MID) / X_HALF, -1, 1), clamp((y - Y_MID) / Y_HALF, -1, 1)];
  const fromStick = (sx, sy) => [X_MID + sx * X_HALF, Y_MID + sy * Y_HALF];

  const Rules = { Round, DT, N, LEAD, LEFT, RIGHT, FLOOR, TOP, R, BR, LIFT, BUMP_V_MAX, G, HARD_T, LEVELS, gravityAt, mulberry32, fingerprint, STATES, ME, toStick, fromStick };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else window.Juggle = { Rules };
})();
