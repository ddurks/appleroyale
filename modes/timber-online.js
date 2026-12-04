// Timber! online, and signing it up with PARTY3D. Needs timber.js and
// timber-view.js.

(function () {
  "use strict";

  const { Rules, Mode: Timber } = window.Timber;
  const { LOG, Round, TREE_STATES, ME } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for).

  const online = {
    fall: true, // (no drop-in of its own: online3d.js draws the apples falling in)
    mine: ["jump", "land"],
    amounts: ["land"],

    begin(d, s) {
      const m = d.mode;
      m.state = "play";
      m.t = 0;
      d.scratch = new Round(s.seed, 1, Infinity); // to predict ours with (predict)
      d.trees = m.round.trees.map((t) => t.state);
    },

    gone: (s, S) => !s.ta[S],

    setMe: (d, st) => Online3D.fill(d.mode.round.apples[0], ME, st, ["held", "grounded"]),

    // On a round of one (the rules move every apple at once).
    predict(d, input, again) {
      const r = d.mode.round;
      const me = r.apples[0];
      const sc = d.scratch;
      const a = sc.apples[0];
      for (const k of ME) a[k] = me[k];
      a.alive = true;
      sc.phase = r.phase === "count" ? "count" : "play";
      sc.events.length = 0;
      sc._moveApples([{ x: input.x, z: input.z, jump: input.button }]);
      for (const k of ME) me[k] = a[k];
      if (!again) for (const e of sc.events) d.mode._event(e); // (its jumps and landings: i is 0, ours)
    },

    event: (d, e) => d.mode._event(e),

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.phase = s1.ph === "lobby" || s1.ph === "countdown" ? "count" : s1.ph === "playing" ? "play" : "over";
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        if (L === 0 && predicting) return;
        const S = d.seat(L);
        const q = s1.ta[S];
        if (!q) {
          a.alive = false;
          return;
        }
        const p = s0.ta[S] || q;
        const g = (n) => lerp(p[n], q[n], f);
        [a.x, a.z, a.y, a.vx, a.vz, a.fx, a.fz, a.stun] = [g(0), g(1), g(2), g(3), g(4), g(5), g(6), g(7)];
        a.grounded = !!q[8];
        a.alive = true;
      });
      // The trees: each one's state and time; a crash as one comes down.
      r.trees.forEach((t, i) => {
        const p = s0.tr[i];
        const q = s1.tr[i];
        const u = f < 0.5 ? p : q;
        t.state = TREE_STATES[u[0]];
        t.t = p[0] === q[0] ? lerp(p[1], q[1], f) : u[1];
        [t.dx, t.dz, t.warn] = [q[2], q[3], q[4]];
        if (t.state === "down" && d.trees[i] !== "down") m._event({ type: "crash", tree: i });
        d.trees[i] = t.state;
      });
      // The logs rolling, by the tree each was: new ones in, gone ones out.
      const half = (LOG.s1 - LOG.s0) / 2;
      const seen = new Set();
      for (const q of s1.lg) {
        const p = s0.lg.find((l) => l[0] === q[0]) || q;
        let log = r.logs.find((l) => l.tree === q[0]);
        if (!log) {
          log = { tree: q[0], half, v: 0 };
          r.logs.push(log);
          Object.assign(log, { x: q[1], z: q[2] });
          m._event({ type: "log", log });
        }
        const g = (n) => lerp(p[n], q[n], f);
        [log.x, log.z, log.dx, log.dz, log.rx, log.rz, log.t, log.turned] = [g(1), g(2), q[3], q[4], q[5], q[6], g(7), g(8)];
        seen.add(log);
      }
      for (const log of r.logs.filter((l) => !seen.has(l))) {
        r.logs.splice(r.logs.indexOf(log), 1);
        m._event({ type: "logGone", log });
      }
    },
  };

  PARTY3D.add({ id: "timber", name: "Timber!", Mode: Timber, Rules, online });
})();
