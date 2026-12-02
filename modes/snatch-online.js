// Leaf Snatch online, and signing it up with PARTY3D. Needs snatch.js and
// snatch-view.js.

(function () {
  "use strict";

  const { Rules, Mode: Snatch, NAME, HOW_TO } = LeafSnatch;
  const { STATES, ME } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). Its
  // lists, STATES and ME, are snatch.js's.

  const online = {
    mine: ["dash"],

    begin(d) {
      d.out = []; // the apples shown going out
      d.wears = d.wore = false; // yours has a leaf, as the apples drawn have it: this frame, and the last
    },

    // (No `gone`: yours goes out with the others, as the wind's shown.)

    setMe(d, st) {
      const me = d.mode.round.apples[0];
      Online3D.fill(me, ME, st, ["held", "leaf"]);
      me.state = STATES[st[ME.length]];
    },

    // (The clearing's edge is in the move; whether a dash lands is the
    // server's to say.)
    predict(d, input, again) {
      const r = d.mode.round;
      const from = r.events.length;
      r._move(r.apples[0], input);
      if (again) r.events.length = from;
    },

    event(d, e) {
      // Yours is ahead of the apples drawn (it's predicted), its leaf gone
      // already as the wind's shown: blown off it as off the others.
      if (e.type === "cut" && d.wore) d.mode.apples[0].had = true;
      d.mode.round.events.push(e);
    },

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      // The wind's on its way while the server says when (lc).
      r.phase = r.over ? "over" : s0.lc !== undefined ? "chase" : "break";
      r.cutAt = s0.lc ?? Infinity;
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        const S = d.seat(L);
        const p = s0.la[S];
        const q = s1.la[S] || p;
        if (L === 0) d.wears = !!p && !!p[8];
        if (!p) {
          // Out, as the apples drawn reach the wind: the game's own "out"
          // (blown up and away from where it was).
          if (!d.out[L]) r.events.push({ type: "out", i: L });
          d.out[L] = true;
          Object.assign(a, { alive: false, state: "out", leaf: false });
          return;
        }
        if (L === 0 && predicting) return;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.z, a.vx, a.vz, a.fx, a.fz] = [g(0), g(1), g(2), g(3), g(4), g(5)];
        // What it's doing and whether it has a leaf: as of s0, so a leaf is
        // never gone before the wind that took it is shown.
        a.state = STATES[p[6]];
        a.st = p[6] === q[6] ? g(7) : p[7];
        a.leaf = !!p[8];
        a.safe = p[9];
      });
      r.left = r.apples.filter((a) => a.alive).length;
      // The game's state: lobby → play → over. Its lobby clock only times
      // the drop-in (so it runs on, should the round start before all are
      // down).
      m.lobbyT -= d.dt;
      m.windT -= d.dt;
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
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
      d.wore = d.wears;
      if (m.active && !m.stick.on && !m.youOut && m.apples[0].drop.landed && d.phase !== "over") m.stick.enable(true);
    },

    // "wind!", and the last three seconds before it (the game's _words).
    words(d) {
      const m = d.mode;
      const r = m.round;
      if (m.windT > 0) return "wind!";
      return r.phase === "chase" && r.cutAt - r.t < 3 ? String(Math.ceil(r.cutAt - r.t)) : "";
    },
  };

  PARTY3D.add({ id: "snatch", name: NAME, how: HOW_TO, Mode: Snatch, Rules, online });
})();
