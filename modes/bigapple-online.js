// Big Apple online, and signing it up with PARTY3D. Needs bigapple.js and
// bigapple-view.js.

(function () {
  "use strict";

  const { Rules, Mode, NAME } = BigApple;
  const { ME, KINDS, ATTACK, DT, cap, CORE } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for).
  // The server's snapshot (sims/bigapple.ts): `a`, every apple as Branch
  // Climber's ([x, y, vx, vy, squish, flags, facing], or 0 once it's
  // crushed); `jb`, the Big Apple's attack (ATTACK's fields, its kind by
  // KINDS' index); `jw`, the waves ([x0, dir, t0, v, lv] each); `m3`, yours
  // in full (ME, then its platforms' ids, 0 for none).
  //
  // The Big Apple is worked out from its attack alone, so it's drawn at
  // your own apple's time (the newest snapshot's, and the inputs since),
  // not the others' (behind): what you see coming at you is where it is
  // when it gets you, and its telegraph is cut short by your lag only.
  // Everyone's screen shakes as it lands, from that (the drawing's).

  const attackOf = (row) => Object.fromEntries(ATTACK.map((k, i) => [k, k === "kind" ? KINDS[row[i]] : row[i]]));
  const wavesOf = (rows) => (rows || []).map(([x0, dir, t0, v, lv]) => ({ x0, dir, t0, v, lv }));
  const FLAGS = ["grounded", "pounding", "charging", "dropThrough", "button"];

  const online = {
    fall: true,

    begin(d) {
      d.out = []; // the apples shown crushed
    },

    gone: (s, S) => !s.a[S],

    setMe(d, st) {
      const r = d.mode.round;
      const me = r.apples[0];
      Online3D.fill(me, ME, st, FLAGS);
      const byId = (id) => (id ? r.core.branches.find((b) => b.id === id) || null : null);
      me.standingBranch = byId(st[ME.length]);
      me.passBranch = byId(st[ME.length + 1]);
    },

    predict(d, input) {
      const r = d.mode.round;
      r.apples[0].step(DT, { move: input.x, button: input.button }, r.core);
      cap(r.apples[0]);
    },

    input: (d) => d.mode.read(),

    event: (d, e) => d.mode.round.events.push(e),

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.over = s1.ph === "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        const S = d.seat(L);
        const p = s0.a[S];
        const q = s1.a[S] || p;
        if (!p) {
          // Crushed, as the apples drawn reach it (not from an event: one
          // back from a lost connection gets none).
          if (!d.out[L] && a.alive !== false) r.events.push({ type: "crush", i: L });
          d.out[L] = true;
          a.alive = false;
          return;
        }
        if (L === 0 && predicting) return;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.y, a.vx, a.vy, a.squish] = [g(0), g(1), g(2), g(3), g(4)];
        const flags = (f < 0.5 ? p : q)[5];
        a.alive = true;
        a.grounded = !!(flags & 2);
        a.charging = !!(flags & 4);
        a.pounding = !!(flags & 8);
        a.charge = flags & SNAP_FULL_CHARGE ? CORE.C.CHARGE_TIME : 0;
        a.facing = q[6];
      });
      r.left = r.apples.filter((a) => a.alive).length;
      // The Big Apple at your time: the newest attack begun by then, and the
      // waves out then.
      const last = d.snaps[d.snaps.length - 1];
      const tb = predicting && !d.lobby ? last.rc + d.pending.length * DT : r.t;
      const from = tb >= last.rc ? last : s1;
      const rows = [from.jb, s1.jb, s0.jb].filter(Boolean).map(attackOf).filter((at) => at.t0 <= tb + 1e-6);
      if (rows.length) r.attack = rows.reduce((x, y) => (y.t0 > x.t0 ? y : x));
      r.waves = wavesOf(from.jw);
      m.bossT = tb;
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
        m.stick.enable(false);
      }
    },

    // The events queued (stomps; the crushes mirror found), shown; and yours
    // moves once the round's on.
    flush(d) {
      const m = d.mode;
      m._events();
      if (m.active && !m.stick.on && !m.youOut && (d.phase === "lobby" || d.phase === "playing")) m.stick.enable(true);
    },
  };

  PARTY3D.add({ id: "bigapple", name: NAME, Mode, Rules, online });
})();
