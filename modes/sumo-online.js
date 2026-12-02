// Stump Sumo online, and signing it up with PARTY3D. Needs sumo.js and
// sumo-view.js.

(function () {
  "use strict";

  const { Rules, Mode: Sumo, NAME, HOW_TO } = StumpSumo;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). The
  // lists are the server's (drawvidverse's games/appleroyale/sims/sumo.ts),
  // by index: an apple's states, and what m3 brings of yours.

  const STATES = ["free", "wind", "lunge", "recover", "stun", "fall", "out", "swipe"];
  const ME = ["x", "z", "vx", "vz", "fx", "fz", "st", "charge", "cool", "lv", "stunT", "landed", "held"];

  const online = {
    mine: ["lunge"],

    gone: (s, S) => !s.sa[S] || STATES[s.sa[S][7]] === "fall",

    setMe(d, st) {
      const me = d.mode.round.apples[0];
      Online3D.fill(me, ME, st, ["landed", "held"]);
      me.state = STATES[st[ME.length]];
    },

    predict(d, input, again) {
      const r = d.mode.round;
      const me = r.apples[0];
      const from = r.events.length;
      r._move(me, input);
      if (again) r.events.length = from;
    },

    event: (d, e) => d.mode.round.events.push(e),

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r._stump(); // its cracks: the server's, by the clock
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        if (L === 0 && predicting) return;
        const S = d.seat(L);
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
        a.state = STATES[(f < 0.5 ? p : q)[7]];
        a.st = q[8];
        a.charge = q[9];
        a.alive = a.state !== "fall" && a.state !== "out";
      });
      r.left = r.apples.filter((a) => a.alive).length;
      // The game's state: lobby (online, the round's 3-2-1, everyone
      // dropping in) → play → over (its win event says over; this, if that
      // was missed). Its lobby clock only times the drop-in.
      m.lobbyT -= d.dt;
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
      }
    },

    // The events queued (the server's, and those of predicting yours), shown;
    // and yours moves once it's dropped in.
    flush(d) {
      const m = d.mode;
      m._events();
      if (m.active && !m.stick.on && !m.youOut && m.apples[0].drop.landed && d.phase !== "over") m.stick.enable(true);
    },
  };

  PARTY3D.add({ id: "stump", name: NAME, how: HOW_TO, Mode: Sumo, Rules, online });
})();
