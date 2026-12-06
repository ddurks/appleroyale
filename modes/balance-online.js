// Balance online, and signing it up with PARTY3D. Needs balance.js and
// balance-view.js.

(function () {
  "use strict";

  const { Rules, Mode, NAME } = Balance;
  const { STATES, ME, R, BUMP_E } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). Its
  // lists, STATES and ME, are balance.js's. Snapshot: `pa` each apple, [x,
  // z, vx, vz, y, state, stun] or 0 once it's out; `pt` the slice's tilt,
  // [x, z, vx, vz]. The platform stays full-size.

  // Yours against the others as drawn: kept out of them, and bounced off
  // them as the rules would (they don't move for it: the server's say
  // about them, and the bump, comes with a snapshot). So yours doesn't roll
  // through an apple before it's put back.
  function touch(r, me) {
    for (const o of r.apples) if (o !== me && o.state === "roll") RULES_UTIL.collideOne(me, o, 2 * R, BUMP_E);
  }

  const online = {
    gone: (s, S) => !s.pa[S] || STATES[s.pa[S][5]] !== "roll",

    setMe(d, st) {
      const me = d.mode.round.apples[0];
      Online3D.fill(me, ME, st);
      me.state = STATES[st[ME.length]];
    },

    predict(d, input) {
      const r = d.mode.round;
      const me = r.apples[0];
      r._move(me, input);
      touch(r, me);
      if (d.lobby) r._hold(me);
    },

    event: (d, e) => d.mode.round.events.push(e),

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      d.mirrorRound(s0, s1, f);
      const t0 = s0.pt || s1.pt, t1 = s1.pt;
      if (t1) [r.tilt.x, r.tilt.z, r.tilt.vx, r.tilt.vz] = [0, 1, 2, 3].map((n) => lerp(t0[n], t1[n], f));
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        const S = d.seat(L);
        const q = s1.pa[S];
        if (!q) {
          // Out: kept where it was (the game's burst).
          a.state = "out";
          a.alive = false;
          return;
        }
        if (L === 0 && predicting) return;
        const p = s0.pa[S] || q;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.z, a.vx, a.vz, a.y] = [g(0), g(1), g(2), g(3), g(4)];
        a.state = STATES[p[5]]; // (as of s0: never over the rim before its fall's shown)
        a.stun = q[6];
        a.alive = a.state === "roll";
      });
      r.left = r.apples.filter((a) => a.alive).length;
      m.lobbyT -= d.dt; // (online, it only times the drop-in)
      d.mirrorState(s1);
    },

    // Yours rolls once it's dropped in.
    ready: (d) => d.mode.apples[0].drop.landed,
  };

  PARTY3D.add({ id: "balance", name: NAME, Mode, Rules, online });
})();
