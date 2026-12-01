// The clouds: where the players wait online between matches, voting on the
// next game. A row of clouds drifts across the bottom of the sky, and the
// players' apples stand and hop about on them by Branch Climber's own rules
// (core.js, the lobby phase): the clouds are the branches, one-way as
// branches are, carrying whoever stands on one along with them. Nobody's
// ever out here: an apple that falls past the clouds drops back in from
// above.
//
// The rules come first and touch neither Babylon nor the page, so the
// server runs them too (drawvidverse's games/appleroyale/sims/clouds.ts, on
// a copy of this file); the drawing after them only when there's a BABYLON.
// Browser: window.CLOUDS. Node: module.exports. Needs core.js.

(function () {
  "use strict";

  // (In node: next to it on the server, its vendor/; in this repo, a folder up.)
  const node = typeof module !== "undefined" && module.exports;
  const CORE = !node ? window.APPLE_CORE : require("fs").existsSync(`${__dirname}/core.js`) ? require("./core.js") : require("../core.js");
  const { C } = CORE;

  // ─── The rules ───────────────────────────────────────────────────────
  // Core units, the bottom of the sky seen at y = 0. Every screen sees
  // HALF_W either side of the middle (as wide as an apple can go, and as a
  // portrait phone sees Branch Climber), however much sky that is upwards.

  const DT = C.DT;
  const N = C.NUM_APPLES;
  const HALF_W = 12;
  const COUNT = 6; // clouds in the row
  const SPAN = 32; // they go round in this, a cloud gone off one side coming back on the other
  const WIDE = [3.8, 5.4]; // a cloud's width (where it can be stood on)
  const HIGH = [1.6, 2.6]; // its top, over the bottom of the sky
  const SPEED = 0.45; // units a second, to the right, as the title's clouds go
  const DROP_Y = 56; // an apple comes in from up here: over the top of a phone's sky
  const FLOOR = -6; // and once it's this far under the bottom, it comes in again

  // A cloud's middle at step k (any k, a fraction too: the drawing's).
  const wrap = (x) => ((((x + SPAN / 2) % SPAN) + SPAN) % SPAN) - SPAN / 2;
  const cloudX = (c, k) => wrap(c.x0 + SPEED * k * DT);

  class Lobby {
    // seed: the clouds (the same seed, the same clouds). Ten apples, none
    // of them in yet (join).
    constructor(seed) {
      const rng = CORE.mulberry32(seed);
      this.round = new CORE.Round({ seed }); // its lobby (its own phase from the start), with no ground
      this.k = 0; // steps so far
      this.clouds = [];
      for (let i = 0; i < COUNT; i++) {
        const w = WIDE[0] + (WIDE[1] - WIDE[0]) * rng();
        const top = HIGH[0] + (HIGH[1] - HIGH[0]) * rng();
        const x0 = wrap(-SPAN / 2 + ((i + 0.5) * SPAN) / COUNT + 1.2 * (rng() - 0.5));
        const c = this.round._branch(x0, top - C.BRANCH_HALF_THICK, w);
        Object.assign(c, { x0, cloud: true, look: rng() }); // (look: which cloud it's drawn as)
        this.clouds.push(c);
      }
      for (let i = 0; i < N; i++) this.round.addApple(0).alive = false;
    }

    get apples() {
      return this.round.apples;
    }

    // Apple i in, dropping from the sky at x; or (leave) gone.
    join(i, x) {
      Object.assign(this.apples[i], new CORE.Apple(i, Math.max(-C.APPLE_X_LIMIT, Math.min(C.APPLE_X_LIMIT, x)), DROP_Y));
    }

    leave(i) {
      this.apples[i].alive = false;
    }

    // One step. inputs: as core.js Round.step's ({ move, button } for each
    // apple). Returns its events (stomps).
    step(inputs) {
      this.k++;
      for (const a of this.apples) this.carry(a, this.k);
      this.place(this.k);
      const ev = this.round.step(inputs);
      for (const a of this.apples) this.fall(a);
      return ev;
    }

    // The clouds where they are at step k.
    place(k) {
      for (const c of this.clouds) c.x = cloudX(c, k);
    }

    // Apple a, standing on a cloud, carried on with it to step k.
    carry(a, k) {
      const c = a.alive && a.grounded && a.standingBranch;
      if (!c || !c.cloud) return;
      const dx = cloudX(c, k) - cloudX(c, k - 1);
      if (Math.abs(dx) < SPAN / 2) a.x += dx; // (not as it goes round: nobody's on it then)
    }

    // Apple a, if it's fallen past the clouds: in again from above,
    // somewhere else (worked out from where it fell, so a page predicting
    // its own apple puts it where the server will).
    fall(a) {
      if (!a.alive || a.y > FLOOR) return;
      const x = ((((a.x * 7.31 + a.index * 3.7) % 18) + 27) % 18) - 9;
      const button = a.button;
      Object.assign(a, new CORE.Apple(a.index, x, DROP_Y), { button });
    }
  }

  // The round modes/digest.js plays for the clouds' fingerprint (the page's
  // and the server's must match to play online): apples in and out, played
  // by its made-up pads (x the move, b the button), each step mixed in.
  function fingerprint({ mix, press, pads }) {
    const lobby = new Lobby(12345);
    for (let i = 0; i < N; i += 2) lobby.join(i, 2 * i - 9);
    for (let k = 0; k < 60 * 40; k++) {
      press();
      if (k === 600) lobby.join(1, 3), lobby.leave(4);
      const ev = lobby.step((a) => ({ move: pads[a.index].x, button: pads[a.index].b }));
      for (const a of lobby.apples) mix(a.alive), mix(a.x), mix(a.y), mix(a.squish);
      for (const c of lobby.clouds) mix(c.x);
      mix(ev.length);
    }
  }

  const Rules = { Lobby, DT, N, HALF_W, SPAN, SPEED, DROP_Y, FLOOR, cloudX, mulberry32: CORE.mulberry32, fingerprint };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  if (typeof BABYLON === "undefined") return;
  window.CLOUDS = Rules;
})();
