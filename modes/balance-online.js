// Balance online, and signing it up with PARTY3D. Needs balance.js and
// balance-view.js.

(function () {
  "use strict";

  const { Rules, Mode, NAME } = Balance;
  const { STATES, ME, R, BUMP_E, radiusAt } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). Its
  // lists, STATES and ME, are balance.js's. Snapshot: `pa` each apple, [x,
  // z, vx, vz, y, state, stun] or 0 once it's out; `pt` the slice's tilt,
  // [x, z, vx, vz]. Its rim is the clock's (rc).

  // Yours against the others as drawn: kept out of them, and bounced off
  // them as the rules would (they don't move for it: the server's say
  // about them, and the bump, comes with a snapshot). So yours doesn't roll
  // through an apple before it's put back.
  function touch(r, me) {
    for (const o of r.apples) {
      if (o === me || o.state !== "roll") continue;
      let nx = me.x - o.x, nz = me.z - o.z;
      const d = Math.hypot(nx, nz);
      if (d >= 2 * R || d === 0) continue;
      nx /= d;
      nz /= d;
      me.x = o.x + nx * 2 * R;
      me.z = o.z + nz * 2 * R;
      const closing = (o.vx - me.vx) * nx + (o.vz - me.vz) * nz;
      if (closing <= 0) continue;
      const j = ((1 + BUMP_E) * closing) / 2;
      me.vx += j * nx;
      me.vz += j * nz;
    }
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
      r.t = lerp(s0.rc, s1.rc, f);
      if (s1.ph !== "over") r.radius = radiusAt(r.t); // (won, the rules' rim stops crumbling: its clock doesn't)
      const t0 = s0.pt || s1.pt, t1 = s1.pt;
      if (t1) [r.tilt.x, r.tilt.z, r.tilt.vx, r.tilt.vz] = [0, 1, 2, 3].map((n) => lerp(t0[n], t1[n], f));
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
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

    // The events queued (the server's), shown; and yours moves once it's
    // dropped in.
    flush(d) {
      const m = d.mode;
      m._events();
      if (m.active && !m.stick.on && !m.youOut && m.apples[0].drop.landed && d.phase !== "over") m.stick.enable(true);
    },
  };

  PARTY3D.add({ id: "balance", name: NAME, Mode, Rules, online });
})();
