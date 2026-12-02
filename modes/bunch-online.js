// One of the Bunch online, and signing it up with PARTY3D. Needs bunch.js
// and bunch-view.js.

(function () {
  "use strict";

  const { Rules, Mode: Bunch, NAME, HOW_TO, FIND_T } = OneOfTheBunch;
  const { M, DT, PEN_X, PEN_Z, STUMBLE_T, STATES, ME } = Rules;
  const TAU = 2 * Math.PI;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). The
  // server (drawvidverse's games/appleroyale/sims/bunch.ts) sends what's
  // seen of the pen and no more: each slot's apple (`ba`: where it is, the
  // way it faces, what it's doing; whose, only while it's shown), the pen
  // and how many players are left (`bp`), and to you alone which slot is
  // yours and what else only you know (`bm`). The slots a round's played in
  // aren't this page's own round's (made from the seed sent, which isn't
  // the round's): every apple here is set from what's sent.

  const TURN = TAU / 120; // the way an apple faces, as sent

  const online = {
    begin(d) {
      d.tipK = 0; // the server's step the bunch was tipped in by
      d.slot = -1; // yours, as last heard
      d.ahead = 0; // steps of yours played on past the newest snapshot
      d.doing = new Int8Array(M); // what each slot's apple was doing, the frame before
    },

    // Yours: the slot the server says, while it's in your hands (`alive`:
    // Online3D's word for that). Another slot's than it was (the first
    // heard): it's where the server has it at once, with nothing to ease
    // from.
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
      if (k < d.tipK) return; // (before this match was shown)
      const me = d.me();
      if (type === "dash" && me && me.s === s) return; // yours: predicted
      if (type === "out") r.events.push({ type, s, k: d.local(j), by: me && me.s === by ? 0 : -1 });
      else r.events.push({ type, s, j });
    },

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      const newest = d.snaps[d.snaps.length - 1];
      // The match begun (online there's no lobby of the game's own): the
      // whole bunch tipped in.
      const tip = m.state === "lobby";
      if (tip) d.tipK = s0.k;
      const to = s1;
      const span = (to.k - s0.k) * DT; // seconds from the one to the other (how fast an apple's going isn't sent)
      const mine = d.me();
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
        // (while it's shown).
        const who = p ? p[3] >> 3 : 0;
        a.who = who ? d.local(who - 1) : a === mine ? 0 : -1;
        a.shown = who ? 1 : 0;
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
      if (!r.over && !s0.bm && !m.youOut) {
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
