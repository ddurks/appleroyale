// The clouds: where the players wait online between matches, voting on the
// next game (and, watched, the sky behind the multiplayer screen). Cloud
// platforms drift above a stationary cloud floor: the title's sky of clouds
// (common.js Clouds), scattered as it is, each a platform to hop up on while
// waiting. Their scatter is the room's seed's. Players
// stand and hop on both by Branch Climber's rules (core.js, the lobby
// phase): the clouds are one-way branches that carry whoever stands on one.
// Nobody's ever out: an apple that falls past the clouds drops back in from
// above.
//
// The rules touch neither Babylon nor the page, so the server runs them too
// (drawvidverse's games/appleroyale/sims/clouds.ts, on a copy of this file);
// the drawing runs only when there's a BABYLON.
// Browser: window.CLOUDS. Node: module.exports. Needs core.js.

(function () {
  "use strict";

  // (In node: next to it on the server, its vendor/; in this repo, a folder up.)
  const node = typeof module !== "undefined" && module.exports;
  const CORE = !node ? window.APPLE_CORE : require("fs").existsSync(`${__dirname}/core.js`) ? require("./core.js") : require("../core.js");
  const { C } = CORE;

  // ─── The rules ───────────────────────────────────────────────────────
  // Core units, the bottom of the sky at y = 0. Every screen sees HALF_W
  // either side of the middle (as wide as an apple can go), and at least
  // MIN_HALF_H up and down; a wide screen sees more either side.

  const DT = C.DT;
  const N = C.NUM_APPLES;
  const HALF_W = 12;
  const MIN_HALF_H = 9;
  const SPAN = 44; // they go round in this, a cloud gone off one side (off any screen but the widest) coming back on the other
  // As the title's sky (common.js Clouds, royale.js CLOUD_W, CLOUD_SPEED, at
  // this view's scale): COUNT clouds, each as near as it happens to be, the
  // nearer higher, bigger (WIDE: where it can be stood on, its picture a
  // third wider) and faster (SPEED, units a second, to the right). How near
  // spread over them all, so some are low enough to hop onto from the
  // floor, each on up from another passing under it; the highest under the
  // vote's cards.
  const COUNT = 10;
  const WIDE = [1.9, 4.9];
  const SPEED = [0.24, 1.04];
  const HIGH = [2.2, 9.4]; // where the nearest is stood on: under the vote's cards, gem and all
  const DROP_Y = 56; // an apple comes in from up here: over the top of a phone's sky
  const FLOOR = -6; // and once it's this far under the bottom, it comes in again
  const JOIN_LOW = 8; // an apple coming in at a height of its own comes in no lower than this

  // A cloud's middle at step k (fractional k too: the drawing's).
  const wrap = (x) => ((((x + SPAN / 2) % SPAN) + SPAN) % SPAN) - SPAN / 2;
  const cloudX = (c, k) => wrap(c.x0 + c.speed * k * DT);

  class Lobby {
    // Ten apples, none of them in yet (join).
    constructor(seed) {
      const rng = CORE.mulberry32(seed);
      this.round = new CORE.Round({ seed });
      this.round._branch(0, -C.BRANCH_HALF_THICK, 2 * HALF_W).solid = true;
      this.k = 0; // steps so far
      this.clouds = [];
      for (let i = 0; i < COUNT; i++) {
        const near = (i + rng()) / COUNT;
        const w = WIDE[0] + (WIDE[1] - WIDE[0]) * near;
        const speed = (SPEED[0] + (SPEED[1] - SPEED[0]) * near) * (0.9 + 0.2 * rng());
        const top = HIGH[0] + (HIGH[1] - HIGH[0]) * near;
        const x0 = wrap(SPAN * rng());
        const c = this.round._branch(x0, top - C.BRANCH_HALF_THICK, w);
        Object.assign(c, { x0, speed, near, cloud: true, look: rng() }); // (look: which cloud it's drawn as)
        this.clouds.push(c);
      }
      for (let i = 0; i < N; i++) this.round.addApple(0).alive = false;
    }

    get apples() {
      return this.round.apples;
    }

    // Apple i in, dropping from y (default the top of the sky) at x.
    join(i, x, y = DROP_Y) {
      const keep = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      Object.assign(this.apples[i], new CORE.Apple(i, keep(x, -C.APPLE_X_LIMIT, C.APPLE_X_LIMIT), keep(y, JOIN_LOW, DROP_Y)));
    }

    leave(i) {
      this.apples[i].alive = false;
    }

    // inputs: as core.js Round.step's. Returns its events (stomps).
    step(inputs) {
      this.k++;
      for (const a of this.apples) this.carry(a, this.k);
      this.place(this.k);
      const ev = this.round.step(inputs);
      for (const a of this.apples) this.fall(a);
      return ev;
    }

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

    // Apple a, if it's fallen past the clouds: in again from above, at an
    // x worked out from where it fell, so a page predicting its own apple
    // puts it where the server will.
    fall(a) {
      if (!a.alive || a.y > FLOOR) return;
      const x = ((((a.x * 7.31 + a.index * 3.7) % 18) + 27) % 18) - 9;
      const button = a.button;
      Object.assign(a, new CORE.Apple(a.index, x, DROP_Y), { button });
    }
  }

  // The round modes/digest.js plays for the clouds' fingerprint: apples in
  // and out, played by its pads (x the move, b the button).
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

  const Rules = { Lobby, DT, N, HALF_W, MIN_HALF_H, SPAN, DROP_Y, FLOOR, cloudX, mulberry32: CORE.mulberry32, fingerprint };
  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  if (typeof BABYLON === "undefined") return;

  // ─── The drawing ─────────────────────────────────────────────────────
  // The clouds the apples stand on (royale.js draws the rest of the sky):
  // each is two of the title's cloud pictures, both solid white so they
  // read as one cloud: one behind the apples, and in front the flattest
  // picture, its standing surface a third of the way up, so an apple on it
  // sinks into it a little. The bank along the bottom is solid white too.
  // new Row(scene, lobby); update(camera) each frame; dispose().
  // Needs common.js.

  // Each layer's standing surface this far up a cloud (of its height), its
  // top this far over the bank's edge, this much wider, this far back (the
  // apples are at 0), in this rendering group (the apples' is 2); `flat`:
  // always the flattest picture.
  const LAYERS = [
    { rise: 2 / 3, over: 0.8, wide: 1.3, z: 1.5, group: 1 },
    { rise: 2 / 3, over: 0.3, wide: 1.08, z: -1.5, group: 3, flat: true },
  ];
  const FLATTEST = CLOUD_RECTS.reduce((a, b) => (b[3] / b[2] < a[3] / a[2] ? b : a));

  class Row {
    constructor(scene, lobby) {
      this.lobby = lobby;
      this.tex = new BABYLON.Texture("./assets/clouds.png", scene);
      this.tex.getAlphaFromRGB = true;
      this.tex.wrapU = this.tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
      this.mat = new BABYLON.StandardMaterial("skyCloud", scene);
      this.mat.emissiveColor = BABYLON.Color3.White();
      this.mat.disableLighting = true;
      this.mat.opacityTexture = this.tex;
      this.mat.backFaceCulling = false; // (a mirrored cloud is a flipped plane)
      this.pieces = lobby.clouds.map((c) =>
        LAYERS.map((layer, j) => this.makePiece(scene, c.look, j, c.w * layer.wide)),
      );
      // The bank is drawn across the viewport and stays pinned to its bottom.
      this.bank = Array.from({ length: 10 }, (_, i) =>
        LAYERS.map((_, j) => this.makePiece(scene, (i * 0.37) % 1, j, 1, false)),
      );
    }

    makePiece(scene, look, j, w, platform = true) {
      const layer = LAYERS[j];
      const [rx, ry, rw, rh] = platform && layer.flat ? FLATTEST : CLOUD_RECTS[Math.floor(((look * 7.3 + j * 0.41) % 1) * CLOUD_RECTS.length)];
      const mesh = BABYLON.MeshBuilder.CreatePlane("skyCloud", { size: 1, updatable: true }, scene);
      const [u0, u1, v0, v1] = [rx / 1024, (rx + rw) / 1024, 1 - (ry + rh) / 240, 1 - ry / 240];
      mesh.updateVerticesData(BABYLON.VertexBuffer.UVKind, [u0, v0, u1, v0, u1, v1, u0, v1]);
      const h = (w * rh) / rw;
      mesh.scaling.set((look * 10) % 2 < 1 === !j ? w : -w, h, 1);
      mesh.material = this.mat;
      mesh.renderingGroupId = layer.group;
      mesh.isPickable = false;
      return { mesh, h, layer };
    }

    update(camera) {
      this.lobby.clouds.forEach((c, i) => {
        // (The nearer in front, as the title's.)
        for (const { mesh, h, layer } of this.pieces[i]) mesh.position.set(c.x, c.y + C.BRANCH_HALF_THICK + layer.rise * h - h / 2, layer.z + 0.5 * (1 - c.near));
      });
      const left = camera.position.x + camera.orthoLeft;
      const bottom = camera.position.y + camera.orthoBottom;
      const stride = (camera.orthoRight - camera.orthoLeft) / (this.bank.length - 1);
      this.bank.forEach((row, i) => {
        row.forEach(({ mesh, layer }, j) => {
          const x = left + stride * (i + 0.25 * j);
          mesh.scaling.x = Math.sign(mesh.scaling.x) * stride * 1.65;
          mesh.scaling.y = j ? 2 : 2.6;
          mesh.position.set(x, bottom + layer.over - 0.65, layer.z);
        });
      });
    }

    dispose() {
      for (const row of [...this.pieces, ...this.bank]) for (const { mesh } of row) mesh.dispose();
      this.mat.dispose();
      this.tex.dispose();
    }
  }

  window.CLOUDS = { ...Rules, Row };
})();
