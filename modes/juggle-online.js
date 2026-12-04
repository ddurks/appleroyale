// Keepy Uppy online, and signing it up with PARTY3D. Needs juggle.js and
// juggle-view.js.

(function () {
  "use strict";

  const { Rules, Mode, NAME } = Juggle;
  const { ME, DT, FLOOR, R, HARD_T, gravityAt, toStick, fromStick } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). Its
  // list ME is juggle.js's. The server's snapshot (sims/juggle.ts): `ka`
  // each apple, [x, y, vx, vy, a, w, bx, by, on] (its ball, then its bumper:
  // where it is while pressed, else where the finger is) or 0 once it's out;
  // `m3` yours (ME, then the bumper's on, bx, by). Events: hit [i, how hard,
  // x, y], knock [i, j, how hard, x, y], win.
  //
  // Your input is where your bumper's held, sent as the stick is (the
  // rules' toStick). Yours (ball and bumper) is played ahead with the rules'
  // own _move, alone, at your own step's gravity (d.meT): the others' balls
  // knocking it are the server's, eased in.

  const gravityOf = (t, over) => gravityAt(over ? HARD_T * 0.5 : t);

  const online = {
    mine: ["hit"],

    begin(d) {
      d.outs = []; // the balls shown out
      d.meT = d.mode.round.t;
      // (Nobody here thinks for an apple: the server's bots do.)
      for (const a of d.mode.round.apples) a.bot = null;
    },

    gone: (s, S) => !s.ka[S],

    setMe(d, st) {
      const me = d.mode.round.apples[0];
      Online3D.fill(me, ME, st);
      const n = ME.length;
      [me.on, me.bx, me.by] = [!!st[n], st[n + 1], st[n + 2]];
      d.meT = d.snaps[d.snaps.length - 1].rc;
    },

    // One step of yours, as the round's step moves it: your bumper where
    // it's held, then your ball (gravity, your bumper, the walls).
    predict(d, input, again) {
      const r = d.mode.round;
      const [apples, g, n] = [r.apples, r.g, r.events.length];
      d.meT += DT;
      r.g = gravityOf(d.meT, r.over);
      const [x, y] = fromStick(input.x, input.z);
      r.apples = [apples[0]];
      r._move([{ x, y, button: input.button }]);
      [r.apples, r.g] = [apples, g];
      if (d.lobby && r.apples[0].y < FLOOR - R) r._drop(r.apples[0]); // (fallen: again, from its spot)
      if (again) r.events.length = n; // (its hits shown already)
    },

    // Where your bumper's held (the drawing's own pointer and keys), as
    // the stick is sent.
    input(d) {
      const m = d.mode;
      const at = m.youOut || m.state === "over" ? null : m._input();
      if (!at) return { x: 0, y: 0, button: false };
      const [x, y] = toStick(at.x, at.y);
      return { x, y, button: at.button };
    },

    event(d, e, row) {
      const r = d.mode.round;
      if (e.type === "hit") Object.assign(e, { v: row[4], x: row[5], y: row[6] });
      else if (e.type === "knock") Object.assign(e, { j: d.local(row[4]), v: row[5], x: row[6], y: row[7] });
      r.events.push(e);
    },

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.over = s1.ph === "over";
      r.g = gravityOf(r.t, r.over);
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      const predicting = d.predicting();
      const span = Math.max(1, s1.k - s0.k) * DT;
      r.apples.forEach((a, L) => {
        const S = d.seat(L);
        const p = s0.ka[S];
        const q = s1.ka[S] || p;
        if (!p) {
          // Out, as the balls drawn reach it (not from an event: one back
          // from a lost connection gets none): it bursts where it fell.
          if (!d.outs[L] && !m.apples[L].out) r.events.push({ type: "out", i: L, x: a.x });
          d.outs[L] = true;
          a.state = "out";
          a.alive = a.on = false;
          return;
        }
        a.state = "play";
        a.alive = true;
        if (L === 0 && predicting) return;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.y, a.vx, a.vy, a.a, a.w, a.bx, a.by] = [0, 1, 2, 3, 4, 5, 6, 7].map(g);
        a.on = !!(f < 0.5 ? p : q)[8];
        [a.bvx, a.bvy] = [(q[6] - p[6]) / span, (q[7] - p[7]) / span];
      });
      r.left = r.apples.filter((a) => a.alive).length;
      // The game's state: lobby (online, the round's 3-2-1, the balls held
      // at their spots) → play → over (its win event says over; this, if
      // that was missed).
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
      }
    },

    // Where the drawing puts each ball and bumper (it draws from each
    // view's px, py, pa, pbx, pby: nothing between steps online): yours
    // eased from where prediction had it to where the server put it.
    place(d, f) {
      const m = d.mode;
      const r = m.round;
      const predicting = d.predicting();
      m.apples.forEach((v, L) => {
        const a = r.apples[L];
        const p = L === 0 && d.prev && predicting ? d.prev : a;
        const mine = L === 0;
        v.px = lerp(p.x, a.x, f) + (mine ? d.err.x : 0);
        v.py = lerp(p.y, a.y, f) + (mine ? d.err.y : 0);
        [v.pa, v.pbx, v.pby] = [a.a, a.bx, a.by];
      });
    },

    // The events queued (the server's hits, knocks and win; the outs
    // mirror found; your own hits), shown.
    flush(d) {
      d.mode._events();
    },
  };

  PARTY3D.add({ id: "juggle", name: NAME, Mode, Rules, online });
})();
