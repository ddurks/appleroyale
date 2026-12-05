// VineTron online, and signing it up with PARTY3D. Needs vine.js and
// vine-view.js.

(function () {
  "use strict";

  const { Rules, Mode: Vine, NAME } = VineLine;
  const { STEP, SEG, Round, Rows, ME } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). ME
  // is the server's list (drawvidverse's games/appleroyale/sims/vine.ts):
  // what m3 brings of yours, then how many pieces of vine it's laid.
  //
  // The vines come in rows ("The vines, sent", above), a few pieces at a
  // time, and each piece is laid into the game's round when the apples
  // drawn reach it. Yours you're ahead of: the server's pieces of it at
  // once, then the ones the rules lay as yours is predicted, till the
  // server's own come.

  // A piece (as Rows.take gives them) onto the end of vine L in round r, as
  // the rules lay one: Round._lay, with the apple as it was then.
  function lay(r, L, p) {
    const a = r.apples[L];
    const was = { x: a.x, z: a.z, dist: a.dist, lx: a.lx, lz: a.lz, fresh: a.fresh };
    const t = r.t;
    Object.assign(a, { lx: p.ax, lz: p.az, x: p.bx, z: p.bz, dist: p.arc, fresh: p.first });
    r.t = p.born;
    r._lay(L);
    Object.assign(a, was);
    r.t = t;
  }

  const online = {
    fall: true, // (no drop-in of its own: online3d.js draws the apples falling in)
    mine: ["hop", "land"],

    begin(d, s) {
      const m = d.mode;
      const r = m.round;
      m.state = "play";
      m.t = 0;
      d.rows = new Rows(); // the vines, as the server's sent them
      d.wait = r.apples.map(() => []); // each one's pieces not yet shown
      d.own = 0; // how many pieces of yours the server's laid; how many are shown
      d.shown = 0;
      d.ahead = []; // yours since, as predicted
      d.spare = []; // (their places in the round's list, used over again)
      d.clock = 0; // the round's, as far as yours is predicted
      // Yours is predicted in a round of one, as the rules move any apple;
      // the vine it would lay is kept aside (ahead).
      const sc = (d.scratch = new Round(s.seed, 1, Infinity));
      const me = (sc.apples[0] = r.apples[0]);
      sc._lay = (_, born = sc.t) => {
        d.ahead.push({ ax: me.lx, az: me.lz, bx: me.x, bz: me.z, arc: me.dist, born: sc.clock + born - sc.t, first: !!me.fresh || !(d.own + d.ahead.length) });
        me.fresh = false;
        [me.lx, me.lz] = [me.x, me.z];
      };
      // (Come into a round part played: those out already are just gone.)
      r.apples.forEach((a, L) => {
        if (s.va[d.seat(L)].length > 3) return;
        a.alive = false;
        m.apples[L].gone = true;
        m.apples[L].node.setEnabled(false);
        m.apples[L].blob.setEnabled(false);
        if (L === 0) m.cone.setEnabled(false), m.hopRing.setEnabled(false);
      });
    },

    setMe(d, st) {
      // (A second of your steering unanswered: the link had stalled, and
      // net.js sent none of it. Not to be played again on top of this.)
      if (d.pending.length > 60) d.pending.length = 0;
      Online3D.fill(d.mode.round.apples[0], ME, st, ["held", "laying", "fresh"]);
      if (d.lobby) d.mode.round.apples[0].laying = false;
      d.clock = Math.max(0, d.snaps[d.snaps.length - 1].rc); // (this snapshot's: it's in already)
      d.own = st[ME.length];
      d.ahead = [];
    },

    predict(d, input, again) {
      const sc = d.scratch;
      sc.events.length = 0;
      const inp = { x: input.x, z: input.z, hop: input.button };
      if (d.lobby) sc.warmup(0, inp);
      else {
        sc.clock = d.clock += STEP;
        sc._move(0, inp);
      }
      if (!again) for (const e of sc.events) d.mode._event(e); // (its hops and landings: i is 0, yours)
    },

    event: (d, e) => d.mode._event(e),

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      const newest = d.snaps[d.snaps.length - 1];
      const rc = lerp(s0.rc, s1.rc, f);
      const bounds = s1.vb || [1, 1];
      r.arenaScale = lerp(s0.vb?.[0] ?? 1, bounds[0], f);
      r.arenaTarget = bounds[1];
      r.clock = r.t = Math.max(0, rc); // (a piece's `born` is counted from play's start here)
      r.phase = s1.ph === "over" ? "over" : s1.ph === "playing" ? "play" : "count";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      if (d.tinted !== d.names) m._tint();
      d.tinted = d.names;
      // The rows of the snapshots not yet looked at, taken in.
      for (const s of d.snaps) {
        for (const row of s.vv || []) for (const p of d.rows.take(row)) d.wait[d.local(p.i)].push(p);
        delete s.vv;
      }
      const predicting = d.predicting();
      const led = d.led; // yours was predicted, the frame before
      d.led = predicting;
      if (!predicting) d.ahead = [];
      const step = r.clock / STEP;
      const far = lerp(d.rows.gone(Math.floor(step)), d.rows.gone(Math.floor(step) + 1), step % 1); // how far those still in have gone
      r.apples.forEach((a, L) => {
        const S = d.seat(L);
        const p = s0.va[S];
        const q = s1.va[S];
        // Its vine: the pieces laid by now (of yours, all the server's sent).
        if (L === 0) a.segs.length = d.shown;
        while (d.wait[L].length && (L === 0 || d.wait[L][0].born <= r.t)) lay(r, L, d.wait[L].shift());
        if (L === 0) d.shown = a.segs.length;
        // Out (a short row): yours when the server says, the others as the
        // apples drawn reach it; where it stopped, its vine withering away.
        const now = L === 0 ? newest.va[S] : p;
        if (now.length < 5) {
          if (a.alive) m._event({ type: "out", i: L });
          // (Yours was drawn ahead of the server: back to where it stopped.)
          if (a.alive && L === 0 && now.length) {
            m.apples[0].node.position.set(now[0], 0, now[1]);
            m.apples[0].blob.position.set(now[0], 0.05, now[1]);
          }
          a.alive = a.laying = false;
          if (now.length) [a.x, a.z] = now;
          if (p.length < 5) a.dist = p.length ? lerp(p[2], q.length ? q[2] : p[2], f) : Infinity;
          return;
        }
        if (L === 0 && predicting) {
          // And what you're ahead of the server by.
          d.ahead.forEach((piece, k) => {
            if (d.spare[k] === undefined) d.spare[k] = r.segs.push({}) - 1;
            a.segs.push(d.spare[k]);
            Object.assign(r.segs[d.spare[k]], piece);
          });
          return;
        }
        const to = q.length ? q : p; // (out next: on to where it stopped)
        const up = q.length < 5 ? p : q;
        const dt = (s1.k - s0.k) * STEP;
        const [x, z] = [a.x, a.z];
        [a.vx, a.vz] = dt > 0 ? [(to[0] - p[0]) / dt, (to[1] - p[1]) / dt] : [0, 0];
        [a.x, a.z, a.y, a.h, a.dist] = [lerp(p[0], to[0], f), lerp(p[1], to[1], f), lerp(p[2], up[2], f), p[3] + wrap(up[3] - p[3]) * f, far];
        // (Yours, out of your hands as they gather: eased from where you had it.)
        if (L === 0 && led && s1.ph === "playing") [d.err.x, d.err.z] = [d.err.x + x - a.x, d.err.z + z - a.z];
        // Its vine's growing end: on from the last piece shown, to the apple.
        const last = r.segs[a.segs[a.segs.length - 1]];
        if (last) [a.lx, a.lz] = [last.bx, last.bz];
        a.fresh = false;
        a.laying = !!p[4] && !!last && Math.hypot(a.x - a.lx, a.z - a.lz) < 2 * SEG;
      });
      m.vines[0].n = Math.min(m.vines[0].n, r.apples[0].segs.length); // (yours may be shorter than it was drawn: predicted, then not)
    },
  };

  PARTY3D.add({ id: "vine", name: NAME, Mode: Vine, Rules, online });
})();
