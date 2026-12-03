// Copter Clash's drawing: Apple Copter's orchard side on, ten helicopter
// apples in it, and the camera (modes/copterclash.js has the rules and the
// game's description). The field, its grass, the trees behind and the
// trees and boughs to fly between are Apple Copter's own (copter.js's
// builders, borrowed: Copter.prototype), as are how an apple flies (its
// leaves the rotor, its lean, squash and face). Needs common.js, grass.js,
// sliceBurst.js, arena3d.js, copter.js and copterclash.js; adds the game to
// window.CopterClash.

(function () {
  "use strict";

  const { Rules } = CopterClash;
  const { Round, DT, N, GROUND, TOP, LEFT, RIGHT, SIZE, HIT_R, FLAP_V, GRAVITY } = Rules;
  const C = Copter.prototype; // (its builders: the field, the trees behind, the posts)

  const NAME = "copter clash";
  const HOW_TO = "last copter flying wins";
  const KEYS = "A/D move · Space to fly";
  const GESTURES = () => `${Tilt.live ? "tilt" : "◀ ▶"} to move · tap to fly`; // on a touch screen (arena3d.js Stick)
  const { LOBBY_TIME, GO_T, OVER_WAIT, HOW_GONE } = PARTY3D.T;
  const CONE_Y = 2.6 * SIZE + 0.6; // the cone over yours, from its middle

  // The view, at the apples' depth: the screen's left edge the rules' (an
  // apple behind it is out), at least as far on as the furthest an apple
  // can go and LOOK more (less on a screen held up: LOOK_UP, so the
  // apples aren't tiny); the ground BELOW the bottom, the top a little
  // under the top of the screen. A taller screen than that (a phone held
  // up) has the play in its middle: the field coming on toward you below
  // it (NEAR), the sky over TOP above, shaded (out of bounds), the trees
  // fading into it.
  const FOV = 0.8;
  const LOOK = 7;
  const LOOK_UP = 3.5;
  const BELOW = 1.5;
  const ABOVE = 0.6;
  const VIEW_H = TOP - GROUND + BELOW + ABOVE;
  const OVER_SHADE = 0.22; // how dark the sky over TOP is

  // The orchard behind, as copter.js's (its numbers).
  const FIELD_D = 34;
  const NEAR = -28; // the grass right up toward the camera: on a tall screen there's ground under the play
  const TREE_Z = 30;
  const TREE_GAP = [7, 13];
  const CLOUD_Z = 170;
  const CLOUD_W = [0.05, 0.17];
  const CLOUD_SPEED = [0.03, 0.05];
  const HAZE = [8, 260];
  const GRASS_TILE = 34;
  const GRASS_TILES = 4;
  const DOWNWASH = 2.2;

  // An apple flying, as copter.js's.
  const ROTOR_SIZE = 1.5;
  const ROTOR_IDLE = 11;
  const ROTOR_FAST = 38;
  const ROTOR_EASE = 2.5;
  const LEAN = 0.14;
  const LEAN_V = 0.022;
  const LEAN_X = 0.03; // …and into its way along the screen
  const WOBBLE = 3.2;
  const SQUASH_KICK = 0.32;
  const STRETCH = 0.14;
  const SPIN = -5; // rad/s, tumbling once it's knocked
  const ENTER_TIME = 0.6; // flying down into place as the lobby begins…
  const ENTER_GAP = 0.08; // …one after another
  const FACE_RISE = 2.6;
  const FACE_FALL = 13;
  const FACE_NEAR = 1.1;
  const FACE_LOW = 1.4;
  const FACE_MIN_HOLD = 0.15;
  const EYE_YAW = 0.3;
  const EYE_PITCH = 0.22;
  const DAZE = 9;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const Y = new V3(0, 1, 0);
  const TURN = new BABYLON.Quaternion(); // (scratch, each frame's)
  const GAZE = new BABYLON.Quaternion();

  class CopterClashMode {
    static async create(engine, canvas) {
      const m = new CopterClashMode(engine, canvas);
      await m._init();
      return m;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.camFx = new CamFx();
      // As Branch Climber's: tilt (or ◀ ▶, A/D) to move, a finger anywhere the button.
      this.stick = new Stick(canvas, { arrows: true });
      this.clock = 0;
      this.acc = 0;
      this.lobbyT = LOBBY_TIME;
      this.spots = Array.from({ length: N }, () => new V3());
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", V3.Zero(), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.1;
      this._fit();
      this.clouds = new Clouds(scene, { band: () => this._skyBand(), z: CLOUD_Z, widths: CLOUD_W, speeds: CLOUD_SPEED });
      scene.fogMode = BABYLON.Scene.FOGMODE_LINEAR;
      scene.fogColor = new BABYLON.Color3(SKY.r, SKY.g, SKY.b);
      for (const c of this.clouds.clouds) c.mesh.applyFog = false;
      this.faces = loadFaces(scene);
      this.burst = new AppleSliceBurstEffect(scene);
      this.tags = new NameTags(scene, this.camera, N);
      const [apple, tree] = await Promise.all([
        ...["apple", "tosstree"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)),
        this.burst.preload(),
      ]);
      C._buildField.call(this, NEAR);
      lightLeaves(tree);
      C._buildTrees.call(this, tree);
      C._buildPosts.call(this, tree); // (this.posts: each a tree up and a bough down, drawn for a post of the rules')
      this.puffs = new Puffs(scene);
      this._buildCeiling();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.copterclash = this; // handy for debugging in the console
    }

    // The sky over the top, shaded (seen on a tall screen): a sheet in
    // front of everything from TOP up.
    _buildCeiling() {
      const sheet = BABYLON.MeshBuilder.CreatePlane("ceiling", { width: 400, height: 100 }, this.scene);
      const m = flatMaterial(this.scene, "ceilingMat", "#000000");
      m.disableLighting = true;
      m.alpha = OVER_SHADE;
      sheet.material = m;
      sheet.applyFog = false;
      sheet.isPickable = false;
      this.ceiling = sheet;
    }

    _hidePost(post) {
      C._hidePost.call(this, post);
    }

    // An apple as Apple Copter's: the model, its middle at `node`, its
    // leaves (two bones named for eyebrows) the rotor; its own face; yours
    // with the yellow cone over it.
    _addApple(container, i) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`copterclash${i}`, scene);
      const inst = container.instantiateModelsToScene((n) => `copterclash${i}_${n}`, false);
      const root = inst.rootNodes[0];
      root.parent = node;
      root.position.y = -APPLE_R * SIZE;
      root.scaling.scaleInPlace(SIZE); // (the cone over yours stays full size)
      for (const ag of inst.animationGroups) ag.stop();
      const bone = (name) => {
        const b = inst.skeletons[0].bones.find((b) => b.name === name).getTransformNode();
        return { node: b, pos: b.position.clone(), rot: b.rotationQuaternion.clone() };
      };
      const rotor = ["eyebrow1.l", "eyebrow1.r"].map(bone);
      for (const b of rotor) b.node.scaling.setAll(ROTOR_SIZE);
      const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
      const v = {
        i, node, root, body, red: body.material, rotor,
        eyes: ["eyeball.l", "eyeball.r"].map(bone),
        face: new Face(root, this.faces, `copterclashFace${i}`),
      };
      if (i === 0) {
        v.cone = youCone(scene, node);
        v.cone.position.y = CONE_Y;
      }
      return v;
    }

    // ─── Rounds ──────────────────────────────────────────────────────

    enter() {
      this.active = true;
      this.camFx.start();
      document.getElementById("soloHud").textContent = "";
      this._newRound();
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.stick.enable(false);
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
      if (this.active && this.state === "over" && this.overT > OVER_WAIT) this.onAgain ? this.onAgain() : this._newRound();
    }

    // A new round, from its lobby: everyone flying down into the orchard,
    // free to fly about (nobody out) till it starts.
    // What to do, on the card (arena3d.js showBanner): for this screen,
    // and whatever steers it now.
    _how() {
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      return `${NAME}\n${HOW_TO}\n${touch ? GESTURES() : KEYS}`;
    }

    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
      this.overT = 0;
      this.acc = 0;
      this.youOut = false;
      this.px = this.round.x;
      this.stick.enable(this.active);
      for (const p of this.posts) this._hidePost(p);
      paintOffline(this.apples);
      this.apples.forEach((v, i) => {
        const a = this.round.apples[i];
        Object.assign(v, {
          px: a.x, py: a.y, out: false, enterT: -ENTER_GAP * ((i * 3) % N),
          tilt: -LEAN, tiltV: 0, squash: 0, squashV: 0, rotorA: Math.random() * 6, rotorV: ROTOR_IDLE,
          low: a.y, faceName: null, faceHeld: 0, eyeYaw: 0, eyePitch: 0,
        });
        v.node.setEnabled(true);
        v.node.rotation.set(0, 0, 0);
        v.face.set(null);
      });
      this.puffs.hide();
      this._fit();
      C._scatterTrees.call(this);
      this.clouds.scatter();
      if (this.active) showBanner(this._how(), true);
      this._hud();
    }

    // Royale's status line, top left.
    _hud() {
      const el = document.getElementById("hud");
      const left = this.round.left;
      let text = "";
      if (!this.active) text = "";
      else if (this.online) text = this.online.status();
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(this.lobbyT))}`;
      else if (this.state === "play") text = this.youOut ? `you're out · ${left} left` : `${left} apples left`;
      if (el.textContent !== text) el.textContent = text;
    }

    // ─── The view ────────────────────────────────────────────────────

    // How big the view is at the apples' depth, and how far back the camera.
    _fit() {
      const aspect = this.engine.getRenderWidth() / this.engine.getRenderHeight();
      this.viewH = Math.max(VIEW_H, (RIGHT - LEFT + (aspect < 1 ? LOOK_UP : LOOK)) / aspect);
      this.halfW = (this.viewH / 2) * aspect;
      this.camD = this.viewH / 2 / Math.tan(FOV / 2);
      this.camY = (GROUND - BELOW + TOP + ABOVE) / 2; // the play in the middle; a tall screen's more of the field below, sky above
      this.scene.fogStart = this.camD + HAZE[0];
      this.scene.fogEnd = this.camD + HAZE[1];
    }

    // Where the trees go into the sky: just over the top of the play
    // (copter.js SkyFade, from its _buildPosts).
    _skyFadeY() {
      return [TOP + ABOVE + 0.2, TOP + ABOVE + 2.5];
    }

    // The camera's x: the screen's left edge the rules' (this.sx, the
    // round's x as drawn).
    _camX() {
      return (this.sx ?? this.round.x) + LEFT + this.halfW;
    }

    _skyBand() {
      const viewH = 2 * (CLOUD_Z + this.camD) * Math.tan(FOV / 2);
      const halfW = (viewH * this.halfW) / this.viewH;
      const x = this._camX();
      return { left: x - halfW, right: x + halfW, bottom: this.camY - 0.05 * viewH, top: this.camY + viewH / 2, unit: viewH };
    }

    // ─── A frame ─────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      this._fit();
      const r = this.round;
      const keep = () => {
        this.px = r.x;
        for (const v of this.apples) (v.px = r.apples[v.i].x), (v.py = r.apples[v.i].y);
      };
      if (this.online) this.online.update(dt);
      else if (this.state !== "left") {
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          keep();
          const s = this.stick.read();
          const keys = this.stick.keys;
          const you = [{ x: s.x, b: s.button || keys.has("KeyW") || keys.has("ArrowUp") }];
          if (this.state === "lobby") r.lobby(you);
          else r.step(this.state === "play" ? you : []);
          this._events();
        }
        if (this.state === "lobby") {
          this.lobbyT -= dt;
          if (this.active) showBanner(this.lobbyT > HOW_GONE ? this._how() : "", true); // (put away just before it starts)
          if (this.lobbyT <= 0) {
            r.start();
            this.state = "play";
            this.goT = GO_T;
            if (this.active) showBanner("go!");
          }
        } else if (this.goT > 0 && (this.goT -= dt) <= 0 && this.active && this.state === "play") showBanner("");
        if (this.state === "over") this.overT += dt;
      }
      const alpha = this.acc / DT;
      this.sx = lerp(this.px, r.x, alpha);
      this._drawOrchard(dt);
      this._drawPosts();
      for (const v of this.apples) this._drawApple(v, dt, alpha);
      this.puffs.update(dt);
      this._hud();
      this.tags.update(this.apples.map((v) => (this.active && !v.out && v.enterT >= ENTER_TIME ? this.spots[v.i].set(v.node.position.x, v.node.position.y - APPLE_R * SIZE - 0.15, 0) : null)));
      // The rotors' wind flattening the grass under an apple low over it.
      this.grass.press(this.apples.map((v) => !v.out && v.node.position.y - HIT_R - GROUND < DOWNWASH && { x: v.node.position.x, y: GROUND, z: 0, r: 2 }));
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "flap") {
          v.rotorV = ROTOR_FAST;
          v.squash = SQUASH_KICK;
          v.squashV = 0;
          v.tiltV += WOBBLE;
        } else if (e.type === "bump") {
          // The one under squashed, a puff between them; yours in it, a knock and a buzz.
          const w = this.apples[e.j];
          const k = Math.min(1, (e.v || 3) / 8);
          w.squash = SQUASH_KICK * (0.6 + 0.6 * k);
          w.squashV = 0;
          w.tiltV -= WOBBLE * k;
          if (e.v > 3) w.hurt = 0.4;
          const a = r.apples[e.i], b = r.apples[e.j];
          if (e.v > 3) this.puffs.puff((a.x + b.x) / 2, (a.y + b.y) / 2, -0.5, 0.25, 0.4 + 0.6 * k, 0.25).rotation.x = Math.PI / 2; // (facing you)
          if (e.i === 0 || e.j === 0) {
            this.camFx.kick((e.j === 0 ? 0.02 : 0.01) * (0.5 + k));
            navigator.vibrate?.(e.j === 0 ? 30 : 12);
          }
        } else if (e.type === "out") {
          v.spin = SPIN;
          if (e.i === 0) {
            this.youOut = true;
            this.stick.enable(false);
            this.camFx.jolt.start();
          }
        } else if (e.type === "burst") {
          const a = r.apples[e.i];
          this._gone(v);
          this.burst.burst({ center: new V3(a.x, GROUND + 0.3, 0), colour: v.colour, ...PARTY3D.BURST, gravity: -GRAVITY });
          this.puffs.puff(a.x, GROUND + 0.05, 0, 0.4, 2.5, 0.7);
          if (e.i === 0) navigator.vibrate?.([40, 50, 70]);
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active) showBanner(wonWords(e.i === 0 ? "you win" : `${NameTags.nameOf(e.i)} wins`));
        }
      }
      r.events.length = 0;
    }

    // An apple gone for the rest of the round.
    _gone(v) {
      v.node.setEnabled(false);
      v.out = true;
    }

    // The camera, the field and its grass, the trees behind, the clouds:
    // as copter.js's _draw.
    _drawOrchard(dt) {
      const cam = this.camera;
      const camX = this._camX();
      cam.position.set(camX, this.camY, -this.camD);
      cam.rotation.set(0, 0, 0);
      this.camFx.apply(cam, dt, this.clock);
      this.field.position.set(camX, GROUND - 20, (FIELD_D + NEAR) / 2);
      this.ceiling.position.set(camX, TOP + ABOVE + 50, -1);
      const first = Math.round(camX / GRASS_TILE) - GRASS_TILES / 2;
      this.grass.meshes.forEach((m, i) => {
        const t = first + ((((i >> 1) - first) % GRASS_TILES) + GRASS_TILES) % GRASS_TILES;
        // (Only when it moves on: a grass mesh moved, even to where it was, has
        // its thousands of blades' bounds worked out again.)
        if (m.position.x !== t * GRASS_TILE || m.position.y !== GROUND || m.position.z !== 0) m.position.set(t * GRASS_TILE, GROUND, 0);
      });
      this.grass.update(dt, -1.1 - 0.5 * Math.sin(0.3 * this.clock));
      this.clouds.update(dt, -1);
      const reach = (this.halfW * (this.camD + TREE_Z)) / this.camD;
      const last = Math.max(...this.trees.map((t) => t.position.x));
      for (const t of this.trees) {
        t.position.y = GROUND;
        t.position.z = TREE_Z;
        if (t.position.x < camX - reach - 12) t.position.x = Math.max(last, camX + reach + 12) + lerp(TREE_GAP[0], TREE_GAP[1], Math.random());
      }
    }

    // Each of the rules' posts on one of copter.js's (by its number: there
    // are never as many as those at once), as copter.js _addPost places them.
    _drawPosts() {
      const shown = new Set();
      for (const p of this.round.posts) {
        const post = this.posts[p.id % this.posts.length];
        shown.add(post);
        if (post.on && post.id === p.id) continue;
        Object.assign(post, { on: true, id: p.id });
        post.trunk.position.set(p.x, p.gapY - p.gapH / 2, 0);
        post.limb.position.set(p.x, p.gapY + p.gapH / 2, 0);
        post.trunk.scaling.setAll(p.sizes[0]);
        post.limb.scaling.setAll(p.sizes[1]);
        post.trunk.setEnabled(true);
        post.limb.setEnabled(true);
      }
      for (const post of this.posts) if (post.on && !shown.has(post)) this._hidePost(post);
    }

    _drawApple(v, dt, alpha) {
      if (v.out) return;
      const r = this.round;
      const a = r.apples[v.i];
      const knocked = a.state !== "fly";
      let x = lerp(v.px, a.x, alpha);
      let y = lerp(v.py, a.y, alpha);
      // Flying down into place, as the lobby begins.
      if (v.enterT < ENTER_TIME) {
        v.enterT += dt;
        const f = clamp(v.enterT / ENTER_TIME, 0, 1);
        y = lerp(this.camY + this.viewH / 2 + 2, y, 1 - (1 - f) ** 3);
      }
      // The rotor: whirring faster with each beat, easing back; still once it's knocked.
      v.rotorV += ((knocked ? 0 : ROTOR_IDLE) - v.rotorV) * (1 - Math.exp(-(knocked ? 1 : ROTOR_EASE) * dt));
      v.rotorA += v.rotorV * dt;
      const turn = BABYLON.Quaternion.RotationAxisToRef(Y, v.rotorA, TURN);
      for (const b of v.rotor) {
        b.pos.rotateByQuaternionToRef(turn, b.node.position);
        turn.multiplyToRef(b.rot, b.node.rotationQuaternion); // (each bone's own, from the model)
      }
      // Squash and stretch: a spring, kicked flat by each beat.
      const want = -STRETCH * clamp(a.vy / FLAP_V, 0, 1);
      v.squashV += (220 * (want - v.squash) - 14 * v.squashV) * dt;
      v.squash += v.squashV * dt;
      // Leaning forward as it flies, back as it climbs, into its way along;
      // tumbling once it's knocked.
      if (knocked) v.tilt += (v.spin || SPIN) * dt;
      else {
        const lean = -LEAN + LEAN_V * a.vy - LEAN_X * a.vx;
        v.tiltV += (90 * (lean - v.tilt) - 7 * v.tiltV) * dt;
        v.tilt += v.tiltV * dt;
      }
      const s = v.squash;
      v.node.position.set(x, y, 0);
      v.node.rotation.z = v.tilt;
      v.node.scaling.set(1 + 0.6 * s, 1 - 0.7 * s, 1 + 0.6 * s);
      if (v.cone) v.cone.setEnabled(!knocked);
      if (v.cone) v.cone.position.y = CONE_Y + 0.15 * Math.sin(this.clock * 4);
      this._face(v, a, dt);
      this._eyes(v, a, dt);
    }

    _face(v, a, dt) {
      const r = this.round;
      v.faceHeld += dt;
      v.hurt = (v.hurt || 0) - dt;
      if (a.vy <= 0) v.low = a.y;
      let want = null;
      if (a.state !== "fly") want = "grimace";
      else if (r.over && v.i === r.winner) want = "elated";
      else if (v.enterT < ENTER_TIME) want = "woah";
      else if (v.hurt > 0 || a.near < FACE_NEAR) want = "grimace";
      else if (a.y - HIT_R - GROUND < FACE_LOW && a.vy < 0) want = "frown";
      else if (a.vy > 0 && a.y - v.low > FACE_RISE) want = "o";
      else if (a.vy < -FACE_FALL) want = "woah";
      if (want !== v.faceName && v.faceHeld >= FACE_MIN_HOLD) {
        v.faceName = want;
        v.faceHeld = 0;
        v.face.set(want);
      }
    }

    // The eyes on the next gap; knocked, rolling in a daze.
    _eyes(v, a, dt) {
      if (a.state !== "fly") {
        const t = DAZE * this.clock;
        v.eyes.forEach((e, k) => {
          const gaze = BABYLON.Quaternion.FromEulerAnglesToRef(EYE_PITCH * Math.sin(t), (k ? -1 : 1) * EYE_YAW * Math.cos(t), 0, GAZE);
          gaze.multiplyToRef(e.rot, e.node.rotationQuaternion);
        });
        return;
      }
      let next = null;
      for (const p of this.round.posts) if (p.x > a.x - 1 && (!next || p.x < next.x)) next = p;
      const pitch = next ? -EYE_PITCH * clamp((next.gapY - a.y) / Math.max(2, next.x - a.x), -1, 1) : 0;
      const f = 1 - Math.exp(-7 * dt);
      v.eyeYaw = lerp(v.eyeYaw, EYE_YAW, f);
      v.eyePitch = lerp(v.eyePitch, pitch, f);
      const gaze = BABYLON.Quaternion.FromEulerAnglesToRef(v.eyePitch, v.eyeYaw, 0, GAZE);
      for (const e of v.eyes) gaze.multiplyToRef(e.rot, e.node.rotationQuaternion);
    }
  }

  Object.assign(CopterClash, { Mode: CopterClashMode, NAME, HOW_TO });
})();
