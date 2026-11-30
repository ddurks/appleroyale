// Online in the 3D party games (modes/*.js): the server plays the round with
// their own rules (drawvidverse runs the same files); a game's drawing shows
// it through one of these, as royale.js mirrors Royale's. royale.js sets it
// as the game's `online`; the game's frame then calls update(dt) in place of
// stepping its round, and status() for its status line.
//
// The game's round is a mirror of the server's, built from the same seed
// (the same stump or clearing): each frame every apple is set from the
// snapshots INTERP steps behind the newest, blended between two; yours is
// predicted with the rules, from your stick, and quietly corrected when
// a snapshot says otherwise. Your seat is turned round to be the game's
// apple 0 (its "you": the cone, the camera following you), so the game's
// drawing needs no change: apple L here is the server's seat (L + you) % N.
//
// Needs arena3d.js (showBanner) and the server's snapshot fields (its
// games/appleroyale/protocol.ts).

(function () {
  "use strict";

  const DT = 1 / 60;
  const INTERP = 4; // steps behind the newest snapshot (royale.js INTERP_STEPS)
  const GO_T = 0.6; // "go!" up this long as a round starts
  const CORRECTION_DECAY = 12; // 1/s (royale.js's)
  // The server's lists (protocol.ts), by index.
  const SUMO_STATES = ["free", "wind", "lunge", "recover", "stun", "fall", "out"];
  const TREE_STATES = ["stand", "shake", "fall", "down", "sink", "gone", "grow"];
  const SUMO_ME = ["x", "z", "vx", "vz", "fx", "fz", "st", "charge", "cool", "lv", "stunT", "landed"];
  const TIMBER_ME = ["x", "z", "y", "vx", "vz", "vy", "kx", "kz", "fx", "fz", "stun", "want", "held", "grounded"];
  const lerp = (a, b, f) => a + (b - a) * f;

  class Online3D {
    // mode: the game (built); entry: its PARTY3D entry; game: royale.js's
    // Game (its online state: the connection, the input seq, the words).
    constructor(mode, entry, game) {
      this.mode = mode;
      this.id = entry.id;
      this.entry = entry;
      this.Rules = entry.Rules;
      this.game = game;
      this.o = game.online;
      this.N = this.Rules.N;
      this.seed = null;
      this.snaps = [];
    }

    // ── Snapshots in ───────────────────────────────────────────────

    snapshot(s) {
      s.w ??= -1;
      if (s.seed !== this.seed) this._newMatch(s);
      this.snaps.push(s);
      if (this.snaps.length > 40) this.snaps.shift();
      if (s.n) {
        this.names = s.n;
        this.colours = s.c;
        this._paint();
      }
      for (const e of s.ev || []) {
        if (e[0] > this.lastEvent) this.events.push(e);
        this.lastEvent = Math.max(this.lastEvent, e[0]);
      }
      // Reconcile: the server's state of ours at the last input it applied,
      // then the inputs it hasn't seen yet again.
      this.pending = this.pending.filter((p) => p.s > s.ack);
      // Ours out (falling, flattened): no more predicting it.
      const mine = this.id === "stump" ? s.sa[s.you] : s.ta[s.you];
      if (!mine || (this.id === "stump" && SUMO_STATES[mine[7]] === "fall")) this.mode.round.apples[0].alive = false;
      if (s.m3 && this._predicting()) {
        const me = this.mode.round.apples[0];
        const [bx, by, bz] = [me.x, me.y, me.z];
        this._setMe(s.m3);
        for (const p of this.pending) this._predict(p.input, true);
        this.err.x += bx - me.x;
        this.err.y += by - me.y;
        this.err.z += bz - me.z;
        this.prev = { x: me.x, y: me.y, z: me.z };
      }
    }

    // A new match (or our first): the game's round from its seed, its
    // apples in their players' colours.
    _newMatch(s) {
      const m = this.mode;
      this.seed = s.seed;
      this.you = s.you;
      this.snaps = [];
      this.events = [];
      this.lastEvent = 0; // event ids start again with each match
      this.pending = [];
      this.renderK = s.k - INTERP;
      this.acc = 0;
      this.err = { x: 0, y: 0, z: 0 };
      this.prev = null;
      this.phase = null;
      this.phaseT = 0;
      // (Names come only when they change: royale.js keeps the last.)
      this.names = this.o.names || [];
      this.colours = this.o.colours || [];
      m._newRound(s.seed);
      if (this.id === "timber") {
        m.state = "play";
        m.t = 0;
        this.scratch = new this.Rules.Round(s.seed, 1, Infinity); // to predict ours with (_predict)
        this.trees = m.round.trees.map((t) => t.state);
      }
      this._paint();
    }

    // Each apple's name and colour: a player's own; a bot's as Royale's
    // (royale.js _nameOf, otherColour).
    _paint() {
      const m = this.mode;
      if (!m.apples || !this.names.length) return;
      const mine = this.colours[this.you] || 0;
      let bots = 0;
      m.apples.forEach((v, L) => {
        const S = this._seat(L);
        const human = !!this.names[S];
        v.colour = human ? this.colours[S] || 0 : otherColour(bots++, mine);
        v.body.material = appleSkin(v.red, v.colour);
        const el = m.tags.els[L];
        if (L > 0 && el) {
          el.textContent = this.nameOf(L);
          el.classList.toggle("bot", !human);
        }
      });
    }

    _seat(L) {
      return (L + this.you) % this.N;
    }

    _local(S) {
      return (S - this.you + this.N) % this.N;
    }

    // Apple L's name: yours, a player's, or the bot's in its seat.
    nameOf(L) {
      if (L === 0) return this.game.playerName || "You";
      const S = this._seat(L);
      if (this.names[S]) return this.names[S];
      if (S < BOT_NAMES.length) return BOT_NAMES[S];
      for (let k = 0; k < BOT_NAMES.length; k++) if (this.names[k]) return BOT_NAMES[k];
      return BOT_NAMES[0];
    }

    // ── A frame ────────────────────────────────────────────────────

    update(dt) {
      const m = this.mode;
      const r = m.round;
      const o = this.o;
      if (!this.snaps.length) return;
      const newest = this.snaps[this.snaps.length - 1];

      // Our inputs: one per step, sent and (while we can move) predicted.
      this.acc = Math.min(this.acc + dt, 0.25);
      while (this.acc >= DT) {
        this.acc -= DT;
        const st = m.stick.read();
        const input = { x: st.x, z: st.y, button: st.button };
        o.seq++;
        o.net.input(o.seq, { move: input.x, z: input.z, button: input.button });
        if (this._predicting()) {
          this.pending.push({ s: o.seq, input });
          if (this.pending.length > 120) this.pending.shift();
          const me = r.apples[0];
          this.prev = { x: me.x, y: me.y, z: me.z };
          this._predict(input, false);
        }
      }

      // Everyone else: blended between the two snapshots round renderK,
      // which runs at real time a little behind the newest.
      const target = newest.k - INTERP;
      this.renderK += dt / DT;
      if (Math.abs(target - this.renderK) > 30) this.renderK = target;
      else this.renderK += (target - this.renderK) * 0.05;
      let s0 = this.snaps[0];
      let s1 = newest;
      for (let i = this.snaps.length - 1; i > 0; i--) {
        if (this.snaps[i - 1].k <= this.renderK) {
          s0 = this.snaps[i - 1];
          s1 = this.snaps[i];
          break;
        }
      }
      const f = s1.k > s0.k ? Math.max(0, Math.min(1, (this.renderK - s0.k) / (s1.k - s0.k))) : 1;
      const ph = s1.ph;
      if (ph !== this.phase) {
        this.phase = ph;
        this.phaseT = 0;
      }
      this.phaseT += dt;
      this.dt = dt;
      if (this.id === "stump") this._mirrorSumo(s0, s1, f);
      else this._mirrorTimber(s0, s1, f);

      // What happened, as the apples drawn reach it.
      while (this.events.length && this.events[0][1] <= this.renderK) this._event(this.events.shift());
      if (this.id === "stump") m._events();

      // Where the game draws each apple: its step's place (with nothing
      // between steps: the game's own acc stays 0), ours eased from where
      // prediction had it to where the server put it.
      const k = Math.exp(-CORRECTION_DECAY * dt);
      this.err.x *= k;
      this.err.y *= k;
      this.err.z *= k;
      const a = this.acc / DT;
      m.apples.forEach((v, L) => {
        const ap = r.apples[L];
        const p = L === 0 && this.prev && this._predicting() ? this.prev : ap;
        v.px = lerp(p.x, ap.x, a) + (L === 0 ? this.err.x : 0);
        v.pz = lerp(p.z, ap.z, a) + (L === 0 ? this.err.z : 0);
        if ("py" in v) v.py = lerp(p.y, ap.y, a) + (L === 0 ? this.err.y : 0);
      });
      this._words(s1);
      this.game._onlineTick();
    }

    // Ours can be moved (and so predicted) in the lobby and in play.
    _predicting() {
      const s = this.snaps[this.snaps.length - 1];
      const me = this.mode.round && this.mode.round.apples[0];
      return !!s && !!me && me.alive && (s.ph === "lobby" || s.ph === "playing");
    }

    // One step of ours, as the rules would take it (others' shoves aside:
    // the server's say comes with the next snapshot). `again`: replaying,
    // so nothing it does is shown twice.
    _predict(input, again) {
      const r = this.mode.round;
      const me = r.apples[0];
      if (this.id === "stump") {
        const from = r.events.length;
        r._move(me, input);
        if (this.phase === "lobby" || !this.phase) {
          // The lobby's stump holds whoever's on it (Round.lobby).
          const edge = this.Rules.RINGS[0].r - this.Rules.R;
          const d = Math.hypot(me.x, me.z);
          if (d > edge) {
            const ux = me.x / d, uz = me.z / d;
            const out = me.vx * ux + me.vz * uz;
            me.x = ux * edge;
            me.z = uz * edge;
            if (out > 0) (me.vx -= out * ux), (me.vz -= out * uz);
          }
        }
        if (again) r.events.length = from;
      } else {
        // On a round of one (the rules move every apple at once).
        const sc = this.scratch;
        const a = sc.apples[0];
        for (const k of TIMBER_ME) a[k] = me[k];
        a.alive = true;
        sc.phase = r.phase === "count" ? "count" : "play";
        sc.events.length = 0;
        sc._moveApples([{ x: input.x, z: input.z, jump: input.button }]);
        for (const k of TIMBER_ME) me[k] = a[k];
        if (!again) for (const e of sc.events) this.mode._event(e); // (its jumps and landings: i is 0, ours)
      }
    }

    // Ours, as the server has it (m3).
    _setMe(st) {
      const me = this.mode.round.apples[0];
      const fields = this.id === "stump" ? SUMO_ME : TIMBER_ME;
      fields.forEach((k, i) => {
        me[k] = typeof me[k] === "boolean" || k === "landed" || k === "held" || k === "grounded" ? !!st[i] : st[i];
      });
      if (this.id === "stump") me.state = SUMO_STATES[st[fields.length]];
    }

    // A server event, onto the game's: [id, step, type, apple, other].
    _event(e) {
      const type = e[2];
      const i = e[3] >= 0 ? this._local(e[3]) : -1;
      if (i === 0 && this._predicting() && (type === "lunge" || type === "jump" || type === "land")) return; // ours: predicted
      const ev = { type, i };
      if (type === "land") ev.v = e[4];
      else if (e[4] !== undefined) ev.j = this._local(e[4]);
      if (this.id === "stump") this.mode.round.events.push(ev);
      else this.mode._event(ev);
    }

    // ── Stump sumo ─────────────────────────────────────────────────

    _mirrorSumo(s0, s1, f) {
      const m = this.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r._stump(); // its cracks: the server's, by the clock
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? this._local(s1.w) : -1;
      const predicting = this._predicting();
      r.apples.forEach((a, L) => {
        if (L === 0 && predicting) return;
        const S = this._seat(L);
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
        a.state = SUMO_STATES[(f < 0.5 ? p : q)[7]];
        a.st = q[8];
        a.charge = q[9];
        a.alive = a.state !== "fall" && a.state !== "out";
      });
      r.left = r.apples.filter((a) => a.alive).length;
      // The game's state: lobby → play → over (its win event says over;
      // this, if that was missed). Its lobby clock only times the drop-in.
      if (s1.ph === "lobby") m.lobbyT -= this.dt;
      else if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
      }
    }

    // ── Timber! ────────────────────────────────────────────────────

    _mirrorTimber(s0, s1, f) {
      const m = this.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.phase = s1.ph === "lobby" ? "count" : s1.ph === "playing" ? "play" : "over";
      r.winner = s1.w >= 0 ? this._local(s1.w) : -1;
      const predicting = this._predicting();
      r.apples.forEach((a, L) => {
        if (L === 0 && predicting) return;
        const S = this._seat(L);
        const q = s1.ta[S];
        if (!q) {
          a.alive = false;
          return;
        }
        const p = s0.ta[S] || q;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.z, a.y, a.vx, a.vz, a.fx, a.fz, a.stun] = [g(0), g(1), g(2), g(3), g(4), g(5), g(6), g(7)];
        a.grounded = !!q[8];
        a.alive = true;
      });
      // The trees: each one's state and time; a crash as one comes down.
      r.trees.forEach((t, i) => {
        const p = s0.tr[i];
        const q = s1.tr[i];
        const u = f < 0.5 ? p : q;
        t.state = TREE_STATES[u[0]];
        t.t = p[0] === q[0] ? lerp(p[1], q[1], f) : u[1];
        [t.dx, t.dz, t.warn] = [q[2], q[3], q[4]];
        if (t.state === "down" && this.trees[i] !== "down") m._event({ type: "crash", tree: i });
        this.trees[i] = t.state;
      });
      // The logs rolling, by the tree each was: new ones in, gone ones out.
      const half = (this.Rules.LOG.s1 - this.Rules.LOG.s0) / 2;
      const seen = new Set();
      for (const q of s1.lg) {
        const p = s0.lg.find((l) => l[0] === q[0]) || q;
        let log = r.logs.find((l) => l.tree === q[0]);
        if (!log) {
          log = { tree: q[0], half, v: 0 };
          r.logs.push(log);
          Object.assign(log, { x: q[1], z: q[2] });
          m._event({ type: "log", log });
        }
        const g = (n) => lerp(p[n], q[n], f);
        [log.x, log.z, log.dx, log.dz, log.rx, log.rz, log.t, log.turned] = [g(1), g(2), q[3], q[4], q[5], q[6], g(7), g(8)];
        seen.add(log);
      }
      for (const log of r.logs.filter((l) => !seen.has(l))) {
        r.logs.splice(r.logs.indexOf(log), 1);
        m._event({ type: "logGone", log });
      }
    }

    // ── Words ──────────────────────────────────────────────────────

    // The big words: the game and what to do in the lobby, "go!" as the
    // round starts, who won at the end.
    _words(s) {
      const m = this.mode;
      if (!m.active) return;
      if (this.id === "stump") {
        // Yours moves once it's dropped in.
        if (!m.stick.on && !m.youOut && m.apples[0].drop.landed && s.ph !== "over") m.stick.enable(true);
      }
      let text = "";
      let how = false;
      if (s.ph === "lobby") [text, how] = [`${this.entry.name}\n${this.entry.how}`, true];
      else if (s.ph === "playing") text = this.phaseT < GO_T ? "go!" : "";
      else if (s.w >= 0) {
        const w = this._local(s.w);
        text = w === 0 ? "you win" : `${this.nameOf(w)} wins  —  next round soon`;
      }
      showBanner(text, how);
    }

    // The status line (top left): royale.js's online one.
    status() {
      const r = this.mode.round;
      if (!this.snaps.length || !r) return this.game._onlineStatus("");
      const left = r.apples.filter((a) => a.alive).length;
      return this.game._onlineStatus(r.apples[0].alive ? `${left} apples left` : `You're out · ${left} left`);
    }
  }

  window.Online3D = Online3D;
})();
