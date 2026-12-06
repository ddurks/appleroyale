// Stump Sumo online, and signing it up with PARTY3D. Needs sumo.js and
// sumo-view.js.

(function () {
  "use strict";

  const { Rules, Mode: Sumo, NAME } = StumpSumo;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). Its
  // lists, STATES and ME, are sumo.js's.

  const { STATES, ME, R } = Rules;
  const SAME_HIT = 1.5; // seconds: the server's word of a hit already shown is that hit

  const online = {
    mine: ["lunge"],

    gone: (s, S) => !s.sa[S] || STATES[s.sa[S][7]] === "fall",

    setMe(d, st) {
      const me = d.mode.round.apples[0];
      const was = me.state;
      Online3D.fill(me, ME, st, ["landed", "held"]);
      me.state = STATES[st[ME.length]];
      // Knocked (prediction never is): shown at once, not eased in.
      if (me.state === "stun" && was !== "stun") d.mode.knocked = true;
    },

    predict(d, input, again) {
      const r = d.mode.round;
      const me = r.apples[0];
      const from = r.events.length;
      r._move(me, input);
      if (d.lobby) r._hold(me);
      if (again) r.events.length = from;
    },

    event(d, e) {
      const m = d.mode;
      const now = performance.now() / 1000;
      // Your lunge's hit, shown as it touched (place): the server's says no more.
      if (e.type === "hit" && e.i === 0 && m.touched && e.j === m.touched.j && now - m.touched.t < SAME_HIT) {
        m.touched = null;
        return;
      }
      // A knock on you, felt as it snapped in.
      if ((e.type === "hit" || e.type === "clash") && (e.j === 0 || e.i === 0) && now - (m.felt || -Infinity) < SAME_HIT) {
        e.felt = true;
        m.felt = -Infinity;
      }
      m.round.events.push(e);
    },

    // Where each apple's drawn (online3d.js's own way), and then yours kept
    // out of the others as drawn: they're a little behind and yours ahead,
    // and prediction doesn't shove, so yours would sink into them (a lunge
    // right through) till the server's say came back. A lunge of yours that
    // touches one shows its hit then (the server's only adds the flight).
    place(d, f) {
      const m = d.mode;
      const r = m.round;
      const predicting = d.predicting();
      if (m.knocked) {
        m.knocked = false;
        d.err.x = d.err.y = d.err.z = 0;
        const v = m.apples[0];
        v.tallV -= 9;
        v.hurt = 0.7;
        m.camFx.kick(0.03);
        navigator.vibrate?.(40);
        m.felt = performance.now() / 1000;
      }
      m.apples.forEach((v, L) => {
        const a = r.apples[L];
        const p = L === 0 && d.prev && predicting ? d.prev : a;
        v.px = lerp(p.x, a.x, f) + (L === 0 ? d.err.x : 0);
        v.pz = lerp(p.z, a.z, f) + (L === 0 ? d.err.z : 0);
      });
      const me = r.apples[0];
      if (me.state !== "lunge") m.lunging = false;
      else if (!m.lunging) m.lunging = { hit: false };
      if (!predicting) return;
      const you = m.apples[0];
      m.apples.forEach((v, L) => {
        if (L === 0 || !r.apples[L].alive) return;
        if (!RULES_UTIL.collideOne(you, v, 2 * R, null, "px", "pz")) return;
        if (m.lunging && !m.lunging.hit) {
          m.lunging.hit = true;
          m.touched = { j: L, t: performance.now() / 1000 };
          r.events.push({ type: "hit", i: 0, j: L });
        }
      });
    },

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      d.mirrorRound(s0, s1, f);
      r._stump(); // its cracks: the server's, by the clock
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
      m.lobbyT -= d.dt; // (online, it only times the drop-in)
      d.mirrorState(s1);
    },

    // Yours moves once it's dropped in.
    ready: (d) => d.mode.apples[0].drop.landed,
  };

  PARTY3D.add({ id: "stump", name: NAME, Mode: Sumo, Rules, online });
})();
