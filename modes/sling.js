// Crate Crash: ten apples slung at a stack of orchard things (crates,
// barrels, pumpkins, baskets, jars of cider) from bent saplings either side
// of it. You are the apple: pull back anywhere to aim (the start of the arc
// shows), and when the count runs out everyone flies together; tap in the
// air to dive. Whatever you knock out, topple or send smashing down is
// yours, worth more the harder it is to get at. Five volleys, each a new
// stack and a sapling higher up; the most points wins. (The first game
// here that's scored: nobody goes out.)

// The rules (apples, the stack, bots) come first and touch neither Babylon
// nor the page, so they run headless in node (module.exports); the drawing
// after them only when there's a BABYLON. Needs common.js, grass.js and arena3d.js.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // Seen side on: x across (the stack in the middle, round 0), y up from
  // the grass. Nothing tumbles freely: the stack's pieces only ever drop
  // straight down, so a round is the same wherever it's played.

  const DT = 1 / 60;
  const N = 10;
  const R = 0.85; // an apple, as a circle (common.js APPLE_R)
  const VOLLEYS = 5;

  // The saplings: five each side, one over another, an apple on each
  // (apple i: left for even i, right for odd; yours, 0, on the left). Each
  // volley everyone moves a sapling up (the top one down to the bottom), so
  // over a game every apple throws once from each height.
  const TIERS = 5;
  const SEAT_X = 9;
  const SEAT_Y = 1.5; // the lowest apple's middle
  const SEAT_GAP = 2.9; // (room for a name under each)
  const seatOf = (side, tier) => ({ x: side * SEAT_X, y: SEAT_Y + tier * SEAT_GAP });

  // A volley: the new stack comes down and everyone hops to their sapling
  // (READY_T); then AIM_T to pull back and aim, and everyone's thrown at
  // once, each as it's pulled then or was when it last let go (never
  // pulled, it just drops off); then till it's all come to rest (or
  // FLY_MAX).
  const READY_T = 1.2;
  const AIM_T = 5;
  const FLY_MAX = 3.2;
  const FLY_MIN = 0.6;
  const STILL_T = 0.3; // an apple this long at rest has landed
  const HOP_T = 0.7; // an apple's hop to its next sapling…
  const HOP_H = 2.5; // …this high over the straight way there

  // The throw: its speed by how far the sapling's pulled (of a full pull),
  // its way opposite the pull, kept between AIM_LOW and AIM_HIGH of level
  // ahead (no throwing backwards).
  const GRAVITY = 24;
  const V_MAX = 20;
  const MIN_PULL = 0.2; // less than this isn't a pull
  const AIM_LOW = -1.2;
  const AIM_HIGH = 1.5;
  // The dive: once a flight, a tap sends it straight down.
  const DIVE_V = 14;
  const DIVE_KEEP = 0.15; // of its speed across
  const DIVE_AFTER = 0.12; // seconds in the air before it can

  // Hitting things. How hard: mostly its speed into the piece, a little its
  // speed whatever the way. As hard as the piece is tough, the piece is
  // knocked out and the apple goes on through with `keep` of its speed;
  // softer, the apple bounces off and the piece is that much weaker.
  const HIT_N = 0.75;
  const HIT_SOFT = 2.5; // under this it's a touch, not a hit
  const DMG = 0.6; // of a hit that didn't knock it out, off its toughness
  const BOUNCE = 0.3;
  const GROUND_E = 0.3;
  const THUD = 4; // coming down faster than this, it bounces
  const ROLL = 5; // 1/s, slowing on the grass or on a piece
  const APPLE_E = 0.6; // two apples meeting in the air
  const X_MAX = 16;

  // The pieces: how wide and tall, how tough, what they're worth, what an
  // apple keeps of its speed going through one; `drop`: falling this far or
  // further, it smashes as it lands (for whoever sent it down).
  const KINDS = {
    crate: { w: 1.4, h: 1.4, tough: 9, pts: 1, keep: 0.3 },
    barrel: { w: 1.3, h: 1.4, tough: 22, pts: 2, keep: 0.3 }, // (nothing's hard enough at once: it takes a second hit)
    pumpkin: { w: 1.3, h: 1, tough: 6, pts: 2, keep: 0.55, drop: 1.2 },
    basket: { w: 1.3, h: 0.9, tough: 5, pts: 3, keep: 0.6, drop: 1.2 },
    jar: { w: 0.8, h: 1.15, tough: 4, pts: 5, keep: 0.85, drop: 0.6 },
    plank: { w: 1.4, h: 0.25, tough: 10, pts: 1, keep: 0.4 }, // (as wide as what it spans)
  };
  // The stacks, as pictures: seven columns COL apart, the top row first;
  // c crate, b barrel, p pumpkin, k basket, j jar, = a plank across the
  // columns it runs over (resting on the tallest under it), . nothing.
  // Each column's pieces stand on what's under them. A game takes
  // VOLLEYS of them, in any order, each either way round.
  const COL = 1.5;
  const COLS = 7;
  const LETTERS = { c: "crate", b: "barrel", p: "pumpkin", k: "basket", j: "jar" };
  const STACKS = [
    ["..bjb..", "..ccc..", "kccccck", "bcccccb", "ccbcbcc"],
    ["....j..", ".=====.", ".c.p.c.", ".c.c.c.", "kcjcjck", "ccbcbcc"],
    ["bjb.bjb", "ccc.ccc", "cc===cc", "cbc.cbc", "ccckccc"],
    [".bjbjb.", "pcccccp", "cbcccbc", "ccbcbcc"],
    ["..j....", ".=====.", ".c.k.c.", "kcpcpck", "bcccccb", "ccbcbcc"],
    [".....j.", "....kcc", "...cccb", "..pcccc", ".cccccb", "kcccccc"],
    ["j.....j", "c...k.c", "c.===.c", "b.c.c.b", "cpcjcpc"],
    ["..bjb..", "..ckc..", "..ccc..", ".ccbcc.", "kcbcbck", "cccbccc"],
  ];
  const PRACTICE = ["...p...", "..ccc.."]; // the lobby's…
  const PRACTICE_AT = 4.5; // …thrown at this long into it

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

  // A stack's pieces from its picture (`flip`: the other way round):
  // { id, kind, k (its KINDS), x (its middle), y (its foot), w, h }, and
  // as they go, vy, falling, dmg (toughness lost), gone, by (who sent it
  // falling).
  function buildStack(rows, flip) {
    const pieces = [];
    const tops = Array(COLS).fill(0);
    const mid = (COLS - 1) / 2;
    const add = (kind, x, y, w) => {
      const k = KINDS[kind];
      pieces.push({ id: pieces.length, kind, k, x, y, w: w || k.w, h: k.h, vy: 0, falling: false, fallFrom: 0, dmg: 0, gone: false, by: -1 });
    };
    for (let r = rows.length - 1; r >= 0; r--) {
      const row = flip ? [...rows[r]].reverse().join("") : rows[r];
      for (let c = 0; c < COLS; c++) {
        const ch = row[c];
        if (ch === "=") {
          let e = c;
          while (row[e + 1] === "=") e++;
          const y = Math.max(...tops.slice(c, e + 1));
          add("plank", ((c + e) / 2 - mid) * COL, y, (e - c) * COL + KINDS.plank.w);
          for (let n = c; n <= e; n++) tops[n] = y + KINDS.plank.h;
          c = e;
        } else if (LETTERS[ch]) {
          add(LETTERS[ch], (c - mid) * COL, tops[c]);
          tops[c] += KINDS[LETTERS[ch]].h;
        }
      }
    }
    return pieces;
  }

  // ─── The stack and an apple in the air ───────────────────────────────
  // These work on a "world": { pieces, dirty (something's been knocked out
  // or is falling), score(i, pts), say(event) }: the round's own, or a
  // bot's copy of it, trying a throw in its head.

  // Piece p is knocked out by apple i (how: "knock" by a hit, "smash"
  // landing, "topple" off what held it): whatever stood on it is i's to
  // answer for.
  function knock(w, p, i, how, vx = 0, vy = 0) {
    p.gone = true;
    w.dirty = true;
    const over = [p];
    const live = w.pieces.filter((q) => !q.gone).sort((a, b) => a.y - b.y || a.id - b.id);
    for (const q of live) {
      if (!over.some((o) => q.y >= o.y + o.h - 0.01 && Math.min(q.x + q.w / 2, o.x + o.w / 2) - Math.max(q.x - q.w / 2, o.x - o.w / 2) > 0.1)) continue;
      q.by = i;
      over.push(q);
    }
    if (i >= 0) w.score(i, p.k.pts);
    w.say({ type: how, piece: p, i, pts: p.k.pts, vx, vy });
  }

  // A step of the stack: each piece, lowest first, drops till it stands on
  // the tallest thing under it (or the grass); one that lands after
  // falling far enough for its kind smashes; one standing with its middle
  // out past what holds it up topples off.
  function settle(w) {
    const live = w.pieces.filter((q) => !q.gone).sort((a, b) => a.y - b.y || a.id - b.id);
    let moving = false;
    const out = [];
    for (let n = 0; n < live.length; n++) {
      const p = live[n];
      let floor = 0;
      let left = Infinity;
      let right = -Infinity;
      for (let m = 0; m < n; m++) {
        const q = live[m];
        if (q.gone) continue;
        const l = Math.max(p.x - p.w / 2, q.x - q.w / 2);
        const r = Math.min(p.x + p.w / 2, q.x + q.w / 2);
        if (r - l <= 0.1) continue;
        const top = q.y + q.h;
        if (top > floor + 0.001) (floor = top), (left = l), (right = r);
        else if (top > floor - 0.001) (left = Math.min(left, l)), (right = Math.max(right, r));
      }
      if (p.y > floor + 1e-6) {
        if (!p.falling) Object.assign(p, { falling: true, fallFrom: p.y, vy: 0 });
        p.vy -= GRAVITY * DT;
        p.y += p.vy * DT;
        moving = true;
        if (p.y > floor) continue;
        p.y = floor;
        p.falling = false;
        if (p.k.drop && p.fallFrom - floor >= p.k.drop) out.push([p, "smash"]);
        else w.say({ type: "land", piece: p, v: -p.vy });
        p.vy = 0;
      } else if (floor > 0 && (p.x < left - 0.05 || p.x > right + 0.05)) out.push([p, "topple"]);
    }
    // (Gone only once every piece has had its step, whatever order they're in.)
    for (const [p, how] of out) knock(w, p, p.by, how);
    w.dirty = moving || out.length > 0;
  }

  // A step of an apple in the air (a: { i, side, x, y, vx, vy, ft seconds
  // flown, still seconds at rest, dived, down: it's touched the grass });
  // `button`: a tap, to dive.
  const TOUCHED = [];
  function flyStep(w, a, button) {
    a.ft += DT;
    if (button && !a.dived && a.ft >= DIVE_AFTER) {
      a.dived = true;
      a.vx *= DIVE_KEEP;
      a.vy = Math.min(a.vy, -DIVE_V);
      w.say({ type: "dive", i: a.i });
    }
    a.vy -= GRAVITY * DT;
    a.x += a.vx * DT;
    a.y += a.vy * DT;
    let held = false; // something under it
    // What it's touching, the piece it's deepest into first (level, the
    // one nearer its own side, then the lower): so a throw and its mirror
    // from the other side go just the same.
    TOUCHED.length = 0;
    for (const p of w.pieces) {
      if (p.gone) continue;
      const nx = a.x - clamp(a.x, p.x - p.w / 2, p.x + p.w / 2);
      const ny = a.y - clamp(a.y, p.y, p.y + p.h);
      if (nx < R && nx > -R && ny < R && ny > -R && nx * nx + ny * ny < R * R) (p.near = nx * nx + ny * ny), TOUCHED.push(p);
    }
    if (TOUCHED.length > 1) TOUCHED.sort((p, q) => p.near - q.near || (p.x - q.x) * -a.side || p.y - q.y);
    for (const p of TOUCHED) {
      if (p.gone) continue;
      // From the piece's nearest point to the apple's middle (which may
      // have been moved by the last piece).
      const half = p.w / 2;
      let nx = a.x - clamp(a.x, p.x - half, p.x + half);
      let ny = a.y - clamp(a.y, p.y, p.y + p.h);
      const d = Math.sqrt(nx * nx + ny * ny);
      if (d >= R) continue;
      let depth = R - d;
      if (d > 1e-6) (nx /= d), (ny /= d);
      else {
        // Its middle's inside: out by the nearest side.
        const sides = [p.y + p.h - a.y, a.x - (p.x - half), p.x + half - a.x, a.y - p.y];
        const m = Math.min(...sides);
        [nx, ny] = [[0, 1], [-1, 0], [1, 0], [0, -1]][sides.indexOf(m)];
        depth = R + m;
      }
      const vn = a.vx * nx + a.vy * ny;
      const hit = vn < 0 ? HIT_N * -vn + (1 - HIT_N) * Math.sqrt(a.vx * a.vx + a.vy * a.vy) : 0;
      if (hit > HIT_SOFT && hit >= p.k.tough - p.dmg) {
        knock(w, p, a.i, "knock", a.vx, a.vy);
        a.vx *= p.k.keep;
        a.vy *= p.k.keep;
        continue;
      }
      a.x += nx * depth;
      a.y += ny * depth;
      if (ny > 0.7) held = true;
      if (vn >= 0) continue;
      if (hit > HIT_SOFT) {
        p.dmg += DMG * hit;
        a.vx -= (1 + BOUNCE) * vn * nx;
        a.vy -= (1 + BOUNCE) * vn * ny;
        w.say({ type: "crack", piece: p, i: a.i, hit });
      } else {
        a.vx -= vn * nx;
        a.vy -= vn * ny;
      }
    }
    if (a.y < R) {
      a.y = R;
      a.down = true;
      held = true;
      if (a.vy < -THUD) {
        w.say({ type: "thud", i: a.i, v: -a.vy });
        a.vy *= -GROUND_E;
        a.vx *= 0.75;
      } else a.vy = Math.max(a.vy, 0);
    }
    if (held) a.vx *= Math.exp(-ROLL * DT);
    if (Math.abs(a.x) > X_MAX) (a.x = Math.sign(a.x) * X_MAX), (a.vx = 0);
    a.still = held && Math.abs(a.vx) < 0.5 && Math.abs(a.vy) < 0.8 ? a.still + DT : 0;
    if (a.still > STILL_T) a.vx = 0;
  }

  // What apple a's pull (x, y: the way it'll go, as long as the pull, of a
  // full one) throws it at: { vx, vy }.
  function throwOf(a, x, y) {
    const ang = clamp(Math.atan2(y, x * -a.side), AIM_LOW, AIM_HIGH);
    const v = V_MAX * Math.min(1, Math.hypot(x, y));
    return { vx: -a.side * v * Math.cos(ang), vy: v * Math.sin(ang) };
  }

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each apple,
    // null for one played by hand.
    constructor(seed, levels) {
      this.rng = mulberry32(seed);
      this.lobbyRng = mulberry32(seed ^ 0x9e3779b9); // the lobby's own, so the round's goes as it would without one
      this.t = 0;
      this.over = false;
      this.winner = -1;
      this.events = []; // what happened, for the drawing: { type, i, piece, ... }
      this.scoring = true;
      this.dirty = false;
      this.turn = 0;
      // This game's stacks.
      const order = STACKS.map((_, k) => k);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      this.stacks = order.slice(0, VOLLEYS).map((k) => ({ rows: STACKS[k], flip: this.rng() < 0.5 }));
      this.apples = levels.map((level, i) => {
        const side = i % 2 ? 1 : -1;
        const tier0 = Math.floor(i / 2) % TIERS;
        return {
          i, side, tier0,
          tier: tier0,
          ...seatOf(side, tier0),
          vx: 0, vy: 0,
          state: "seat", // seat (on its sapling), fly, hop (to its next sapling)
          ax: 0, ay: 0, // its pull, once it's pulled
          pulled: false,
          ft: 0, still: 0, dived: false, down: false,
          score: 0,
          gain: 0, // …of it this volley
          scoredAt: 0,
          bot: level === null ? null : newBot(level, this.rng),
        };
      });
      this._volley(0);
    }

    score(i, pts) {
      if (!this.scoring) return;
      const a = this.apples[i];
      a.score += pts;
      a.gain += pts;
      a.scoredAt = this.t;
    }

    say(e) {
      this.events.push(e);
    }

    // The apples, best first: most points; level, whoever got there sooner.
    order() {
      return [...this.apples].sort((a, b) => b.score - a.score || a.scoredAt - b.scoredAt || a.i - b.i);
    }

    // Where apple i stands (1 first; apples level on points share a place).
    place(i) {
      return 1 + this.apples.filter((b) => b.score > this.apples[i].score).length;
    }

    // Volley n begins: its stack, and everyone to their sapling.
    _volley(n) {
      this.volley = n;
      this.phase = "ready"; // ready → aim → fly → the next volley's ready… → over
      this.vt = -READY_T; // seconds into its aiming
      this.flyT = 0;
      this.pieces = buildStack(this.stacks[n].rows, this.stacks[n].flip);
      this.dirty = false;
      this.say({ type: "build", volley: n });
      for (const a of this.apples) {
        a.tier = (a.tier0 + n) % TIERS;
        a.gain = 0;
        this._hop(a);
      }
    }

    _hop(a) {
      const to = seatOf(a.side, a.tier);
      Object.assign(a, { vx: 0, vy: 0, ax: 0, ay: 0, pulled: false, dived: false, down: false, ft: 0, still: 0 });
      if (Math.hypot(to.x - a.x, to.y - a.y) < 0.01) return (a.state = "seat");
      Object.assign(a, { state: "hop", ht: 0, hx: a.x, hy: a.y });
      this.say({ type: "hop", i: a.i });
    }

    _launch(a, x, y) {
      Object.assign(a, throwOf(a, x, y), { state: "fly", ft: 0, still: 0, dived: false, down: false, pulled: false });
      this.say({ type: "launch", i: a.i, pull: Math.min(1, Math.hypot(x, y)) });
    }

    // An apple's step. Its input: { x, y, button }: on its sapling, x and y
    // its pull (throwOf), kept as it was once it's let go; in the air,
    // button to dive.
    _apple(a, input) {
      if (a.state === "hop") {
        a.ht += DT;
        const f = Math.min(1, a.ht / HOP_T);
        const to = seatOf(a.side, a.tier);
        a.x = lerp(a.hx, to.x, f);
        a.y = lerp(a.hy, to.y, f) + HOP_H * 4 * f * (1 - f);
        if (f >= 1) a.state = "seat";
      } else if (a.state === "seat") {
        if (Math.hypot(input.x, input.y) >= MIN_PULL) Object.assign(a, { ax: input.x, ay: input.y, pulled: true });
      } else flyStep(this, a, input.button);
    }

    // Two apples from opposite sides meeting in the air (ones thrown from
    // the same side are never in each other's way; nor is one that's been
    // down on the grass).
    _collide() {
      const list = [];
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N];
        if (a.state === "fly" && !a.down) list.push(a);
      }
      for (let m = 0; m < list.length; m++) {
        for (let n = m + 1; n < list.length; n++) {
          const a = list[m];
          const b = list[n];
          let nx = b.x - a.x;
          let ny = b.y - a.y;
          const d = Math.hypot(nx, ny);
          if (d >= 2 * R || d === 0 || a.side === b.side) continue;
          nx /= d;
          ny /= d;
          const push = (2 * R - d) / 2;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
          const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
          if (closing <= 0) continue;
          const j = ((1 + APPLE_E) * closing) / 2;
          a.vx -= j * nx;
          a.vy -= j * ny;
          b.vx += j * nx;
          b.vy += j * ny;
          if (closing > 3) this.say({ type: "bonk", i: a.i, j: b.i, v: closing });
        }
      }
    }

    // One step of 1/60 s. inputs[i]: { x, y, button } for each apple
    // played by hand (_apple); bots think for themselves.
    step(inputs = []) {
      const none = { x: 0, y: 0, button: false };
      if (this.over) {
        // (Whatever's still in the air comes down.)
        for (const a of this.apples) if (a.state === "fly") flyStep(this, a, false);
        this._collide();
        if (this.dirty) settle(this);
        return;
      }
      this.t += DT;
      this.vt += DT;
      if (this.phase === "ready" && this.vt >= 0) this.phase = "aim";
      this.turn = (this.turn + 1) % N;
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N];
        this._apple(a, a.bot ? botThink(this, a) : inputs[a.i] || none);
      }
      this._collide();
      if (this.dirty) settle(this);
      if (this.phase === "aim" && this.vt >= AIM_T) {
        // Everyone at once: thrown as pulled, or just dropping off.
        for (const a of this.apples) a.pulled ? this._launch(a, a.ax, a.ay) : this._launch(a, -a.side * MIN_PULL * 0.7, MIN_PULL * 0.7);
        this.phase = "fly";
      } else if (this.phase === "fly") {
        this.flyT += DT;
        const rest = !this.dirty && this.apples.every((a) => a.still > STILL_T);
        if ((rest && this.flyT >= FLY_MIN) || this.flyT >= FLY_MAX) {
          if (this.volley + 1 < VOLLEYS) this._volley(this.volley + 1);
          else this._finish();
        }
      }
    }

    _finish() {
      this.over = true;
      this.phase = "over";
      this.scoring = false;
      this.winner = this.order()[0].i;
      this.say({ type: "win", i: this.winner });
    }

    // One step of the lobby, before the round: a small stack and one throw
    // at it for nothing, PRACTICE_AT seconds in: whoever's pulled back
    // flies (the rest stay put), and hops back once landed. start() then
    // begins the round. (A round played straight through, as headless,
    // never comes here.)
    lobby(inputs = []) {
      const none = { x: 0, y: 0, button: false };
      if (this.phase !== "lobby") {
        this.scoring = false;
        this.phase = "lobby";
        this.vt = -PRACTICE_AT; // seconds to the throw
        this.pieces = buildStack(PRACTICE, false);
        this.say({ type: "build", volley: -1 });
      }
      this.vt += DT;
      this.turn = (this.turn + 1) % N;
      for (let k = 0; k < N; k++) {
        const a = this.apples[(this.turn + k) % N];
        this._apple(a, a.bot ? practise(this, a) : inputs[a.i] || none);
        if (a.state === "seat" && a.pulled && this.vt >= 0 && this.vt < DT) this._launch(a, a.ax, a.ay);
        else if (a.state === "fly" && (a.still > 2 * STILL_T || a.ft > 3)) this._hop(a);
      }
      this._collide();
      if (this.dirty) settle(this);
    }

    start() {
      this.scoring = true;
      this.t = 0;
      for (const a of this.apples) {
        a.score = a.scoredAt = 0;
        if (a.bot) Object.assign(a.bot, { volley: -1, plan: null });
      }
      this._volley(0);
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot looks at some of the stack's pieces, works out throws that would
  // reach each (flat, lobbed, or over it and diving), tries each in its
  // head against the stack as it stands (no other apples), and takes the
  // one that scores most. Then its hand isn't as good as its eye: the
  // throw's angle and strength are off by a little, and a dive comes early
  // or late. Levels differ in how many pieces they look at, how far off
  // the hand is, how often they think of diving, and how soon they've
  // pulled back (too late, and it's thrown half pulled). Normal is about
  // as good as someone playing casually on a phone, who should win about
  // one game in ten against nine of them.

  // looks: pieces considered; ang (radians), pow (of the pull): how far
  // off the throw is; dive: how often a dive is thought of; late: how far
  // off (units across) the dive comes; hurry: how much less a throw's
  // points count for each second they take to come (someone else may get
  // there first); wait: seconds into the aiming by which it's pulled back,
  // between.
  const LEVELS = [
    { looks: 3, ang: 0.16, pow: 0.14, dive: 0, late: 0, hurry: 0, wait: [2.5, 5.8] },
    { looks: 6, ang: 0.1, pow: 0.09, dive: 0.25, late: 1.4, hurry: 0.1, wait: [2, 5.4] },
    { looks: 14, ang: 0.025, pow: 0.025, dive: 1, late: 0.35, hurry: 0.3, wait: [1.2, 3] },
  ];
  const PULL_T = 0.9; // seconds a bot takes pulling back
  const DIVE_OVER = 2.5; // a dive starts from this far over the piece it's for
  const SHOTS = [[1, false], [0.8, false], [0.85, true]]; // throws tried at a piece: how hard, lobbed or flat

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, volley: -1, pulledAt: 0, plan: null };
  }

  // About -1 to 1, mostly near 0.
  const rough = (rng) => (rng() + rng() + rng() - 1.5) / 0.75;

  // The angle up from level to throw at speed v so as to pass dx ahead
  // and dy up (flat, or lobbed); null if that's out of reach.
  function angleTo(dx, dy, v, lob) {
    const disc = v ** 4 - GRAVITY * (GRAVITY * dx * dx + 2 * dy * v * v);
    if (disc < 0 || dx < 0.01) return null;
    const ang = Math.atan((v * v + (lob ? 1 : -1) * Math.sqrt(disc)) / (GRAVITY * dx));
    return ang < AIM_LOW || ang > AIM_HIGH ? null : ang;
  }

  // What a throw ({ ang, power, diveX: where across it dives, or null })
  // from a's sapling would score, with nobody else about; points that
  // take a second to come counting `hurry` less.
  function tryShot(round, a, shot, hurry) {
    let pts = 0;
    let t = 0;
    const w = {
      pieces: round.pieces.filter((p) => !p.gone).map((p) => ({ ...p, by: -1 })),
      dirty: false,
      score: (i, n) => (pts += i === a.i ? n * Math.max(0.2, 1 - hurry * t) : 0),
      say() {},
    };
    const seat = seatOf(a.side, a.tier);
    const v = V_MAX * shot.power;
    const b = { i: a.i, side: a.side, x: seat.x, y: seat.y, vx: -a.side * v * Math.cos(shot.ang), vy: v * Math.sin(shot.ang), ft: 0, still: 0, dived: false };
    for (let n = 0; n < 240; n++) {
      t += DT;
      flyStep(w, b, shot.diveX !== null && (b.x - shot.diveX) * -a.side >= 0);
      if (w.dirty) settle(w);
      else if (b.y <= R && Math.abs(b.vx) < 3) break; // (down on the grass, slow, and nothing still falling)
    }
    return pts;
  }

  // The throw a bot (or anyone as good as p: LEVELS) would make from a's
  // sapling now: { ang, power, diveX }.
  function planShot(round, a, p, rng) {
    const live = round.pieces.filter((q) => !q.gone);
    for (let i = live.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [live[i], live[j]] = [live[j], live[i]];
    }
    const shots = [];
    for (const q of live.slice(0, p.looks)) {
      const dx = (q.x - a.x) * -a.side;
      for (const [power, lob] of SHOTS) {
        const ang = angleTo(dx, q.y + q.h / 2 - a.y, V_MAX * power, lob);
        if (ang !== null) shots.push({ ang, power, diveX: null });
      }
      if (rng() >= p.dive) continue;
      for (const lob of [false, true]) {
        const ang = angleTo(dx, q.y + q.h + DIVE_OVER - a.y, V_MAX * 0.9, lob);
        if (ang !== null) shots.push({ ang, power: 0.9, diveX: q.x });
      }
    }
    let best = { ang: 0.7, power: 0.8, diveX: null };
    let most = 0;
    for (const s of shots) {
      const pts = tryShot(round, a, s, p.hurry);
      if (pts > most) (most = pts), (best = s);
    }
    return {
      ang: clamp(best.ang + rough(rng) * p.ang, AIM_LOW, AIM_HIGH),
      power: clamp(best.power * (1 + rough(rng) * p.pow), MIN_PULL + 0.05, 1),
      diveX: best.diveX === null ? null : best.diveX + rough(rng) * p.late,
    };
  }

  // The pull for a throw at `ang`, `power` of a full pull.
  const pullOf = (a, ang, power) => ({ x: -a.side * power * Math.cos(ang), y: power * Math.sin(ang), button: false });

  function botThink(round, a) {
    const b = a.bot;
    const none = { x: 0, y: 0, button: false };
    if (a.state === "fly") {
      const s = b.plan;
      return s && s.diveX !== null && (a.x - s.diveX) * -a.side >= 0 ? { x: 0, y: 0, button: true } : none;
    }
    if (a.state !== "seat" || round.phase !== "aim") return none;
    if (b.volley !== round.volley) {
      b.volley = round.volley;
      b.pulledAt = lerp(b.p.wait[0], b.p.wait[1], b.rng());
      b.plan = null;
    }
    const f = Math.min(1, (round.vt - (b.pulledAt - PULL_T)) / PULL_T); // how far through pulling back
    if (f < 0) return none;
    if (!b.plan) b.plan = planShot(round, a, b.p, b.rng);
    // Pulling back, the aim wandering in to where it's wanted.
    return pullOf(a, b.plan.ang + 0.25 * (1 - f) * Math.sin(9 * round.vt + a.i), lerp(0.35, b.plan.power, f));
  }

  // A bot in the lobby: most pull back, at nothing much, for the throw
  // there.
  function practise(round, a) {
    const b = a.bot;
    const rng = round.lobbyRng;
    if (!b.try) b.try = { ang: 0.1 + rng(), power: 0.45 + 0.5 * rng(), at: -3 + 2.5 * rng(), shy: rng() < 0.25 };
    const f = Math.min(1, (round.vt - b.try.at) / PULL_T);
    if (a.state !== "seat" || b.try.shy || f < 0 || round.vt >= 0) return { x: 0, y: 0, button: false };
    return pullOf(a, b.try.ang, lerp(0.3, b.try.power, f));
  }

  const Rules = { Round, DT, N, R, VOLLEYS, TIERS, SEAT_X, SEAT_GAP, READY_T, AIM_T, HOP_T, GRAVITY, V_MAX, MIN_PULL, KINDS, STACKS, COL, LEVELS, seatOf, throwOf, planShot, pullOf, buildStack, mulberry32 };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  if (typeof BABYLON === "undefined") return;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "crate crash";
  const HOW_TO = "knock the stack down: most points wins";
  const KEYS = "drag back to aim, or the arrows\neveryone flies together\nSpace in the air to dive";
  const GESTURES = "pull back anywhere to aim\neveryone flies together\ntap in the air to dive"; // on a touch screen (arena3d.js Stick)
  const LOBBY_TIME = 8; // seconds on the saplings, a throw for nothing, before the round (royale.js's)
  const GO_T = 0.6; // "go!" up this long as it starts (royale.js GO_BANNER_TIME)
  // The camera: side on, a little above, looking a touch down, back far
  // enough for both rows of saplings (and the scores beside them).
  const FOV = 0.5;
  const PITCH = 0.2;
  const VIEW_X = SEAT_X + R + 1.9; // kept in view: this far either side…
  const VIEW_LOW = -1.2; // …from this far under the grass's top…
  const VIEW_HIGH = SEAT_Y + (TIERS - 1) * SEAT_GAP + 2.6; // …to over the top apple
  const SIDE_ROOM = 0.98;
  const TOP_ROOM = 0.86; // of the screen's top half (the HUD over the rest)
  const LOW_ROOM = 0.96;
  const GROUND_AT = 0.3; // on a tall screen, the grass's top this far up it
  const FALL_IN = 1.1; // seconds of the camera tipping down from the sky, coming in
  const OVER_WAIT = 1; // before a tap plays again
  const DROP_GAP = 0.12; // seconds between apples dropping onto their saplings, in the lobby
  // Your pull: a drag of PULL_PX (CSS pixels) from where the finger landed
  // is a full one; on a keyboard, the arrows turn and lengthen it.
  const PULL_PX = 110;
  const KEY_TURN = 1.2; // radians a second
  const KEY_PULL = 0.7; // of a full pull a second
  const PULL_LEN = 1.3; // how far back a full pull draws a sapling's tip
  const ARC_DOTS = 10; // the arc shown: this many dots…
  const ARC_T = 0.045; // …this far apart in time (so, the first part of the flight)
  const TRAIL = 36; // dots left along your flight
  const HIT_STOP = 0.05; // seconds everything holds still as you knock something out
  const CHUNKS = 90;
  const CLOUD_Z = 170;
  const CLOUD_W = [0.05, 0.17]; // as Apple Toss's
  const CLOUD_SPEED = [0.009, 0.016];
  const SEGS = 10; // pieces along a sapling
  const GOLD = "#ffd23f"; // yours (index.html #names .me)
  const NTH = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];
  // What a piece breaks into.
  const BITS = {
    crate: ["#c9995a", "#a9773c"],
    barrel: ["#9b6a3c", "#4a4a52"],
    pumpkin: ["#e8842a", "#f2a14a", "#e8842a"],
    basket: ["#c08a48", "#d8372a", "#e6c229", "#8cbf3a"],
    jar: ["#e8a322", "#f6c860", "#f3e7c3"],
    plank: ["#b98b52", "#a9773c"],
  };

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

  // A mesh painted one colour (its vertices': the pieces share a material).
  function tint(mesh, hex) {
    const c = BABYLON.Color3.FromHexString(hex);
    const n = mesh.getTotalVertices();
    const colours = new Float32Array(4 * n);
    for (let i = 0; i < n; i++) colours.set([c.r, c.g, c.b, 1], 4 * i);
    mesh.setVerticesData(BABYLON.VertexBuffer.ColorKind, colours);
    return mesh;
  }

  class Sling {
    static async create(engine, canvas) {
      const game = new Sling(engine, canvas);
      await game._init();
      return game;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.jolt = new Jolt();
      this.stick = new Stick(canvas);
      this.shake = 0;
      this.clock = 0;
      this.acc = 0;
      this.stop = 0; // seconds of hit-stop left
      this.high = VIEW_HIGH; // how high the camera's keeping in view
      this.puffs = [];
      this.things = []; // the stack's pieces, as drawn
      this.chunks = [];
      this.chunkNext = 0;
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
      this.key = { ang: 0.6, power: 0.7, on: false }; // the keyboard's pull
      this.spots = Array.from({ length: N }, () => new V3());
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", new V3(0, 10, -80), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 1;
      this.camera.maxZ = 700;
      this.faces = loadFaces(scene);
      this.tags = new NameTags(scene, this.camera, N);
      this.clouds = new Clouds(scene, { band: () => this._skyBand(), z: CLOUD_Z, widths: CLOUD_W, speeds: CLOUD_SPEED });
      const [apple, tree, leaf] = await Promise.all(["apple", "tosstree", "leaf"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)));
      this._buildOrchard(tree);
      this._buildSaplings(leaf);
      this._buildThings();
      this._buildMarks();
      this._buildWords();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, fewer pixels.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      this._aim(0);
      this.clouds.scatter();
      await new Promise((r) => scene.executeWhenReady(r));
      window.sling = this; // handy for debugging in the console
    }

    // The orchard: grass (grass.js tufts, short where the play is so
    // what's lying in it shows) and Apple Toss's tree, as tall as it is
    // there against an apple, in rows behind and one off to each side;
    // the title's clouds over them. The trees are one tree drawn many
    // times (instances: a draw for each of its parts, not for each tree).
    _buildOrchard(tree) {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateGround("ground", { width: 600, height: 600 }, scene);
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      this.grass = Grass.field(scene, { z: -4, r1: 24, per: 5, tall: [0.3, 0.6] });
      const far = new Float32Array(16 * 14000);
      for (let i = 0; i < 14000; i++) {
        const r = Math.sqrt(lerp(24 * 24, 120 * 120, Math.random()));
        const a = 2 * Math.PI * Math.random();
        Grass.blade(far, i, r * Math.cos(a), 0, -4 + r * Math.sin(a), 0.2 + 0.1 * Math.random(), 0.5 + 0.4 * Math.random());
      }
      this.grass.addLayer(far, 1);
      const places = [[-40, 52], [-17, 58], [14, 54], [38, 60], [-58, 84], [-30, 90], [-2, 94], [26, 88], [54, 92], [-80, 124], [-44, 130], [-10, 134], [24, 128], [62, 132], [-30, 16], [31, 18]];
      const meshes = sources(tree).filter((m) => !/applered/.test(m.material.name)); // (no apples in them: the only apples here are the ones playing)
      places.forEach(([x, z], k) => {
        const node = new BABYLON.TransformNode(`tree${k}`, scene);
        const size = 0.85 + 0.25 * ((k * 0.37) % 1);
        node.position.set(x, 0, z);
        node.rotation.y = k * 2.3;
        node.scaling.set(size, size, -size); // (mirrored in z, as the model's own root: glTF's handedness)
        for (const m of meshes) {
          const inst = m.createInstance(`tree${k}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
        node.getChildMeshes().forEach((m) => m.freezeWorldMatrix());
      });
    }

    // The view out where the clouds are, over the trees.
    _skyBand() {
      const cam = this.camera;
      const depth = CLOUD_Z - cam.position.z;
      const viewH = 2 * depth * Math.tan(FOV / 2);
      const halfW = (viewH / 2) * this.engine.getAspectRatio(cam);
      const mid = cam.position.y - depth * Math.tan(PITCH);
      return { left: -halfW, right: halfW, bottom: 14, top: Math.max(40, mid + viewH / 2), unit: viewH };
    }

    // The saplings: a whip of bark for each, rooted behind its apple (the
    // taller ones further back, clear of the apples under them), up and
    // over to a pair of leaves the apple sits in; pulled, its tip comes
    // back, and let go it whips. this.saps[0] the left side's, low to
    // high, this.saps[1] the right's.
    _buildSaplings(leaf) {
      const scene = this.scene;
      const bark = new BABYLON.StandardMaterial("sapBark", scene);
      const tex = new BABYLON.Texture("./assets/bark.png", scene);
      tex.uScale = 1;
      tex.vScale = 4;
      bark.diffuseTexture = tex;
      bark.diffuseColor = new BABYLON.Color3(1.5, 1.6, 1.1); // (young wood: paler than the trees behind)
      bark.emissiveColor = new BABYLON.Color3(0.12, 0.14, 0.06);
      bark.specularColor = BABYLON.Color3.Black();
      const [leafSrc] = sources(leaf);
      this.saps = [-1, 1].map((side) =>
        Array.from({ length: TIERS }, (_, tier) => {
          const seat = seatOf(side, tier);
          const s = {
            side, tier,
            rootX: side * (SEAT_X + 1.5 + 0.28 * tier),
            z: 0.25 + 0.06 * tier,
            tipX: seat.x + side * 0.5, // where its tip rests: under the apple, a little behind
            tipY: seat.y - R + 0.05,
            ox: 0, oy: 0, vx: 0, vy: 0, // its tip, off from there, and how fast
            held: false,
            path: Array.from({ length: SEGS + 1 }, () => new V3()),
            radius: (i) => lerp(0.19 + 0.02 * tier, 0.07, i / SEGS),
          };
          this._bend(s);
          s.mesh = BABYLON.MeshBuilder.CreateTube(`sap${side}_${tier}`, { path: s.path, radiusFunction: s.radius, tessellation: 6, updatable: true, cap: BABYLON.Mesh.CAP_END }, scene);
          s.mesh.material = bark;
          s.mesh.isPickable = false;
          s.mesh.alwaysSelectAsActiveMesh = true; // (it moves under its own bounds)
          // The leaves at its tip, splayed under the apple.
          s.tip = new BABYLON.TransformNode(`sapTip${side}_${tier}`, scene);
          for (const turn of [-1, 1]) {
            const l = leafSrc.createInstance(`sapLeaf${side}_${tier}_${turn}`);
            l.parent = s.tip;
            l.isPickable = false;
            l.scaling.set(0.3, 0.3, -0.3);
            l.rotation.set(0.9 * turn, 0, -side * 0.5);
            l.position.set(-side * 0.2, 0.3, 0.45 * turn);
          }
          s.tip.position.set(s.tipX, s.tipY, 0);
          return s;
        }),
      );
    }

    // A sapling's shape for where its tip is: up from its root, over to the tip.
    _bend(s) {
      const tx = s.tipX + s.ox;
      const ty = s.tipY + s.oy;
      const x0 = s.rootX;
      const x2 = x0 + 0.5 * s.ox + 0.15 * (tx - x0);
      for (let k = 0; k <= SEGS; k++) {
        const t = k / SEGS;
        const u = 1 - t;
        // (A curve through the root, straight up, then round to the tip.)
        s.path[k].set(
          u * u * u * x0 + 3 * u * u * t * x0 + 3 * u * t * t * x2 + t * t * t * tx,
          3 * u * u * t * (0.55 * ty) + 3 * u * t * t * (ty + 0.3) + t * t * t * ty,
          s.z * u,
        );
      }
    }

    // Each sapling's tip: held back by its apple's pull, else springing
    // home (a whip, as it's let go); its shape made again while it moves.
    _drawSaplings(dt) {
      const r = this.round;
      for (const s of this.saps.flat()) s.held = false;
      for (const a of r.apples) {
        if (a.state !== "seat" || !a.pulled) continue;
        const s = this.saps[a.side < 0 ? 0 : 1][a.tier];
        const pull = this._pullOf(a);
        const k = 1 - Math.exp(-30 * dt);
        s.ox += (pull.x - s.ox) * k;
        s.oy += (pull.y - s.oy) * k;
        s.vx = s.vy = 0;
        s.held = true;
        s.moved = true;
      }
      for (const s of this.saps.flat()) {
        if (!s.held && (Math.abs(s.ox) + Math.abs(s.oy) > 0.002 || Math.abs(s.vx) + Math.abs(s.vy) > 0.02)) {
          const h = Math.min(dt, 1 / 30);
          s.vx += (-320 * s.ox - 7 * s.vx) * h;
          s.vy += (-320 * s.oy - 7 * s.vy) * h;
          s.ox += s.vx * h;
          s.oy += s.vy * h;
          s.moved = true;
        }
        if (!s.moved) continue;
        s.moved = false;
        this._bend(s);
        BABYLON.MeshBuilder.CreateTube(null, { path: s.path, radiusFunction: s.radius, instance: s.mesh });
        s.tip.position.set(s.tipX + s.ox, s.tipY + s.oy, 0);
        s.tip.rotation.z = -0.5 * s.ox;
      }
    }

    // How far a pulled apple's sapling tip is drawn back: opposite its throw.
    _pullOf(a) {
      const v = throwOf(a, a.ax, a.ay);
      const k = PULL_LEN / V_MAX;
      return { x: -v.vx * k, y: -v.vy * k };
    }

    // The stack's pieces, each kind one mesh drawn many times, all in one
    // material (their colours painted on): a crate with its boards, a
    // barrel of staves in two hoops, a pumpkin, a basket of little apples,
    // a jug of cider with its label, a plank. Each stands on its origin.
    _buildThings() {
      const scene = this.scene;
      const M = BABYLON.MeshBuilder;
      const mat = new BABYLON.StandardMaterial("thing", scene);
      mat.specularColor = new BABYLON.Color3(0.06, 0.06, 0.06);
      mat.emissiveColor = new BABYLON.Color3(0.16, 0.16, 0.16);
      const made = (name, parts) => {
        const m = BABYLON.Mesh.MergeMeshes(parts, true, true);
        m.name = name;
        m.material = mat;
        m.isVisible = false;
        m.isPickable = false;
        return m;
      };
      const box = (w, h, d, x, y, z, hex) => {
        const b = M.CreateBox("b", { width: w, height: h, depth: d }, scene);
        b.position.set(x, y, z);
        return tint(b, hex);
      };
      const lathe = (shape, hex, flat) => {
        const l = M.CreateLathe("l", { shape: shape.map(([r, y]) => new V3(r, y, 0)), tessellation: 14, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, scene);
        if (flat) l.convertToFlatShadedMesh();
        return tint(l, hex);
      };
      const hoop = (d, thick, y, hex) => {
        const t = M.CreateTorus("t", { diameter: d, thickness: thick, tessellation: 14 }, scene);
        t.position.y = y;
        return tint(t, hex);
      };
      const ball = (d, x, y, z, hex) => {
        const s = M.CreateSphere("s", { diameter: d, segments: 6 }, scene);
        s.position.set(x, y, z);
        return tint(s, hex);
      };
      this.kinds = {};
      // The crate: a box, and on each side four boards round it and one across.
      {
        const k = KINDS.crate;
        const parts = [box(k.w - 0.12, k.h - 0.12, k.w - 0.12, 0, k.h / 2, 0, "#c9995a")];
        for (let turn = 0; turn < 4; turn++) {
          const side = [
            box(k.w, 0.2, 0.08, 0, 0.1, 0, "#a9773c"),
            box(k.w, 0.2, 0.08, 0, k.h - 0.1, 0, "#a9773c"),
            box(0.2, k.h, 0.08, -k.w / 2 + 0.1, k.h / 2, 0, "#a9773c"),
            box(0.2, k.h, 0.08, k.w / 2 - 0.1, k.h / 2, 0, "#a9773c"),
            box(0.18, 1.3 * k.h, 0.06, 0, k.h / 2, 0, "#b5834a"),
          ];
          side[4].rotation.z = Math.PI / 4;
          for (const b of side) {
            b.bakeCurrentTransformIntoVertices();
            b.position.z = -(k.w / 2 - 0.03);
            b.bakeCurrentTransformIntoVertices();
            b.rotation.y = (turn * Math.PI) / 2;
          }
          parts.push(...side);
        }
        this.kinds.crate = made("crate", parts);
      }
      {
        const k = KINDS.barrel;
        const w = k.w / 2;
        this.kinds.barrel = made("barrel", [
          lathe([[0, 0], [0.72 * w, 0], [0.93 * w, 0.25 * k.h], [w, 0.5 * k.h], [0.93 * w, 0.75 * k.h], [0.72 * w, k.h], [0, k.h]], "#9b6a3c", true),
          hoop(1.84 * w, 0.1, 0.24 * k.h, "#4a4a52"),
          hoop(1.84 * w, 0.1, 0.76 * k.h, "#4a4a52"),
        ]);
      }
      {
        // The pumpkin: a ball squashed and ribbed, with its stalk.
        const k = KINDS.pumpkin;
        const body = M.CreateSphere("p", { diameter: 1, segments: 10 }, scene);
        const pos = body.getVerticesData(BABYLON.VertexBuffer.PositionKind);
        for (let i = 0; i < pos.length; i += 3) {
          const rib = 0.92 + 0.08 * Math.abs(Math.cos(4 * Math.atan2(pos[i + 2], pos[i])));
          pos[i] *= k.w * rib;
          pos[i + 1] = (pos[i + 1] + 0.5) * (k.h - 0.1);
          pos[i + 2] *= k.w * rib;
        }
        body.setVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
        const normals = [];
        BABYLON.VertexData.ComputeNormals(pos, body.getIndices(), normals);
        body.setVerticesData(BABYLON.VertexBuffer.NormalKind, normals);
        const stalk = M.CreateCylinder("st", { height: 0.26, diameterTop: 0.1, diameterBottom: 0.2, tessellation: 6 }, scene);
        stalk.position.y = k.h - 0.06;
        this.kinds.pumpkin = made("pumpkin", [tint(body, "#e8842a"), tint(stalk, "#5d7a2a")]);
      }
      {
        // The basket: wicker, wider at its rim, heaped with little apples.
        const k = KINDS.basket;
        const w = k.w / 2;
        const parts = [lathe([[0, 0], [0.68 * w, 0], [0.96 * w, 0.58], [0.8 * w, 0.52], [0, 0.45]], "#c08a48", true), hoop(1.9 * w, 0.11, 0.58, "#8f6230"), hoop(1.62 * w, 0.06, 0.3, "#a87438")];
        const fruit = ["#d8372a", "#e6c229", "#8cbf3a", "#d8372a", "#e6c229"];
        fruit.forEach((hex, i) => parts.push(ball(0.44, 0.34 * Math.cos(i * 1.26), 0.62, 0.34 * Math.sin(i * 1.26), hex)));
        parts.push(ball(0.46, 0, k.h - 0.23, 0, "#8cbf3a"));
        this.kinds.basket = made("basket", parts);
      }
      {
        // The jar of cider: a jug with a cork, a handle and a label.
        const k = KINDS.jar;
        const w = k.w / 2;
        const handle = hoop(0.3, 0.07, 0.86, "#e8a322");
        handle.rotation.x = Math.PI / 2;
        handle.position.x = 0.26;
        const dot = box(0.16, 0.16, 0.04, 0, 0.4, -w - 0.02, "#c8372a");
        const cork = M.CreateCylinder("c", { height: 0.16, diameter: 0.22, tessellation: 8 }, scene);
        cork.position.y = k.h - 0.08;
        const label = M.CreateCylinder("lb", { height: 0.34, diameter: 2 * w + 0.03, tessellation: 14 }, scene);
        label.position.y = 0.4;
        this.kinds.jar = made("jar", [
          lathe([[0, 0], [0.85 * w, 0], [w, 0.1], [w, 0.62], [0.72 * w, 0.84], [0.32 * w, 0.92], [0.32 * w, k.h - 0.14], [0, k.h - 0.14]], "#e8a322"),
          tint(cork, "#c8a46e"),
          tint(label, "#f3e7c3"),
          handle,
          dot,
        ]);
      }
      {
        const k = KINDS.plank;
        this.kinds.plank = made("plank", [box(1, k.h, 1.3, 0, k.h / 2, 0, "#b98b52")]); // (a unit long: drawn as long as it is)
      }
      // The bits a broken piece flies apart in: small blocks, each its own colour.
      const bit = M.CreateBox("bit", { size: 1 }, scene);
      const bm = new BABYLON.StandardMaterial("bitMat", scene);
      bm.specularColor = BABYLON.Color3.Black();
      bm.emissiveColor = new BABYLON.Color3(0.2, 0.2, 0.2);
      bit.material = bm;
      bit.isVisible = false;
      bit.isPickable = false;
      bit.registerInstancedBuffer("color", 4);
      bit.instancedBuffers.color = new BABYLON.Color4(1, 1, 1, 1);
      for (let i = 0; i < CHUNKS; i++) {
        const mesh = bit.createInstance(`bit${i}`);
        mesh.isPickable = false;
        mesh.instancedBuffers.color = new BABYLON.Color4(1, 1, 1, 1);
        mesh.setEnabled(false);
        this.chunks.push({ mesh, life: 0, t: 0, size: 0.2, v: new V3(), spin: new V3() });
      }
    }

    // What's drawn round the play: a shadow under each apple, the dots of
    // your arc and of where you've flown, the puffs of a hit or a landing.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.isVisible = false;
      const dot = BABYLON.MeshBuilder.CreateSphere("dot", { diameter: 1, segments: 4 }, scene);
      const dm = new BABYLON.StandardMaterial("dotMat", scene);
      dm.disableLighting = true;
      dm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      dot.material = dm;
      dot.isVisible = false;
      dot.isPickable = false;
      dot.renderingGroupId = 1; // over everything: the arc's never lost behind the stack
      const dots = (name, n) =>
        Array.from({ length: n }, (_, i) => {
          const m = dot.createInstance(`${name}${i}`);
          m.isPickable = false;
          m.setEnabled(false);
          return m;
        });
      this.arc = dots("arc", ARC_DOTS);
      this.trail = dots("trail", TRAIL);
      this.trailN = 0;
      this.trailT = 0;
      // A thin ring, for puffs: lying flat (a landing) or facing you (a hit).
      const ring = BABYLON.MeshBuilder.CreateTorus("puff", { diameter: 2, thickness: 0.12, tessellation: 24 }, scene);
      const pm = new BABYLON.StandardMaterial("puffMat", scene);
      pm.disableLighting = true;
      pm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      ring.material = pm;
      ring.setEnabled(false);
      for (let i = 0; i < 12; i++) {
        const m = ring.clone(`puff${i}`);
        m.isPickable = false;
        m.setEnabled(false);
        this.puffs.push({ mesh: m, t: 1, life: 1, grow: 1 });
      }
    }

    // The words drawn over the play, with the names (index.html #names):
    // each apple's points beside its sapling, and the points a piece was
    // worth, rising from where it broke.
    _buildWords() {
      const host = document.getElementById("names");
      const word = (css) => {
        const el = document.createElement("div");
        el.style.cssText = `display:none;font-weight:700;${css}`;
        host.appendChild(el);
        return el;
      };
      this.scoreEls = Array.from({ length: N }, (_, i) => word(i === 0 ? `color:${GOLD};font-size:19px;z-index:1` : "font-size:15px;opacity:0.85"));
      this.pops = Array.from({ length: 16 }, () => word("z-index:2"));
      this.popNext = 0;
    }

    // An apple, as Royale's: the model (turned and squashed about its
    // middle, which is where the rules have it), its own face, its shadow;
    // yours with the yellow cone over it.
    _addApple(container, i) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`sling${i}`, scene);
      const lean = new BABYLON.TransformNode(`slingLean${i}`, scene);
      const squash = new BABYLON.TransformNode(`slingSquash${i}`, scene);
      lean.parent = node;
      squash.parent = lean;
      const inst = container.instantiateModelsToScene((n) => `g${i}_${n}`, false);
      const root = inst.rootNodes[0];
      root.parent = squash;
      root.position.y = -R; // (the model's origin is its feet)
      for (const ag of inst.animationGroups) ag.stop();
      const idle = inst.animationGroups.find((ag) => /idle/i.test(ag.name));
      if (idle) {
        idle.start(true, 1.8 + 0.5 * Math.random());
        idle.goToFrame(idle.from + Math.random() * (idle.to - idle.from));
      }
      const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
      const v = {
        i, node, lean, squash, root, body,
        red: body.material,
        face: new Face(root, this.faces, `slingFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`shadow${i}`), { rotation: new V3(Math.PI / 2, 0, 0) }),
        px: 0, py: 0, // where the rules had it a step ago
        lagX: 0, lagY: 0, // how far it's drawn off from where the rules have it (catching up, as it's thrown)
        tall: 1, tallV: 0, roll: 0, spin: 0, hurt: 0, glad: 0, hop: 0,
        drop: new DropIn(40),
      };
      if (i === 0) {
        const cone = BABYLON.MeshBuilder.CreateCylinder("you", { height: 0.9, diameterTop: 0, diameterBottom: 0.8, tessellation: 6 }, scene);
        const cm = new BABYLON.StandardMaterial("youMat", scene);
        cm.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
        cm.disableLighting = true;
        cone.material = cm;
        cone.rotation.x = Math.PI;
        // (On an arm that swings it round the apple: over it in the air,
        // beside it on its sapling, where another apple's just above.)
        v.arm = new BABYLON.TransformNode("youArm", scene);
        v.arm.parent = node;
        cone.parent = v.arm;
        cone.renderingGroupId = 1; // over everything: yours is never lost
        v.cone = cone;
        v.beside = 1;
      }
      return v;
    }

    // ─── Rounds ──────────────────────────────────────────────────────

    enter() {
      this.active = true;
      this.fallIn = 0;
      document.getElementById("soloHud").textContent = this.mine = "";
      this._newRound();
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.stick.enable(false);
      showBanner("");
      this._hud();
      this.tags.update([]);
      for (const el of [...this.scoreEls, ...this.pops]) el.style.display = "none";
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

    // A new round, from its lobby: everyone dropping onto their saplings,
    // a small stack up, and one throw at it for nothing.
    _newRound() {
      const level = +store.get("appleRoyale.difficulty", "1");
      const seed = (Math.random() * 2 ** 32) >>> 0;
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this.round.events.length = 0; // (its first stack isn't up till the round starts)
      this.round.pieces = [];
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
      this.acc = this.stop = 0;
      this.stick.enable(false);
      // Colours: yours as picked on the title, the bots' as in Royale.
      const yours = appleColour();
      this.apples.forEach((v, i) => {
        v.colour = i === 0 ? yours : otherColour(i - 1, yours);
        v.body.material = appleSkin(v.red, v.colour);
        const a = this.round.apples[i];
        v.px = a.x;
        v.py = a.y;
        v.tall = 1;
        v.tallV = v.roll = v.spin = v.hurt = v.glad = v.lagX = v.lagY = 0;
        v.shown = 0;
        v.face.set(null);
        v.drop.start(DROP_FROM + 3);
        v.dropAt = DROP_GAP * ((i * 3) % N); // not in order
      });
      for (const t of this.things) t.mesh.dispose();
      this.things = [];
      for (const c of this.chunks) (c.life = 0), c.mesh.setEnabled(false);
      for (const p of this.puffs) p.mesh.setEnabled(false);
      for (const el of this.pops) el.style.display = "none";
      this._clearTrail();
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      if (this.active) showBanner(`${NAME}\n${touch ? GESTURES : KEYS}`, true);
      this._hud();
    }

    // Royale's status line, top left: which volley, and where you stand;
    // top right, your points and whoever's ahead.
    _hud() {
      const el = document.getElementById("hud");
      const r = this.round;
      let text = "";
      let mine = "";
      if (!this.active) text = "";
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(this.lobbyT))}`;
      else if (this.state === "play" || this.state === "over") {
        const best = r.order()[0];
        const nth = NTH[r.place(0) - 1];
        if (this.state === "over") text = `you came ${nth}`;
        else text = `volley ${r.volley + 1} of ${VOLLEYS}${best.score ? ` · you're ${nth}` : ""}`;
        const n = r.apples[0].score;
        mine = `${n} point${n === 1 ? "" : "s"}`;
        if (best.score) mine += `<br>${best.i === 0 ? "you lead" : `${NameTags.nameOf(best.i)}: ${best.score}`}`;
      }
      if (el.textContent !== text) el.textContent = text;
      const hud = document.getElementById("soloHud");
      if (this.mine !== mine) hud.innerHTML = this.mine = mine;
    }

    // The big words mid-screen while playing: "go!", then the last three
    // seconds of each volley's aiming.
    _words(dt) {
      const r = this.round;
      if (!this.active || this.state !== "play") return;
      let text = "";
      if (this.goT > 0) text = "go!";
      else if (r.phase === "aim" && AIM_T - r.vt < 3) text = String(Math.ceil(AIM_T - r.vt));
      this.goT -= dt;
      showBanner(text);
    }

    // ─── A frame ─────────────────────────────────────────────────────

    // Your pull, from the pad (arena3d.js Stick): a finger dragged back
    // from where it landed (the stick's own reading stops at its ring, too
    // short a pull to judge a throw by, so the drag itself is measured);
    // on a keyboard the arrows turn the aim and pull further or less; a
    // tap (Space) to dive.
    _input(dt) {
      const s = this.stick.read();
      const a = this.round.apples[0];
      const m = this.stick.move;
      let x = 0;
      let y = 0;
      if (m && m.kind === "drag") {
        x = -(m.x - m.x0) / PULL_PX;
        y = (m.y - m.y0) / PULL_PX;
        this.key.on = false;
      } else if (!m && !Tilt.on && (s.x || s.y)) {
        // (Up and down turn it; towards the stack eases off, away pulls further.)
        this.key.ang = clamp(this.key.ang + s.y * KEY_TURN * dt, AIM_LOW, AIM_HIGH);
        this.key.power = clamp(this.key.power + s.x * a.side * KEY_PULL * dt, MIN_PULL + 0.05, 1);
        this.key.on = true;
      }
      if (this.key.on) ({ x, y } = pullOf(a, this.key.ang, this.key.power));
      const len = Math.hypot(x, y);
      if (len > 1) (x /= len), (y /= len);
      return [{ x, y, button: s.button }];
    }

    _update(dt) {
      this.clock += dt;
      this.grass.update(dt, 1 + 0.5 * Math.sin(0.25 * this.clock) + 0.3 * Math.sin(0.61 * this.clock)); // a breeze, rising and falling
      this.clouds.update(dt, 1);
      const r = this.round;
      const playing = this.state === "lobby" || this.state === "play";
      const you = playing ? this._input(dt) : [];
      if (this.state === "over") this.overT += dt;
      // (A moment's stillness as you knock something out.)
      if (this.stop > 0) this.stop -= dt;
      else this.acc += dt;
      while (this.acc >= DT && this.stop <= 0) {
        this.acc -= DT;
        for (const v of this.apples) {
          v.px = r.apples[v.i].x;
          v.py = r.apples[v.i].y;
        }
        if (this.state === "lobby") r.lobby(you);
        else r.step(you);
        this._events();
      }
      if (this.state === "lobby") {
        // Yours can pull once it's dropped in; at the end, the round starts.
        if (!this.stick.on && this.apples[0].drop.landed) this.stick.enable(this.active);
        this.lobbyT -= dt;
        if (this.lobbyT <= 0) {
          r.start();
          this._events();
          this.state = "play";
          this.goT = GO_T;
        }
      }
      this._words(dt);
      const alpha = this.acc / DT;
      this._drawSaplings(dt);
      for (const v of this.apples) this._drawApple(v, dt, alpha);
      this._drawThings(dt);
      this._drawChunks(dt);
      this._drawPuffs(dt);
      this._drawArc(dt);
      this._aim(dt);
      this._hud();
      this._drawWords();
      // The names under the apples, as Royale's.
      this.tags.update(this.apples.map((v) => (this.active && v.node.position.y < 30 ? this.spots[v.i].set(v.node.position.x, v.node.position.y - R + 0.25, 0) : null)));
      // The grass giving way under an apple down in it.
      this.grass.press(this.apples.map((v) => (v.node.position.y < R + 0.4 ? { x: v.node.position.x, y: 0, z: 0, r: 1.1 } : null)));
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "build") {
          this._stand();
          this._clearTrail();
          this.key.on = false;
        } else if (e.type === "launch") {
          // Off its sapling, which whips after it.
          const s = this.saps[r.apples[e.i].side < 0 ? 0 : 1][r.apples[e.i].tier];
          v.lagX = s.ox;
          v.lagY = s.oy;
          s.vx = -26 * s.ox;
          s.vy = -26 * s.oy;
          v.tallV += 5 * e.pull;
          if (e.i === 0) navigator.vibrate?.(15);
        } else if (e.type === "dive") {
          v.tallV += 6;
          this._puff(r.apples[e.i].x, r.apples[e.i].y + 0.6, 0.4, 1.2, 0.25, false);
          if (e.i === 0) navigator.vibrate?.(15);
        } else if (e.type === "knock" || e.type === "smash" || e.type === "topple") {
          this._break(e);
          if (!v || !r.scoring) continue;
          this._pop(e.piece.x, e.piece.y + e.piece.h / 2, `+${e.pts}`, e.i === 0);
          if (e.pts >= 3) v.glad = 0.9;
          if (e.type === "knock") v.tallV -= 7;
          if (e.i === 0) {
            this.shake = Math.max(this.shake, 0.006 + 0.004 * e.pts);
            if (e.type === "knock") this.stop = HIT_STOP;
            navigator.vibrate?.(10 + 8 * e.pts);
          }
        } else if (e.type === "crack") {
          // Bounced off: the piece rocks, a splinter or two.
          const t = this.things.find((t) => t.p === e.piece);
          const a = r.apples[e.i];
          if (t) t.rockV += (a.x < e.piece.x ? -1 : 1) * Math.min(4, 0.3 * e.hit);
          this._chunks(e.piece.kind, a.x, a.y, 2, 3);
          v.hurt = 0.45;
          v.tallV -= 0.5 * e.hit;
          v.spin += (a.vx > 0 ? 1 : -1) * 0.4 * e.hit;
          if (e.i === 0) (this.shake = Math.max(this.shake, 0.008)), navigator.vibrate?.(20);
        } else if (e.type === "land") {
          const t = this.things.find((t) => t.p === e.piece);
          if (t) t.sqV -= Math.min(6, 0.5 * e.v);
          if (e.v > 4 && e.piece.y < 0.1) this._puff(e.piece.x, 0.05, 0.5, 1.2, 0.3, true); // (down on the grass)
        } else if (e.type === "thud") {
          v.tallV -= Math.min(9, 0.6 * e.v);
          this._puff(r.apples[e.i].x, 0.05, 0.5, 1.6, 0.3, true);
        } else if (e.type === "bonk") {
          const a = r.apples[e.i];
          const b = r.apples[e.j];
          const w = this.apples[e.j];
          v.hurt = w.hurt = 0.6;
          v.tallV -= 6;
          w.tallV -= 6;
          v.spin += 0.5 * e.v;
          w.spin -= 0.5 * e.v;
          this._puff((a.x + b.x) / 2, (a.y + b.y) / 2, 0.4, 1.4, 0.3, false);
          if (e.i === 0 || e.j === 0) (this.shake = Math.max(this.shake, 0.015)), navigator.vibrate?.(30);
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active) showBanner(wonWords(e.i === 0 ? "you win" : `${NameTags.nameOf(e.i)} wins`));
        }
      }
      r.events.length = 0;
    }

    // A new stack stood up: whatever's left of the last one goes, and each
    // new piece drops into its place, the lowest first.
    _stand() {
      for (const t of this.things) if (t.state === "stand" || t.state === "drop") (t.state = "go"), (t.t = 0);
      for (const p of this.round.pieces) {
        const mesh = this.kinds[p.kind].createInstance(`thing${p.id}`);
        mesh.isPickable = false;
        mesh.rotationQuaternion = null;
        const wide = p.kind === "plank" ? p.w : 1;
        mesh.setEnabled(false);
        this.things.push({ p, mesh, wide, state: "drop", t: -(0.05 + 0.04 * p.y + 0.015 * (p.x + 5)), dy: 12, dv: 0, rock: 0, rockV: 0, sq: 1, sqV: 0, v: new V3(), spin: new V3(), turn: p.kind === "crate" || p.kind === "plank" ? 0 : 0.6 * Math.sin(p.id * 7.3) });
      }
    }

    // A piece knocked out: wood (a crate, a barrel, a plank) is sent
    // flying whole, tumbling, with a few splinters; the rest bursts into
    // bits where it stood.
    _break(e) {
      const t = this.things.find((t) => t.p === e.piece);
      if (!t || t.state === "fly" || t.state === "gone") return;
      const p = e.piece;
      const y = p.y + p.h / 2;
      const wood = p.kind === "crate" || p.kind === "barrel" || p.kind === "plank";
      this._puff(p.x, y, 0.4, wood ? 1.1 : 1.7, 0.3, false);
      this._chunks(p.kind, p.x, y, wood ? 4 : 11, wood ? 5 : 7, e.vx, e.vy);
      if (!wood) {
        t.state = "gone";
        t.mesh.dispose();
        return;
      }
      t.state = "fly";
      t.t = 0;
      // The way the apple was going, and up; a little towards or away from you.
      t.v.set(0.5 * e.vx + 3 * (Math.random() - 0.5), Math.max(3, 0.25 * Math.abs(e.vy) + 4 + 4 * Math.random()), 5 * Math.random() - 1);
      t.spin.set(6 * (Math.random() - 0.5), 4 * (Math.random() - 0.5), (e.vx > 0 ? -1 : 1) * (4 + 5 * Math.random()));
      t.mesh.setPivotPoint(new V3(0, p.h / 2, 0)); // (turning about its middle from here on)
    }

    // n bits of a `kind` flying from (x, y), about as fast as `speed`, the
    // more so the way (vx, vy) whatever broke it was going.
    _chunks(kind, x, y, n, speed, vx = 0, vy = 0) {
      const hexes = BITS[kind];
      for (let k = 0; k < n; k++) {
        const c = this.chunks[this.chunkNext];
        this.chunkNext = (this.chunkNext + 1) % CHUNKS;
        const a = 2 * Math.PI * Math.random();
        const s = speed * (0.4 + 0.8 * Math.random());
        c.v.set(0.3 * vx + s * Math.cos(a), 0.15 * vy + 2 + s * Math.abs(Math.sin(a)), 3 * (Math.random() - 0.5));
        c.spin.set(12 * Math.random() - 6, 12 * Math.random() - 6, 12 * Math.random() - 6);
        c.size = 0.14 + 0.2 * Math.random();
        c.life = 0.7 + 0.5 * Math.random();
        c.t = 0;
        c.mesh.position.set(x + 0.6 * (Math.random() - 0.5), y + 0.6 * (Math.random() - 0.5), 0.6 * (Math.random() - 0.5));
        c.mesh.rotation.set(a, 2 * a, 3 * a);
        const col = BABYLON.Color3.FromHexString(hexes[k % hexes.length]);
        c.mesh.instancedBuffers.color.set(col.r, col.g, col.b, 1);
        c.mesh.setEnabled(true);
      }
    }

    _drawChunks(dt) {
      for (const c of this.chunks) {
        if (c.t >= c.life) continue;
        c.t += dt;
        c.v.y -= GRAVITY * dt;
        const m = c.mesh;
        m.position.addInPlace(c.v.scale(dt));
        if (m.position.y < 0.1 && c.v.y < 0) (c.v.y *= -0.35), c.v.scaleInPlace(0.6), (m.position.y = 0.1);
        m.rotation.addInPlace(c.spin.scale(dt));
        m.scaling.setAll(c.size * Math.min(1, 3 * (1 - c.t / c.life)));
        if (c.t >= c.life) m.setEnabled(false);
      }
    }

    // The stack's pieces: dropping into place as it's stood up; standing
    // where the rules have them (rocking from a knock that didn't break
    // them, squashing as they land, leaning once they're weakened);
    // flying off; or shrinking away with the old stack.
    _drawThings(dt) {
      let done = false;
      for (const t of this.things) {
        const m = t.mesh;
        const p = t.p;
        t.t += dt;
        if (t.state === "drop") {
          m.setEnabled(t.t > 0);
          if (t.t > 0) {
            t.dv -= 90 * dt;
            t.dy += t.dv * dt;
            if (t.dy <= 0) {
              t.dy = 0;
              t.state = "stand";
              t.sqV = -3;
            }
          }
          m.position.set(p.x, p.y + t.dy, 0);
          m.rotation.y = t.turn;
          m.scaling.set(t.wide, 1, 1);
        } else if (t.state === "stand") {
          t.rockV += (-160 * t.rock - 9 * t.rockV) * dt;
          t.rock += t.rockV * dt;
          t.sqV += (140 * (1 - t.sq) - 12 * t.sqV) * dt;
          t.sq += t.sqV * dt;
          const wide = 1 / Math.sqrt(Math.max(0.5, t.sq));
          m.position.set(p.x, p.y, 0);
          m.rotation.set(0, t.turn, t.rock + (p.dmg > 0 ? 0.07 * Math.sin(p.id * 5) : 0));
          m.scaling.set(t.wide * wide, t.sq, wide);
        } else if (t.state === "fly") {
          t.v.y -= GRAVITY * dt;
          m.position.addInPlace(t.v.scale(dt));
          m.rotation.addInPlace(t.spin.scale(dt));
          if (m.position.y < 0.5 && t.v.y < 0) {
            // Down on the grass: a bounce, and it's gone.
            m.position.y = 0.5;
            t.v.y *= -0.35;
            t.v.x *= 0.5;
            t.spin.scaleInPlace(0.5);
            if (!t.hit) (t.hit = true), (t.t = 0), this._puff(m.position.x, 0.05, 0.5, 1.6, 0.3, true);
          }
          const f = t.hit ? Math.max(0, 1 - t.t / 0.4) : 1;
          m.scaling.set(t.wide * f, f, f);
          if (f <= 0 || t.t > 3) t.state = "gone";
        } else if (t.state === "go") {
          const f = Math.max(0, 1 - t.t / 0.25);
          m.scaling.set(t.wide * f, f, f);
          if (f <= 0) t.state = "gone";
        }
        if (t.state === "gone") done = true;
      }
      if (!done) return;
      for (const t of this.things) if (t.state === "gone" && !t.mesh.isDisposed()) t.mesh.dispose();
      this.things = this.things.filter((t) => t.state !== "gone");
    }

    _drawApple(v, dt, alpha) {
      const r = this.round;
      const a = r.apples[v.i];
      let x = lerp(v.px, a.x, alpha);
      let y = lerp(v.py, a.y, alpha);
      const flying = a.state === "fly";
      const s = this.saps[a.side < 0 ? 0 : 1][a.tier];
      if (a.state === "seat") {
        // On its sapling's tip, wherever that's pulled to.
        x += s.ox;
        y += s.oy;
      } else {
        // Thrown from where it was pulled back to: caught up in no time.
        const k = Math.exp(-28 * dt);
        v.lagX *= k;
        v.lagY *= k;
        x += v.lagX;
        y += v.lagY;
      }
      // Dropping in, in the lobby.
      if (this.state === "lobby" && (v.drop.y > 0 || v.drop.t < 0.3)) {
        if (LOBBY_TIME - this.lobbyT < v.dropAt) y += 40;
        else {
          const was = v.drop.landed;
          v.drop.update(dt);
          y += v.drop.y;
          if (!was && v.drop.landed) (s.vy -= 9), (s.moved = true); // its sapling dips under it
        }
      }
      v.node.position.set(x, y, 0);

      // Leaning the way it flies (nose up rising, down falling), spun by
      // a knock; on its sapling, turned a little to the stack.
      const speed = Math.hypot(a.vx, a.vy);
      let roll = 0;
      let tall = 1;
      if (flying && speed > 2 && !a.down) {
        roll = 0.6 * Math.atan2(a.vy, Math.abs(a.vx) + 4) * (a.vx >= 0 ? 1 : -1);
        tall = 1 - Math.min(0.18, 0.009 * speed); // (longer the way it's going)
      } else if (a.state === "seat" && a.pulled) tall = 1 - 0.12 * Math.min(1, Math.hypot(a.ax, a.ay));
      v.spin *= Math.exp(-3 * dt);
      v.roll += (roll - v.roll) * (1 - Math.exp(-10 * dt)) + v.spin * dt;
      if (!flying) v.roll -= v.roll * (1 - Math.exp(-6 * dt));
      v.tallV += (120 * (tall - v.tall) - 11 * v.tallV) * dt;
      v.tall = clamp(v.tall + v.tallV * dt, 0.55, 1.5);
      const tl = v.tall * (this.state === "lobby" ? v.drop.tall : 1);
      const wide = 1 / Math.sqrt(tl);
      v.squash.scaling.set(wide, tl, wide);
      v.lean.rotation.z = v.roll;
      v.lean.rotation.y = a.state === "seat" || a.state === "hop" ? 0.45 * a.side : 0;
      if (r.over && v.i === r.winner && (!flying || a.still > STILL_T)) {
        // The winner jumps for joy.
        v.hop += dt * 7;
        v.node.position.y += 1.1 * Math.abs(Math.sin(v.hop));
      }

      v.shadow.position.set(x, 0.04, 0);
      v.shadow.scaling.setAll(Math.max(0.25, 1 - 0.07 * (y - R)));
      v.shadow.setEnabled(y < 30);
      if (v.cone) {
        v.beside += ((a.state === "seat" ? 1 : 0) - v.beside) * (1 - Math.exp(-10 * dt));
        v.arm.rotation.z = (a.side * v.beside * Math.PI) / 2;
        v.cone.position.y = lerp(R + 1.9, R + 0.9, v.beside) + 0.15 * Math.sin(this.clock * 4);
      }

      // Its face: what it's doing.
      v.hurt -= dt;
      v.glad -= dt;
      let face = null;
      if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0) face = "grimace";
      else if (v.glad > 0) face = "elated";
      else if (flying && !a.down) face = a.dived || a.vy < -9 ? "woah" : "o";
      else if (a.state === "seat" && a.pulled) face = "frown";
      v.face.set(face);
    }

    // The dots of your arc while you're pulled back on your sapling, and
    // of where you've flown since.
    _drawArc(dt) {
      const a = this.round.apples[0];
      const show = this.active && a.state === "seat" && a.pulled && this.state !== "over";
      const v = show ? throwOf(a, a.ax, a.ay) : null;
      this.arc.forEach((m, k) => {
        m.setEnabled(show);
        if (!show) return;
        const t = (k + 1) * ARC_T;
        m.position.set(a.x + v.vx * t, a.y + v.vy * t - 0.5 * GRAVITY * t * t, 0);
        m.scaling.setAll(0.34 - 0.016 * k);
      });
      if (a.state !== "fly" || a.down || this.trailN >= TRAIL || (this.trailT -= dt) > 0) return;
      this.trailT = 0.04;
      const m = this.trail[this.trailN++];
      m.position.copyFrom(this.apples[0].node.position);
      m.scaling.setAll(0.2);
      m.setEnabled(this.active);
    }

    _clearTrail() {
      for (const m of this.trail) m.setEnabled(false);
      this.trailN = 0;
    }

    // A ring spreading and fading: a hit (facing you), a landing (flat).
    _puff(x, y, size, grow, life, flat) {
      const p = this.puffs.find((q) => q.t >= q.life) || this.puffs[0];
      p.t = 0;
      p.life = life;
      p.size = size;
      p.grow = grow;
      p.mesh.position.set(x, y, flat ? 0 : -0.5);
      p.mesh.rotation.x = flat ? 0 : Math.PI / 2;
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

    // Where a point of the play is on the screen (CSS pixels).
    _onScreen(x, y) {
      const vp = this.camera.viewport.toGlobal(this.canvas.clientWidth, this.canvas.clientHeight);
      return BABYLON.Vector3.Project(new V3(x, y, 0), BABYLON.Matrix.IdentityReadOnly, this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true)), vp);
    }

    // Points won, rising from where they were.
    _pop(x, y, text, mine) {
      if (!this.active) return;
      const el = this.pops[this.popNext];
      this.popNext = (this.popNext + 1) % this.pops.length;
      const p = this._onScreen(x, y);
      el.textContent = text;
      el.style.display = "";
      el.style.color = mine ? GOLD : "#fff";
      el.style.fontSize = mine ? "26px" : "15px";
      const at = (dy, s) => `translate(${p.x.toFixed(0)}px, ${(p.y + dy).toFixed(0)}px) translate(-50%, -50%) scale(${s})`;
      const o = mine ? 1 : 0.8;
      el.getAnimations().forEach((an) => an.cancel());
      el.animate([{ transform: at(0, 0.5), opacity: 0 }, { transform: at(-12, 1.2), opacity: o, offset: 0.15 }, { transform: at(-30, 1), opacity: o, offset: 0.6 }, { transform: at(-48, 1), opacity: 0 }], { duration: mine ? 1100 : 800, fill: "forwards" });
    }

    // Each apple's points, beside its sapling (ticking up to what they are).
    _drawWords() {
      const r = this.round;
      const show = this.active && (this.state === "play" || this.state === "over");
      this.scoreEls.forEach((el, i) => {
        el.style.display = show ? "" : "none";
        if (!show) return;
        const a = r.apples[i];
        const v = this.apples[i];
        if (v.shown < a.score && (v.tick = (v.tick || 0) + 1) % 4 === 0) v.shown++;
        if (v.shown > a.score) v.shown = a.score;
        const text = String(v.shown);
        if (el.textContent !== text) el.textContent = text;
        const seat = seatOf(a.side, a.tier);
        const p = this._onScreen(seat.x + a.side * 1.55, seat.y);
        el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
      });
    }

    // The camera: side on from a little above, back far enough for both
    // rows of saplings on this screen; on a tall one the grass's top
    // GROUND_AT of the way up (the thumb's room under it), on a wide one
    // the play filling it. Easing back while you're flying higher than it
    // shows.
    _aim(dt) {
      const you = this.round.apples[0];
      const want = Math.max(VIEW_HIGH, you.state === "fly" ? you.y + 2.2 : 0);
      this.high += (want - this.high) * (1 - Math.exp(-(want > this.high ? 8 : 2) * dt));
      const cam = this.camera;
      const tanV = Math.tan(FOV / 2);
      const tanH = tanV * this.engine.getAspectRatio(cam);
      const D = Math.max(VIEW_X / (tanH * SIDE_ROOM), (this.high - VIEW_LOW) / ((TOP_ROOM + LOW_ROOM) * tanV));
      const half = D * tanV;
      const mid = clamp((1 - 2 * GROUND_AT) * half, this.high - TOP_ROOM * half, VIEW_LOW + LOW_ROOM * half);
      cam.position.set(0, mid + D * Math.sin(PITCH), -D * Math.cos(PITCH));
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
  }

  PARTY3D.add({ id: "sling", name: NAME, how: HOW_TO, Mode: Sling, Rules });
})();
