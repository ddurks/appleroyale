// Copter Clash online, and signing it up with PARTY3D. Needs copterclash.js
// and copterclash-view.js.

(function () {
  "use strict";

  const { Rules, Mode, NAME } = CopterClash;
  const { STATES, ME, DT, HARD_T, BUMP_R, BUMP_E, speedAt, clearance } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ─── Online ──────────────────────────────────────────────────────────
  // This game's part of online3d.js (its header says what each is for). Its
  // lists, STATES and ME, are copterclash.js's. The server's snapshot
  // (sims/copterclash.ts): `ca` each apple, [x, y, vx, vy, state] or 0 once
  // it's burst; `cp` the posts as laid, [id, x, gapY, gapH, the tree's size,
  // the bough's]; `cx` how far the screen has come; `m3` yours (ME, then its
  // button held).
  //
  // Yours is played ahead (the newest snapshot's step, and the inputs
  // since), so it's flown against the screen as it is then: the round's x
  // and pace at that step (d.meX, d.meT), not as drawn (behind).

  const speedOf = (t, over) => speedAt(over ? HARD_T * 0.5 : t);

  // Yours against the others as drawn: kept out of them, and bounced off
  // them as the rules would (they don't move for it, and the shove down is
  // the server's, with a snapshot). So yours doesn't fly through an apple
  // before it's put back.
  function touch(r, me) {
    for (const o of r.apples) {
      if (o === me || o.state !== "fly") continue;
      let nx = me.x - o.x, ny = me.y - o.y;
      const d = Math.hypot(nx, ny);
      if (d >= 2 * BUMP_R || d === 0) continue;
      nx /= d;
      ny /= d;
      me.x = o.x + nx * 2 * BUMP_R;
      me.y = o.y + ny * 2 * BUMP_R;
      const closing = (o.vx - me.vx) * nx + (o.vy - me.vy) * ny;
      if (closing <= 0) continue;
      const j = ((1 + BUMP_E) * closing) / 2;
      me.vx += j * nx;
      me.vy += j * ny;
    }
  }
  const postOf = ([id, x, gapY, gapH, s0, s1]) => ({ id, x, gapY, gapH, sizes: [s0, s1] });

  const online = {
    mine: ["flap"],

    begin(d) {
      d.burst = []; // the apples shown bursting
      d.meX = 0;
      d.meT = d.mode.round.t;
    },

    gone: (s, S) => !s.ca[S] || STATES[s.ca[S][4]] !== "fly",

    setMe(d, st) {
      const me = d.mode.round.apples[0];
      Online3D.fill(me, ME, st);
      me.held = !!st[ME.length];
      const s = d.snaps[d.snaps.length - 1];
      d.meX = s.cx;
      d.meT = s.rc;
    },

    // One step of yours, as the round's step flies it: the screen on, then
    // the rotor and the stick, then the others (as drawn) in the way.
    predict(d, input, again) {
      const r = d.mode.round;
      const [x, speed, n] = [r.x, r.speed, r.events.length];
      d.meT += DT;
      r.speed = d.lobby ? 0 : speedOf(d.meT, r.over); // (its lobby's screen still)
      d.meX += r.speed * DT;
      r.x = d.meX;
      r._fly(r.apples[0], { x: input.x, b: input.button });
      touch(r, r.apples[0]);
      if (d.lobby) r._keep(r.apples[0]);
      [r.x, r.speed] = [x, speed];
      if (again) r.events.length = n; // (its beat shown already)
    },

    // The stick across alone (up and down are the button's), W and ↑ a
    // beat too, as practice's.
    input(d) {
      const st = d.mode.stick.read();
      const keys = d.mode.stick.keys;
      return { x: st.x, y: 0, button: st.button || keys.has("KeyW") || keys.has("ArrowUp") };
    },

    event: (d, e) => d.mode.round.events.push(e),

    mirror(d, s0, s1, f) {
      const m = d.mode;
      const r = m.round;
      r.t = lerp(s0.rc, s1.rc, f);
      r.over = s1.ph === "over";
      r.speed = speedOf(r.t, r.over);
      r.x = lerp(s0.cx ?? s1.cx, s1.cx, f);
      m.px = r.x; // (the screen, as drawn: nothing between steps)
      const byId = new Map(r.posts.map((p) => [p.id, p]));
      r.posts = (s1.cp || []).map((row) => byId.get(row[0]) || postOf(row));
      r.winner = s1.w >= 0 ? d.local(s1.w) : -1;
      const predicting = d.predicting();
      r.apples.forEach((a, L) => {
        const S = d.seat(L);
        const p = s0.ca[S];
        const q = s1.ca[S] || p;
        if (!p) {
          // Burst on the ground, as the apples drawn reach it (not from an
          // event: one back from a lost connection gets none).
          if (!d.burst[L] && !m.apples[L].out) r.events.push({ type: "burst", i: L });
          d.burst[L] = true;
          a.state = "out";
          a.alive = false;
          return;
        }
        if (!(L === 0 && predicting)) {
          const g = (n) => lerp(p[n], q[n], f);
          [a.x, a.y, a.vx, a.vy] = [g(0), g(1), g(2), g(3)];
        }
        a.state = STATES[p[4]]; // (as of s0: never knocked before it's shown)
        a.alive = a.state === "fly";
        // How close to wood (its face).
        a.near = Infinity;
        for (const post of r.posts) if (Math.abs(post.x - a.x) < 4) a.near = Math.min(a.near, clearance(post, a.x, a.y));
      });
      r.left = r.apples.filter((a) => a.alive).length;
      if (!r.apples[0].alive && m.state !== "lobby") m.youOut = true;
      // The game's state: lobby (online, the round's 3-2-1, everyone
      // hovering) → play → over (its win event says over; this, if that
      // was missed).
      if (s1.ph === "playing" && m.state === "lobby") m.state = "play";
      else if (s1.ph === "over" && m.state !== "over") {
        m.state = "over";
        m.overT = 0;
        m.stick.enable(false);
      }
    },

    // The events queued (the server's, and the bursts mirror found), shown;
    // and yours flies once the round's on.
    flush(d) {
      const m = d.mode;
      m._events();
      if (m.active && !m.stick.on && !m.youOut && (d.phase === "playing" || d.phase === "lobby")) m.stick.enable(true);
      else if (m.youOut && m.stick.on) m.stick.enable(false);
    },
  };

  PARTY3D.add({ id: "copterclash", name: NAME, Mode, Rules, online });
})();
