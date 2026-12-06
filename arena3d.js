// What the 3D party games share (modes/*.js): where they sign up for Apple
// Royale's lobby to pick, how a round goes offline, and what they draw
// alike; and some of that the other games share too (the words, the
// charge ring). The controls are input.js's (Stick, Tilt).
//
//   PARTY3D.add({ id, name, Mode, Rules, online })   a game for Apple
//       Royale's lobby to pick. Mode is built as the solo games are
//       (royale.js _playSolo): Mode.create(engine, canvas) → { scene, camera,
//       quality, enter(band), leave(), out(dt, f), frame(dt, over),
//       resize?() }. royale.js sets onAgain on it: when a round's over, "play
//       again" calls that instead (on to the next game: royale.js _again).
//       leave() stops play, but out() can still draw the scene during the
//       exit. After that transition, disposing the scene also unbinds its
//       party-game input listeners.
//       Rules: its rules (what it exports in node). online: its part of
//       playing online, for a game the server runs (online3d.js says what's
//       in it; docs/adding-a-game.md). Online, royale.js sets
//       `online` on the Mode (an Online3D): its frame then shows the server's
//       round (online.update(dt)), with online.status() for its status line.
//   PARTY3D.list                            the games signed up, in order
//   PARTY3D.T                               timings they share
//   PARTY3D.how(name, how, keys, gestures)  a game's what-to-do card, for this screen
//   PARTY3D.level()                         the bots' level, as chosen (0 to 2)
//   PartyMode                               a game's round offline (lobby → play
//       → over), its coming and going, its status line: what a game's
//       drawing extends (Stump Sumo, Balance, Copter Clash, Keepy Uppy, Big
//       Apple), keeping its own events and drawing
//   buildOrchard(scene, tree, y, bare, every)  the orchard round a stump
//   bindPartyReplay(mode)                   a tap (or R) when it's over plays again
//   NameTags                                each apple's name under it, as in Royale
//   Puffs                                   rings of dust spreading on the ground
//   CamFx                                   the camera coming in from the sky, shaken, jolted
//   fitRadius, fitPoints                    how far back a camera goes to fit the play
//   showBanner(text, how)                   Royale's big words mid-screen (index.html
//       #banner); `how` for a game's what-to-do: its name, then a line or
//       two, on a green card (#howto) a tap hides
//   showSoloMessage(text, title)            a solo game's words, in its own place
//   wonWords(who)                           the end of a round, in every game alike:
//       "<who> wins — tap to play again" (R on a keyboard); "you win"
//       brings out the trophy instead (PARTY3D.won)
//   chargeRing(a, camera, at)               a charge jump's charge round your apple,
//       in every game with one (Branch Climber, its lobby, the clouds, Big Apple)
//
// Needs common.js, logo.js, grass.js and input.js.

function bindPartyReplay(mode) {
  const options = sceneInputOptions(mode.scene);
  mode.canvas.addEventListener("pointerdown", () => mode._again(), options);
  window.addEventListener("keydown", (e) => e.code === "KeyR" && mode._again(), options);
}

(function () {
  "use strict";

  const list = [];
  // The games' timings, alike in each (PARTY3D.T).
  const T = {
    LOBBY_TIME: 8, // seconds as yourselves before the round (royale.js's)
    GO_T: 0.6, // "go!" up this long as it starts (royale.js GO_BANNER_TIME)
    FALL_IN: 1.1, // seconds of the camera tipping down from the sky, coming in
    OVER_WAIT: 1, // before a tap plays again
    HOW_GONE: 1.5, // the what-to-do card put away this long before a round starts
  };

  // ─── NameTags ────────────────────────────────────────────────────────
  // Each apple's name just under it, as in Royale: yours (apple 0) in gold,
  // your name or "You"; the bots' Royale names, faded grey. new
  // NameTags(scene, camera, n); update(spots, r) each frame, spots[i] apple
  // i's middle (a BABYLON.Vector3), or null to hide its name (out), r its
  // radius (one for all, or one each); rename(i, text, kind) online;
  // dispose() when done. Or put(i, at, r, text, kind) each (Branch
  // Climber's).
  //
  // Each is under its own apple's outline on the screen at any camera, the
  // same size on the screen however far (names may overlap each other),
  // drawn in the scene over everything but the apples: those (each game's
  // NameTags.above(root)) mark the stencil where they're drawn, and the
  // names come last (the last rendering group, after the rest there), not
  // depth-tested, only where no apple's been drawn.

  const TAG_GAP = 2; // px between an apple and its name
  const TAG_PAD = 6; // px round the words in a name's picture (its shadow)
  const TAG_GROUP = 3; // the last rendering group
  const TAG_NARROW = matchMedia("(max-width: 500px)"); // a narrow phone: smaller words, as the apples are
  const TAG_LOOK = { me: "#ffd23f", bot: "#d0d0d0", "": "#fff" };
  const TAG_MEASURE = document.createElement("canvas").getContext("2d");
  let tagFont = 0; // fonts loaded in so far: names drawn before are drawn again
  if (document.fonts) document.fonts.addEventListener("loadingdone", () => tagFont++);

  // What placing names (and the charge ring) reuses, so nothing's made new
  // a frame: the viewport in pixels, points projected, a matrix.
  const SCRATCH = { vp: new BABYLON.Viewport(0, 0, 1, 1), at: new BABYLON.Vector3(), up: new BABYLON.Vector3(), vpm: new BABYLON.Matrix() };
  // The camera's viewport in the canvas's CSS pixels (into SCRATCH.vp).
  const onScreen = (camera, canvas) => {
    camera.viewport.toGlobalToRef(canvas.clientWidth, canvas.clientHeight, SCRATCH.vp);
    return SCRATCH.vp;
  };
  // The camera's view × projection (into SCRATCH.vpm).
  const viewProjection = (camera) => {
    camera.getViewMatrix(true).multiplyToRef(camera.getProjectionMatrix(true), SCRATCH.vpm);
    return SCRATCH.vpm;
  };
  // Names last in their group (yours last of all), the rest as Babylon has them.
  const tagRank = (s) => s.getMesh().nameRank || 0;
  const tagOrder = (a, b) => tagRank(a) - tagRank(b) || BABYLON.RenderingGroup.defaultTransparentSortCompare(a, b);

  class NameTags {
    constructor(scene, camera, n = 0) {
      this.scene = scene;
      this.camera = camera;
      this.n = n;
      this.tags = [];
      this.names = []; // (rename's)
      // The camera as it is this frame, worked out once for all the names
      // (`id`: the engine's frame it's of).
      this.view = { id: -1, s: 1, vp: new BABYLON.Viewport(0, 0, 1, 1), vpm: new BABYLON.Matrix(), up: new BABYLON.Vector3(), right: new BABYLON.Vector3() };
      // The apples' marks kept to the end of the frame (the later groups
      // still clear the depth, not the stencil).
      for (let g = 1; g <= TAG_GROUP; g++) scene.setRenderingAutoClearDepthStencil(g, true, true, false);
      scene.setRenderingOrder(TAG_GROUP, null, null, tagOrder);
    }

    // Apple i's name: as renamed (online), else yours (apple 0) or the bot's
    // in its seat.
    nameOf(i) {
      const o = this.names[i];
      return o ? o.text : botName(i, [], 0, window.royale?.playerName);
    }

    // An apple's meshes (under `root`), drawn over the names: each marks
    // the stencil where it's drawn, whatever its material.
    static above(root) {
      for (const m of root.getChildMeshes(false)) {
        if (m.nameCover) continue;
        m.nameCover = true;
        const engine = m.getEngine();
        m.onBeforeRenderObservable.add(() => {
          engine.setStencilBuffer(true);
          engine.setStencilFunction(BABYLON.Constants.ALWAYS);
          engine.setStencilFunctionReference(1);
          engine.setStencilOperationPass(BABYLON.Constants.REPLACE);
        });
        m.onAfterRenderObservable.add(() => {
          engine.setStencilOperationPass(BABYLON.Constants.KEEP);
          engine.setStencilBuffer(false);
        });
      }
    }

    update(spots, r = APPLE_R) {
      this.view.id = -1; // (the camera as it is now)
      for (let i = 0; i < this.n; i++) {
        const o = this.names[i];
        this.put(i, spots[i], typeof r === "number" ? r : r[i], this.nameOf(i), o ? o.kind : i === 0 ? "me" : "bot");
      }
    }

    // Apple i's name `text`, looking `kind`, from now on (online: a
    // player's, or the bot's in that seat).
    rename(i, text, kind) {
      this.names[i] = { text, kind };
    }

    // Name i, `text` looking `kind` ("me", "bot", or "": white), under the
    // apple whose middle is `at` (null: hidden), of radius r.
    put(i, at, r, text, kind) {
      const t = this.tags[i] || (this.tags[i] = this._make(i));
      if (!at) return (t.mesh.isVisible = false);
      const { s, vp, vpm, up, right } = this._view();
      if (t.text !== text || t.kind !== kind || t.font !== tagFont || t.narrow !== TAG_NARROW.matches || t.s !== s) this._draw(t, text, kind, s);
      // Its apple's outline on the screen, a circle: the name just under it.
      const p = BABYLON.Vector3.ProjectToRef(at, BABYLON.Matrix.IdentityReadOnly, vpm, vp, SCRATCH.at);
      const e = BABYLON.Vector3.ProjectToRef(SCRATCH.up.copyFrom(up).scaleInPlace(r).addInPlace(at), BABYLON.Matrix.IdentityReadOnly, vpm, vp, SCRATCH.up);
      const px = Math.hypot(e.x - p.x, e.y - p.y); // its radius, in pixels
      t.mesh.isVisible = p.z > 0 && p.z < 1 && px > 0;
      if (!t.mesh.isVisible) return;
      // Its picture's corner on a whole pixel of the canvas (crisp), in the
      // plane through the apple's middle facing the camera, where a pixel's
      // `k` long: the same size on the screen at any camera.
      const left = Math.round((p.x - t.w / 2) * s) / s;
      const top = Math.round((p.y + px + TAG_GAP - TAG_PAD) * s) / s;
      const k = r / px;
      t.mesh.position.copyFrom(right).scaleInPlace((left + t.w / 2 - p.x) * k).addInPlace(at);
      const down = -(top + t.h / 2 - p.y) * k; // (up's kept for the next name: not scaled in place)
      t.mesh.position.addInPlaceFromFloats(up.x * down, up.y * down, up.z * down);
      t.mesh.scaling.set(t.w * k, t.h * k, 1);
    }

    // The camera this frame (once a frame, however many names): the
    // canvas's pixels to a CSS pixel, its viewport, view × projection, and
    // its up and right.
    _view() {
      const v = this.view;
      const engine = this.scene.getEngine();
      if (v.id === engine.frameId) return v;
      v.id = engine.frameId;
      const camera = this.camera;
      const canvas = engine.getRenderingCanvas();
      v.s = engine.getRenderWidth() / (canvas.clientWidth || 1);
      camera.viewport.toGlobalToRef(canvas.clientWidth, canvas.clientHeight, v.vp);
      camera.getViewMatrix(true).multiplyToRef(camera.getProjectionMatrix(true), v.vpm);
      camera.getDirectionToRef(BABYLON.Axis.Y, v.up);
      camera.getDirectionToRef(BABYLON.Axis.X, v.right);
      return v;
    }

    // The names from i on hidden.
    hideFrom(i) {
      for (let j = i; j < this.tags.length; j++) if (this.tags[j]) this.tags[j].mesh.isVisible = false;
    }

    _make(i) {
      const scene = this.scene;
      const mesh = BABYLON.MeshBuilder.CreatePlane(`name${i}`, { size: 1 }, scene);
      mesh.billboardMode = BABYLON.AbstractMesh.BILLBOARDMODE_ALL;
      mesh.renderingGroupId = TAG_GROUP;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.isVisible = false;
      const mat = new BABYLON.StandardMaterial(`name${i}`, scene);
      mat.disableLighting = true;
      mat.diffuseColor = BABYLON.Color3.Black();
      mat.specularColor = BABYLON.Color3.Black();
      mat.backFaceCulling = false;
      mat.fogEnabled = false;
      mat.depthFunction = BABYLON.Constants.ALWAYS; // (over whatever's there…)
      mat.disableDepthWrite = true;
      mat.stencil.enabled = true; // (…but an apple)
      mat.stencil.func = BABYLON.Constants.NOTEQUAL;
      mat.stencil.funcRef = 1;
      mat.stencil.mask = 0;
      mesh.material = mat;
      return { mesh, mat, tex: null, text: null, kind: null, w: 0, h: 0 };
    }

    // Its picture, drawn again only when it changes: the words in the
    // page's font, shadowed as Royale's were.
    // At `s` of its pixels to a CSS pixel: the canvas's, so one to one.
    _draw(t, text, kind, s) {
      Object.assign(t, { text, kind, s, font: tagFont, narrow: TAG_NARROW.matches });
      text = text.toLowerCase(); // (as the page's every word: common.css)
      const font = `${TAG_NARROW.matches ? 14 : 18}px ${getComputedStyle(document.body).fontFamily}`;
      TAG_MEASURE.font = font;
      const m = TAG_MEASURE.measureText(text);
      const asc = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
      const W = Math.ceil((m.width + 2 * TAG_PAD) * s);
      const H = Math.ceil((asc + (m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent) + 2 * TAG_PAD) * s);
      t.w = W / s; // (in CSS pixels)
      t.h = H / s;
      const dpr = s;
      if (!t.tex || t.tex.getSize().width !== W || t.tex.getSize().height !== H) {
        if (t.tex) t.tex.dispose();
        t.tex = new BABYLON.DynamicTexture(`${t.mesh.name}Tex`, { width: W, height: H }, this.scene, false);
        t.tex.hasAlpha = true;
        t.tex.wrapU = t.tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
        t.mat.emissiveTexture = t.mat.opacityTexture = t.tex;
      }
      const ctx = t.tex.getContext();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, t.w, t.h);
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = TAG_LOOK[kind] || TAG_LOOK[""];
      // (text-shadow: 0 0 4px #000, 0 2px 0 #000; a canvas's shadow isn't scaled)
      ctx.shadowColor = "#000";
      for (const [y, blur] of [[0, 4], [2, 0]]) {
        ctx.shadowOffsetY = y * dpr;
        ctx.shadowBlur = blur * dpr;
        ctx.fillText(text, t.w / 2, TAG_PAD + asc);
      }
      t.tex.update(true);
      t.mat.alpha = kind === "bot" ? 0.55 : 1;
      t.mesh.nameRank = kind === "me" ? 2 : 1; // (yours over the others')
    }

    dispose() {
      for (const t of this.tags) {
        if (!t) continue;
        if (t.tex) t.tex.dispose();
        t.mat.dispose();
        t.mesh.dispose();
      }
      this.tags = [];
    }
  }

  // ─── Puffs and the camera's moves ────────────────────────────────────

  // Thin white rings lying flat, each spreading and fading: a hit, a
  // landing, a thump. A pool of `count`, the first reused when all are out.
  class Puffs {
    constructor(scene, count = 10, tessellation = 32) {
      const ring = BABYLON.MeshBuilder.CreateTorus("puff", { diameter: 2, thickness: 0.12, tessellation }, scene);
      const pm = new BABYLON.StandardMaterial("puffMat", scene);
      pm.disableLighting = true;
      pm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      ring.material = pm;
      ring.setEnabled(false);
      this.list = [];
      for (let i = 0; i < count; i++) {
        const m = ring.clone(`puff${i}`);
        m.isPickable = false;
        m.setEnabled(false);
        this.list.push({ mesh: m, t: 1, life: 1, grow: 1 });
      }
    }

    // One at x, y, z: `size` across to start, `grow` more as it spreads,
    // over `life` seconds. Returns its mesh (to turn it, say).
    puff(x, y, z, size, grow, life) {
      const p = this.list.find((q) => q.t >= q.life) || this.list[0];
      p.t = 0;
      p.life = life;
      p.size = size;
      p.grow = grow;
      p.mesh.position.set(x, y, z);
      p.mesh.setEnabled(true);
      return p.mesh;
    }

    update(dt) {
      for (const p of this.list) {
        if (p.t >= p.life) continue;
        p.t += dt;
        const f = Math.min(1, p.t / p.life);
        p.mesh.scaling.setAll(p.size + p.grow * (1 - (1 - f) ** 2));
        p.mesh.visibility = 1 - f;
        if (f >= 1) p.mesh.setEnabled(false);
      }
    }

    hide() {
      for (const p of this.list) p.mesh.setEnabled(false);
    }
  }

  // What happens to a game's camera once it's aimed each frame: tipped up
  // to the sky and coming down over T.FALL_IN as you come in (start()),
  // shaken by a knock (kick(amount): two out-of-step sines, dying away),
  // and jolted as you go out (jolt.start(): common.js Jolt).
  class CamFx {
    constructor() {
      this.fallIn = T.FALL_IN; // (not coming in till start())
      this.shake = 0;
      this.jolt = new Jolt();
    }

    start() {
      this.fallIn = 0;
    }

    kick(amount) {
      this.shake = Math.max(this.shake, amount);
    }

    // `clock`: the game's seconds, for the shake.
    apply(cam, dt, clock) {
      if (this.fallIn < T.FALL_IN) {
        this.fallIn += dt;
        cam.rotation.x -= INTRO_PITCH * (1 - fallEase(Math.min(1, this.fallIn / T.FALL_IN)));
      }
      this.shake *= Math.exp(-10 * dt);
      shakeCamera(cam, this.shake, clock);
      this.jolt.update(dt, cam);
    }
  }

  // ─── Framing ─────────────────────────────────────────────────────────
  // How far back a camera has to be to fit what's played on this screen.
  // It looks down `pitch` radians from level along +z, with vertical field
  // of view `fov`, on a screen `aspect` wide against its height. Screen
  // room is a share of half the screen, out from its middle.

  // A circle of radius `rad` round where it looks (and apples standing on
  // its rim) inside `side` of the width and under `top`.
  const FIT_HEIGHTS = [0, 2.4]; // (an apple's feet and top, on the rim)
  function fitRadius(fov, pitch, aspect, rad, top, side) {
    const tanV = Math.tan(fov / 2);
    const tanH = tanV * aspect;
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    const fits = (D) => {
      for (let i = 0; i < 16; i++) {
        const px = rad * Math.cos((i * Math.PI) / 8);
        const pz = rad * Math.sin((i * Math.PI) / 8);
        for (const py of FIT_HEIGHTS) {
          // From the camera (looking at the origin from D back).
          const dx = px, dy = py - D * sp, dz = pz + D * cp;
          const depth = -dy * sp + dz * cp;
          const up = dy * cp + dz * sp;
          if (Math.abs(dx) > side * tanH * depth) return false;
          if (up > top * tanV * depth || up < -side * tanV * depth) return false;
        }
      }
      return true;
    };
    let lo = 3, hi = 300;
    for (let n = 0; n < 24; n++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  }

  // Every one of `points` ([x, y, z] round where it looks) inside `side`
  // of the width and between `bottom` and `top` (-1 to 1, up the screen);
  // and the middle it looks at moved `shift` on along z, so that `ends`
  // (the highest and lowest on the screen of them) sit midway in that room.
  // Back (to `far` at most) till it fits, then the middle moved, three
  // times. Returns { dist, shift }: the camera at (0, dist sin pitch,
  // shift - dist cos pitch).
  function fitPoints(fov, pitch, aspect, points, ends, top, bottom, side, far = 600) {
    const tan = Math.tan(fov / 2);
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    // A point's place on the screen (−1 to 1 each way), into `at` (one
    // pair, reused: this runs thousands of times a frame).
    const at = [0, 0];
    const project = (x, y, z, shift, dist) => {
      const ry = y - dist * sp;
      const rz = z - shift + dist * cp;
      const depth = -ry * sp + rz * cp;
      at[0] = x / (depth * tan * aspect);
      at[1] = (ry * cp + rz * sp) / (depth * tan);
      return at;
    };
    const fits = (shift, dist) => {
      // (Indexed, not destructured: each destructuring made an iterator.)
      for (let i = 0; i < points.length; i++) {
        const q = points[i];
        project(q[0], q[1], q[2], shift, dist);
        if (Math.abs(at[0]) > side || at[1] > top || at[1] < bottom) return false;
      }
      return true;
    };
    let shift = 0, dist = 10;
    for (let pass = 0; pass < 3; pass++) {
      let lo = 3, hi = far;
      for (let n = 0; n < 30; n++) {
        dist = (lo + hi) / 2;
        if (fits(shift, dist)) hi = dist;
        else lo = dist;
      }
      dist = hi;
      let high = -Infinity, low = Infinity;
      for (const [x, y, z] of ends) {
        const sy = project(x, y, z, shift, dist)[1];
        high = Math.max(high, sy);
        low = Math.min(low, sy);
      }
      shift += ((high + low - (top + bottom)) / 2) * dist * tan * 0.9;
    }
    return { dist, shift };
  }

  // ─── Words ───────────────────────────────────────────────────────────

  // A what-to-do (`how`) goes on the card, its first line the title; tapped,
  // it's hidden till a different one. Anything else (a 3-2-1, "go!") puts it
  // away. "you win…" (yours, in every game) brings out the trophy instead
  // (PARTY3D.won: royale-views.js Trophy, drawn by royale.js), what follows
  // the dash ("tap to play again") under it.
  let howHidden = "";
  let won = false;
  const bannerEl = document.getElementById("banner");
  const howtoEl = document.getElementById("howto");
  function showBanner(text, how = false) {
    const el = bannerEl;
    const wasWon = won;
    won = !how && /^you win/i.test(text);
    const words = how ? "" : won ? text.replace(/^you win\s*(—\s*)?/i, "") : text;
    if (el.textContent !== words) el.textContent = words;
    if (won !== wasWon) el.classList.toggle("won", won);
    setStyle(el, "display", words ? "block" : "none");
    showHowTo(how && text !== howHidden ? text : "");
  }

  function showHowTo(text) {
    const card = howtoEl;
    const show = !!text;
    if (show && card.dataset.text !== text) {
      const [title, ...lines] = text.split("\n");
      card.dataset.text = text;
      card.children[0].textContent = title;
      card.children[1].textContent = lines.join("\n");
    }
    if (card.hidden === show) card.hidden = !show;
  }

  // The solo games keep scores and results in their own message area.
  function showSoloMessage(text, title) {
    if (!document.body.classList.contains("solo") || document.body.classList.contains("solo-3d")) return;
    const message = document.getElementById("msg");
    const instructions = title && text;
    const words = instructions ? "" : text;
    if (message.textContent !== words) message.textContent = words;
    showHowTo(instructions ? `${title}\n${text}` : "");
  }
  howtoEl.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    howHidden = e.currentTarget.dataset.text;
    e.currentTarget.hidden = true;
  });

  // A charge jump's charge, drawn round your apple (index.html #charge): a
  // ring filling up, gold once full (and the phone ticks). a: your apple
  // by core.js's rules (null: none shown); at: the middle of its body, in
  // the world, as `camera` sees it.
  const RING = 1.5 * 1.7; // its size: half as big again as an apple's body (royale.js APPLE_BODY)
  let chargeFull = false;
  const chargeEl = document.getElementById("charge");
  function chargeRing(a, camera, at) {
    const { C } = window.APPLE_CORE;
    const el = chargeEl;
    const f = a && a.alive && a.charging ? Math.max(0, (a.charge - C.CHARGE_TAP) / (C.CHARGE_TIME - C.CHARGE_TAP)) : 0;
    if (f === 1 && !chargeFull) navigator.vibrate?.(15);
    chargeFull = f === 1;
    setStyle(el, "display", f > 0 ? "block" : "none");
    if (!f) return;
    const canvas = camera.getEngine().getRenderingCanvas();
    const vp = onScreen(camera, canvas);
    const vpm = viewProjection(camera);
    const project = (v, to) => BABYLON.Vector3.ProjectToRef(v, BABYLON.Matrix.IdentityReadOnly, vpm, vp, to);
    const p = project(at, SCRATCH.at);
    SCRATCH.up.set(at.x, at.y + 1, at.z);
    const unit = Math.abs(project(SCRATCH.up, SCRATCH.up).y - p.y); // (a unit there, in pixels)
    const size = Math.max(56, RING * unit); // never lost under a thumb
    el.style.width = el.style.height = `${size.toFixed(1)}px`;
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
    el.style.setProperty("--charge", f.toFixed(2));
    el.classList.toggle("full", f === 1);
  }

  // `who` won ("you win", "<name> wins"), and how to play again.
  function wonWords(who) {
    return `${who}  —  ${isTouch() ? "tap" : "press R"} to play again`;
  }

  // ─── A round offline ─────────────────────────────────────────────────

  // A game's what-to-do, on the card (showBanner): its name, what to do,
  // and what steers it on this screen (`gestures` on a touch screen, a
  // string or a function giving one; else `keys`).
  function how(name, todo, keys, gestures) {
    const touch = isTouch();
    return `${name}\n${todo}\n${touch ? (typeof gestures === "function" ? gestures() : gestures) : keys}`;
  }

  // The bots' level, as chosen on the title (0 easy, 1, 2 hard).
  function level() {
    return +store.get("appleRoyale.difficulty", "1");
  }

  // A party game's round, offline, as Online3D (online3d.js) drives one
  // online: what a game's drawing extends, keeping only its own events and
  // drawing. new PartyMode(engine, canvas, n, { stepsWhenLeft }): n apples
  // (yours apple 0, the rest bots); stepsWhenLeft: the rules run on as
  // you go (apples still falling), not stopped.
  //
  // The round: lobby (LOBBY_TIME of its rules' lobby, the what-to-do up till
  // HOW_GONE before the end) → play ("go!" up GO_T) → over (_won(i): a tap
  // or R after OVER_WAIT plays again, or onAgain) → lobby again; "left"
  // once you've gone. Each frame the game's _update calls _round(dt)
  // (offline) or online.update(dt), then draws.
  //
  // A game gives _newRound(seed) (starting with _freshRound(Round, seed)),
  // _how(), _events() (the rules' events shown, its win by _won(i)) and
  // _input() (your input for a step; null for none); and where its rules
  // differ: _keep() (each apple's place before a step, to draw between
  // steps), _lobbyStep(you) (the rules' lobby(you)), _start() (the rules'
  // start()), _lobbyLeft() (lobbyT: the lobby's seconds left).
  class PartyMode {
    constructor(engine, canvas, n, { stepsWhenLeft = false } = {}) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.n = n;
      this.stepsWhenLeft = stepsWhenLeft;
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.camFx = new CamFx();
      this.clock = 0;
      this.acc = 0;
      this.lobbyT = T.LOBBY_TIME;
      this.goT = 0;
      this.overT = 0;
      // Each frame's names under the apples (tags.update(shown), spots[i]
      // apple i's place) and grass pressed under them (grass.press(pressed),
      // by _press): lists kept, not made anew each frame.
      this.spots = Array.from({ length: n }, () => new BABYLON.Vector3());
      this.shown = [];
      this.pressed = [];
      this.presses = Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0, r: 0 }));
    }

    // Apple i's press on the grass this frame (its object, filled in).
    _press(i, x, y, z, r) {
      const p = this.presses[i];
      p.x = x;
      p.y = y;
      p.z = z;
      p.r = r;
      return p;
    }

    enter() {
      this.active = true;
      this.camFx.start();
      document.getElementById("soloHud").textContent = "";
      this._newRound();
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.stick?.enable(false);
      showBanner("");
      this._hud();
      this.tags.update([]);
    }

    // A frame while leaving (royale.js takes its picture): the camera tipped
    // up to the sky, f (0 to 1) of the way.
    out(dt, f) {
      this._update(dt);
      this.camera.rotation.x -= INTRO_PITCH * fallEase(f);
    }

    frame(dt, over) {
      this._update(dt);
      this.scene.render();
      over();
    }

    _again() {
      if (this.active && this.state === "over" && this.overT > T.OVER_WAIT) this.onAgain ? this.onAgain() : this._newRound();
    }

    // A new round of `Round` (the game's rules) from `seed`, the bots at
    // the level chosen, from its lobby. (Online, the server's seed:
    // online3d.js.)
    _freshRound(Round, seed) {
      const bots = level();
      this.round = new Round(seed, Array.from({ length: this.n }, (_, i) => (i === 0 ? null : bots)));
      this.state = "lobby";
      this.lobbyT = T.LOBBY_TIME;
      this.goT = 0;
      this.overT = 0;
      this.acc = 0;
      this.youOut = false;
      return this.round;
    }

    // Royale's status line, top left (royale.js _updateHUD, _aliveStatus).
    _hud() {
      const el = document.getElementById("hud");
      const left = this.round.left;
      let text = "";
      if (!this.active) text = "";
      else if (this.online) text = this.online.status();
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(this._lobbyLeft()))}`;
      else if (this.state === "play") text = this.youOut ? `you're out · ${left} left` : `${left} apples left`;
      if (el.textContent !== text) el.textContent = text;
    }

    _lobbyLeft() {
      return this.lobbyT;
    }

    _keep() {}

    _lobbyStep(you) {
      this.round.lobby(you);
    }

    _start() {
      this.round.start();
    }

    // The round offline, a frame of it: the rules' steps (yours from
    // _input() in the lobby and in play, none once it's over), the lobby's
    // what-to-do and its end, "go!".
    _round(dt) {
      if (this.state === "left" && !this.stepsWhenLeft) return;
      const r = this.round;
      this.acc += dt;
      while (this.acc >= STEP_DT) {
        this.acc -= STEP_DT;
        this._keep();
        const you = this.state === "lobby" || this.state === "play" ? [this._input()] : [];
        if (this.state === "lobby") this._lobbyStep(you);
        else r.step(you);
        this._events();
      }
      if (this.state === "lobby") {
        this.lobbyT -= dt;
        const left = this._lobbyLeft();
        if (this.active) showBanner(left > T.HOW_GONE ? this._how() : "", true); // (put away just before it starts)
        if (left <= 0) {
          this._start();
          this.state = "play";
          this.goT = T.GO_T;
          if (this.active) showBanner("go!");
        }
      } else if (this.goT > 0 && (this.goT -= dt) <= 0 && this.active && this.state === "play") showBanner("");
      if (this.state === "over") this.overT += dt;
    }

    // Apple i won: the round's over (online, the words are Online3D's).
    _won(i) {
      this.state = "over";
      this.overT = 0;
      this.stick?.enable(false);
      if (this.active && !this.online) showBanner(wonWords(i === 0 ? "you win" : `${this.tags.nameOf(i)} wins`));
    }

    // Apple view v (i) back as a new round begins, to drop in from the sky
    // `gap` seconds after the one before (not round in order), as Stump
    // Sumo's and Balance's do.
    _dropIn(v, i, gap) {
      const a = this.round.apples[i];
      v.px = a.x;
      v.pz = a.z;
      v.tall = 1;
      v.tallV = v.tilt = v.hurt = 0;
      v.node.setEnabled(true);
      v.shadow.setEnabled(true);
      v.root.setEnabled(true);
      v.face.set(null);
      v.drop.start(DROP_FROM + 3);
      v.dropAt = gap * ((i * 3) % this.n);
      v.out = false;
    }
  }

  // The orchard round a stump (Stump Sumo's, Balance's): the ground at
  // height y, bare dirt out to `bare` round the middle, grass beyond (tufts,
  // then a sparser far layer), and apple trees (some fifteen to twenty
  // apples tall) far enough back that the camera's never in one: every
  // `every`th of thirty places, in two rounds, staggered. One tree (some 70k
  // vertices) drawn as instances: a draw for each of its parts, not for
  // each tree. → its grass (Grass.field).
  function buildOrchard(scene, tree, y, bare, every = 1) {
    const TAU = 2 * Math.PI;
    const ground = BABYLON.MeshBuilder.CreateGround("ground", { width: 400, height: 400 }, scene);
    ground.position.y = y;
    ground.material = Grass.soil(scene);
    ground.isPickable = false;
    const grass = Grass.field(scene, { y, r0: bare - 0.3, r1: 30 });
    grass.bare({ x: 0, z: 0, rx: bare, rz: bare, oval: true }, ground.material);
    const far = new Float32Array(16 * 15000);
    for (let i = 0; i < 15000; i++) {
      const r = Math.sqrt(30 * 30 + (110 * 110 - 30 * 30) * Math.random());
      const a = TAU * Math.random();
      Grass.blade(far, i, r * Math.cos(a), y, r * Math.sin(a), 0.18 + 0.08 * Math.random(), 0.5 + 0.4 * Math.random());
    }
    grass.addLayer(far, 1);
    const places = [];
    for (let i = 0; i < 30; i += every) {
      const outer = i >= 13;
      const k = outer ? i - 13 : i;
      const n = outer ? 17 : 13;
      const a = ((k + (outer ? 0.5 : 0)) / n) * TAU + 0.15 * Math.sin(i * 7);
      const r = (outer ? 66 : 48) + 6 * ((i * 0.618) % 1);
      const size = 1.2 + 0.4 * ((i * 0.37) % 1); // (the tree is 27 high as modelled, an apple 2.5)
      places.push({ size, yaw: a * 5, at: new BABYLON.Vector3(r * Math.cos(a), y, r * Math.sin(a)) });
    }
    const root = tree.instantiateModelsToScene((n) => `tree_${n}`, false).rootNodes[0];
    root.computeWorldMatrix(true);
    for (const m of root.getChildMeshes(false)) {
      if (!m.getTotalVertices()) continue;
      m.setParent(null);
      m.bakeCurrentTransformIntoVertices();
      m.isPickable = false;
      m.isVisible = false; // (drawn only as its instances)
      places.forEach(({ size, yaw, at }, k) => {
        const inst = m.createInstance(`${m.name}_${k}`);
        inst.position.copyFrom(at);
        inst.rotation.y = yaw;
        inst.scaling.setAll(size);
        inst.isPickable = false;
        inst.freezeWorldMatrix(); // (they never move)
      });
    }
    root.dispose();
    return grass;
  }

  window.PARTY3D = {
    list,
    // A new match: its what-to-do shown, though tapped away in one before.
    freshHow() {
      howHidden = "";
    },
    add(mode) {
      list.push(mode);
    },
    get won() {
      return won;
    },
    T,
    how,
    level,
  };
  window.PartyMode = PartyMode;
  window.buildOrchard = buildOrchard;
  window.NameTags = NameTags;
  window.Puffs = Puffs;
  window.CamFx = CamFx;
  window.fitRadius = fitRadius;
  window.fitPoints = fitPoints;
  window.showBanner = showBanner;
  window.showSoloMessage = showSoloMessage;
  window.wonWords = wonWords;
  window.chargeRing = chargeRing;
})();
