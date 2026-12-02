// One of the Bunch: ten apples hidden in a pen of windfalls that all look
// the same and shuffle about on their own. Nobody's told which one is
// theirs: move, and see which apple moves. Tap to lunge; a lunge into
// another player's apple knocks it out, but one into a windfall shows
// everyone who you are for a moment, and leaves you sprawling. The pickers
// take the windfalls away one by one and the logs of the pen roll in, so
// there's less and less of a bunch to hide in. The last player not knocked
// out wins.
//
// This file is the rules (apples, the pen, bots): no Babylon, no page, so
// they run in node (module.exports) and on the server, which copies it.
// bunch-view.js (the drawing) and bunch-online.js (online3d.js's part, and
// PARTY3D) find them on window.OneOfTheBunch.

(function () {
  "use strict";

  // ─── The rules ───────────────────────────────────────────────────────
  // The pen's ground is the plane y = 0, x right and z away from the
  // camera, its middle the origin.

  const DT = 1 / 60;
  const N = 10; // players
  const CROWD = 36; // windfalls that are nobody's
  const M = N + CROWD; // apples in the pen as a round starts, each in a slot of its own
  const R = 0.85; // an apple, as a circle (common.js APPLE_R)
  const LEAD = 1.6; // seconds the bunch takes to tumble into the pen, before anyone moves
  const PEN_X = 8.5; // the pen: half as wide…
  const PEN_Z = 19; // …and half as deep as this, at the start (longer up a portrait phone)

  // Moving: pushed by the stick, slowed by the grass. A shuffle, not a
  // run, and the same for everyone: no apple can outpace the bunch.
  const ACC = 14;
  const DRAG = 4; // 1/s; top speed ACC / DRAG
  const BUMP_E = 0.3; // how bouncy two apples are, walking into each other

  // The lunge: a tap, along the stick (or the way you face). It carries
  // you with no steering for DASH_T, and whatever apple it meets first
  // (ahead of it, within AHEAD of dead ahead) is what it lands on. One
  // that lands gets its feet back in HIT_T, one that meets nothing only in
  // MISS_T, crawling. Then COOL_T before the next; and none for the first
  // FIRST_COOL of a round, while everyone's finding out who they are. A tap
  // up to BUFFER early still lunges, once it can.
  const DASH_V = 15;
  const DASH_T = 0.28;
  const DASH_DRAG = 2.5;
  const HIT_T = 0.2;
  const MISS_T = 0.6;
  const MISS_GRIP = 0.25;
  const COOL_T = 1.5;
  const FIRST_COOL = 4;
  const BUFFER = 0.15;
  const REACH = 0.15; // past touching, a lunge still lands
  const AHEAD = 0.25; // the cosine of how far off dead ahead it can land
  // A lunge aimed near enough an apple (any apple: it doesn't know whose
  // it is; within ASSIST radians, and in reach) goes straight at it: a
  // thumb's rough.
  const ASSIST = 0.4;
  // A lunge into a windfall: it's knocked on (KNOCK of the lunge's speed)
  // and dizzy for DIZZY; the lunger sprawls for STUMBLE_T, and is shown
  // (its name, its colour) for SHOWN_T. Two lunges meeting head on: both
  // sprawl, both shown.
  const KNOCK = 0.4;
  const DIZZY = 0.5;
  const STUMBLE_T = 1;
  const SHOWN_T = 3;
  // Knocking a player out gives you a thick skin (one at most): the next
  // lunge to land on you bounces off (both of you thrown apart and
  // dazed for BOUNCE_T, the lunger not shown), and the skin's spent. So
  // hiding all round and fighting only at the end loses to whoever's been
  // hunting.
  const BOUNCE_T = 0.5;
  const BOUNCE_V = 5;

  // The pickers: from THIN_AT, windfalls are taken out of the pen one by
  // one, evenly, the last at THIN_END. And the logs roll in as the pen
  // empties, so the bunch stays as thick: the pen's as big, against its
  // size at the start, as the apples left in it are many (down to PEN_MIN
  // of its width), closing no faster than ROLL of its width a second.
  // From CAP, if there's still more than one player in, the pickers take
  // one of them every CAP_GAP.
  const THIN_AT = 5;
  const THIN_END = 46;
  const PEN_MIN = 0.3;
  const ROLL = 0.03;
  const CAP = 62;
  const CAP_GAP = 1.5;

  // How far a lunge carries you, while it can land (bots judge reach by it).
  const DASH_REACH = (DASH_V / DASH_DRAG) * (1 - Math.exp(-DASH_DRAG * DASH_T));
  const TOUCH = 2 * R + REACH;
  const ASSIST_D = DASH_REACH + TOUCH;

  // A windfall's ambling (and a bot's, hiding among them): it walks WALK
  // seconds one way (mostly the shorter end), at PACE of full stick,
  // curling a little (up to CURL radians a second); then, CHAIN of the
  // time, straight off another way, or else it stands PAUSE seconds
  // first. Each new way is at least TURN_MIN round from the last. Walking
  // into the logs or a jam ends a walk early.
  const WALK = [0.6, 3];
  const PAUSE = [0.3, 2.5];
  const PACE = [0.75, 1];
  const CURL = 0.5;
  const CHAIN = 0.3;
  const TURN_MIN = 0.7;

  // What anyone watching can tell (Watch): a windfall never turns sharply
  // more than once in WALK[0], never keeps one way longer than a walk and
  // a pause, never walks on longer than a walk. So an apple that's turned
  // this way and that (its `heat`: 1 a sharp turn, cooling over HEAT_T,
  // past WIGGLE), stood facing one way longer than IDLE, or kept walking
  // longer than MARCH, is somebody's.
  const SHARP = 0.6; // radians: a turn this big at once is a sharp one…
  const FOLLOW = 1.2; // …a curl up to this many radians a second isn't
  const HEAT_T = 1.5;
  const WIGGLE = 3.1;
  const IDLE = 6.2;
  const MARCH = 4.2; // (a windfall shoved along the way it faces can seem to walk on a little longer than a walk)
  const RUN_V = 1.2; // walking, as seen: faster than this, the way it faces (not shoved along)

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
  const NO_INPUT = { x: 0, z: 0, button: false };

  // ─── Ambling ─────────────────────────────────────────────────────────
  // w: what an ambling apple's doing: { walking, left (seconds of it),
  // since (seconds since it began), h (its way, radians), pace, curl }.

  function newAmble(rng, h) {
    const walking = rng() < 0.5;
    return { walking, left: rng() * (walking ? 1.5 : 1.2), since: 9, h, pace: PACE[0] + (PACE[1] - PACE[0]) * rng(), curl: 0 };
  }

  // The stick of an apple ambling: a at (a.x, a.z) in a pen pen.hx by
  // pen.hz. `goal` ({ x, z }), if given: a way to drift, by choosing ways
  // that lead there (a bot's; a windfall has none).
  function amble(w, a, pen, rng, goal) {
    w.since += DT;
    w.left -= DT;
    if (w.walking && w.since >= WALK[0]) {
      // Into the logs, or into a jam: that's this walk done.
      const ax = a.x + Math.cos(w.h) * 1.6, az = a.z + Math.sin(w.h) * 1.6;
      const stuck = w.since > 0.5 && Math.hypot(a.vx, a.vz) < 0.8;
      if (stuck || Math.abs(ax) > pen.hx - R || Math.abs(az) > pen.hz - R) w.left = 0;
    }
    if (w.left <= 0) {
      if (w.walking && rng() >= CHAIN) {
        w.walking = false;
        w.left = PAUSE[0] + (PAUSE[1] - PAUSE[0]) * rng() ** 1.5;
      } else {
        // Another way: of a few that stay in the pen, the one nearest the
        // goal's (or the first).
        let best = w.h + Math.PI, bestScore = -Infinity;
        for (let k = 0; k < 6; k++) {
          const h = w.h + (rng() < 0.5 ? -1 : 1) * (TURN_MIN + rng() * (Math.PI - TURN_MIN));
          const ax = a.x + Math.cos(h) * 3, az = a.z + Math.sin(h) * 3;
          const inside = Math.abs(ax) < pen.hx - R && Math.abs(az) < pen.hz - R;
          let score = inside ? 0 : -10;
          if (goal) {
            const gd = Math.hypot(goal.x - a.x, goal.z - a.z) || 1;
            score += (Math.cos(h) * (goal.x - a.x) + Math.sin(h) * (goal.z - a.z)) / gd;
          } else score -= k * 0.01;
          if (score > bestScore) (bestScore = score), (best = h);
        }
        w.h = best;
        w.walking = true;
        w.left = WALK[0] + (WALK[1] - WALK[0]) * rng() ** 2;
        w.pace = PACE[0] + (PACE[1] - PACE[0]) * rng();
        w.curl = (rng() * 2 - 1) * CURL;
      }
      w.since = 0;
    }
    if (!w.walking) return NO_INPUT;
    w.h += w.curl * DT;
    return { x: Math.cos(w.h) * w.pace, z: Math.sin(w.h) * w.pace, button: false };
  }

  // ─── Watching ────────────────────────────────────────────────────────
  // What anyone could work out from watching the pen: fed only what's
  // seen (Round.seen: where each apple is, how it's moving and facing,
  // whether it's lunging), never whose an apple is. For each slot: heat,
  // quiet (seconds since it last turned sharply), run (seconds it's
  // walked on), lunges (how many times it's lunged).

  class Watch {
    constructor() {
      const arr = () => new Float32Array(M);
      Object.assign(this, { heat: arr(), quiet: arr(), run: arr(), lunges: arr(), gx: arr(), gz: arr(), hold: arr(), was: arr() });
    }

    // From now: everything forgotten, each apple facing as it is.
    begin(seen) {
      for (const k of ["heat", "quiet", "run", "lunges", "hold", "was"]) this[k].fill(0);
      for (const o of seen) (this.gx[o.s] = o.fx), (this.gz[o.s] = o.fz);
    }

    look(seen) {
      const cool = Math.exp(-DT / HEAT_T);
      for (const o of seen) {
        if (!o.here) continue;
        const s = o.s;
        this.heat[s] *= cool;
        this.quiet[s] += DT;
        this.run[s] = o.vx * o.fx + o.vz * o.fz > RUN_V ? this.run[s] + DT : 0;
        if (o.dash && !this.was[s]) this.lunges[s]++;
        this.was[s] = o.dash ? 1 : 0;
        // Its facing, against where it was facing (g, which comes round
        // after it slowly, so a curl isn't a turn): a sharp turn?
        const gx = this.gx[s], gz = this.gz[s];
        const ang = Math.atan2(gx * o.fz - gz * o.fx, gx * o.fx + gz * o.fz);
        this.hold[s] -= DT;
        if (this.hold[s] <= 0 && Math.abs(ang) > SHARP) {
          this.heat[s] += 1;
          this.quiet[s] = this.run[s] = 0;
          this.hold[s] = 0.25; // (one swing of a thumb is one turn)
        }
        if (this.hold[s] > 0 || Math.abs(ang) <= FOLLOW * DT) (this.gx[s] = o.fx), (this.gz[s] = o.fz);
        else {
          const t = Math.sign(ang) * FOLLOW * DT;
          this.gx[s] = gx * Math.cos(t) - gz * Math.sin(t);
          this.gz[s] = gx * Math.sin(t) + gz * Math.cos(t);
        }
      }
    }
  }

  // How sure a watcher can be that o's somebody's, from how it's been
  // moving (a lunge it must catch as it happens: look()).
  function tell(o, w) {
    const s = o.s;
    if (o.shown >= 0) return 1;
    if (w.quiet[s] > IDLE) return 0.97;
    if (w.heat[s] > WIGGLE || w.run[s] > MARCH) return 0.95;
    return 0;
  }

  // ─── A round ─────────────────────────────────────────────────────────

  class Round {
    // seed; levels: a bot level (0 easy, 1 normal, 2 hard) for each
    // player, null for one played by hand.
    constructor(seed, levels) {
      this.rng = mulberry32(seed);
      this.lobbyRng = mulberry32(seed ^ 0x9e3779b9); // the lobby's own, so the round's goes as it would without one
      this.t = -LEAD;
      this.over = false;
      this.winner = -1; // a player
      this.events = []; // what happened, for the drawing: { type, s, k, ... } (s a slot, k a player)
      this.left = N; // players still in
      this.crowd = CROWD; // windfalls still in the pen
      this.size = 1; // the pen, against PEN_X by PEN_Z
      this.hx = PEN_X;
      this.hz = PEN_Z;
      this.turn = 0;
      this.capAt = CAP;
      // Who's in which slot: the players' slots are drawn like lots.
      const slots = [...Array(M).keys()];
      for (let k = M - 1; k > 0; k--) {
        const j = Math.floor(this.rng() * (k + 1));
        [slots[k], slots[j]] = [slots[j], slots[k]];
      }
      // Where the bunch lands: anywhere, clear of each other.
      this.dealt = [];
      while (this.dealt.length < M) {
        const x = (this.rng() * 2 - 1) * (PEN_X - R - 0.2), z = (this.rng() * 2 - 1) * (PEN_Z - R - 0.2);
        if (this.dealt.every((p) => Math.hypot(p.x - x, p.z - z) > 2 * R + 0.3)) this.dealt.push({ x, z, h: this.rng() * TAU });
      }
      this.apples = this.dealt.map((p, s) => ({
        s,
        who: -1, // the player whose it is; -1: a windfall
        here: true, // in the pen
        x: p.x, z: p.z, vx: 0, vz: 0,
        fx: Math.cos(p.h), fz: Math.sin(p.h), // facing
        state: "free", // free, dash, hit, miss, down
        st: 0, // seconds in that state
        cool: FIRST_COOL,
        want: Infinity, // seconds since the button was pressed (Infinity: used)
        held: false,
        shown: 0, // seconds more it's shown as its player's
        skin: false, // a thick skin: the next lunge onto it is as onto a windfall
        downT: 0, // how long it's down for, once it is
        w: null, // its ambling, a windfall's
      }));
      this.players = levels.map((level, k) => {
        const a = this.apples[slots[k]];
        a.who = k;
        return { k, slot: a.s, alive: true, place: 0, level, bot: level === null ? null : newBot(level, this.rng) };
      });
      for (const a of this.apples) if (a.who < 0) a.w = newAmble(this.rng, this.dealt[a.s].h);
      // What's seen of each slot (all a bot's ever handed, and all a
      // server need send): never whose it is, unless it's shown.
      this.seen = this.apples.map((a) => ({ s: a.s, here: true, x: a.x, z: a.z, vx: 0, vz: 0, fx: a.fx, fz: a.fz, dash: false, down: false, shown: -1 }));
      this.watch = new Watch();
      this.watch.begin(this.seen);
      this.view = { t: this.t, left: N, count: M, hx: PEN_X, hz: PEN_Z, apples: this.seen, watch: this.watch };
    }

    // One step of 1/60 s. inputs[k]: { x, z, button } for each player played
    // by hand (x, z the stick, z away from the camera); bots think for
    // themselves.
    step(inputs = []) {
      this.t += DT;
      if (this.t < 0) return;
      if (!this.over) {
        this._thin();
        this._close();
      }
      // Each apple in turn, starting from a different one each step, so none
      // always moves first.
      this.turn = (this.turn + 1) % M;
      for (let i = 0; i < M; i++) {
        const a = this.apples[(this.turn + i) % M];
        if (!a.here) continue;
        let input = NO_INPUT;
        if (this.over) input = NO_INPUT;
        else if (a.who < 0) input = a.state === "down" ? NO_INPUT : amble(a.w, a, this, this.rng);
        else {
          const p = this.players[a.who];
          input = p.bot ? botThink(this.view, a, p.bot) : inputs[a.who] || NO_INPUT;
        }
        this._move(a, input);
      }
      this._collide();
      this._see();
    }

    // One step of the lobby, before the round: only the players are in
    // the pen (as themselves: the drawing shows whose each apple is),
    // moving, bumping and lunging as in the round, but nobody's knocked
    // out; the bots just wander. start() then tips the whole bunch in, the
    // players lost among it. (A round played straight through, as
    // headless, never comes here.)
    lobby(inputs = []) {
      if (!this.inLobby) {
        this.inLobby = true;
        for (const a of this.apples) a.here = a.who >= 0;
        for (const p of this.players) {
          const a = this.apples[p.slot];
          const t = -Math.PI / 2 + (p.k * TAU) / N;
          Object.assign(a, { x: 5 * Math.cos(t), z: 8 * Math.sin(t), fx: -Math.cos(t), fz: -Math.sin(t), cool: 0 });
        }
      }
      for (const p of this.players) {
        const a = this.apples[p.slot];
        this._move(a, p.bot ? wander(this, a, p.bot) : inputs[p.k] || NO_INPUT);
      }
      this._collide();
    }

    start() {
      this.inLobby = false;
      this.t = -LEAD;
      this.size = 1;
      this.dealt.forEach((p, s) => {
        Object.assign(this.apples[s], { here: true, x: p.x, z: p.z, vx: 0, vz: 0, fx: Math.cos(p.h), fz: Math.sin(p.h), state: "free", st: 0, cool: FIRST_COOL, want: Infinity, held: false, shown: 0, skin: false });
      });
      this._see();
      this.watch.begin(this.seen);
      this.events.length = 0;
    }

    // The pickers: a windfall out of the pen whenever there are more than
    // there should be by now; past CAP, a player.
    _thin() {
      const f = Math.min(1, Math.max(0, (this.t - THIN_AT) / (THIN_END - THIN_AT)));
      if (this.crowd > Math.ceil(CROWD * (1 - f))) {
        const loose = this.apples.filter((a) => a.here && a.who < 0 && a.state === "free");
        if (loose.length) {
          const a = loose[Math.floor(this.rng() * loose.length)];
          a.here = false;
          this.crowd--;
          this.events.push({ type: "pick", s: a.s });
        }
      }
      if (this.t >= this.capAt && this.left > 1) {
        const inn = this.players.filter((p) => p.alive);
        this.capAt += CAP_GAP;
        this._out(inn[Math.floor(this.rng() * inn.length)], -1);
      }
    }

    // The logs rolling in.
    _close() {
      const want = Math.max(PEN_MIN, Math.sqrt(this.view.count / M));
      this.size = Math.max(want, this.size - ROLL * DT);
      this.hx = PEN_X * this.size;
      this.hz = PEN_Z * this.size;
    }

    _move(a, input) {
      a.st += DT;
      a.cool = Math.max(0, a.cool - DT);
      a.shown = Math.max(0, a.shown - DT);
      // The button: a press (held down doesn't lunge on and on), or one made
      // just before it could.
      if (input.button && !a.held) a.want = 0;
      else a.want += DT;
      a.held = !!input.button;
      const len = Math.hypot(input.x, input.z);
      let grip = 1;
      if (a.who >= 0 && a.state === "free" && a.want <= BUFFER && a.cool <= 0 && !this.over) {
        a.want = Infinity;
        if (len > 0.2) (a.fx = input.x / len), (a.fz = input.z / len);
        this._aim(a);
        a.vx = a.fx * DASH_V;
        a.vz = a.fz * DASH_V;
        this._set(a, "dash");
        this.events.push({ type: "dash", s: a.s });
        return this._slide(a, DASH_DRAG);
      }
      if (a.state === "dash") {
        if (a.st >= DASH_T) {
          this._set(a, "miss");
          this.events.push({ type: "miss", s: a.s });
        } else return this._slide(a, DASH_DRAG);
      } else if (a.state === "down") {
        grip = 0;
        if (a.st >= a.downT) {
          this._set(a, "free");
          if (a.w) a.w.left = 0; // (a windfall: off somewhere else)
        }
      }
      if (a.state === "hit" || a.state === "miss") {
        grip = a.state === "miss" ? MISS_GRIP : 0.5;
        if (a.st >= (a.state === "miss" ? MISS_T : HIT_T)) {
          this._set(a, "free");
          a.cool = COOL_T;
        }
      }
      if (this.over) grip = 0;
      a.vx += input.x * ACC * grip * DT;
      a.vz += input.z * ACC * grip * DT;
      if (len > 0.2 && grip > 0.3) {
        a.fx = input.x / len;
        a.fz = input.z / len;
      }
      this._slide(a, DRAG);
    }

    // A lunge aimed near an apple goes straight at it (the one least off
    // the aim, of those in reach).
    _aim(a) {
      let best = null, bestOff = ASSIST;
      for (const o of this.apples) {
        if (o === a || !o.here) continue;
        const dx = o.x - a.x, dz = o.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d > ASSIST_D || d === 0) continue;
        const off = Math.acos(Math.max(-1, Math.min(1, (dx * a.fx + dz * a.fz) / d)));
        if (off < bestOff) (bestOff = off), (best = { x: dx / d, z: dz / d });
      }
      if (best) (a.fx = best.x), (a.fz = best.z);
    }

    _slide(a, drag) {
      const k = Math.exp(-drag * DT);
      a.vx *= k;
      a.vz *= k;
      a.x += a.vx * DT;
      a.z += a.vz * DT;
      // The logs: a wall to slide along.
      const ex = this.hx - R, ez = this.hz - R;
      if (Math.abs(a.x) > ex) {
        a.x = Math.sign(a.x) * ex;
        if (a.vx * a.x > 0) a.vx = 0;
      }
      if (Math.abs(a.z) > ez) {
        a.z = Math.sign(a.z) * ez;
        if (a.vz * a.z > 0) a.vz = 0;
      }
    }

    _set(a, state) {
      a.state = state;
      a.st = 0;
    }

    _collide() {
      const list = [];
      for (let i = 0; i < M; i++) {
        const a = this.apples[(this.turn + i) % M]; // (in turn, as they move)
        if (a.here) list.push(a);
      }
      for (let m = 0; m < list.length; m++) {
        for (let n = m + 1; n < list.length; n++) {
          const a = list[m];
          const b = list[n];
          if (!a.here) break;
          if (!b.here) continue;
          let nx = b.x - a.x;
          let nz = b.z - a.z;
          if (Math.abs(nx) >= TOUCH || Math.abs(nz) >= TOUCH) continue;
          const d = Math.hypot(nx, nz);
          if (d >= TOUCH || d === 0) continue;
          nx /= d;
          nz /= d;
          // A lunge landing: on what's ahead of it.
          const ahead = (p, sx, sz) => p.state === "dash" && (p.vx * sx + p.vz * sz) / (Math.hypot(p.vx, p.vz) || 1) > AHEAD;
          const al = ahead(a, nx, nz), bl = ahead(b, -nx, -nz);
          if (al && bl) this._clash(a, b, nx, nz);
          else if (al) this._land(a, b, nx, nz);
          else if (bl) this._land(b, a, -nx, -nz);
          if (d >= 2 * R || !a.here || !b.here) continue;
          // Apart, half each.
          const push = (2 * R - d) / 2;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
          const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
          if (closing <= 0) continue;
          const j = ((1 + BUMP_E) * closing) / 2;
          a.vx -= j * nx;
          a.vz -= j * nz;
          b.vx += j * nx;
          b.vz += j * nz;
        }
      }
    }

    // a's lunge lands on b, along n (a to b). On a player's apple: it's
    // out, and a has a thick skin for it; or it bounces off b's thick
    // skin. On a windfall (and on anyone, in the lobby): b's knocked on,
    // and a sprawls.
    _land(a, b, nx, nz) {
      const along = Math.max(0, a.vx * nx + a.vz * nz);
      a.vx *= 0.2;
      a.vz *= 0.2;
      if (b.who >= 0 && b.skin && !this.inLobby) {
        b.skin = false;
        a.vx = -nx * BOUNCE_V;
        a.vz = -nz * BOUNCE_V;
        b.vx = nx * BOUNCE_V;
        b.vz = nz * BOUNCE_V;
        for (const p of [a, b]) {
          if (p.state !== "dash" || p === a) this._set(p, "down");
          p.downT = BOUNCE_T;
        }
        a.cool = BOUNCE_T + COOL_T;
        this.events.push({ type: "bounce", s: a.s, j: b.s });
        return;
      }
      if (b.who >= 0 && !this.inLobby) {
        this._set(a, "hit");
        a.skin = true;
        this._out(this.players[b.who], a.who);
        return;
      }
      const v = KNOCK * along;
      const bn = b.vx * nx + b.vz * nz;
      b.vx += nx * Math.max(0, v - bn);
      b.vz += nz * Math.max(0, v - bn);
      if (b.state !== "dash") {
        this._set(b, "down");
        b.downT = DIZZY;
      }
      if (this.inLobby) {
        this._set(a, "hit");
        this.events.push({ type: "shove", s: a.s, j: b.s });
        return;
      }
      this._sprawl(a);
      this.events.push({ type: "bonk", s: a.s, k: a.who, j: b.s });
    }

    // Down on its face, and shown.
    _sprawl(a) {
      this._set(a, "down");
      a.downT = STUMBLE_T;
      if (this.inLobby) return;
      a.cool = STUMBLE_T + COOL_T;
      a.shown = SHOWN_T;
    }

    // Two lunges head on: both thrown back and sprawling, both shown.
    _clash(a, b, nx, nz) {
      a.vx = -nx * 5;
      a.vz = -nz * 5;
      b.vx = nx * 5;
      b.vz = nz * 5;
      this._sprawl(a);
      this._sprawl(b);
      this.events.push({ type: "clash", s: a.s, j: b.s, k: a.who, l: b.who });
    }

    // Player p's out (knocked out by player `by`; -1: picked). (Who it was
    // by is for that player's eyes only: nobody else is told whose lunge
    // it was, only which apple's.)
    _out(p, by) {
      const a = this.apples[p.slot];
      a.here = false;
      p.alive = false;
      p.place = this.left;
      this.left--;
      this.events.push({ type: "out", s: a.s, k: p.k, by, place: p.place });
      if (this.left === 1) {
        const w = this.players.find((q) => q.alive);
        w.place = 1;
        this.winner = w.k;
        this.over = true;
        this.apples[w.slot].shown = Infinity;
        this.events.push({ type: "win", k: w.k, s: w.slot });
      }
    }

    // What's seen, as it is now; and what watching it tells.
    _see() {
      let count = 0;
      for (const a of this.apples) {
        const o = this.seen[a.s];
        o.here = a.here;
        o.x = a.x;
        o.z = a.z;
        o.vx = a.vx;
        o.vz = a.vz;
        o.fx = a.fx;
        o.fz = a.fz;
        o.dash = a.state === "dash" || a.state === "hit" || a.state === "miss";
        o.down = a.state === "down";
        o.shown = a.shown > 0 ? a.who : -1;
        if (a.here) count++;
      }
      const v = this.view;
      v.t = this.t;
      v.left = this.left;
      v.count = count;
      v.hx = this.hx;
      v.hz = this.hz;
      this.watch.look(this.seen);
    }
  }

  // ─── Bots ────────────────────────────────────────────────────────────
  // A bot's handed only what a player sees: the view (Round.view: every
  // slot's place, moving and facing, who's lunging, sprawling or shown;
  // how many players are left; what Watch makes of it all) and its own
  // apple. It never knows whose a slot is.
  //
  // It finds itself first (pushing its stick about, as a player must),
  // then ambles as the windfalls do, now and then slipping (standing,
  // marching, fidgeting). Each look, it may notice and remember what the
  // apples near it give away (Watch's tells); its suspicion of an apple is
  // that, or at least the share of apples left that are players'. Sure
  // enough of one, it goes after it (straight, or ambling its way) and
  // lunges once nothing else is in the way. Normal (the default) is about
  // as sharp as someone playing casually on a phone.

  const LEVELS = [
    { think: 0.35, find: 3.4, wig: 0.3, slips: 0.1, eye: 4, notice: 0.25, forget: 2, sure: 0.5, hunch: 0.03, aim: 0.3, reach: 0.8, hunt: 1 }, // easy
    { think: 0.25, find: 2.2, wig: 0.5, slips: 0.055, eye: 6, notice: 0.4, forget: 4, sure: 0.68, hunch: 0.012, aim: 0.2, reach: 0.95, hunt: 0.8 }, // normal
    { think: 0.1, find: 1.3, wig: 0.65, slips: 0.012, eye: 9, notice: 0.8, forget: 8, sure: 0.82, hunch: 0, aim: 0.04, reach: 1, hunt: 0.15 }, // hard
  ];

  function newBot(level, rng) {
    const p = LEVELS[level];
    return {
      level, p, rng,
      next: rng() * p.think,
      find: p.find * (0.8 + 0.4 * rng()),
      wigT: 0, wigH: rng() * TAU,
      sus: new Float32Array(M), // how sure it is of each slot, from what it's noticed
      lunges: new Float32Array(M), // how many lunges of each slot's it's had the chance to notice
      w: null, // its ambling
      slip: null, slipT: 0,
      target: -1, direct: false,
      move: { x: 0, z: 0 }, press: false,
    };
  }

  // What a lunge from a along (ux, uz) would meet first: { s, d } (the
  // slot, and how far the lunge would have gone), or null.
  function firstAhead(view, a, ux, uz) {
    let best = null;
    for (const o of view.apples) {
      if (!o.here || o.s === a.s) continue;
      const dx = o.x - a.x, dz = o.z - a.z;
      const along = dx * ux + dz * uz;
      const side = Math.abs(dx * uz - dz * ux);
      if (along <= 0 || side >= TOUCH) continue;
      const d = Math.max(0, along - Math.sqrt(TOUCH * TOUCH - side * side));
      if (!best || d < best.d) best = { s: o.s, d };
    }
    return best;
  }

  function botThink(view, a, b) {
    const p = b.p;
    const rng = b.rng;
    if (!b.w) b.w = newAmble(rng, Math.atan2(a.fz, a.fx));
    // Finding itself: the stick pushed one way, then another.
    if (view.t < b.find) {
      if ((b.wigT -= DT) <= 0) {
        b.wigT = p.wig * (0.7 + 0.6 * rng());
        b.wigH += Math.PI + (rng() * 2 - 1) * 1.2;
      }
      return { x: Math.cos(b.wigH), z: Math.sin(b.wigH), button: false };
    }
    // A slip: something no windfall does.
    if (b.slip) {
      b.slipT -= DT;
      if (b.slipT <= 0) b.slip = null;
    } else if (rng() < p.slips * DT) {
      const kind = rng();
      b.slip = kind < 0.4 ? "stand" : kind < 0.75 ? "march" : "fidget";
      b.slipT = b.slip === "stand" ? 6.5 + 2 * rng() : b.slip === "march" ? 4.5 + rng() : 1.6;
      b.slipH = Math.atan2(-a.z, -a.x) + (rng() * 2 - 1); // (a march: across the pen)
    }
    b.next -= DT;
    // A press is for one step (the rules lunge on the press).
    const press = b.press;
    b.press = false;
    if (b.next <= 0) {
      b.next = p.think * (0.7 + 0.6 * rng());
      look(view, a, b);
    }
    if (press) return { x: b.move.x, z: b.move.z, button: true };
    const t = b.target >= 0 ? view.apples[b.target] : null;
    if (t && t.here && b.direct) return { x: b.move.x, z: b.move.z, button: false };
    if (b.slip === "stand") return NO_INPUT;
    if (b.slip === "march") return { x: Math.cos(b.slipH), z: Math.sin(b.slipH), button: false };
    if (b.slip === "fidget") {
      if ((b.wigT -= DT) <= 0) (b.wigT = 0.3), (b.wigH += Math.PI + (rng() * 2 - 1));
      return { x: Math.cos(b.wigH), z: Math.sin(b.wigH), button: false };
    }
    return amble(b.w, a, view, rng, t && t.here ? t : null);
  }

  // A look round: what it notices, who it's surest of, and whether to lunge.
  function look(view, a, b) {
    const p = b.p;
    const rng = b.rng;
    const fade = 0.5 ** (p.think / p.forget);
    const prior = (view.left - 1) / Math.max(1, view.count - 1);
    let best = null, bestD = Infinity, near = [];
    for (const o of view.apples) {
      if (!o.here || o.s === a.s) continue;
      const d = Math.hypot(o.x - a.x, o.z - a.z);
      b.sus[o.s] *= fade;
      if (d < p.eye && rng() < p.notice) b.sus[o.s] = Math.max(b.sus[o.s], tell(o, view.watch));
      // A lunge is over in a moment: caught as it happens, or not at all.
      if (view.watch.lunges[o.s] > b.lunges[o.s]) {
        b.lunges[o.s] = view.watch.lunges[o.s];
        if (d < p.eye && rng() < p.notice) b.sus[o.s] = 1;
      }
      if (d < 6) near.push(o);
      if (Math.max(prior, b.sus[o.s]) >= p.sure && d < bestD) (bestD = d), (best = o);
    }
    // A hunch: one of the apples near it has to be somebody's.
    if (!best && near.length && rng() < p.hunch * p.think) {
      best = near[Math.floor(rng() * near.length)];
      b.sus[best.s] = 1;
      bestD = Math.hypot(best.x - a.x, best.z - a.z);
    }
    b.target = best ? best.s : -1;
    b.direct = false;
    if (!best) return;
    const ux = (best.x - a.x) / (bestD || 1), uz = (best.z - a.z) / (bestD || 1);
    // In reach, with nothing else in the way: lunge.
    const first = firstAhead(view, a, ux, uz);
    const clear = first && first.s === best.s;
    if (clear && first.d < DASH_REACH * p.reach && a.state === "free" && a.cool <= 0) {
      const err = (rng() * 2 - 1) * p.aim;
      const c = Math.cos(err), s = Math.sin(err);
      b.move = { x: ux * c - uz * s, z: ux * s + uz * c };
      b.press = true;
      return;
    }
    // Or after it: straight at it (round whatever's in the way), or left to
    // its ambling, which is given the way.
    if (rng() < p.hunt || bestD < DASH_REACH + TOUCH) {
      b.direct = true;
      const side = clear || !first ? 0 : 0.8;
      b.move = { x: ux - uz * side, z: uz + ux * side };
      const l = Math.hypot(b.move.x, b.move.z);
      (b.move.x /= l), (b.move.z /= l);
    }
  }

  // A bot in the lobby: stands a while, strolls somewhere else in the
  // pen, stands a while… (first waiting for everyone to drop in).
  function wander(round, a, b) {
    const rng = round.lobbyRng;
    const w = (b.stroll = b.stroll || { x: a.x, z: a.z, wait: 1.5 + rng() });
    if ((w.wait -= DT) > 0) return NO_INPUT;
    const dx = w.x - a.x, dz = w.z - a.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.5) {
      Object.assign(w, { x: (rng() * 2 - 1) * 6, z: (rng() * 2 - 1) * 11, wait: 0.5 + 2 * rng() });
      return NO_INPUT;
    }
    return { x: (dx / d) * 0.7, z: (dz / d) * 0.7, button: false };
  }

  // The round modes/digest.js plays for this game's rules fingerprint: the
  // ten players played by its pads, every apple in the pen mixed in each
  // step, to the end (the pickers see to that).
  function fingerprint({ mix, press, pads }) {
    const round = new Round(12345, pads.map(() => null));
    const inputs = () => pads.map((p) => ({ x: p.x, z: p.z, button: p.b }));
    for (let k = 0; k < 120; k++) press(), round.lobby(inputs());
    round.start();
    for (let k = 0; k < 60 * 90 && !round.over; k++) {
      press();
      round.step(inputs());
      for (const a of round.apples) if (a.here) mix(a.s), mix(a.x), mix(a.z), mix(a.state);
    }
    mix(round.winner);
  }

  const STATES = ["free", "dash", "hit", "miss", "down", "down"]; // what a slot's apple is doing, by index (5: sprawling)
  const ME = ["x", "z", "vx", "vz", "fx", "fz", "st", "cool", "want", "held", "downT"]; // m3: these of yours, then what it's doing

  const Rules = { Round, Watch, amble, newAmble, DT, N, CROWD, M, R, LEAD, PEN_X, PEN_Z, PEN_MIN, DASH_REACH, TOUCH, COOL_T, SHOWN_T, STUMBLE_T, WIGGLE, IDLE, MARCH, LEVELS, tell, firstAhead, mulberry32, fingerprint, STATES, ME };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else window.OneOfTheBunch = { Rules };
})();
