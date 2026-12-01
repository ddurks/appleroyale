// One of the Bunch: ten apples hidden in a pen of windfalls that all look
// the same and shuffle about on their own. Nobody's told which one is
// theirs: move, and see which apple moves. Tap to lunge; a lunge into
// another player's apple knocks it out, but one into a windfall shows
// everyone who you are for a moment, and leaves you sprawling. The pickers
// take the windfalls away one by one and the logs of the pen roll in, so
// there's less and less of a bunch to hide in. The last player not knocked
// out wins.

// The rules (apples, the pen, bots) come first and touch neither Babylon
// nor the page, so they run headless in node (module.exports); the drawing
// after them only when there's a BABYLON. Needs common.js, grass.js,
// sliceBurst.js and arena3d.js.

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
      p.by = by;
      p.outAt = this.t;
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
  // It finds itself first (pushing its stick about, as a player must:
  // quicker and quieter the better it is), then ambles as the windfalls
  // do, now and then slipping (standing too long, walking on too long,
  // fidgeting). Each look, it may notice what the apples near it have
  // given away (Watch's tells), and remembers, for a while. How sure it is
  // an apple's a player's: what it's noticed of it, or at least how many
  // of the apples left are players'. Sure enough of one, it goes after it
  // (straight at it, or by ambling its way: a way that doesn't show), and
  // lunges once nothing else is in the way. Levels differ in how quietly
  // they find themselves and hide, how much they notice and remember, how
  // sure they need to be, how often they lunge on a hunch, and their aim.
  // Normal (the default) is about as sharp as someone playing casually on
  // a phone.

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

  // The round modes/digest.js plays for this game's rules fingerprint (the
  // page's and the server's must match to play online): the ten players'
  // apples played by its made-up pads, moved on a step by press(), each
  // step's outcome mixed in (every apple still in the pen, the windfalls
  // too), to the end (the pickers see to that).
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

  const Rules = { Round, Watch, amble, newAmble, DT, N, CROWD, M, R, LEAD, PEN_X, PEN_Z, PEN_MIN, DASH_REACH, TOUCH, COOL_T, SHOWN_T, STUMBLE_T, WIGGLE, IDLE, MARCH, LEVELS, tell, firstAhead, mulberry32, fingerprint };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  if (typeof BABYLON === "undefined") return;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "one of the bunch";
  const HOW_TO = "which one is you? move and see\nwalk as the windfalls do\ntap to lunge at a player\nhit a windfall and you're shown";
  const LOBBY_TIME = 8; // seconds in the pen as yourselves, before the bunch is tipped in (royale.js's)
  const FIND_T = 1.5; // "which one is you?" up this long into a round
  const NOTE_T = 2.5; // a word to you alone (top right) stays this long
  const WARN = 1.2; // you're warned this long before standing or walking on gives you away
  const PITCH = 1.15; // the camera, looking down this far from level (radians): steep, so no apple hides another
  const FOV = 0.7;
  const VIEW_TOP = 0.8; // the pen's kept under this (of the way from mid-screen to the top: the HUD's over the rest)…
  const VIEW_BOTTOM = -0.95; // …over this, and inside VIEW_SIDE
  const VIEW_SIDE = 0.95;
  const WIDE = 1.15; // a screen wider than this, against its height: the camera turned a quarter round, the pen lying across it
  const ZOOM = 1.5; // 1/s, the camera easing in as the pen closes, and onto the winner
  const FALL_IN = 1.1; // seconds of the camera tipping down from the sky, coming in
  const OVER_WAIT = 1; // before a tap plays again
  const DROP_GAP = 0.12; // seconds between apples dropping into the pen, in the lobby
  const TUMBLE = 0.85; // seconds over which the bunch starts to fall, as it's tipped in (all down within LEAD)
  const PICK_T = 0.5; // a windfall picked: up and away, this long
  const OUT_TAG = 1.6; // seconds a knocked-out apple's name stays where it burst
  const LOG_R = 0.45; // the pen's logs
  const lerp = (a, b, t) => a + (b - a) * t;
  const buzz = (ms) => navigator.vibrate && navigator.vibrate(ms);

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

  class Bunch {
    static async create(engine, canvas) {
      const game = new Bunch(engine, canvas);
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
      // Read the way the camera's turned (online3d.js reads it too).
      const read = this.stick.read.bind(this.stick);
      this.stick.read = () => {
        const s = read();
        const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
        return { x: s.x * c + s.y * sn, y: -s.x * sn + s.y * c, button: s.button };
      };
      this.shake = 0;
      this.clock = 0;
      this.acc = 0;
      this.yaw = 0; // the camera's turn: 0, or a quarter round on a wide screen
      this.puffs = [];
      this.view = { x: 0, z: 0, ax: PEN_X + 1.2, az: PEN_Z + 1.2 };
      this.lobbyT = LOBBY_TIME;
      this.spots = Array.from({ length: N }, () => new V3());
      this.outTags = [];
      this.note = null; // { text, t }: a word to you alone
      // Each slot's apple in the bunch, as it's drawn: one matrix each
      // (all nought: not drawn), and its shadow's.
      this.matrices = new Float32Array(16 * M);
      this.shadowM = new Float32Array(16 * M);
      this.m = new BABYLON.Matrix();
      this.q = new BABYLON.Quaternion();
      this.scale = new V3();
      this.at = new V3();
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", new V3(0, 20, -20), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.5;
      this.camera.maxZ = 500;
      this.faces = loadFaces(scene);
      this.burst = new AppleSliceBurstEffect(scene);
      this.tags = new NameTags(scene, this.camera, N);
      const [apple, tree, stump] = await Promise.all([
        ...["apple", "tosstree", "stump"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)),
        this.burst.preload(),
      ]);
      this._buildOrchard(tree, stump);
      this._buildPen();
      this._buildMarks();
      this._bunchLook(apple);
      this.stars = Array.from({ length: N }, (_, k) => this._addStar(apple, k));
      this.slots = Array.from({ length: M }, (_, s) => ({ s, px: 0, pz: 0, tall: 1, tallV: 0, tilt: 0, heading: 0, hop: 0, pick: 0, drop: new DropIn(40), dropAt: 0, dropping: false }));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, fewer pixels.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.bunch = this; // handy for debugging in the console
    }

    // The orchard round the pen: short grass in it, longer out under the
    // trees (grass.js tufts, as it says for a steep camera); Apple Toss's
    // tree, as tall as it is there against an apple, beyond the pen's far
    // end and its right side only: those are the far sides of the two
    // ways the camera looks (down the pen on a tall screen, across it on a
    // wide one), so nothing tall is ever between it and the pen. Stumps
    // on the other two sides. The trees are one tree drawn many times
    // (instances: a draw for each of its parts, not for each tree).
    _buildOrchard(tree, stump) {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateDisc("ground", { radius: 140, tessellation: 48 }, scene);
      ground.rotation.x = Math.PI / 2;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      const edge = Math.hypot(PEN_X, PEN_Z) + 1.5;
      this.grass = Grass.field(scene, { r1: edge, tall: [0.25, 0.45] });
      const ring = (r0, r1, per, tall, wide, levels) => {
        const n = Math.round(per * Math.PI * (r1 * r1 - r0 * r0));
        const m = new Float32Array(16 * n);
        for (let i = 0; i < n; i++) {
          const r = Math.sqrt(lerp(r0 * r0, r1 * r1, Math.random()));
          const a = TAU * Math.random();
          Grass.blade(m, i, r * Math.cos(a), 0, r * Math.sin(a), lerp(wide[0], wide[1], Math.random()), lerp(tall[0], tall[1], Math.random()));
        }
        this.grass.addLayer(m, levels);
      };
      ring(edge, 36, 2, [0.5, 0.9], [0.16, 0.24], 2);
      ring(36, 100, 0.25, [0.5, 0.9], [0.2, 0.3], 1);

      const places = [];
      const row = (n, from, to, spread) => {
        for (let k = 0; k < n; k++) {
          const f = (k + 0.5) / n + 0.02 * Math.sin(k * 7 + from[0]);
          const j = spread * ((k * 0.618 + from[1] * 0.1) % 1);
          places.push({ size: 0.85 + 0.3 * ((k * 0.37 + from[0] * 0.1) % 1), yaw: k * 2.4 + from[0], at: new V3(lerp(from[0], to[0], f) + j * Math.sign(from[0] + to[0]), 0, lerp(from[1], to[1], f) + j * Math.sign(from[1] + to[1])) });
        }
      };
      // Beyond the far end (z), and beyond the right side (x): three rows each.
      row(5, [-34, PEN_Z + 16], [26, PEN_Z + 16], 3);
      row(6, [-46, PEN_Z + 30], [40, PEN_Z + 30], 4);
      row(7, [-60, PEN_Z + 48], [60, PEN_Z + 48], 8);
      row(5, [PEN_X + 22, -30], [PEN_X + 22, 30], 3);
      row(6, [PEN_X + 36, -44], [PEN_X + 36, 44], 4);
      row(7, [PEN_X + 54, -60], [PEN_X + 54, 60], 8);
      const meshes = sources(tree);
      places.forEach(({ size, yaw, at }, k) => {
        const node = new BABYLON.TransformNode(`tree${k}`, scene);
        node.position.copyFrom(at);
        node.rotation.y = yaw;
        node.scaling.set(size, size, -size); // (mirrored in z, as the model's own root: glTF's handedness)
        for (const m of meshes) {
          const inst = m.createInstance(`tree${k}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
        node.getChildMeshes().forEach((m) => m.freezeWorldMatrix());
      });
      // Stumps on the near sides, where trees once stood, and a couple
      // just past the far end and the right side (all a steep camera sees
      // of the orchard beyond the logs).
      const stumps = sources(stump);
      [[-PEN_X - 9, -12], [-PEN_X - 12, 6], [-PEN_X - 8, 17], [-4, -PEN_Z - 9], [7, -PEN_Z - 12], [-13, -PEN_Z - 7], [-4, PEN_Z + 5], [5, PEN_Z + 7], [PEN_X + 5, -9], [PEN_X + 7, 8]].forEach(([x, z], k) => {
        const node = new BABYLON.TransformNode(`stump${k}`, scene);
        node.position.set(x, 0, z);
        const s = 0.3 + 0.05 * (k % 3);
        node.scaling.set(s, s * (0.8 + 0.2 * (k % 3)), -s);
        node.rotation.y = k * 2.1;
        for (const m of stumps) {
          const inst = m.createInstance(`stump${k}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
      });
    }

    // The pen: four logs (bark.png, as timber!'s), two down its sides and
    // two across its ends, their ends crossing; they roll in as the pen
    // closes (_drawPen).
    _buildPen() {
      const scene = this.scene;
      const bark = new BABYLON.StandardMaterial("penBark", scene);
      const tex = new BABYLON.Texture("./assets/bark.png", scene);
      tex.uScale = 3;
      tex.vScale = 14;
      bark.diffuseTexture = tex;
      bark.specularColor = BABYLON.Color3.Black();
      // side: which side of the pen (-1 or 1); along: "z" for a log down a side, "x" for one across an end.
      this.logs = [["z", -1], ["z", 1], ["x", -1], ["x", 1]].map(([along, side], k) => {
        const len = 2 * (along === "z" ? PEN_Z : PEN_X) + 5;
        const node = new BABYLON.TransformNode(`penLog${k}`, scene);
        node.rotation[along === "z" ? "x" : "z"] = Math.PI / 2; // lying down, its length along z or x
        const mesh = BABYLON.MeshBuilder.CreateCylinder(`penLogMesh${k}`, { diameter: 2 * LOG_R * (1 + 0.08 * Math.sin(k * 3)), height: len, tessellation: 14 }, scene);
        mesh.material = bark;
        mesh.parent = node;
        mesh.isPickable = false;
        return { node, mesh, along, side };
      });
    }

    // What's drawn on the grass: a shadow under each apple (one disc,
    // drawn once for each: thin instances), the puffs of a lunge landing.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.bakeCurrentTransformIntoVertices(); // (lying flat as made, so its instances' matrices are plain places)
      this.shadow.thinInstanceSetBuffer("matrix", this.shadowM, 16, false);
      this.shadow.alwaysSelectAsActiveMesh = true;
      // A thin ring lying flat, for puffs.
      const ring = BABYLON.MeshBuilder.CreateTorus("puff", { diameter: 2, thickness: 0.12, tessellation: 32 }, scene);
      const pm = new BABYLON.StandardMaterial("puffMat", scene);
      pm.disableLighting = true;
      pm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      ring.material = pm;
      ring.setEnabled(false);
      for (let i = 0; i < 14; i++) {
        const m = ring.clone(`puff${i}`);
        m.setEnabled(false);
        this.puffs.push({ mesh: m, t: 1, life: 1, grow: 1 });
      }
    }

    // The bunch: apple.glb as it stands (no bones, no life of its own),
    // each of its parts drawn once for every slot (thin instances, all on
    // the one list of matrices: _drawApples). Every apple in it is the
    // same apple, whoever's it is: that's the game.
    _bunchLook(container) {
      const inst = container.instantiateModelsToScene((n) => `bunch_${n}`, false);
      for (const ag of inst.animationGroups) ag.stop();
      const root = inst.rootNodes[0];
      root.computeWorldMatrix(true);
      this.parts = root.getChildMeshes(false).filter((m) => m.getTotalVertices() > 0);
      for (const m of this.parts) {
        m.makeGeometryUnique(); // (the players' own apples share the model's)
        m.skeleton = null;
        m.computeWorldMatrix(true);
        m.setParent(null);
        m.bakeCurrentTransformIntoVertices();
        m.thinInstanceSetBuffer("matrix", this.matrices, 16, false);
        m.alwaysSelectAsActiveMesh = true;
        m.isPickable = false;
      }
      root.dispose();
    }

    // A player's own apple, as Royale's: the model (squashed from its
    // feet), its own face, in its own colour, yours with the yellow cone
    // over it. Seen in the lobby, while it's shown, and when it's won; the
    // rest of the time its player's just one of the bunch.
    _addStar(container, k) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`bunchStar${k}`, scene);
      const yaw = new BABYLON.TransformNode(`bunchYaw${k}`, scene);
      const lean = new BABYLON.TransformNode(`bunchLean${k}`, scene);
      const squash = new BABYLON.TransformNode(`bunchSquash${k}`, scene);
      yaw.parent = node;
      lean.parent = yaw;
      squash.parent = lean;
      const inst = container.instantiateModelsToScene((n) => `b${k}_${n}`, false);
      const root = inst.rootNodes[0];
      root.parent = squash;
      for (const ag of inst.animationGroups) ag.stop();
      const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
      const star = { k, node, yaw, lean, squash, root, body, red: body.material, face: new Face(root, this.faces, `bunchFace${k}`), colour: 0 };
      if (k === 0) {
        const cone = BABYLON.MeshBuilder.CreateCylinder("you", { height: 0.9, diameterTop: 0, diameterBottom: 0.8, tessellation: 6 }, scene);
        const cm = new BABYLON.StandardMaterial("youMat", scene);
        cm.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
        cm.disableLighting = true;
        cone.material = cm;
        cone.rotation.x = Math.PI;
        cone.parent = node;
        cone.renderingGroupId = 1; // over everything: yours is never lost
        star.cone = cone;
      }
      return star;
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
      this.mirrored = !!this.online; // (the server's round: left as it stands, not played on here)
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

    // A new round, from its lobby: the players dropping into the pen as
    // themselves (their colours, their names), free to mill about till
    // the bunch is tipped in. (Online, the server's seed: online3d.js.)
    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      const r = (this.round = new Round(seed, Array.from({ length: N }, (_, k) => (k === 0 ? null : level))));
      r.lobby(); // (everyone to their place in it)
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.acc = 0;
      this.youOut = false;
      this.mirrored = false;
      this.note = null;
      this.outTags = [];
      this.stick.enable(false);
      // Colours: yours as picked on the title, the bots' as in Royale.
      const yours = appleColour();
      this.stars.forEach((star, k) => {
        star.colour = k === 0 ? yours : otherColour(k - 1, yours);
        star.body.material = appleSkin(star.red, star.colour);
        star.face.set(null);
      });
      for (const v of this.slots) {
        const a = r.apples[v.s];
        this._place(v, a);
        v.dropping = a.who >= 0;
        v.dropAt = DROP_GAP * ((a.who * 3) % N); // not round in order
      }
      for (const p of this.puffs) p.mesh.setEnabled(false);
      this.view = { x: 0, z: 0, ax: PEN_X + 1.2, az: PEN_Z + 1.2 };
      if (this.active) showBanner(`${NAME}\n${HOW_TO}`, true);
      this._hud();
    }

    // A slot's apple where the rules have it, standing, about to drop in.
    _place(v, a) {
      v.px = a.x;
      v.pz = a.z;
      v.heading = Math.atan2(-a.fx, -a.fz);
      v.tall = 1;
      v.tallV = v.tilt = v.hop = v.pick = 0;
      v.drop.start(DROP_FROM + 3);
    }

    // The round: the players gone from the pen (a puff where each stood),
    // and the whole bunch tipped in, the players somewhere in it.
    _begin() {
      const r = this.round;
      for (const p of r.players) this._puff(r.apples[p.slot].x, 0.5, r.apples[p.slot].z, 0.6, 1.6, 0.3);
      r.start();
      this._tip();
    }

    // The bunch, from where the rules have dealt it, about to tumble in.
    _tip() {
      this.state = "play";
      for (const v of this.slots) {
        this._place(v, this.round.apples[v.s]);
        v.dropping = true;
        v.dropAt = TUMBLE * ((v.s * 0.618) % 1);
      }
    }

    // Royale's status line, top left (royale.js _updateHUD, _aliveStatus:
    // "players" here, there being so many more apples than that); top
    // right, what only you know: whether you can lunge, what's just
    // happened to you, your thick skin, and a warning when your apple's
    // about to give itself away (Watch: what anyone could see of it).
    _hud() {
      const el = document.getElementById("hud");
      const r = this.round;
      let text = "";
      let mine = "";
      if (!this.active) text = "";
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(this.lobbyT))}`;
      else if (this.state === "play") {
        text = this._left();
        if (!this.youOut && r.t >= 0) {
          const a = r.apples[r.players[0].slot];
          mine = this.note ? this.note.text : a.cool > 0 ? `lunge in ${Math.ceil(a.cool)}` : "lunge ready";
          const w = r.watch;
          if (w.quiet[a.s] > IDLE - WARN) mine += "<br>too still: turn!";
          else if (w.run[a.s] > MARCH - WARN) mine += "<br>too far: stop!";
          else if (w.heat[a.s] > WIGGLE - 0.5) mine += "<br>too fidgety!";
          else if (a.skin) mine += "<br>thick skin";
        }
      }
      if (this.active && this.online) text = this.online.status();
      if (el.textContent !== text) el.textContent = text;
      const hud = document.getElementById("soloHud");
      if (this.mine !== mine) hud.innerHTML = this.mine = mine;
    }

    // How many players are left, as the status line says it.
    _left() {
      return this.youOut ? `you're out · ${this.round.left} left` : `${this.round.left} players left`;
    }

    // ─── A frame ─────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      const r = this.round;
      this.grass.update(dt, 0.8 + 0.4 * Math.sin(0.25 * this.clock) + 0.3 * Math.sin(0.61 * this.clock)); // a breeze, rising and falling
      if (this.state === "over") this.overT += dt;
      if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else if (!this.mirrored) {
        const s = this.state === "lobby" || this.state === "play" ? this.stick.read() : { x: 0, y: 0, button: false };
        const you = [{ x: s.x, z: s.y, button: s.button }];
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          for (const v of this.slots) {
            v.px = r.apples[v.s].x;
            v.pz = r.apples[v.s].z;
          }
          if (this.state === "lobby") r.lobby(you);
          else r.step(you); // (over: the rules run on for the winner's last slide)
          this._events();
        }
        if (this.state === "lobby") {
          // Yours moves once it's dropped in; at the end, the bunch is tipped in.
          if (!this.stick.on && this.slots[r.players[0].slot].drop.landed) this.stick.enable(this.active);
          this.lobbyT -= dt;
          if (this.lobbyT <= 0) this._begin();
        }
        if (this.active && this.state === "play") showBanner(!this.youOut && r.t < FIND_T ? "which one is you?" : "");
      }
      if (this.note && (this.note.t -= dt) <= 0) this.note = null;
      const alpha = this.acc / DT;
      this._drawApples(dt, alpha);
      this._drawPen();
      this._drawPuffs(dt);
      this._aim(dt);
      this._hud();
      // The names under the apples, as Royale's: in the lobby, and then
      // only under one that's shown, or where one's just been knocked out.
      const shown = this.stars.map((star) => (star.node.isEnabled() && star.node.position.y < 25 ? this.spots[star.k].copyFrom(star.node.position) : null));
      this.outTags.forEach((tag, k) => {
        if (tag && (tag.t -= dt) > 0) shown[k] = tag.at;
      });
      this.tags.update(this.active ? shown : []);
      // The grass giving way round their feet (not the bunch's: too many).
      this.grass.press(this.stars.map((star) => (star.node.isEnabled() && star.node.position.y < 1 ? { x: star.node.position.x, y: 0, z: star.node.position.z, r: 1.1 } : null)));
    }

    // A word to you alone, top right.
    _tell(text) {
      this.note = { text, t: NOTE_T };
    }

    _events() {
      const r = this.round;
      const mine = r.players[0].slot;
      for (const e of r.events) {
        const v = this.slots[e.s];
        const a = r.apples[e.s];
        if (e.type === "dash") {
          v.tallV += 4;
          if (e.s === mine) buzz(15);
        } else if (e.type === "bonk" || e.type === "shove" || e.type === "bounce" || e.type === "clash") {
          const b = r.apples[e.j];
          this.slots[e.j].tallV -= 8;
          v.tallV -= 3;
          this._puff((a.x + b.x) / 2, 0.5, (a.z + b.z) / 2, 0.5, 1.6, 0.3);
          if (e.type === "bounce") this._puff((a.x + b.x) / 2, 0.5, (a.z + b.z) / 2, 0.8, 3.2, 0.45); // a thick skin: a bigger ring
          if (e.s === mine || e.j === mine) {
            this.shake = Math.max(this.shake, 0.02);
            buzz(e.type === "shove" ? 20 : [40, 40, 40]);
            if (e.type === "bonk" && e.s === mine) this._tell("a windfall! you're shown");
            else if (e.type === "bounce") this._tell(e.s === mine ? "bounced off a thick skin!" : "your thick skin's spent");
          }
        } else if (e.type === "pick") {
          v.pick = 1e-4;
          this._puff(a.x, 0.1, a.z, 0.5, 1.2, 0.3);
        } else if (e.type === "out") {
          // Knocked out: in pieces, in its own colour, its name left there a moment.
          this._burst(this.stars[e.k], a.x, 0.9, a.z);
          this._puff(a.x, 0.4, a.z, 0.6, 2.4, 0.4);
          this.outTags[e.k] = { t: OUT_TAG, at: new V3(a.x, 0, a.z) };
          v.pick = 0;
          if (e.k === 0) {
            this.youOut = true;
            this.stick.enable(false);
            this.jolt.start();
            buzz([60, 40, 60]);
          } else if (e.by === 0) {
            this._tell("got one!");
            buzz(30);
          }
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active) showBanner(wonWords(e.k === 0 ? "you win" : `${NameTags.nameOf(e.k)} wins`));
        }
      }
      r.events.length = 0;
    }

    // The apple burst into slices, in its own colour.
    _burst(star, x, y, z) {
      this.burst.burst({
        center: new V3(x, y, z),
        colour: star.colour,
        lifetimeMs: 1800,
        radialMin: 0.6,
        radialMax: 1.6,
        upMin: 3.5,
        upMax: 5.5,
        gravity: -26,
      });
    }

    // Every slot's apple: where it is and how it stands, from what the
    // rules have it doing (nothing here knows a player's apple from a
    // windfall), and then drawn: as one of the bunch, or, in the lobby
    // and while it's shown, as its player's own.
    _drawApples(dt, alpha) {
      const r = this.round;
      const lobby = this.state === "lobby";
      for (const star of this.stars) star.on = false;
      for (const v of this.slots) {
        const a = r.apples[v.s];
        const at = 16 * v.s;
        let x = lerp(v.px, a.x, alpha);
        let z = lerp(v.pz, a.z, alpha);
        let y = 0;
        if (!a.here) {
          // Picked: up and away, spinning. (Knocked out: gone at once.)
          if (v.pick > 0 && (v.pick += dt) < PICK_T) {
            const f = v.pick / PICK_T;
            y = 34 * f * f;
            v.heading += 12 * dt;
            v.tall = 1 - 0.6 * f; // (smaller as it goes: off into the sky, not into the camera)
            (x = a.x), (z = a.z);
          } else {
            v.pick = 0;
            this.matrices.fill(0, at, at + 16);
            this.shadowM.fill(0, at, at + 16);
            continue;
          }
        } else if (v.dropping) {
          // Dropping in: the players into the lobby, the whole bunch as the round starts.
          if ((lobby ? LOBBY_TIME - this.lobbyT : r.t + LEAD) < v.dropAt) y = 30;
          else {
            const was = v.drop.landed;
            if (v.drop.update(dt) === "ready") v.dropping = false;
            y = v.drop.y;
            if (!was && v.drop.landed && lobby) this._puff(x, 0.03, z, 0.6, 1.5, 0.25);
          }
        }

        // Turned the way it faces (its face is its -z).
        if (a.here) {
          let d = Math.atan2(-a.fx, -a.fz) - v.heading;
          d -= TAU * Math.round(d / TAU);
          v.heading += d * (1 - Math.exp(-14 * dt));
        }
        // Squash: a spring for its height; stretched and leaning in a
        // lunge, crouched and wobbling after one that met nothing, flat
        // on its face sprawling, reeling knocked on; a hop as it walks.
        let tall = 1;
        let tilt = 0;
        const speed = Math.hypot(a.vx, a.vz);
        if (a.state === "dash") (tall = 1.12), (tilt = -0.4);
        else if (a.state === "miss") (tall = 0.85), (tilt = 0.2 * Math.sin(a.st * 18));
        else if (a.state === "down") tilt = a.downT >= STUMBLE_T ? -1.2 : 0.25 * Math.sin(a.st * 30);
        v.tallV += (90 * (tall - v.tall) - 9 * v.tallV) * dt;
        v.tall += v.tallV * dt;
        v.tilt += (tilt - v.tilt) * (1 - Math.exp(-12 * dt));
        const tl = v.tall * (v.dropping ? v.drop.tall : 1);
        const wide = a.here ? 1 / Math.sqrt(Math.max(0.4, tl)) : tl;
        const walking = a.here && (a.state === "free" || a.state === "hit") && speed > 1.2 && y === 0;
        const won = r.over && a.who === r.winner; // (jumping for joy)
        v.hop = won ? v.hop + dt * 7 : walking ? v.hop + dt * (6 + speed) : 0;
        const lift = (won ? 0.9 : walking ? 0.18 : 0) * Math.abs(Math.sin(v.hop));

        // Its shadow.
        const sh = y < 25 ? Math.max(0.3, 1 - y * 0.08) : 0;
        BABYLON.Matrix.ScalingToRef(sh, sh, sh, this.m);
        this.m.setTranslationFromFloats(x, 0.03, z);
        this.m.copyToArray(this.shadowM, at);

        const star = a.who >= 0 && (lobby || a.shown > 0) ? this.stars[a.who] : null;
        if (star) {
          this.matrices.fill(0, at, at + 16);
          star.on = true;
          star.node.position.set(x, y, z);
          star.yaw.rotation.y = v.heading;
          star.lean.rotation.x = v.tilt;
          star.squash.scaling.set(wide, tl, wide);
          star.squash.position.y = lift;
          star.face.set(won ? "elated" : a.state === "down" ? "grimace" : a.state === "dash" ? "frown" : a.state === "miss" ? "o" : null);
          if (star.cone) star.cone.position.y = 3 + 0.15 * Math.sin(this.clock * 4);
        } else {
          BABYLON.Quaternion.RotationYawPitchRollToRef(v.heading, v.tilt, 0, this.q);
          BABYLON.Matrix.ComposeToRef(this.scale.set(wide, tl, wide), this.q, this.at.set(x, y + lift, z), this.m);
          this.m.copyToArray(this.matrices, at);
        }
      }
      for (const star of this.stars) star.node.setEnabled(star.on);
      for (const m of this.parts) m.thinInstanceBufferUpdated("matrix");
      this.shadow.thinInstanceBufferUpdated("matrix");
    }

    // The logs, where the pen's edge is now: each rolled in as far as
    // it's come.
    _drawPen() {
      const r = this.round;
      for (const log of this.logs) {
        const half = log.along === "z" ? r.hx : r.hz;
        const full = log.along === "z" ? PEN_X : PEN_Z;
        const d = log.side * (half + LOG_R);
        if (log.along === "z") log.node.position.set(d, LOG_R * 0.9, 0);
        else log.node.position.set(0, LOG_R * 0.9 + 0.3, d); // (lying over the side logs' ends)
        log.mesh.rotation.y = (log.side * (full - half)) / LOG_R;
      }
    }

    // A ring spreading and fading: a lunge landing, an apple landing.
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

    // The camera: fixed (it never follows your apple: that would tell
    // you which it is), looking steeply down on the whole pen, back far
    // enough to see all of it on this screen; easing in as the pen
    // closes, and onto the winner at the end. On a wide screen it's
    // turned a quarter round, so the pen lies across it.
    _aim(dt) {
      const r = this.round;
      const aspect = this.engine.getAspectRatio(this.camera);
      this.yaw = aspect > WIDE ? Math.PI / 2 : 0;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      let want = { x: 0, z: 0, ax: r.hx + 2 * LOG_R + 0.3, az: r.hz + 2 * LOG_R + 0.3 };
      if (r.over && r.winner >= 0) {
        const w = r.apples[r.players[r.winner].slot];
        want = { x: w.x + 1.5 * fx, z: w.z + 1.5 * fz, ax: 3.5, az: 3.5 }; // it low on the screen, under the words
      }
      const k = 1 - Math.exp(-ZOOM * dt);
      const v = this.view;
      for (const key of ["x", "z", "ax", "az"]) v[key] += (want[key] - v[key]) * k;
      const { dist, shift } = this._fit(this.yaw ? v.az : v.ax, this.yaw ? v.ax : v.az, aspect);
      const sp = Math.sin(PITCH), cp = Math.cos(PITCH);
      const cam = this.camera;
      cam.position.set(v.x + fx * (shift - dist * cp), dist * sp, v.z + fz * (shift - dist * cp));
      cam.rotation.set(PITCH, this.yaw, 0);
      if (this.fallIn < FALL_IN) {
        this.fallIn += dt;
        cam.rotation.x -= INTRO_PITCH * (1 - fallEase(Math.min(1, this.fallIn / FALL_IN)));
      }
      this.shake *= Math.exp(-10 * dt);
      cam.rotation.x += this.shake * Math.cos(47 * this.clock);
      cam.rotation.y += this.shake * Math.sin(61 * this.clock);
      this.jolt.update(dt, cam);
    }

    // How far back the camera has to be, and how far on along its look
    // its middle, for a patch of ground `across` by `along` (half each
    // way, and apples standing at its edge) to fill the screen between
    // VIEW_BOTTOM and VIEW_TOP (vine.js's).
    _fit(across, along, aspect) {
      const tan = Math.tan(FOV / 2);
      const sp = Math.sin(PITCH), cp = Math.cos(PITCH);
      const project = (x, y, z, shift, dist) => {
        const ry = y - dist * sp;
        const rz = z - shift + dist * cp;
        const depth = -ry * sp + rz * cp;
        return [x / (depth * tan * aspect), (ry * cp + rz * sp) / (depth * tan)];
      };
      const fits = (shift, dist) => {
        for (const z of [-along, 0, along]) {
          for (const y of [0, 2.5]) {
            const [sx, sy] = project(across, y, z, shift, dist);
            if (sx > VIEW_SIDE || sy > VIEW_TOP || sy < VIEW_BOTTOM) return false;
          }
        }
        return true;
      };
      let shift = 0, dist = 10;
      for (let pass = 0; pass < 3; pass++) {
        let lo = 3, hi = 600;
        for (let n = 0; n < 26; n++) {
          dist = (lo + hi) / 2;
          if (fits(shift, dist)) hi = dist;
          else lo = dist;
        }
        dist = hi;
        const top = project(0, 2.5, along, shift, dist)[1];
        const bottom = project(0, 0, -along, shift, dist)[1];
        shift += ((top + bottom - (VIEW_TOP + VIEW_BOTTOM)) / 2) * dist * tan * 0.9;
      }
      return { dist, shift };
    }
  }

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). The
  // server (drawvidverse's games/appleroyale/sims/bunch.ts) sends what's
  // seen of the pen and no more: each slot's apple (`ba`: where it is, the
  // way it faces, what it's doing; whose, only in the lobby and while
  // it's shown), the pen and how many players are left (`bp`), and to
  // you alone which slot is yours and what else only you know (`bm`). The
  // slots a round's played in are neither its lobby's nor this page's own
  // round's (made from the seed sent, which is the lobby's alone): every
  // apple here is set from what's sent.

  const STATES = ["free", "dash", "hit", "miss", "down", "down"]; // what a slot's apple is doing, by index (5: sprawling)
  const ME = ["x", "z", "vx", "vz", "fx", "fz", "st", "cool", "want", "held", "downT"]; // m3: these of yours, then what it's doing
  const TURN = TAU / 120; // the way an apple faces, as sent

  const online = {
    begin(d) {
      d.lobby = false; // the lobby's been shown (so its players puff away as the round starts)
      d.tipK = 0; // the server's step the bunch was tipped in by
      d.slot = -1; // yours, as last heard
      d.ahead = 0; // steps of yours played on past the newest snapshot
      d.doing = new Int8Array(M); // what each slot's apple was doing, the frame before
    },

    // Yours: the slot the server says, while it's in your hands (`alive`:
    // Online3D's word for that). Another slot's than it was (the round's,
    // after the lobby's): it's where the server has it at once, with
    // nothing to ease from.
    me(d) {
      const s = d.snaps[d.snaps.length - 1];
      if (!s || !s.bm) return null;
      const a = d.mode.round.apples[s.bm[0]];
      a.alive = true;
      if (a.s !== d.slot) {
        d.slot = a.s;
        online.setMe(d, s.m3);
      }
      return a;
    },

    setMe(d, st) {
      const me = d.me();
      Online3D.fill(me, ME, st, ["held"]);
      me.state = STATES[st[ME.length]];
      d.ahead = 0;
    },

    // (The logs are in the move; what a lunge lands on is the server's to
    // say. Nobody moves while the bunch tumbles in: the round's clock, as
    // the server will have it when it comes to this input.)
    predict(d, input, again) {
      const r = d.mode.round;
      const s = d.snaps[d.snaps.length - 1];
      if (s.ph === "playing" && s.rc + ++d.ahead * DT < 0) return;
      const from = r.events.length;
      r._move(d.me(), input);
      if (again) r.events.length = from;
    },

    // The server's events are of slots (e: its own row, [id, step, type,
    // slot, other]); "out" has the seat whose apple it was, then the slot
    // of the apple that did it.
    event(d, ev, e) {
      const r = d.mode.round;
      const [, k, type, s, j, by] = e;
      if (k < d.tipK) return; // (the lobby's last, its slots not the round's)
      const me = d.me();
      if (type === "dash" && me && me.s === s) return; // yours: predicted
      if (type === "out") r.events.push({ type, s, k: d.local(j), by: me && me.s === by ? 0 : -1 });
      else r.events.push({ type, s, j });
    },

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      const newest = d.snaps[d.snaps.length - 1];
      const lobby = s0.ph === "lobby";
      // The lobby's over: a puff where each player stood, and (once the
      // pen below is the round's) the whole bunch tipped in.
      const tip = !lobby && m.state === "lobby";
      if (tip) {
        if (d.lobby) for (const a of r.apples) if (a.here) m._puff(a.x, 0.5, a.z, 0.6, 1.6, 0.3);
        d.tipK = s0.k;
      }
      d.lobby = lobby;
      // (Nothing's blended from the lobby's slots to the round's, nor is
      // yours in the one yours in the other.)
      const to = (s1.ph === "lobby") === lobby ? s1 : s0;
      const span = (to.k - s0.k) * DT; // seconds from the one to the other (how fast an apple's going isn't sent)
      const mine = (newest.ph === "lobby") === lobby ? d.me() : null;
      r.t = lerp(s0.rc, to.rc, f);
      r.over = s0.ph === "over";
      r.winner = r.over ? d.local(s0.w) : -1;
      r.size = lerp(s0.bp[0], to.bp[0], f);
      r.hx = PEN_X * r.size;
      r.hz = PEN_Z * r.size;
      r.left = s0.bp[1];
      r.apples.forEach((a, s) => {
        const p = s0.ba[s];
        const q = to.ba[s] || p;
        a.here = !!p;
        // Whose it is: yours you know; anyone else's only when it's said
        // (while it's shown; in the lobby, everyone's).
        const who = p ? p[3] >> 3 : 0;
        a.who = who ? d.local(who - 1) : a === mine ? 0 : -1;
        a.shown = who && !lobby ? 1 : 0;
        if (a.who >= 0) r.players[a.who].slot = s;
        if (!p || a === mine) return; // (yours is predicted)
        a.x = lerp(p[0], q[0], f);
        a.z = lerp(p[1], q[1], f);
        a.vx = span ? (q[0] - p[0]) / span : 0;
        a.vz = span ? (q[1] - p[1]) / span : 0;
        // The way it faces and what it's doing: as of s0, so nothing's
        // seen before the event that explains it. (How long it's been at
        // it is counted here.)
        a.fx = Math.cos(p[2] * TURN);
        a.fz = Math.sin(p[2] * TURN);
        const doing = p[3] & 7;
        a.st = doing === d.doing[s] ? a.st + d.dt : 0;
        d.doing[s] = doing;
        a.state = STATES[doing];
        a.downT = doing === 5 ? STUMBLE_T : 0;
      });
      // What only you know of yours, as new as there is: its thick skin,
      // and what watching it would tell (Watch).
      if (mine) {
        const [, skin, quiet, run, heat] = newest.bm;
        mine.skin = !!skin;
        r.watch.quiet[mine.s] = quiet;
        r.watch.run[mine.s] = run;
        r.watch.heat[mine.s] = heat;
      }
      // The game's state: lobby → play → over. Its lobby clock only times
      // the drop-in. (Yours gone from a round still on: you're out, though
      // the event that says so never came: back from a lost connection.)
      m.lobbyT -= d.dt;
      if (tip) m._tip();
      if (!lobby && !r.over && !s0.bm && !m.youOut) {
        m.youOut = true;
        m.stick.enable(false);
      }
      if (r.over && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
        m.stick.enable(false);
      }
    },

    // The events queued (the server's, and those of predicting yours), shown;
    // and yours moves once it's dropped in.
    flush(d) {
      const m = d.mode;
      m._events();
      const me = d.me();
      if (m.active && !m.stick.on && me && (m.state !== "lobby" || m.slots[me.s].drop.landed)) m.stick.enable(true);
    },

    words(d) {
      return !d.mode.youOut && d.mode.round.t < FIND_T ? "which one is you?" : "";
    },

    status(d) {
      return d.mode._left();
    },

    // Each player's own apple (seen in the lobby, shown, and winning) in
    // its colour, its name under it; the bunch is nobody's, and stays as
    // it is. (As Online3D's own, onto the stars.)
    paint(d) {
      const m = d.mode;
      if (!d.names.length) return;
      const mine = d.colours[d.you] || 0;
      let bots = 0;
      m.stars.forEach((star, L) => {
        const human = !!d.names[d.seat(L)];
        star.colour = human ? d.colours[d.seat(L)] || 0 : otherColour(bots++, mine);
        star.body.material = appleSkin(star.red, star.colour);
        if (L === 0) return;
        m.tags.els[L].textContent = d.nameOf(L);
        m.tags.els[L].classList.toggle("bot", !human);
      });
    },

    // Every slot's apple where the round has it; yours eased from where
    // prediction had it to where the server put it.
    place(d, a) {
      const mine = d.me();
      for (const v of d.mode.slots) {
        const ap = d.mode.round.apples[v.s];
        const p = (ap === mine && d.prev) || ap;
        v.px = lerp(p.x, ap.x, a) + (ap === mine ? d.err.x : 0);
        v.pz = lerp(p.z, ap.z, a) + (ap === mine ? d.err.z : 0);
      }
    },
  };

  PARTY3D.add({ id: "bunch", name: NAME, how: HOW_TO, Mode: Bunch, Rules, online });
})();
