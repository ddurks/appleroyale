// Apple Bowls: ten apples, one bent sapling, and a run of boards in the
// grass with a flag stood by it. Boules, with yourself for the bowl: one
// at a time each apple is slung from the sapling (pull back anywhere, the
// start of the arc shows; let go) to come to rest on the boards as near
// the flag as it can: 3 points on the red, 2 on the cream, 1 anywhere
// else on them. Whoever's there already is in the way: knocked along the
// boards, or off their end (a point for whoever did it). The nearest the
// flag holds it, and scores a point each time another apple's thrown and
// it's still the nearest. When all ten have thrown the flag's moved and
// it's all thrown again, whoever's ahead going last. Four rounds, the last
// worth double; the most points wins. (Scored, as nothing else here is:
// nobody goes out.)
//
// This file is the rules (apples, the boards, bots): no Babylon, no page, so
// they run headless in node (module.exports) and on the server, which copies
// it. sling-view.js (the drawing) and sling-online.js (online3d.js's part,
// and PARTY3D) find them on window.AppleBowls.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // Seen side on: x across (the sapling on the left, the boards to its
  // right), y up from the grass. An apple in the air is a ball; on the
  // boards it only rolls along them; nothing tumbles freely, so a round is
  // the same wherever it's played.

  const DT = 1 / 60;
  const N = 10;
  const R = 0.85; // an apple, as a circle (common.js APPLE_R)
  const ENDS = 4; // rounds: everyone throws once in each
  // Points. Coming to rest on the boards: by how near the flag (within
  // BANDS[k][0] of it, BANDS[k][1]; anywhere else on them, ON_PTS). Each
  // apple you send off the boards: KNOCK. Holding the flag (the nearest
  // to it, of those on the boards): HOLD each time another apple's thrown,
  // and once more when the round's done. The last round's are all worth
  // LAST_TIMES as much.
  const BANDS = [[0.6, 3], [1.8, 2]];
  const ON_PTS = 1;
  const KNOCK = 1;
  const HOLD = 1;
  const LAST_TIMES = 2;

  // The sapling's apple, pulled back from here; the boards, their top
  // DECK_H up, from DECK_L to DECK_R; the flag somewhere along them, never
  // nearer an end than FLAG_ROOM, and each round at least FLAG_MOVE from
  // where it was.
  const SEAT_X = -6;
  const SEAT_Y = 1.9; // the apple's middle
  const DECK_L = -2.5;
  const DECK_R = 4;
  const DECK_H = 0.6;
  const FLAG_ROOM = 1.3;
  const FLAG_MOVE = 1;

  // A round: each apple in turn hops to the sapling (HOP_T) as the one
  // before is thrown, and may be thrown itself once that one's touched
  // down (and OPEN_AFTER more); let go sooner, it's thrown then as it was
  // let go. TURN_T to throw in: after it, it's thrown as it's pulled
  // (not pulled, it just drops off). The last one thrown, the round waits
  // till all's been still for REST_T (or REST_MAX), scores, and after
  // TALLY_T the next begins.
  const HOP_T = 0.4;
  const OPEN_AFTER = 0.1;
  const TURN_T = 3;
  const REST_T = 0.4;
  const LAND_T = 0.2; // an apple this long at rest on the boards has landed
  const REST_MAX = 4;
  const TALLY_T = 1.2;

  // The throw: its speed by how far the sapling's pulled (from MIN_PULL of
  // a full pull, V_MIN, to a full one, V_MAX), its way opposite the pull,
  // kept between AIM_LOW and AIM_HIGH up from level ahead.
  const GRAVITY = 24;
  const V_MIN = 7;
  const V_MAX = 17;
  const MIN_PULL = 0.2; // less than this isn't a pull
  const AIM_LOW = 0.1;
  const AIM_HIGH = 1.45;

  // Coming down on the boards faster than THUD it bounces (GROUND_E of
  // its speed back up, SKID of it kept along); slower, it's rolling, and
  // slows by ROLL a second each second. Two apples meeting: APPLE_E of
  // their closing speed back. One coming down on another's head squeezes
  // in: it stops there (GRIP of its speed kept, each step) and slips down
  // the side it's on, and the one under is shoved the other way (at
  // SHOVE, at the least) till there's room; so none ever rests on another.
  const THUD = 3;
  const GROUND_E = 0.3;
  const SKID = 0.7;
  const ROLL = 12;
  const APPLE_E = 0.4;
  const GRIP = 0.8;
  const SHOVE = 5;
  const END_E = 0.2; // off the boards' end, or its corner

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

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

  // ─── Apples in the air and on the boards ─────────────────────────────
  // These work on a "world": { apples, say(event) }: the round's own, or a
  // bot's copy of it, trying a throw in its head. An apple: { i, x, y, vx,
  // vy, state: "fly" in the air, "roll" on the boards (still, too), "out"
  // down on the grass; touched: it's come down on something; still:
  // seconds at rest; by: whose throw last sent it on its way (its own,
  // till another knocks it; -1 once it's off the boards) }.

  function flyStep(w, a) {
    a.vy -= GRAVITY * DT;
    a.x += a.vx * DT;
    a.y += a.vy * DT;
    // Another apple: one on the boards is shoved along them and no more
    // (the boards hold it up); two in the air, each as much as the other
    // (the lower-numbered of them sees to it).
    for (const b of w.apples) {
      if (b === a || (b.state !== "roll" && !(b.state === "fly" && b.i > a.i))) continue;
      let nx = a.x - b.x;
      let ny = a.y - b.y;
      const d = Math.hypot(nx, ny);
      if (d >= 2 * R) continue;
      if (d > 1e-6) (nx /= d), (ny /= d);
      else (nx = -0.6), (ny = 0.8);
      const on = b.state === "roll";
      const push = 2 * R - d;
      a.x += nx * push * (on ? 1 : 0.5);
      a.y += ny * push * (on ? 1 : 0.5);
      if (!on) (b.x -= nx * push * 0.5), (b.y -= ny * push * 0.5);
      const vn = (a.vx - b.vx) * nx + (a.vy - (on ? 0 : b.vy)) * ny;
      // (Of two in the air, whichever's going faster is the one doing the knocking.)
      const knocks = on || Math.hypot(a.vx, a.vy) >= Math.hypot(b.vx, b.vy) ? a : b;
      if (on && ny > 0.3) {
        // Down on its head: squeezing in (dead on, shoving it on the way
        // this one was going).
        const way = Math.abs(nx) > 0.05 ? -Math.sign(nx) : Math.sign(a.vx) || 1;
        if (vn < 0) (a.vx -= vn * nx), (a.vy -= vn * ny);
        a.vx *= GRIP;
        a.vy *= GRIP;
        if (b.vx * way < SHOVE) b.vx = way * SHOVE;
      } else {
        if (vn >= 0) continue;
        const j = (-(1 + APPLE_E) * vn) / (1 + (on ? nx * nx : 1));
        a.vx += j * nx;
        a.vy += j * ny;
        b.vx -= j * nx;
        if (!on) b.vy -= j * ny;
      }
      a.touched = true;
      b.still = 0;
      if (knocks.by >= 0) (knocks === a ? b : a).by = knocks.by;
      if (vn < -2) w.say({ type: "bonk", i: a.i, j: b.i, v: -vn });
    }
    // The boards: down onto their top, or off their end or its corner.
    const cx = clamp(a.x, DECK_L, DECK_R);
    const cy = Math.min(a.y, DECK_H);
    const d = Math.hypot(a.x - cx, a.y - cy);
    if (d < R) {
      a.touched = true;
      if (a.x === cx) {
        a.y = DECK_H + R;
        if (a.vy < -THUD) {
          w.say({ type: "thud", i: a.i, v: -a.vy });
          a.vy *= -GROUND_E;
          a.vx *= SKID;
        } else {
          a.vy = 0;
          a.state = "roll";
        }
      } else {
        const nx = (a.x - cx) / d;
        const ny = (a.y - cy) / d;
        a.x += nx * (R - d);
        a.y += ny * (R - d);
        const vn = a.vx * nx + a.vy * ny;
        if (vn < 0) (a.vx -= (1 + END_E) * vn * nx), (a.vy -= (1 + END_E) * vn * ny);
      }
    }
    if (a.y <= R) {
      // Down on the grass: out of this round.
      a.y = R;
      a.touched = true;
      a.state = "out";
      w.say({ type: "out", i: a.i, v: -a.vy });
      a.vx = a.vy = 0;
    }
  }

  // A step of the apples on the boards: each rolls, slowing; two meeting
  // pass their speed on; one whose middle's past an end drops off it.
  const ON = [];
  function rollStep(w) {
    ON.length = 0;
    for (const a of w.apples) if (a.state === "roll") ON.push(a);
    ON.sort((a, b) => a.x - b.x || a.i - b.i);
    for (const a of ON) {
      a.vx = Math.abs(a.vx) <= ROLL * DT ? 0 : a.vx - Math.sign(a.vx) * ROLL * DT;
      a.x += a.vx * DT;
      a.still = a.vx === 0 ? a.still + DT : 0;
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let k = 0; k + 1 < ON.length; k++) {
        const a = ON[k];
        const b = ON[k + 1];
        const over = 2 * R - (b.x - a.x);
        if (over <= 0) continue;
        a.x -= over / 2;
        b.x += over / 2;
        const closing = a.vx - b.vx;
        if (closing <= 0) continue;
        const j = ((1 + APPLE_E) * closing) / 2;
        if (Math.abs(a.vx) >= Math.abs(b.vx)) b.by = a.by;
        else a.by = b.by;
        a.vx -= j;
        b.vx += j;
        a.still = b.still = 0;
        if (closing > 2) w.say({ type: "bonk", i: a.i, j: b.i, v: closing });
      }
    }
    for (const a of ON) {
      if (a.x >= DECK_L && a.x <= DECK_R) continue;
      a.state = "fly";
      w.say({ type: "off", i: a.i, by: a.by });
      a.by = -1; // (what it brushes on its way down, it isn't knocking)
    }
  }

  // What a pull (x, y: the way it'll go, as long as the pull, of a full
  // one) throws an apple at: { vx, vy }.
  function throwOf(x, y) {
    const ang = clamp(Math.atan2(y, x), AIM_LOW, AIM_HIGH);
    const v = lerp(V_MIN, V_MAX, clamp((Math.hypot(x, y) - MIN_PULL) / (1 - MIN_PULL), 0, 1));
    return { vx: v * Math.cos(ang), vy: v * Math.sin(ang) };
  }

  // Whoever holds the flag: the nearest to it on the boards (null: nobody's on them).
  function holder(apples, flag) {
    let best = null;
    for (const a of apples) if (a.state === "roll" && (!best || Math.abs(a.x - flag) < Math.abs(best.x - flag))) best = a;
    return best;
  }

  // What an apple's place is worth: on the boards, by how near the flag.
  function band(a, flag) {
    if (a.state !== "roll") return 0;
    const d = Math.abs(a.x - flag);
    for (const [within, pts] of BANDS) if (d <= within) return pts;
    return ON_PTS;
  }

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each apple,
    // null for one played by hand.
    constructor(seed, levels) {
      this.rng = mulberry32(seed);
      this.t = 0;
      this.over = false;
      this.winner = -1;
      this.events = []; // what happened, for the drawing: { type, i, ... }
      this.apples = levels.map((level, i) => ({
        i,
        x: SEAT_X, y: SEAT_Y, vx: 0, vy: 0,
        state: "wait", // wait (its turn to come), hop (to the sapling), seat (on it), fly, roll, out
        ht: 0, // seconds into its hop
        ax: 0, ay: 0, // its pull, once it's pulled…
        pulled: false,
        let: false, // …and let go: thrown as soon as it may be
        touched: false, still: 0, by: i,
        landed: false, // it's come to rest on the boards, and scored for it
        score: 0,
        won: 0, // …of it this round
        bot: level === null ? null : newBot(level, this.rng),
      }));
      // Who throws when in the first round: by lot.
      this.order = this.apples.map((a) => a.i);
      for (let i = N - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
      }
      this.flag = (DECK_L + DECK_R) / 2;
      this._end(0);
    }

    say(e) {
      this.events.push(e);
    }

    // The apples, best first: most points; level, whoever won more of
    // them this round, then whoever threw later in it.
    standing() {
      return [...this.apples].sort((a, b) => b.score - a.score || b.won - a.won || this.order.indexOf(b.i) - this.order.indexOf(a.i));
    }

    // Where apple i stands (1 first; apples level on points share a place).
    place(i) {
      return 1 + this.apples.filter((b) => b.score > this.apples[i].score).length;
    }

    // Apple a (if any) wins pts (`how`: "land", "knock" or "hold"), as
    // many times over as this round's are worth.
    _win(a, pts, how) {
      if (!a || !pts || this.phase === "lobby") return;
      pts *= this.end === ENDS - 1 ? LAST_TIMES : 1;
      a.score += pts;
      a.won += pts;
      this.say({ type: "win", i: a.i, pts, how });
    }

    // Round n begins: the flag somewhere new, everyone back to wait, and
    // after the first, whoever's ahead throwing last (level on points,
    // whoever threw sooner last time).
    _end(n) {
      this.end = n;
      this.phase = "throw"; // throw → rest (the last one thrown, till all's still) → tally → the next round's throw… → over
      this.pt = 0; // seconds into rest, or tally
      if (n > 0) {
        const was = this.order;
        this.order = [...was].sort((i, j) => this.apples[i].score - this.apples[j].score || was.indexOf(j) - was.indexOf(i));
        let x;
        do x = lerp(DECK_L + FLAG_ROOM, DECK_R - FLAG_ROOM, this.rng());
        while (Math.abs(x - this.flag) < FLAG_MOVE);
        this.flag = x;
      } else this.flag = lerp(DECK_L + FLAG_ROOM, DECK_R - FLAG_ROOM, this.rng());
      for (const a of this.apples) Object.assign(a, { state: "wait", x: SEAT_X, y: SEAT_Y, vx: 0, vy: 0, pulled: false, let: false, touched: false, still: 0, won: 0 });
      this.turn = 0; // how many have been thrown this round: order[turn] is up
      this.throws = (this.throws || 0) + 1; // (a number for each turn there's been)
      this.last = null; // the one thrown before whoever's up
      this.open = false; // whoever's up may be thrown
      this.clock = 0; // seconds since it might
      this.say({ type: "end", n });
      this._hop(this.apples[this.order[0]]);
    }

    // Whoever's up: the apple on the sapling, or on its way there (null:
    // all ten have thrown).
    get up() {
      return this.turn < N && this.phase === "throw" ? this.apples[this.order[this.turn]] : null;
    }

    _hop(a) {
      Object.assign(a, { state: "hop", ht: 0, x: SEAT_X, y: SEAT_Y, vx: 0, vy: 0, pulled: false, let: false, touched: false, still: 0 });
      this.say({ type: "hop", i: a.i });
    }

    _launch(a, x, y) {
      Object.assign(a, throwOf(x, y), { state: "fly", pulled: false, let: false, touched: false, still: 0, by: a.i, landed: false });
      this.say({ type: "launch", i: a.i, pull: Math.min(1, Math.hypot(x, y)) });
    }

    // An apple hopping to the sapling, or on it. Its input: { x, y,
    // button }: button held, it's pulling, x and y its pull (throwOf; less
    // than MIN_PULL, it's eased off: not pulled); button up after a pull,
    // it's let go.
    _seat(a, input) {
      if (a.state === "hop") {
        a.ht += DT;
        if (a.ht >= HOP_T) a.state = "seat";
      } else if (a.state === "seat") {
        if (input.button) {
          a.pulled = Math.hypot(input.x, input.y) >= MIN_PULL;
          a.let = false;
          if (a.pulled) (a.ax = input.x), (a.ay = input.y);
        } else if (a.pulled) a.let = true;
      }
    }

    // One step of 1/60 s. inputs[i]: { x, y, button } for each apple
    // played by hand (_seat); bots think for themselves.
    step(inputs = []) {
      const none = { x: 0, y: 0, button: false };
      if (this.over) return this._physics(); // (whatever's still moving comes to rest)
      this.t += DT;
      const up = this.up;
      if (up) {
        this._seat(up, up.bot ? botThink(this, up) : inputs[up.i] || none);
        if (!this.open && up.state === "seat" && (!this.last || this.last.touched)) {
          this.clock += DT;
          if (this.clock >= (this.last ? OPEN_AFTER : 0)) (this.open = true), (this.clock = 0), this.say({ type: "open", i: up.i });
        } else if (this.open) {
          this.clock += DT;
          if (up.let || this.clock >= TURN_T) {
            // Thrown: as let go, or as pulled when its time ran out, or
            // just dropping off. (Whoever holds the flag has held it
            // through another throw.)
            this._win(holder(this.apples, this.flag), HOLD, "hold");
            up.pulled ? this._launch(up, up.ax, up.ay) : this._launch(up, MIN_PULL, 0);
            this.last = up;
            this.open = false;
            this.clock = 0;
            this.turn++;
            this.throws++;
            if (this.up) this._hop(this.up);
            else this.phase = "rest";
          }
        }
      }
      this._physics();
      if (this.phase === "rest") {
        this.pt += DT;
        if (this.pt >= REST_MAX || this.apples.every((a) => a.state === "out" || (a.state === "roll" && a.still >= REST_T))) this._tally();
      } else if (this.phase === "tally") {
        this.pt += DT;
        if (this.pt < TALLY_T) return;
        if (this.end + 1 < ENDS) this._end(this.end + 1);
        else this._finish();
      }
    }

    // Everything moves; whoever's come to rest on the boards scores for
    // where, and whoever's sent another off them, for that.
    _physics() {
      const n = this.events.length;
      for (const a of this.apples) if (a.state === "fly") flyStep(this, a);
      rollStep(this);
      for (let k = n; k < this.events.length; k++) {
        const e = this.events[k];
        if (e.type === "off" && e.by !== e.i) this._win(this.apples[e.by], KNOCK, "knock");
      }
      for (const a of this.apples) {
        if (a.landed || a.state !== "roll" || a.still < LAND_T) continue;
        a.landed = true;
        this._win(a, band(a, this.flag), "land");
      }
    }

    // The round's done: whoever holds the flag scores for it once more.
    _tally() {
      this.phase = "tally";
      this.pt = 0;
      this.say({ type: "tally" });
      this._win(holder(this.apples, this.flag), HOLD, "hold");
    }

    _finish() {
      this.over = true;
      this.phase = "over";
      this.winner = this.standing()[0].i;
      this.say({ type: "over", i: this.winner });
    }

    // One step of the lobby, before the round: the apples played by hand
    // on the sapling, thrown as often as they like at the boards, for
    // nothing (each hopping back once it's come to rest); the bots wait.
    // start() then begins the round. (A round played straight through, as
    // headless, never comes here.)
    lobby(inputs = []) {
      const none = { x: 0, y: 0, button: false };
      if (this.phase !== "lobby") {
        this.phase = "lobby";
        this.flag = (DECK_L + DECK_R) / 2;
        for (const a of this.apples) a.state = a.bot ? "wait" : "seat";
      }
      for (const a of this.apples) {
        if (a.bot) continue;
        this._seat(a, inputs[a.i] || none);
        if (a.state === "seat" && a.let) this._launch(a, a.ax, a.ay);
        else if (a.state === "out" || a.state === "roll") {
          a.still += a.state === "out" ? DT : 0;
          if (a.still > 2 * REST_T) this._hop(a);
        }
      }
      this._physics();
    }

    start() {
      this.t = 0;
      for (const a of this.apples) a.score = 0;
      this.throws = 0;
      this._end(0);
    }

    // Apple i handed to a bot, or (null) to a hand, at any step (online:
    // its player's gone, or come). Whatever pull it had is let off; in the
    // lobby it's back to wait, or hops to the sapling; a bot handed one in
    // the middle of its turn takes its time over the throw from there.
    hand(i, bot) {
      const a = this.apples[i];
      if (!a.bot === !bot) return;
      a.bot = bot;
      if (a.state === "hop" || a.state === "seat") a.pulled = a.let = false;
      if (this.phase === "lobby") bot ? (a.state = "wait") : this._hop(a);
      else if (bot) Object.assign(bot, { turn: this.throws, wait: this.clock + lerp(bot.p.wait[0], bot.p.wait[1], bot.rng()), plan: null });
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot, once it may throw, thinks of some throws (at the flag, short
  // of it and past it, at each apple on the boards and at its near
  // shoulder; each flat, middling or lobbed), tries each in its head
  // against the boards as they are, and takes the one that leaves it best
  // off. Then its hand isn't as good as its eye: the throw's angle and
  // strength are off by a little. Levels differ in how many throws they
  // think of, how far off the hand is, and how much they mind the flag
  // being held by whoever's ahead. Normal is about as good as someone playing casually
  // on a phone, who should win about one game in ten against nine of them.

  // looks: throws thought of; ang (radians), pow (of the pull): how far
  // off the throw is; spite: how much a point taken from whoever's ahead
  // in the game is worth to it; wait: seconds from when it may throw to
  // when it does, between.
  const LEVELS = [
    { looks: 3, ang: 0.11, pow: 0.11, spite: 0, wait: [0.15, 0.35] },
    { looks: 8, ang: 0.075, pow: 0.075, spite: 0.5, wait: [0.15, 0.35] },
    { looks: 40, ang: 0.02, pow: 0.02, spite: 1, wait: [0.15, 0.35] },
  ];
  const KEEP = 0.5; // what a bot takes the chance to be of whoever holds the flag still holding it after another throw
  const ANGLES = [0.35, 0.6, 0.85, 1.1, 1.3]; // throws tried: this far up from level…
  const AT_FLAG = [0, -0.9, 0.9, -1.8, 1.8]; // …to come down this far from the flag…
  const AT_APPLE = [-0.9, -1.6, 0]; // …or from an apple on the boards
  const SIM_STEPS = 300; // a throw tried in its head: this many steps at the most

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, turn: -1, wait: 0, plan: null };
  }

  // About -1 to 1, mostly near 0.
  const rough = (rng) => (rng() + rng() + rng() - 1.5) / 0.75;

  // How hard (of a full pull) to throw at `ang` up from level to come
  // down on the boards at x; null if that's out of reach.
  function powerTo(x, ang) {
    const dx = x - SEAT_X;
    const drop = dx * Math.tan(ang) - (DECK_H + R - SEAT_Y);
    if (dx <= 0 || drop <= 0) return null;
    const v = Math.sqrt((GRAVITY * dx * dx) / (2 * Math.cos(ang) ** 2 * drop));
    const power = lerp(MIN_PULL, 1, (v - V_MIN) / (V_MAX - V_MIN));
    return power < MIN_PULL || power > 1 ? null : power;
  }

  // The pull for a throw at `ang`, `power` of a full pull.
  const pullOf = (ang, power) => ({ x: power * Math.cos(ang), y: power * Math.sin(ang), button: true });

  // What a throw ({ ang, power }) by apple a would come to, nobody else
  // throwing: { apples: as they'd come to rest, knocked: how many it would
  // send off the boards }.
  function tryShot(round, a, shot) {
    const w = { apples: [], knocked: 0, say: (e) => e.type === "off" && e.by === a.i && e.i !== a.i && w.knocked++ };
    for (const b of round.apples) if (b.state === "fly" || b.state === "roll") w.apples.push({ i: b.i, x: b.x, y: b.y, vx: b.vx, vy: b.vy, state: b.state, still: 0, by: b.by });
    const p = pullOf(shot.ang, shot.power);
    w.apples.push({ i: a.i, x: SEAT_X, y: SEAT_Y, ...throwOf(p.x, p.y), state: "fly", still: 0, by: a.i });
    w.apples.sort((b, c) => b.i - c.i);
    for (let n = 0; n < SIM_STEPS; n++) {
      for (const b of w.apples) if (b.state === "fly") flyStep(w, b);
      rollStep(w);
      if (w.apples.every((b) => b.state === "out" || (b.state === "roll" && b.vx === 0))) break;
    }
    return w;
  }

  // The throw a bot (or anyone as good as p: LEVELS) would make as apple
  // a now: { ang, power }.
  function planShot(round, a, p, rng) {
    const shots = [];
    const aim = (x) => {
      for (const ang of ANGLES) {
        const power = powerTo(x, ang);
        if (power !== null) shots.push({ ang, power });
      }
    };
    for (const d of AT_FLAG) aim(round.flag + d);
    for (const b of round.apples) if (b.state === "roll") for (const d of AT_APPLE) aim(b.x + d);
    for (let i = shots.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shots[i], shots[j]] = [shots[j], shots[i]];
    }
    // Whoever's ahead in the game, but for this one; who holds the flag;
    // and what holding it is likely to be worth from here to the round's
    // end (a point for each throw it's held through, and the last).
    const ahead = round.standing().find((b) => b !== a);
    const held = holder(round.apples, round.flag);
    const left = N - 1 - round.turn;
    let holding = KEEP ** left;
    for (let k = 1; k <= left; k++) holding += KEEP ** k;
    let best = shots[0] || { ang: 0.8, power: 0.6 };
    let most = -Infinity;
    for (const s of shots.slice(0, p.looks)) {
      const w = tryShot(round, a, s);
      const me = w.apples.find((b) => b.i === a.i);
      const holds = holder(w.apples, round.flag);
      // Its own place (the nearer the flag the better, within a band
      // too), the flag if it's taken it, the apples knocked off; and the
      // flag taken from the one ahead.
      let good = band(me, round.flag) + KNOCK * w.knocked + (holds === me ? HOLD * holding : 0);
      if (me.state === "roll") good += 0.3 * (1 - Math.abs(me.x - round.flag) / (DECK_R - DECK_L));
      if (held === ahead && !(holds && holds.i === ahead.i)) good += p.spite * HOLD * holding;
      if (good > most) (most = good), (best = s);
    }
    return { ang: clamp(best.ang + rough(rng) * p.ang, AIM_LOW, AIM_HIGH), power: clamp(best.power + rough(rng) * p.pow, MIN_PULL + 0.02, 1) };
  }

  function botThink(round, a) {
    const b = a.bot;
    if (a.state !== "seat") return { x: 0, y: 0, button: false };
    if (b.turn !== round.throws) {
      b.turn = round.throws;
      b.wait = lerp(b.p.wait[0], b.p.wait[1], b.rng());
      b.plan = null;
    }
    // Pulled back, waiting, its aim wandering; then, once it may throw,
    // in to where it's wanted, and let go.
    const idle = pullOf(0.8 + 0.2 * Math.sin(5 * round.t + a.i), 0.55);
    if (!round.open) return idle;
    if (!b.plan) b.plan = planShot(round, a, b.p, b.rng);
    if (round.clock >= b.wait) return { x: 0, y: 0, button: false };
    const want = pullOf(b.plan.ang, b.plan.power);
    const f = Math.min(1, round.clock / (0.7 * b.wait));
    return { x: lerp(idle.x, want.x, f), y: lerp(idle.y, want.y, f), button: true };
  }

  // The game modes/digest.js plays for this game's rules fingerprint: ten
  // apples played by its pads (the stick's two numbers the pull, as online).
  function fingerprint({ mix, press, pads }) {
    const round = new Round(12345, pads.map(() => null));
    const inputs = () => pads.map((p) => ({ x: p.x, y: p.z, button: p.b }));
    for (let k = 0; k < 120; k++) press(), round.lobby(inputs());
    round.start();
    for (let k = 0; k < 60 * 240 && !round.over; k++) {
      press();
      round.step(inputs());
      for (const a of round.apples) mix(a.x), mix(a.y), mix(a.state), mix(a.score);
      mix(round.flag), mix(round.turn);
    }
    mix(round.winner);
  }

  // The lists are the server's (drawvidverse's games/appleroyale/sims/sling.ts),
  // by index: an apple's states, the round's phases, and what m3 brings of
  // yours.
  const STATES = ["wait", "hop", "seat", "fly", "roll", "out"];
  const PHASES = ["lobby", "throw", "rest", "tally", "over"];
  const ME = ["state", "ht", "pulled", "ax", "ay", "let", "open", "clock"];

  const Rules = { Round, DT, N, R, ENDS, BANDS, ON_PTS, KNOCK, HOLD, LAST_TIMES, SEAT_X, SEAT_Y, DECK_L, DECK_R, DECK_H, HOP_T, TURN_T, TALLY_T, GRAVITY, V_MIN, V_MAX, MIN_PULL, AIM_LOW, AIM_HIGH, LEVELS, throwOf, powerTo, pullOf, planShot, band, holder, mulberry32, fingerprint, STATES, PHASES, ME };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else window.AppleBowls = { Rules };
})();
