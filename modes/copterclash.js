// Copter Clash: Apple Copter for ten. Every apple a helicopter (its leaves the
// rotor), all flying the same orchard: little trees up from the grass,
// boughs down from above, a gap between. A tap beats your rotor (a lift, as
// Flappy Bird's flap); tilt (or ◀ ▶, or A/D) moves you along the screen.
// The orchard goes by at the round's pace. Touch wood, the ground or the top,
// or fall behind off the left of the screen, and you're out. Apples bounce
// off each other, and the one on top shoves the one under it down: into a
// crown, or back off the screen. Faster, and the gaps tighter, as it goes
// on. The last apple flying wins.
//
// This file is the rules (apples, the orchard, bots): no Babylon, no page,
// so they run in node (module.exports) and could on the server.
// copterclash-view.js (the drawing) and copterclash-online.js (PARTY3D) find
// them on window.CopterClash.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // Side on: x along (the way the orchard is flown), y up. The ground is
  // y = 0. `x` (the round's) is how far the screen has come: every apple's
  // x is in the world, and the screen holds from x + LEFT; nobody goes
  // further on than x + RIGHT.

  const DT = 1 / 60;
  const N = 10;
  const LEAD = 3; // seconds of 3-2-1 before anyone moves (online)
  const GROUND = 0;
  const TOP = 13; // an apple's middle over this is off the top
  const LEFT = -7; // the screen's left edge, from x: a middle behind it is out
  const RIGHT = 5; // the furthest on an apple may go

  // Flying, as Apple Copter's (copter.js): each beat sets the rise to FLAP_V.
  const GRAVITY = 30;
  const FLAP_V = 10.5;
  const FALL_MAX = 16;
  const SIZE = 0.7; // an apple, against Apple Copter's (smaller: ten fit through a gap)
  const HIT_R = 0.72 * SIZE; // round the body's middle, what can touch wood (a little inside the skin)
  // Along: the stick sets the speed against the screen's, MOVE at full;
  // GRIP 1/s, how fast it gets there (and a knock's speed goes).
  const MOVE = 6;
  const GRIP = 4;
  // Two apples: circles BUMP_R round; bouncy (BUMP_E); and in a bump
  // where the one on top came down onto the other (faster than BUMP_V, the
  // other not climbing), it shoves the one under it down, SHOVE u/s at least (all of it from
  // straight above, less from the side). Flying up into one only bounces.
  // A shove leaves the one shoved safe from the next for SHOVE_SAFE.
  const BUMP_R = 0.8 * SIZE;
  const BUMP_E = 0.6;
  const SHOVE = 3;
  const BUMP_V = 1.5;
  const SHOVE_SAFE = 0.8;

  // The course, as Apple Copter's: a tree up and a bough down every so far
  // along, the gap between their crowns. hardness grows with the round's
  // seconds (1 at HARD_T, and on past it); each pair is [at 0, at 1].
  const HARD_T = 75;
  const SPEED = [5, 7.5];
  const SPEED_MAX = 8.5;
  const SPACING = [11, 8.5]; // from one trunk to the next
  const SPACING_MIN = 7.5;
  const GAP_H = [6.6, 4.2];
  const GAP_MIN = 3.2;
  const STEP = [2.5, 5]; // how far the gap's middle may move from one to the next
  const FIRST = RIGHT + 14; // the first trunk, this far on from the screen's x at the start
  const AHEAD = 40; // trunks are laid this far ahead of x (past any screen's right edge)
  // A crown: tosstree.glb's (copter.js draws them: its CROWN_R and WOOD_R
  // are these), each filling CROWN_FILL of the room between the gap and
  // the ground (or CROWN_TOP), never less than CROWN_LEAST of the biggest.
  const CROWN_R = 9.6 * 0.2;
  const WOOD_R = 0.32;
  const CROWN_FILL = 0.7;
  const CROWN_LEAST = 0.45;
  const CROWN_TOP = TOP + 2;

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
  const lerp = (a, b, t) => a + (b - a) * t;
  const hardness = (t) => Math.max(0, t) / HARD_T;
  const mix = ([a, b], h) => lerp(a, b, h);
  const speedAt = (t) => Math.min(SPEED_MAX, mix(SPEED, hardness(t)));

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

  // How far a point (x, y) is from touching a post, side on: each crown a
  // circle, the wood beyond it a rectangle (copter.js _clearance).
  function clearance(post, x, y) {
    const dx = x - post.x;
    const [under, over] = post.sizes;
    const lo = post.gapY - post.gapH / 2 - CROWN_R * under; // the crowns' middles
    const hi = post.gapY + post.gapH / 2 + CROWN_R * over;
    const crown = (cy, size) => hypot(dx, y - cy) - CROWN_R * size;
    const wood = (dy, size) => hypot(Math.max(0, Math.abs(dx) - WOOD_R * size), Math.max(0, dy));
    return Math.min(crown(lo, under), crown(hi, over), wood(y - lo, under), wood(hi - y, over)) - HIT_R;
  }

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each apple,
    // null for one played by hand. The course comes from the seed alone
    // (its own rng), the same whoever's playing.
    constructor(seed, levels) {
      this.rng = mulberry32(seed);
      this.courseRng = mulberry32(seed ^ 0x5bd1e995);
      this.t = -LEAD;
      this.x = 0;
      this.speed = SPEED[0];
      this.over = false;
      this.winner = -1;
      this.events = []; // what happened, for the drawing: { type, i, j, v, how, place }
      this.left = N;
      this.posts = []; // { id, x, gapY, gapH, sizes: [the tree's, the bough's] }
      this.nextId = 0;
      this.nextX = Infinity; // where the next post goes (none in the lobby)
      this.lastGap = (GROUND + TOP) / 2;
      // Spread along the screen, in an order of their own, at heights in turn.
      const slots = Array.from({ length: N }, (_, k) => k);
      for (let k = N - 1; k > 0; k--) {
        const j = Math.floor(this.rng() * (k + 1));
        [slots[k], slots[j]] = [slots[j], slots[k]];
      }
      this.apples = levels.map((level, i) => {
        const home = LEFT + 1.5 + ((RIGHT - 0.5 - (LEFT + 1.5)) * slots[i]) / (N - 1); // (as far apart as the screen allows)
        const hover = 4 + 2.2 * (slots[i] % 3) + 0.6 * this.rng();
        return {
          i, home, hover, lane: (slots[i] % 3) - 1, // (a bot keeps to its own height in a gap: low, middle, high)
          x: home, y: hover, vx: 0, vy: 0,
          state: "fly", // fly, fall (knocked out, going down), out
          alive: true,
          held: false, // the button, last step (a beat is a press)
          place: 0,
          safe: 0, // seconds left it can't be shoved
          near: Infinity, // how close to wood
          bot: level === null ? null : newBot(level, mulberry32(seed ^ Math.imul(i + 1, 0x9e3779b9))),
        };
      });
    }

    // One step of 1/60 s. inputs[i]: { x, b } (the stick across, -1..1;
    // the button) for each apple played by hand; bots think for themselves.
    step(inputs = []) {
      this.t += DT;
      if (this.t < 0) return;
      this.speed = speedAt(this.over ? HARD_T * 0.5 : this.t);
      this.x += this.speed * DT;
      if (!this.over) while (this.nextX < this.x + AHEAD) this._addPost();
      this.posts = this.posts.filter((p) => p.x > this.x + LEFT - 6);
      for (const a of this.apples) {
        if (a.state !== "fly") continue;
        const win = this.over && a.i === this.winner;
        this._fly(a, a.bot || win ? botThink(this, a, win) : inputs[a.i]);
      }
      this._collide();
      this._hits();
      this._falls();
    }

    // One step of the lobby: everyone flying, the screen going by with no
    // posts, the ground and the edges holding everyone (nobody out); the
    // bots hover near their spots. start() then begins the round from there.
    // speed: the screen's (online, none).
    lobby(inputs = [], speed = SPEED[0]) {
      this.speed = speed;
      this.x += speed * DT;
      for (const a of this.apples) this._fly(a, a.bot ? hover(this, a, inputs[a.i]?.x) : inputs[a.i]);
      this._collide();
      for (const a of this.apples) this._keep(a);
    }

    // The lobby's ground, top and left edge, holding an apple in.
    _keep(a) {
      if (a.y - HIT_R < GROUND) (a.y = GROUND + HIT_R), (a.vy = Math.max(0, a.vy));
      if (a.y > TOP - 0.5) (a.y = TOP - 0.5), (a.vy = Math.min(0, a.vy));
      if (a.x < this.x + LEFT + 1) (a.x = this.x + LEFT + 1), (a.vx = Math.max(0, a.vx));
    }

    start() {
      this.t = 0;
      this.nextX = this.x + FIRST;
    }

    // The next post along, its gap a step up or down from the last.
    _addPost() {
      const h = hardness(this.t);
      const gapH = Math.max(GAP_MIN, mix(GAP_H, h));
      const lo = GROUND + gapH / 2 + 0.8;
      const hi = TOP - gapH / 2 - 0.8;
      const step = mix(STEP, Math.min(1, h));
      const mid = clamp(this.lastGap + (2 * this.courseRng() - 1) * step, lo, hi);
      this.lastGap = mid;
      const size = (room) => clamp((CROWN_FILL * room) / (2 * CROWN_R), CROWN_LEAST, 1);
      const sizes = [size(mid - gapH / 2 - GROUND), size(CROWN_TOP - mid - gapH / 2)];
      const r = (n) => Math.round(n * 1000) / 1000; // (so it can be sent as it is)
      this.posts.push({ id: this.nextId++, x: r(this.nextX), gapY: r(mid), gapH: r(gapH), sizes: sizes.map(r) });
      this.nextX = r(this.nextX + Math.max(SPACING_MIN, mix(SPACING, h)));
    }

    // An apple a step: the button (a press beats the rotor), the stick
    // along, gravity. input null or { x, b }.
    _fly(a, input) {
      const b = !!(input && input.b);
      if (a.safe > 0) a.safe -= DT;
      if (b && !a.held) {
        a.vy = FLAP_V;
        this.events.push({ type: "flap", i: a.i });
      }
      a.held = b;
      const want = clamp(input ? input.x || 0 : 0, -1, 1) * MOVE;
      a.vx += (want - a.vx) * (1 - exp(-GRIP * DT));
      a.vy = Math.max(-FALL_MAX, a.vy - GRAVITY * DT);
      a.x += (this.speed + a.vx) * DT;
      a.y += a.vy * DT;
      const most = this.x + RIGHT;
      if (a.x > most) (a.x = most), (a.vx = Math.min(0, a.vx));
    }

    // Two apples touching: apart, half each, bounced (both ways), and the
    // one on top shoving the other down.
    _collide() {
      const list = this.apples.filter((a) => a.state === "fly");
      for (let m = 0; m < list.length; m++) {
        for (let n = m + 1; n < list.length; n++) {
          const a = list[m];
          const b = list[n];
          let nx = b.x - a.x;
          let ny = b.y - a.y;
          const d = hypot(nx, ny);
          if (d >= 2 * BUMP_R || d === 0) continue;
          nx /= d;
          ny /= d;
          const push = (2 * BUMP_R - d) / 2;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
          const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
          if (closing <= 0) continue;
          const [top, under] = b.y > a.y ? [b, a] : [a, b];
          const drop = under.vy - top.vy; // (the one on top coming down onto it)
          const j = ((1 + BUMP_E) * closing) / 2;
          a.vx -= j * nx;
          a.vy -= j * ny;
          b.vx += j * nx;
          b.vy += j * ny;
          const k = Math.abs(ny);
          if (drop <= BUMP_V || under.vy > 0 || under.safe > 0) continue; // (touching, flying up into it, or just shoved: no shove)
          under.vy = Math.min(under.vy, top.vy - SHOVE * k, -SHOVE * k);
          under.safe = SHOVE_SAFE;
          this.events.push({ type: "bump", i: top.i, j: under.i, v: Math.round(closing * 10) / 10 });
        }
      }
    }

    // Wood, the ground, the top, or left behind: out (all at once, so apples
    // going together share a place). The last one flying wins; of the last
    // ones going together, the one least far in stays up.
    _hits() {
      if (this.over) return;
      const going = [];
      for (const a of this.apples) {
        if (a.state !== "fly") continue;
        let near = Infinity, how = null, by = null;
        for (const p of this.posts) {
          if (Math.abs(p.x - a.x) > CROWN_R + HIT_R + 0.5) continue;
          const c = clearance(p, a.x, a.y);
          if (c < near) (near = c), (by = p);
        }
        a.near = near;
        let depth = -near;
        if (near < 0) how = "post";
        if (GROUND - (a.y - HIT_R) > Math.max(0, depth)) (how = "ground"), (depth = GROUND - (a.y - HIT_R));
        if (a.y - TOP > Math.max(0, depth)) (how = "top"), (depth = a.y - TOP);
        if (this.x + LEFT - a.x > Math.max(0, depth)) (how = "left"), (depth = this.x + LEFT - a.x);
        if (how) going.push({ a, how, depth, by });
      }
      if (going.length && going.length >= this.left) {
        going.sort((p, q) => p.depth - q.depth);
        going.shift(); // stays up, and wins
      }
      const place = this.left;
      for (const { a, how, by } of going) {
        a.state = "fall";
        a.alive = false;
        a.place = place;
        a.how = how;
        // Knocked: back off it, a bounce up off the crown under it (down
        // off the one over it); off the top, straight down.
        a.vx = -this.speed * 0.6;
        a.vy = how === "top" ? -3 : how === "post" && a.y > by.gapY ? 4 : how === "post" ? -2 : a.vy;
        this.left--;
        this.events.push({ type: "out", i: a.i, how, place });
      }
      if (this.left <= 1 && !this.over) {
        const w = this.apples.find((a) => a.alive);
        w.place = 1;
        this.winner = w.i;
        this.over = true;
        this.events.push({ type: "win", i: w.i });
      }
    }

    // Knocked out: falling (no stick, no rotor), till it hits the ground and bursts.
    _falls() {
      for (const a of this.apples) {
        if (a.state !== "fall") continue;
        a.vy = Math.max(-FALL_MAX * 1.5, a.vy - GRAVITY * DT);
        a.x += (this.speed + a.vx) * DT;
        a.y += a.vy * DT;
        if (a.y - HIT_R <= GROUND) {
          a.y = GROUND + HIT_R;
          a.state = "out";
          this.events.push({ type: "burst", i: a.i });
        }
      }
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot flies for a height and a place along. The height: the middle of
  // the gap it's in or coming to (a little high or low, its lane), (as it leaves one, the next one's, as far
  // as this one lets it), a beat whenever it drops under that (less a
  // beat's rise), never one that would take it into the crown over it, one
  // whatever if it's about to hit the one under it. The place: its own spot
  // along the screen, back from the left edge if it's near it. Now and then
  // it picks an apple near it, a little lower, to come down on (a shove
  // down into wood); and one over it it keeps from flying up into (and
  // moves away from along), if it sees it.
  // It flies as a person would: it sees itself as it was `late` ago, and
  // runs that on through the beats it's made since (it knows those, not a
  // knock it hasn't seen yet); a beat it means to make comes a little
  // late (up to `jitter`), or not at all (`slip`).
  //   late    seconds it sees itself late (a reaction)
  //   jitter  seconds up to which a beat comes late
  //   noise   how far off its heights are
  //   slip    the chance a beat it wants is missed (and the next, for SLIP_T)
  //   keen    the chance it goes for a shove, at a rethink
  //   dodge   the chance it sees the one over it
  //   edge    how far from the left edge it starts to worry

  const LEVELS = [
    { late: 0.35, jitter: 0.1, noise: 0.9, slip: 0.04, keen: 0, dodge: 0, edge: 1.2 },
    { late: 0.25, jitter: 0.07, noise: 0.6, slip: 0.02, keen: 0.08, dodge: 0.4, edge: 2 },
    { late: 0.18, jitter: 0.04, noise: 0.4, slip: 0.01, keen: 0.15, dodge: 0.8, edge: 2.6 },
  ];
  const RISE = (FLAP_V * FLAP_V) / (2 * GRAVITY); // a beat's climb, from still
  const THINK = 0.6; // seconds between rethinks (a shove, the spot)
  const SHOVE_T = 1.2; // seconds a bot keeps at a shove
  const SLIP_T = 0.25; // seconds a slip lasts

  function newBot(level, rng) {
    return { level, p: LEVELS[level], rng, k: Math.floor(rng() * 6), next: rng() * THINK, err: 0, target: -1, shoveT: 0, b: false, spot: 0, seen: [], beats: [], at: -1, idle: 0 };
  }

  // The post an apple at x is in or coming to (the first it's not past),
  // and the one after.
  function postsAt(round, x) {
    const ext = CROWN_R + HIT_R + 0.3;
    let cur = null, next = null;
    for (const p of round.posts) {
      if (p.x + ext < x) continue;
      if (!cur || p.x < cur.x) (next = cur), (cur = p);
      else if (!next || p.x < next.x) next = p;
    }
    if (cur && next && next.x < cur.x) [cur, next] = [next, cur];
    return [cur, next, ext];
  }

  // The bot's stick for a step. `auto`: the winner, flown on (no shoves).
  function botThink(round, a, auto) {
    const b = a.bot || (a.bot = newBot(2, mulberry32(a.i + 1)));
    const p = auto ? LEVELS[2] : b.p;
    b.shoveT -= DT;
    if ((b.next -= DT) <= 0) {
      b.next = THINK * (0.7 + 0.6 * b.rng());
      b.spot = (b.rng() - 0.5) * 0.6; // (a little either side: next to its neighbours, not on them)
      if (!auto && b.shoveT <= 0 && b.rng() < p.keen) (b.target = pickShove(round, a)), (b.shoveT = SHOVE_T);
    }
    // (A shove's one bump: done once they touch.)
    const t = b.target >= 0 ? round.apples[b.target] : null;
    if (t && (b.shoveT <= 0 || t.state !== "fly" || hypot(t.x - a.x, t.y - a.y) < 2 * BUMP_R + 0.1)) b.target = -1;
    const target = b.target >= 0 ? round.apples[b.target] : null;

    // Along: its spot, or over the one it's after; away from the left edge.
    const rel = a.x - round.x;
    let wantX = a.home + b.spot;
    if (target) wantX = target.x - round.x;
    // One over it: move off from under it.
    let over = null;
    for (const o of round.apples) {
      if (o === a || o.state !== "fly") continue;
      if (Math.abs(o.x - a.x) < 2 * BUMP_R + 0.2 && o.y > a.y && o.y - a.y < 2 * BUMP_R + RISE) over = o;
    }
    const sees = over && (p.dodge >= 1 || ((a.i * 7 + Math.floor(round.t * 2)) % 10) / 10 < p.dodge);
    if (sees) wantX = rel + (a.x >= over.x ? 2 : -2);
    let sx = clamp((wantX - rel) * 0.6 - a.vx * 0.15, -1, 1);
    if (rel < LEFT + p.edge) sx = 1;

    // Up and down: from where it thinks it is.
    b.k++;
    const lag = Math.round(p.late / DT);
    b.seen.push(a.y, a.vy);
    if (b.seen.length > 2 * (lag + 1)) b.seen.splice(0, 2);
    const from = b.k - (b.seen.length / 2 - 1);
    let y = b.seen[0], vy = b.seen[1];
    for (let k = from; k < b.k; k++) {
      if (b.beats.includes(k)) vy = FLAP_V;
      vy = Math.max(-FALL_MAX, vy - GRAVITY * DT);
      y += vy * DT;
    }
    b.b = false;
    if (b.at >= 0) {
      // A beat it meant, now.
      if (b.k >= b.at) {
        b.at = -1;
        b.b = true;
        b.beats.push(b.k);
        if (b.beats.length > 8) b.beats.shift();
      }
    } else {
      const [cur, next, ext] = postsAt(round, a.x);
      let lo = GROUND + HIT_R + 0.4, hi = TOP - 0.6, goal = (GROUND + TOP) / 2;
      if (cur) {
        const band = (q) => [q.gapY - q.gapH / 2 + HIT_R + 0.15, q.gapY + q.gapH / 2 - HIT_R - 0.15];
        goal = cur.gapY + a.lane * 0.3 * (cur.gapH / 2 - HIT_R);
        if (Math.abs(a.x - cur.x) < ext + round.speed * 0.6) {
          [lo, hi] = band(cur);
          if (a.x > cur.x && next) goal = clamp(next.gapY, lo + 0.3, hi - 0.3); // leaving: on toward the next
        }
      }
      if (target) goal = target.y + 2 * BUMP_R - 0.1; // down onto it
      goal += b.err;
      const fallSoon = y + vy * 0.1 - 0.5 * GRAVITY * 0.01;
      const peak = y + (FLAP_V * FLAP_V) / (2 * GRAVITY);
      let flap = y < goal - RISE * 0.55 && vy < 2;
      if (peak > hi && fallSoon > lo) flap = false;
      if (sees && fallSoon > lo + 0.5) flap = false;
      if (fallSoon < lo && vy < 3) flap = true;
      if (b.k < b.idle) flap = false;
      else if (flap && b.rng() < p.slip) (flap = false), (b.idle = b.k + Math.round(SLIP_T / DT)); // (a lapse: nothing for a moment)
      if (flap) (b.err = (b.rng() - 0.5) * 2 * p.noise), (b.at = b.k + 1 + Math.floor((b.rng() * p.jitter) / DT));
    }
    return { x: sx, b: b.b };
  }

  // An apple near it and a little under it, to come down on: one by a
  // crown or the left edge for choice.
  function pickShove(round, a) {
    let best = -1, bestScore = Infinity;
    for (const o of round.apples) {
      if (o === a || o.state !== "fly") continue;
      const dx = Math.abs(o.x - a.x), dy = a.y - o.y;
      if (dx > 3.5 || dy < 0.3 || dy > 4) continue;
      const score = dx + dy * 0.5 + Math.min(3, o.near) - (o.x - round.x < LEFT + 3 ? 2 : 0);
      if (score < bestScore) (bestScore = score), (best = o.i);
    }
    return best;
  }

  // A bot in the lobby: at its own spot, hovering at its own height.
  function hover(round, a, drift = 0) {
    const b = a.bot;
    const rel = a.x - round.x;
    const flap = ++b.k % 3 === 0 && a.y < a.hover - RISE * 0.5 && a.vy < 1;
    return { x: clamp((a.home + 3 * drift - rel) * 0.6 - a.vx * 0.15, -1, 1), b: flap };
  }

  // The round modes/digest.js plays for this game's rules fingerprint: ten
  // apples played by its made-up pads (pressed on a step by press()), each
  // step's outcome mixed in. Then a round of bots, played through.
  function fingerprint({ mix: m, press, pads }) {
    const round = new Round(12345, pads.map(() => null));
    const inputs = () => pads.map((p) => ({ x: p.x, b: p.b }));
    for (let k = 0; k < 120; k++) press(), round.lobby(inputs());
    round.start();
    for (let k = 0; k < 60 * 120 && !round.over; k++) {
      press();
      round.step(inputs());
      for (const a of round.apples) m(a.x), m(a.y), m(a.state);
    }
    m(round.winner);
    for (let k = 0; k < 60 * 3; k++) round.step(inputs());
    for (const a of round.apples) if (a.alive) m(a.x), m(a.y);
    const bots = new Round(54321, [2, 2, 2, 1, 1, 1, 0, 0, 0, 2]);
    for (let k = 0; k < 60 * 240 && !bots.over; k++) {
      bots.step();
      if (k % 30 === 0) for (const a of bots.apples) m(a.x), m(a.y), m(a.state);
    }
    m(bots.winner);
    m(bots.t);
  }

  // What online3d.js would mirror, by index: an apple's states, and what
  // m3 brings of yours.
  const STATES = ["fly", "fall", "out"];
  const ME = ["x", "y", "vx", "vy"];

  const Rules = { Round, DT, N, LEAD, GROUND, TOP, LEFT, RIGHT, SIZE, HIT_R, BUMP_R, FLAP_V, GRAVITY, HARD_T, BUMP_E, LEVELS, mulberry32, fingerprint, clearance, speedAt, STATES, ME };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else window.CopterClash = { Rules };
})();
