// Online in the 3D party games (modes/*.js): the server plays the round with
// their own rules (drawvidverse runs the same files); a game's drawing shows
// it through one of these, as royale.js mirrors Royale's. royale.js sets it
// as the game's `online`; the game's frame then calls update(dt) in place of
// stepping its round, and status() for its status line.
//
// The game's round is a mirror of the server's, built from the same seed
// (the same stump or clearing): each frame every apple is set from the
// snapshots a little behind the newest (net.js SnapClock), blended
// between two; yours is predicted with the rules, from your stick, and
// quietly corrected when a snapshot says otherwise. Your seat is turned
// round to be the game's apple 0 (its "you": the cone, the camera
// following you), so the game's drawing needs no change: apple L here is
// the server's seat (L + you) % N.
//
// What every game does alike is here: snapshots in, the seats turned,
// when each thing is shown, inputs out, the bookkeeping of prediction,
// names and colours, the words. What's a game's own is its `online` part,
// given to PARTY3D.add with the rest of it (so in its modes/ file; a game
// with one is a game that's online: royale.js ONLINE_GAMES). `d` is this
// Online3D: d.mode the game, d.Rules its rules, d.dt the frame's seconds,
// d.seat(L), d.local(S), d.nameOf(L), d.predicting().
//
//   mirror(d, s0, s1, f)   every frame: the game's round (and whatever of
//                          the game goes with it: its state, its clocks)
//                          from the snapshots either side of now, f of the
//                          way from s0 to s1. Yours is left alone while
//                          d.predicting() (it's predicted).
//   event(d, e, row)       something the server says happened, to show:
//                          { type, i, j } (apples, as the game numbers
//                          them; -1 for none), or { type, i, v } for the
//                          types in `amounts`; { type, i, j, v } when the
//                          server sends an amount after the two apples. row: as
//                          the server sent it ([id, step, type, ...]), for
//                          a game whose events aren't of seats.
//
// and, for a game that has them:
//
//   begin(d, s)            a new match, after the game's _newRound(seed)
//   gone(s, S)             seat S's apple is out of its player's hands in
//                          snapshot s (so no longer predicted)
//   predict(d, input, again)  one step of yours as the rules would take it
//                          (others' shoves aside: the server's say comes
//                          with the next snapshot); input { x, z, button }.
//                          `again`: replaying, so nothing it does is shown
//                          twice. None: yours is mirrored as the others.
//   setMe(d, st)           yours, as the server has it (the snapshot's m3)
//   input(d)               your stick for a step, { x, y, button }, if it
//                          isn't the game's stick as read
//   mine                   the event types predicting yours shows already
//                          (the server's are then skipped for you)
//   amounts                the event types whose second value is an amount
//                          (v), not another apple (j)
//   flush(d)               each frame after mirror and the events (the
//                          game's own handling of what they queued). None,
//                          for a PartyMode (arena3d.js): its _events(), and
//                          your stick on till it's over (d._flush)
//   ready(d)               (with that) whether yours can move yet: the
//                          stick waits for it
//   words(d)               the big words in play, after "go!"
//   status(d)              the round, for the status line (in place of
//                          "N apples left")
//   paint(d)               names and colours onto the apples (in place of
//                          _paint)
//   me(d)                  your apple in the game's round, if it isn't
//                          round.apples[0]
//   place(d, a)            where the game draws each apple, a of the way
//                          into the step (in place of setting each view's
//                          px, pz, py)
//   fall                   true for a game with no drop-in of its own: each
//                          apple's py is drawn falling from the sky to its
//                          place as the match begins (its countdown)
//
// A match begins with its lobby (phase `lobby`; the game's state "lobby"
// till play): the apples fall in, and everyone tries its movement out, yours
// predicted as in play (a game's part can tell it by d.lobby). Then its
// countdown, the apples going back to their starts (Gather), then play.
// A PartyMode's mirror starts with d.mirrorRound(s0, s1, f) (the round's
// clock, over, its winner) and ends with d.mirrorState(s1) (the game's
// state, lobby → play → over, if its win event was missed).
//
// Needs common.js (STEP_DT), net.js (SnapClock), arena3d.js (showBanner,
// PARTY3D.T, PartyMode) and the server's
// snapshot fields (its games/appleroyale/protocol.ts, and sims/<game>.ts
// for each game's own).

(function () {
  "use strict";

  const CORRECTION_DECAY = 12; // 1/s (royale.js's)
  // The fall as a match begins (_fall): from FALL_FROM over its place, each
  // FALL_GAP after the one before (not round in order), out of sight
  // (FALL_WAIT up) till then.
  const FALL_FROM = 10;
  const FALL_G = 40;
  const FALL_GAP = 0.12;
  const FALL_WAIT = 30;
  const lerp = (a, b, f) => a + (b - a) * f;

  const GATHER_T = 1.2; // seconds back to their starts, as the lobby ends

  // The lobby's end, in every game: each apple back from where it was drawn
  // to its start, smoothly. hold() each frame of the lobby, after the apples
  // are set from the snapshots; back() each frame of the countdown, after
  // the same (t: seconds into it).
  const TURNS = ["a", "h"]; // fields that are angles
  const FIELDS = ["x", "y", "z", ...TURNS];
  class Gather {
    constructor() {
      // Each apple's place as the lobby ended, and as last drawn: objects
      // of their own, made once and filled each frame.
      this.held = [];
      this.drawn = [];
      this.from = null; // (held, while there's a gathering to do)
      this.last = null; // (drawn, once a frame of it's been)
    }

    // frozen: the index of one to leave where it was last (yours, its
    // prediction over before the others reach the lobby's end), or -1.
    hold(apples, frozen) {
      const kept = !!this.from;
      this.from = this.held;
      for (let i = 0; i < apples.length; i++) {
        const a = apples[i];
        const from = (this.held[i] ||= {});
        if (i === frozen && kept) {
          Object.assign(a, from);
          continue;
        }
        for (let j = 0; j < FIELDS.length; j++) {
          const k = FIELDS[j];
          if (typeof a[k] === "number") from[k] = a[k];
          else delete from[k];
        }
      }
      this.last = null;
    }

    back(apples, t, dt) {
      if (!this.from) return;
      const u = Math.min(1, t / GATHER_T);
      const e = u * u * (3 - 2 * u);
      for (let i = 0; i < apples.length; i++) {
        const a = apples[i];
        const from = this.from[i];
        if (!from) continue;
        for (let j = 0; j < FIELDS.length; j++) {
          const k = FIELDS[j];
          if (!(k in from)) continue;
          const to = a[k];
          a[k] = TURNS.includes(k) ? to + Math.atan2(Math.sin(from[k] - to), Math.cos(from[k] - to)) * (1 - e) : lerp(from[k], to, e);
        }
        // (Its speed, for how it's drawn going: walking, rolling.)
        const p = this.last ? this.last[i] : from;
        if (dt > 0 && typeof a.vx === "number" && "x" in from) a.vx = (a.x - p.x) / dt;
        if (dt > 0 && typeof a.vz === "number" && "z" in from) a.vz = (a.z - p.z) / dt;
        const now = (this.drawn[i] ||= {});
        now.x = a.x;
        now.z = a.z;
      }
      this.last = this.drawn;
      if (u === 1) this.from = null;
    }
  }

  class Online3D {
    // mode: the game (built); entry: its PARTY3D entry; game: royale.js's
    // Game (its online state: the connection, the input seq, the words).
    constructor(mode, entry, game) {
      this.mode = mode;
      this.entry = entry;
      this.part = entry.online;
      this.Rules = entry.Rules;
      this.game = game;
      this.o = game.online;
      this.N = this.Rules.N;
      this.seed = null;
      this.snaps = [];
    }

    // An apple's fields set from a list of values in the same order (as m3
    // brings yours); `flags` are the true/false ones, which come as 1/0.
    static fill(apple, fields, values, flags = []) {
      fields.forEach((k, i) => {
        apple[k] = flags.includes(k) ? !!values[i] : values[i];
      });
    }

    // ── Snapshots in ───────────────────────────────────────────────

    snapshot(s) {
      s.w ??= -1;
      if (s.seed !== this.seed) this._newMatch(s);
      SnapClock.push(this, s);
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
      if (this.part.gone && this.part.gone(s, s.you)) this.me().alive = false;
      if (s.m3 && this.predicting()) {
        const me = this.me();
        const [bx, by, bz] = [me.x, me.y, me.z];
        this.part.setMe(this, s.m3);
        for (const p of this.pending) this.part.predict(this, p.input, true);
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
      SnapClock.reset(this, s.k);
      this.events = [];
      this.lastEvent = 0; // event ids start again with each match
      this.pending = [];
      this.acc = 0;
      this.err = { x: 0, y: 0, z: 0 };
      this.prev = null;
      this.phase = null;
      this.phaseT = 0;
      this.fallT = 0; // seconds since it began (everyone falling in)
      this.gather = new Gather();
      // (Names come only when they change: royale.js keeps the last.)
      this.names = this.o.names || [];
      this.colours = this.o.colours || [];
      PARTY3D.freshHow();
      m._newRound(s.seed);
      if (this.part.begin) this.part.begin(this, s);
      this._paint();
    }

    // Each apple's name and colour, in server seat order.
    _paint() {
      const m = this.mode;
      if (this.part.paint) return this.part.paint(this);
      if (!m.apples || !this.names.length) return;
      m.apples.forEach((v, L) => {
        const S = this.seat(L);
        const human = !!this.names[S];
        v.colour = onlineAppleColour(S, this.names, this.colours);
        v.body.material = appleSkin(v.red, v.colour);
        if (L > 0) m.tags.rename(L, this.nameOf(L), human ? "" : "bot");
      });
    }

    // The server's seat of the game's apple L, and back.
    seat(L) {
      return (L + this.you) % this.N;
    }

    local(S) {
      return (S - this.you + this.N) % this.N;
    }

    // Apple L's name: yours, a player's, or the bot's in its seat.
    nameOf(L) {
      return botName(this.seat(L), this.names, this.you, this.game.playerName);
    }

    // Your apple in the game's round.
    me() {
      const r = this.mode.round;
      return this.part.me ? this.part.me(this) : r && r.apples[0];
    }

    // ── A frame ────────────────────────────────────────────────────

    update(dt) {
      const m = this.mode;
      const o = this.o;
      const part = this.part;
      if (!this.snaps.length) return;

      // Our inputs: one per step, sent and (while we can move) predicted.
      this.acc = Math.min(this.acc + this.game.frameTime, 0.25); // (the real time, not the frame's clamped dt: one input per server step)
      while (this.acc >= STEP_DT) {
        this.acc -= STEP_DT;
        let st = part.input ? part.input(this) : m.stick.read();
        if (part.fall && this._fall(0) > 0) st = { x: 0, y: 0, button: false }; // (falling in)
        const input = { x: st.x, z: st.y, button: st.button };
        o.seq++;
        const sent = o.net.input(o.seq, { move: input.x, z: input.z, button: input.button });
        if (sent && this.predicting()) {
          this.pending.push({ s: o.seq, input });
          if (this.pending.length > 120) this.pending.shift();
          const me = this.me();
          this.prev = { x: me.x, y: me.y, z: me.z };
          part.predict(this, input, false);
        }
      }

      // Everyone else: blended between the two snapshots round renderK,
      // which runs at real time a little behind the newest.
      const { s0, s1, f } = SnapClock.advance(this, this.game.frameTime);
      const ph = s1.ph;
      if (ph !== this.phase) {
        this.phase = ph;
        this.phaseT = 0;
      }
      this.phaseT += dt;
      this.fallT += dt;
      this.dt = dt;
      part.mirror(this, s0, s1, f);
      if (ph === "lobby") this.gather.hold(m.round.apples, this.lobby ? -1 : 0);
      else if (ph === "countdown") this.gather.back(m.round.apples, this.phaseT, dt);

      // What happened, as the apples drawn reach it.
      while (this.events.length && this.events[0][1] <= this.renderK) this._event(this.events.shift());
      if (part.flush) part.flush(this);
      else if (m instanceof PartyMode) this._flush();

      // Where the game draws each apple: its step's place (with nothing
      // between steps: the game's own acc stays 0), ours eased from where
      // prediction had it to where the server put it.
      const k = Math.exp(-CORRECTION_DECAY * dt);
      this.err.x *= k;
      this.err.y *= k;
      this.err.z *= k;
      const a = this.acc / STEP_DT;
      if (part.place) part.place(this, a);
      else {
        const r = m.round;
        m.apples.forEach((v, L) => {
          const ap = r.apples[L];
          const p = L === 0 && this.prev && this.predicting() ? this.prev : ap;
          v.px = lerp(p.x, ap.x, a) + (L === 0 ? this.err.x : 0);
          v.pz = lerp(p.z, ap.z, a) + (L === 0 ? this.err.z : 0);
          if ("py" in v) v.py = lerp(p.y, ap.y, a) + (L === 0 ? this.err.y : 0) + (part.fall ? this._fall(L) : 0);
        });
      }
      this._words(s1);
      this.game._onlineTick();
    }

    // A PartyMode's flush (its part having none): the events queued (the
    // server's, and those predicting yours or its mirror found) shown; your
    // stick on once yours can move (its part's ready(d)) till the round's
    // over, and off once you're out.
    _flush() {
      const m = this.mode;
      m._events();
      if (!m.stick) return;
      if (m.active && !m.stick.on && !m.youOut && this.phase !== "over" && (!this.part.ready || this.part.ready(this))) m.stick.enable(true);
      else if (m.youOut && m.stick.on) m.stick.enable(false);
    }

    // What every PartyMode's mirror does first: the round's clock, whether
    // it's over, and who won.
    mirrorRound(s0, s1, f) {
      const r = this.mode.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? this.local(s1.w) : -1;
    }

    // …and last: the game's state, lobby (the round's lobby and 3-2-1) →
    // play → over (its win event says over; this, if that was missed),
    // your stick let go then.
    mirrorState(s1) {
      const m = this.mode;
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
        m.stick?.enable(false);
      }
    }

    // Whether it's its lobby still, as the server has it.
    get lobby() {
      return this.snaps[this.snaps.length - 1]?.ph === "lobby";
    }

    // Ours can be moved (and so predicted) in its lobby and in play (not in
    // its countdown).
    predicting() {
      const s = this.snaps[this.snaps.length - 1];
      const me = this.me();
      return !!this.part.predict && !!s && !!me && me.alive && (s.ph === "playing" || s.ph === "lobby");
    }

    // How high over its place apple L is drawn as the match begins: each
    // dropping from the sky in turn (as the games' own drop-ins), for a
    // game that hasn't one of its own (its part's `fall`).
    _fall(L) {
      const t = this.fallT - FALL_GAP * ((L * 3) % this.N);
      if (t < 0) return FALL_WAIT;
      return Math.max(0, FALL_FROM - 0.5 * FALL_G * t * t);
    }

    // A server event, onto the game's: [id, step, type, apple, other].
    _event(e) {
      const part = this.part;
      const type = e[2];
      const i = e[3] >= 0 ? this.local(e[3]) : -1;
      if (i === 0 && this.predicting() && part.mine && part.mine.includes(type)) return; // ours: predicted
      const ev = { type, i };
      if (part.amounts && part.amounts.includes(type)) ev.v = e[4];
      else if (e[4] !== undefined) ev.j = this.local(e[4]);
      if (e[5] !== undefined) ev.v = e[5];
      part.event(this, ev, e);
    }

    // ── Words ──────────────────────────────────────────────────────

    // The big words: the game and what to do as the match begins (its
    // lobby), then the seconds of its lead, "go!" as
    // the round starts (then the game's own, if it has any), who won at the
    // end.
    _words(s) {
      const m = this.mode;
      if (!m.active) return;
      let text = "";
      let how = false;
      if (s.ph === "lobby") [text, how] = [m._how(), true];
      else if (s.ph === "countdown") text = String(Math.max(1, Math.ceil(s.rc < 0 ? -s.rc : this.Rules.COUNTDOWN - s.rc))); // (timber's counts up)
      else if (s.ph === "playing") text = this.phaseT < PARTY3D.T.GO_T ? "go!" : this.part.words ? this.part.words(this) : "";
      else if (s.w >= 0) {
        const w = this.local(s.w);
        text = w === 0 ? "you win" : `${this.nameOf(w)} wins  —  next round soon`;
      }
      showBanner(text, how);
    }

    // The status line below the connection pill: royale.js's online one.
    status() {
      const r = this.mode.round;
      if (!this.snaps.length || !r) return this.game._onlineStatus("");
      if (this.part.status) return this.game._onlineStatus(this.part.status(this));
      const left = r.apples.filter((a) => a.alive).length;
      return this.game._onlineStatus(`${left} apples left`);
    }
  }

  window.Gather = Gather;
  window.Online3D = Online3D;
})();
