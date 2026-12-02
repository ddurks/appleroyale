// Apple Bowls online, and signing it up with PARTY3D. Needs sling.js and
// sling-view.js.

(function () {
  "use strict";

  const { Rules, Mode: Sling, NAME, HOW_TO, YOURS_T } = AppleBowls;
  const { DT, N, R, ENDS, LAST_TIMES, SEAT_X, SEAT_Y, DECK_H, HOP_T, TURN_T, GRAVITY, MIN_PULL, throwOf, STATES, PHASES, ME } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for).
  //
  // The round is the server's: whose turn, the clock, every throw and all
  // the points. Only your pull is predicted here, while you're on the
  // sapling (d.own: the server's m3 plus your inputs since). When it lets
  // go, or time runs out, your apple's off at once along its arc
  // (d.flight), a little slow, so the server's (which leaves later) has
  // caught it up by the time it comes down. From there on it's the
  // server's, so what it hits is hit as it's seen.

  // Yours on the sapling (or hopping to it) as the newest snapshot has it,
  // played on; null while it's not yours to pull.
  const yours = (d) => (d.snaps[d.snaps.length - 1].m3 ? d.own : null);

  const online = {
    amounts: ["thud", "out", "win", "hold"],

    begin(d) {
      d.own = {};
      d.flight = null; // yours in the air ahead of the server's: { vx, vy, t: seconds of it shown, rate, land, age, ready, ph }
      d.end = null; // the round shown
      d.open = false; // "your throw" is said
      d.hopFrom = 0;
      for (const a of d.mode.round.apples) a.alive = true; // (nobody goes out: Online3D asks it of yours)
    },

    // Your pull, as the game reads it (a drag back, or the keys).
    input: (d) => d.mode._input(DT)[0],

    setMe(d, st) {
      Online3D.fill(d.own, ME, st, ["pulled", "let", "open"]);
      d.own.state = STATES[st[0]];
    },

    // A step of yours on the sapling, as the rules' step takes it: the
    // pull, the clock, and off when it's let go or out of time.
    predict(d, input) {
      const o = yours(d);
      if (!o || o.state === "fly") return;
      const s = d.snaps[d.snaps.length - 1];
      d.mode.round._seat(o, { x: input.x, y: input.z, button: input.button });
      if (o.state !== "seat" || !o.open) return;
      o.clock += DT;
      if (!o.let && o.clock < TURN_T) return;
      o.state = "fly";
      if (d.flight) return; // (shown already)
      // How far behind the server's will be shown: the steps till it hears,
      // and those the drawing runs behind. The time to the boards' height.
      const late = (s.k - d.renderK + d.pending.length + 1) * DT;
      const v = o.pulled ? throwOf(o.ax, o.ay) : throwOf(MIN_PULL, 0);
      const u = v.vy - 0.5 * GRAVITY * DT;
      const land = (u + Math.sqrt(u * u + 2 * GRAVITY * (SEAT_Y - DECK_H - R))) / GRAVITY;
      d.flight = { vx: v.vx, vy: v.vy, t: 0, rate: (0.8 * land) / (0.8 * land + late), land, age: 0, ready: false, ph: s.ph };
      d.mode.round.events.push({ type: "launch", i: 0, pull: o.pulled ? Math.min(1, Math.hypot(o.ax, o.ay)) : MIN_PULL });
    },

    event(d, e) {
      const how = e.type === "hold" ? "hold" : "land";
      d.mode.round.events.push(e.type === "win" || e.type === "hold" ? { type: "win", i: e.i, pts: e.v, how } : e);
    },

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      const o = yours(d);
      r.t = lerp(s0.rc, s1.rc, f);
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      // The round as of s0: the flag, the order and the points never change
      // before what's seen to change them.
      const [end, phase, turn, flag, pulled, ax, ay, ht] = s0.ws;
      const on = s1.ws[0] === end && s1.ws[2] === turn ? s1.ws : s0.ws; // (the same throw still)
      Object.assign(r, { end, phase: PHASES[phase], turn, flag, order: s0.wo.map((S) => d.local(S)) });
      const up = r.phase === "throw" && turn < N ? r.order[turn] : -1;
      r.apples.forEach((a, L) => {
        const v = m.apples[L];
        const p = s0.wa[d.seat(L)];
        const at = p[3];
        const to = s1.wa[d.seat(L)][3] || at;
        const was = a.state;
        let state = STATES[p[0]];
        a.score = p[1];
        a.won = p[2];
        v.spot = r.order.indexOf(L);
        v.named = false;
        // Where the server has it, once thrown.
        const x = at ? lerp(at[0], to[0], f) : SEAT_X;
        const y = at ? lerp(at[1], to[1], f) : SEAT_Y;
        const fl = L === 0 && d.flight;
        if (fl) {
          // Yours, ahead: till the server's is seen to have caught it up
          // (or come down on something, or never left; or the round's
          // begun, or ended, under it).
          fl.t = Math.min(fl.t + fl.rate * d.dt, fl.land);
          fl.age += d.dt;
          fl.ready ||= state === "hop" || state === "seat";
          const mine = { x: SEAT_X + fl.vx * fl.t, y: SEAT_Y + fl.vy * fl.t - 0.5 * GRAVITY * fl.t * (fl.t + DT) };
          const caught = fl.ready && at && (state !== "fly" || at[4] & 1 || x >= mine.x);
          if (!caught && fl.ph === s1.ph && fl.age < fl.land + 2) {
            Object.assign(a, mine, { state: "fly", vx: fl.vx, vy: fl.vy - GRAVITY * fl.t, touched: false, by: 0, pulled: false });
            return;
          }
          d.flight = null;
          if (caught) (v.lagX += mine.x - x), (v.lagY += mine.y - y);
        } else if (L === 0 && o && o.state !== "fly") {
          // Yours on the sapling: as played here. Its hop there, begun
          // some way in (the server's word of it is that old), is drawn
          // from its start in the time that's left.
          if (o.state === "hop" && was !== "hop") d.hopFrom = Math.min(o.ht, HOP_T - 2 * DT);
          Object.assign(a, { state: o.state, x: SEAT_X, y: SEAT_Y, vx: 0, vy: 0, ht: (HOP_T * (o.ht - d.hopFrom)) / (HOP_T - d.hopFrom), pulled: o.pulled, ax: o.ax, ay: o.ay, touched: false });
          return;
        }
        if (at) {
          const by = (at[4] >> 1) - 1;
          Object.assign(a, { x, y, vx: lerp(at[2], to[2], f), vy: lerp(at[3], to[3], f), touched: !!(at[4] & 1), by: by < 0 ? -1 : d.local(by) });
          if (state === "fly" && was !== "fly") {
            // Thrown: off the sapling (the game's own "launch"), or from
            // wherever it was drawn.
            if (was === "hop" || was === "seat") r.events.push({ type: "launch", i: L, pull: a.pulled ? Math.min(1, Math.hypot(a.ax, a.ay)) : MIN_PULL });
            else if (was === "wait") (v.lagX = v.node.position.x - x), (v.lagY = v.node.position.y - y);
          }
        } else if (L === up) Object.assign(a, { ht: lerp(ht, on[7], f), pulled: !!pulled, ax: pulled && on[4] ? lerp(ax, on[5], f) : ax, ay: pulled && on[4] ? lerp(ay, on[6], f) : ay });
        a.state = state;
      });
      // A new round's words; "your throw".
      if (end !== d.end) r.events.push({ type: "end", n: end });
      d.end = end;
      const open = !!o && o.open && o.state === "seat";
      if (open && !d.open) r.events.push({ type: "open", i: 0 });
      d.open = open;
      // The game's state: lobby (online, the round held a moment, everyone
      // dropping onto the fence) → play → over. Its own clocks run on (the
      // lobby's only times the drop-in).
      m.roundT -= d.dt;
      m.yourT += d.dt;
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
        m.stick.enable(false);
      }
    },

    // The events queued (the server's, and those worked out above), shown;
    // and yours can pull in a round come back to part way through.
    flush(d) {
      const m = d.mode;
      m._events();
      if (m.active && !m.stick.on && m.state === "play") m.stick.enable(true);
    },

    // (Nothing between steps to blend: each is where mirror put it.)
    place(d) {
      d.mode.apples.forEach((v, L) => {
        v.px = d.mode.round.apples[L].x;
        v.py = d.mode.round.apples[L].y;
      });
    },

    // Each later round's number, the last two seconds you've got, "your
    // throw" (the game's _words).
    words(d) {
      const m = d.mode;
      const r = m.round;
      const o = yours(d);
      if (m.roundT > 0) return r.end === ENDS - 1 ? `last round: points count ${LAST_TIMES === 2 ? "double" : `${LAST_TIMES} times`}` : `round ${r.end + 1}`;
      if (!d.open || !o) return "";
      if (TURN_T - o.clock < 2) return String(Math.ceil(TURN_T - o.clock));
      return !o.pulled && m.yourT < YOURS_T ? "your throw" : "";
    },

    // Which round, and where you stand (the game's _hud).
    status: (d) => d.mode.where,
  };

  PARTY3D.add({ id: "sling", name: NAME, how: HOW_TO, Mode: Sling, Rules, online });
})();
