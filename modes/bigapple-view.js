// Big Apple's drawing: the stage side on, the apples, the Big Apple and its
// telegraphs, and the camera (modes/bigapple.js has the rules). Needs
// common.js, grass.js, arena3d.js, sliceBurst.js and bigapple.js, and (by
// the time it's played) royale-views.js's PLATFORM_D and barkSide and
// royale-hud.js's COLUMN_* (Branch Climber's tree); adds the game to
// window.BigApple.

(function () {
  "use strict";

  const { Rules } = BigApple;
  const { Round, DT, N, LEAD, STAGE, BR, CR, SKY, WAVE_H, pose, waveX, CORE } = Rules;
  const { C } = CORE;
  const FOOT = C.APPLE_FOOT;

  const NAME = "big apple";
  const HOW_TO = "the big apple wants you squashed!\ndodge its slams, hop its shockwaves,\nhold to jump high over its roll";
  const KEYS = "A/D or arrows to move · Space: tap to hop, hold to jump higher";
  const GESTURES = "drag to move · tap to hop · hold and let go to jump high"; // on a touch screen (arena3d.js Stick)
  const { GO_T, OVER_WAIT } = PARTY3D.T;
  // Seen nearly flat, as Branch Climber is (its camera's orthographic; this
  // one's narrow, so the shared shake and fall-in still work).
  const FOV = 0.4;
  const PITCH = 0.05; // the camera, looking down this far (radians)
  const VIEW = { x: 12.6, bottom: -1, top: 11.6 }; // what it keeps in sight (the names under the ground's apples too)
  const Z_BACK = 0.9; // the telegraphs, just behind the apples (shading the grass behind them; the Big Apple through them)
  const BOSS_Z = 1.2; // the Big Apple, a little behind the apples (so one beside it isn't hidden)
  const BOSS_K = (2 * BR) / 1.77; // the Big Apple: apple.glb this many times over (as wide as it crushes)
  // The apples falling in as the round counts in (online3d.js's _fall).
  const FALL_FROM = 10;
  const FALL_G = 40;
  const FALL_GAP = 0.12;
  const FALL_WAIT = 30;
  // The camera shaken as the Big Apple lands, by how hard: a slam, a
  // stomp's hop, the hop to a roll's edge.
  const SHAKE = { slam: 0.035, stomp: 0.02, roll: 0.012 }; // (radians: as much of the screen as at a wider view's 0.06, 0.035, 0.02)
  const BUZZ = { slam: 40, stomp: 20, roll: 10 };
  const lerp = (a, b, t) => a + (b - a) * t;
  // Branch Climber's lobby, seen side on: the ground's top (from FRONT back
  // to BACK) under the apples, grass in front of them and a row behind;
  // its tree far back; its clouds farther.
  const FRONT = -1.2; // (the blades in front, from here to 1.3 nearer)
  const BACK = 2.6;
  const CLOUD_Z = 130;
  const CLOUD_W = [2.5, 9]; // as royale.js's, for a view 2 * CAMERA_HALF_HEIGHT tall
  const CLOUD_SPEED = [0.35, 1.5];
  // Grass in tufts of 3 (grass.js), lush for a few triangles: under the
  // ground's front edge, in few pieces (each a few pixels from here), and
  // in more where they're seen against the apples: a row behind them, and a
  // fringe along the front edge their feet sink into.
  const GRASS_PER = 80; // tufts to a unit of the ground's front, each way
  const GRASS_BEHIND = 44; // to a unit along the row behind
  const GRASS_FRINGE = 40; // to a unit along the fringe
  const GRASS_MOST = 6000;
  const PLATFORM_Z = 0.5; // the platforms' middle, just behind the apples
  const TRUNK_D = 2; // the trunks at the stage's ends
  // The telegraphs: a shade, as Timber!'s falling trees cast, deepening as
  // the moment nears.
  const SHADE = new BABYLON.Color3(0.12, 0.05, 0.02);

  class BigAppleMode {
    static async create(engine, canvas) {
      const m = new BigAppleMode(engine, canvas);
      await m._init();
      return m;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby (the 3-2-1, everyone falling in) → play → over; left, once you've gone
      this.camFx = new CamFx();
      this.stick = new Stick(canvas, { hold: true });
      this.clock = 0;
      this.acc = 0;
      this.fallT = 0;
      this.spots = Array.from({ length: N }, () => new V3());
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", new V3(0, 6, -40), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.5;
      this.camera.maxZ = 400;
      this.faces = loadFaces(scene);
      this.burst = new AppleSliceBurstEffect(scene);
      this.tags = new NameTags(scene, this.camera, N);
      const load = (file) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", file, scene);
      const [apple, tree] = await Promise.all([load("apple.glb"), load("treecolumn.glb"), this.burst.preload()]);
      this._buildStage(tree);
      this._buildMarks();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));
      this._buildBoss(apple);
      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      this.quality = new Quality([() => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.bigApple = this; // handy for debugging in the console
    }

    // The stage, as Branch Climber's lobby: grassy ground, its tree far
    // back (the trunk, and the canopy's bottom and top), clouds; a bark
    // trunk at either end, and the platforms as its branches between.
    _buildStage(tree) {
      const scene = this.scene;
      const top = BABYLON.MeshBuilder.CreateGround("ground", { width: 200, height: BACK - FRONT }, scene);
      top.position.z = (BACK + FRONT) / 2;
      top.material = Grass.soil(scene);
      top.isPickable = false;
      const front = BABYLON.MeshBuilder.CreatePlane("front", { width: 200, height: 40 }, scene);
      front.position.set(0, -20, FRONT);
      const fm = flatMaterial(scene, "frontMat", GRASS_SOIL);
      fm.emissiveColor = fm.diffuseColor.scale(0.3);
      front.material = fm;
      front.isPickable = false;
      this._buildTree(tree);
      const bark = tree.materials.find((m) => /bark/.test(m.name));
      for (const side of [-1, 1]) {
        const trunk = BABYLON.MeshBuilder.CreateCylinder("trunk", { height: 80, diameter: TRUNK_D, tessellation: 12, faceUV: barkSide(80, TRUNK_D) }, scene);
        trunk.position.set(side * (C.APPLE_X_LIMIT + 1.1), 38, 0.3);
        trunk.material = bark;
        trunk.isPickable = false;
      }
      for (const s of STAGE) {
        if (s.ground) continue;
        const b = BABYLON.MeshBuilder.CreateCylinder("ledge", { height: s.w, diameter: PLATFORM_D, tessellation: 12, faceUV: barkSide(s.w, PLATFORM_D) }, scene);
        b.rotation.z = Math.PI / 2;
        b.position.set(s.x, s.top - PLATFORM_D / 2, PLATFORM_Z); // its top where the rules have it
        b.material = bark;
        b.isPickable = false;
      }
      this.clouds = new Clouds(scene, { band: () => this.sky, z: CLOUD_Z, widths: CLOUD_W, speeds: CLOUD_SPEED, margin: 0.5 });
      this._aim(0);
      this.clouds.scatter();
      this._sow();
    }

    // Branch Climber's tree (royale-hud.js _buildColumn), whole as in its
    // lobby: its far half without the leaves inside (the canopy's dark
    // skin shows through instead), its near half's leaves mirrored through
    // the cut, and only its bottom and top (not the repeating middle). The
    // leaves, seen from afar, each in a few triangles (lightLeaves).
    _buildTree(c) {
      const scene = this.scene;
      c.addAllToScene();
      const column = new BABYLON.TransformNode("column", scene);
      column.rotation.y = Math.PI; // its open side to the camera
      const root = c.rootNodes[0];
      root.parent = column;
      for (const m of c.materials) {
        m.backFaceCulling = false;
        m.twoSidedLighting = true;
      }
      for (const n of root.getChildren().filter((n) => /tile$/.test(n.name))) n.dispose(false, false);
      const front = new BABYLON.TransformNode("columnFront", scene);
      front.parent = column;
      front.scaling.z = -1;
      const frontRoot = new BABYLON.TransformNode("columnFrontRoot", scene);
      frontRoot.parent = front;
      frontRoot.scaling.copyFrom(root.scaling);
      frontRoot.rotationQuaternion = root.rotationQuaternion && root.rotationQuaternion.clone();
      for (const n of root.getChildren().filter((n) => n.name.startsWith("column_front_"))) n.parent = frontRoot;
      for (const r of [root, frontRoot]) r.getChildren().find((n) => /top$/.test(n.name)).position.y = COLUMN_BASE_H;
      const leaves = (r) => r.getChildMeshes(false).filter((m) => m.material && m.material.name === "leaf_painted");
      for (const m of leaves(root)) m.setEnabled(false);
      lightLeaves({ meshes: leaves(frontRoot) });
      for (const m of column.getChildMeshes(false)) m.isPickable = false;
      this.tree = column;
    }

    // Grass, as Branch Climber's lobby's (royale.js _buildLobby): blades in
    // front of the apples, their tips no higher than the ground, down to
    // the bottom of the view; a fringe along the ground's front edge, the
    // apples' feet in it; a row on the ground behind them. Sown again for a
    // new shape of screen.
    _sow() {
      if (this.grass) this.grass.dispose();
      const depth = Math.max(1, -this.viewBottom) + 0.3;
      const reach = this.viewHalfW + 2;
      const across = (n) => Array.from({ length: n }, () => (2 * Math.random() - 1) * reach);
      const behind = Math.round(GRASS_BEHIND * 2 * reach);
      const fringe = Math.round(GRASS_FRINGE * 2 * reach);
      const count = Math.round(Math.min(GRASS_MOST - behind - fringe, GRASS_PER * 2 * reach * depth));
      const blades = new Float32Array(16 * count);
      across(count).forEach((x, i) => {
        const tall = 0.6 + 0.6 * Math.random();
        const down = Math.random() ** 1.4; // 0 just under the top of the ground, 1 at the bottom of the view (thicker up top)
        Grass.blade(blades, i, x, -tall - down * Math.max(0, depth - tall), -1.2 - 1.3 * down, 0.14 + 0.1 * Math.random(), tall);
      });
      this.grass = new Grass(this.scene, blades, { tuft: 3, levels: 1 });
      const row = new Float32Array(16 * behind);
      across(behind).forEach((x, i) => Grass.blade(row, i, x, -0.05, 1.2 + 1.3 * Math.random(), 0.14 + 0.1 * Math.random(), 1.7 * (0.4 + 0.27 * Math.random())));
      this.grass.addLayer(row, 2);
      const edge = new Float32Array(16 * fringe);
      across(fringe).forEach((x, i) => Grass.blade(edge, i, x, -0.05, FRONT + 0.9 * Math.random(), 0.14 + 0.1 * Math.random(), 0.35 + 0.4 * Math.random()));
      this.grass.addLayer(edge, 2);
    }

    resize() {
      this._aim(0);
      this._sow();
    }

    // What's drawn on the stage: a shadow under each apple, and the
    // Big Apple's telegraphs (each a shade just behind the apples, soft at
    // its edges, deepening as the moment nears): a slam's column over its mark, a
    // roll's band along the ground as high as it is, a stomp's strip along
    // the ground as high as its waves; the waves themselves, rings standing
    // across the ground; and the puffs of a landing.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.isVisible = false;
      const soft = new BABYLON.DynamicTexture("softEdge", { width: 64, height: 64 }, scene, false);
      const ctx = soft.getContext();
      const img = ctx.createImageData(64, 64);
      const edge = (u) => Math.min(1, Math.min(u, 1 - u) / 0.22) ** 1.5;
      for (let i = 0; i < 64 * 64; i++) {
        img.data.set([255, 255, 255, 255 * edge(((i % 64) + 0.5) / 64) * edge((Math.floor(i / 64) + 0.5) / 64)], 4 * i);
      }
      ctx.putImageData(img, 0, 0);
      soft.update();
      soft.hasAlpha = true;
      const warn = (name) => {
        const mesh = BABYLON.MeshBuilder.CreatePlane(name, { size: 1 }, scene);
        const mat = new BABYLON.StandardMaterial(`${name}Mat`, scene);
        mat.disableLighting = true;
        mat.emissiveColor = SHADE;
        mat.opacityTexture = soft;
        mat.alpha = 0;
        mesh.material = mat;
        mesh.isPickable = false;
        mesh.setEnabled(false);
        return mesh;
      };
      this.column = warn("slamColumn");
      this.band = warn("rollBand");
      this.strip = warn("stompStrip");
      this.mark = blobShadow(scene); // the slam's shadow on the ground
      this.mark.scaling.setAll(CR / 0.85);
      this.mark.material = this.mark.material.clone("markMat");
      this.mark.setEnabled(false);
      const ring = BABYLON.MeshBuilder.CreateTorus("wave", { diameter: 1.6, thickness: 0.3, tessellation: 16 }, scene);
      const wm = new BABYLON.StandardMaterial("waveMat", scene);
      wm.disableLighting = true;
      wm.emissiveColor = new BABYLON.Color3(1, 0.93, 0.75);
      wm.alpha = 0.85;
      ring.material = wm;
      ring.rotation.z = Math.PI / 2; // (standing across the ground, its hole along x)
      ring.isPickable = false;
      ring.setEnabled(false);
      this.waveMeshes = Array.from({ length: 12 }, (_, i) => {
        const w = ring.clone(`wave${i}`);
        w.setEnabled(false);
        return w;
      });
      this.puffs = new Puffs(scene, 8, 20);
    }

    // An apple: the model (squashed from its feet, as the rules squash it),
    // its own face, its shadow; yours with the yellow cone over it.
    _addApple(container, i) {
      const rig = rigApple(this.scene, container, "ba", i);
      const v = {
        i, ...rig,
        face: new Face(rig.root, this.faces, `baFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`baShadow${i}`), { rotation: new V3(Math.PI / 2, 0, 0) }),
        px: 0, pz: 0, py: 0, turn: 0, hurt: 0, out: false, flat: -1,
      };
      if (i === 0) v.cone = youCone(this.scene, v.node);
      return v;
    }

    // The Big Apple: apple.glb BOSS_K times over, frowning, turned about its
    // middle as it rolls (its model hung under a node there).
    _buildBoss(container) {
      const rig = rigApple(this.scene, container, "bigApple", 0, { idle: false });
      rig.node.scaling.setAll(BOSS_K);
      rig.squash.position.y = -BR / BOSS_K; // (its feet under its middle: the node's at its middle)
      this.boss = {
        ...rig,
        face: new Face(rig.root, this.faces, "bigAppleFace"),
        shadow: Object.assign(this.shadow.createInstance("bigAppleShadow"), { rotation: new V3(Math.PI / 2, 0, 0) }),
        spin: 0, x: 0, mood: null, moodT: 0, land: Infinity, at: null,
      };
      this.boss.shadow.scaling.setAll(BR / 0.85);
      this.boss.face.set("frown");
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

    // A new round, counting in as everyone falls onto the stage.
    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this.state = "lobby";
      this.acc = 0;
      this.fallT = 0;
      this.goT = 0;
      this.overT = 0;
      this.youOut = false;
      this.bossT = this.round.t;
      this.stick.enable(false);
      paintOffline(this.apples);
      this.apples.forEach((v) => {
        const a = this.round.apples[v.i];
        Object.assign(v, { px: a.x, py: a.y, pz: 0, prevX: a.x, prevY: a.y, hurt: 0, out: false, flat: -1, turn: -0.5 * a.facing });
        v.node.setEnabled(true);
        v.shadow.setEnabled(true);
        v.face.set(null);
        v.squash.scaling.setAll(1);
      });
      Object.assign(this.boss, { spin: 0, mood: null, moodT: 0, land: Infinity, at: null });
      this.boss.face.set("frown");
      this.puffs.hide();
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      if (this.active && !this.online) showBanner(`${NAME}\n${HOW_TO}\n${touch ? GESTURES : KEYS}`, true);
      this._hud();
    }

    _hud() {
      const el = document.getElementById("hud");
      const left = this.round.left;
      let text = "";
      if (!this.active) text = "";
      else if (this.online) text = this.online.status();
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(-this.round.t))}`;
      else if (this.state === "play") text = this.youOut ? `you're out · ${left} left` : `${left} apples left`;
      if (el.textContent !== text) el.textContent = text;
    }

    // ─── A frame ─────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      this.fallT += dt;
      this.clouds.update(dt);
      this.grass.update(dt, 1.2 + 0.8 * Math.sin(0.3 * this.clock)); // a breeze, rising and falling (royale.js's)
      const r = this.round;
      if (this.online) this.online.update(dt); // the server's round (online3d.js); it sets each view's px, py
      else if (this.state !== "left") {
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          const s = this.stick.read();
          for (const v of this.apples) (v.prevX = r.apples[v.i].x), (v.prevY = r.apples[v.i].y);
          r.step(this.state === "play" ? [{ x: s.x, z: s.y, button: s.button }] : []);
          this._events();
        }
        const f = this.acc / DT;
        for (const v of this.apples) {
          const a = r.apples[v.i];
          v.px = lerp(v.prevX, a.x, f);
          v.py = lerp(v.prevY, a.y, f) + this._fall(v.i);
        }
        this.bossT = r.t + f * DT;
        if (this.state === "lobby") {
          if (!this.stick.on && this.active && this._fall(0) === 0 && !this.youOut) this.stick.enable(true);
          if (r.t >= 0) {
            this.state = "play";
            this.goT = GO_T;
            if (this.active) showBanner("go!");
          }
        } else if (this.goT > 0 && (this.goT -= dt) <= 0 && this.active && this.state === "play") showBanner("");
        if (this.state === "over") this.overT += dt;
      }
      for (const v of this.apples) this._drawApple(v, dt);
      this._drawBoss(dt);
      this.puffs.update(dt);
      this._aim(dt);
      this._hud();
      this.tags.update(this.apples.map((v) => (this.active && !v.out && v.node.position.y < 20 ? this.spots[v.i].set(v.node.position.x, v.node.position.y - 0.1, 0) : null)));
      // The grass gives way round the feet of the apples standing in it.
      this.grass.press(this.apples.map((v) => !v.out && v.node.position.y < 0.4 && { x: v.node.position.x, y: 0, z: 0, r: 0.9 }), true);
    }

    // How high over its place apple i is drawn as the round counts in:
    // each dropping from the sky in turn (offline; online3d.js does it
    // online, as `fall`).
    _fall(i) {
      if (this.round.t >= 0) return 0;
      const t = this.fallT - FALL_GAP * ((i * 3) % N);
      if (t < 0) return FALL_WAIT;
      return Math.max(0, FALL_FROM - 0.5 * FALL_G * t * t);
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "stomp") {
          const w = this.apples[e.j];
          if (w) w.hurt = 0.7;
          if (e.j === 0) navigator.vibrate?.(25);
        } else if (e.type === "crush") {
          // Flattened where it was caught, then into slices.
          v.flat = 0;
          v.face.set("woah");
          this.boss.mood = "elated";
          this.boss.moodT = 0.6;
          if (e.i === 0) {
            this.youOut = true;
            this.stick.enable(false);
            this.camFx.jolt.start();
          }
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active && !this.online) showBanner(wonWords(e.i === 0 ? "you win" : `${NameTags.nameOf(e.i)} wins`));
        }
      }
      r.events.length = 0;
    }

    _drawApple(v, dt) {
      const r = this.round;
      const a = r.apples[v.i];
      if (v.out) return;
      const x = v.px;
      const y = v.py - FOOT; // (the model's origin is its feet)
      if (v.flat >= 0) {
        // Crushed: a pancake a moment, then slices.
        v.flat += dt;
        v.squash.scaling.set(1.7, 0.15, 1.7);
        v.node.position.set(x, Math.max(0, Math.min(y, v.node.position.y)), 0);
        if (v.flat > 0.5) {
          this.burst.burst({ center: new V3(x, Math.max(0.6, y + 0.4), 0), colour: v.colour, ...PARTY3D.BURST });
          v.out = true;
          v.node.setEnabled(false);
          v.shadow.setEnabled(false);
        }
        return;
      }
      v.node.position.set(x, y, 0);
      // Turned three quarters the way it's going, its face to the camera.
      v.turn += (-0.75 * a.facing - v.turn) * (1 - Math.exp(-10 * dt));
      v.yaw.rotation.y = v.turn;
      v.squash.scaling.set(a.scaleX, a.scaleY, a.scaleX);
      // Its shadow on whatever's under it.
      let floor = 0;
      for (const s of STAGE) if (s.top <= y + 0.05 && Math.abs(x - s.x) < s.w / 2 && s.top > floor) floor = s.top;
      v.shadow.position.set(x, floor + 0.03, 0);
      v.shadow.scaling.setAll(Math.max(0.3, 1 - (y - floor) * 0.1));
      v.shadow.setEnabled(y < 25);
      if (v.cone) v.cone.position.y = 2.2 + 0.15 * Math.sin(this.clock * 4);
      // Its face: hurt, winning, worried as the Big Apple comes for it, up high.
      v.hurt -= dt;
      const b = this.bossPose;
      let face = null;
      if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0) face = "grimace";
      else if (b && (b.harm || b.wind > 0.3) && Math.abs(b.x - x) < CR + 2.5) face = "o";
      else if (!a.grounded && a.vy < -8) face = "woah";
      v.face.set(face);
      if (r.over && v.i === r.winner) v.squash.position.y = 0.6 * Math.abs(Math.sin(this.clock * 7)); // a hop for joy
      else v.squash.position.y = 0;
    }

    // The Big Apple where the rules have it at bossT (online, your own
    // apple's time: online3d.js's part sets it), with its telegraph, its
    // waves, and a shake of every screen as it lands.
    _drawBoss(dt) {
      const r = this.round;
      const at = r.attack;
      const t = this.bossT;
      const p = (this.bossPose = pose(at, t));
      const B = this.boss;
      // Rolling: turned as far as it's gone.
      if (p.rolling) B.spin -= (p.x - B.x) / BR;
      B.x = p.x;
      // Winding up: squashed down, and shaking as it's about to go.
      const wind = at.kind === "stomp" || (at.kind === "roll" && !p.rolling && p.land < Infinity) ? p.wind : 0;
      const sq = 1 - 0.18 * wind * (p.harm || p.rolling ? 0 : 1);
      const shake = wind > 0 && wind < 1 ? 0.08 * wind * Math.sin(this.clock * 50) : 0;
      B.node.position.set(p.x + shake, p.y - BR * (1 - sq), BOSS_Z);
      B.lean.rotation.z = B.spin;
      B.lean.scaling.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
      B.shadow.position.set(p.x, 0.04, BOSS_Z);
      B.shadow.scaling.setAll((BR / 0.85) * Math.max(0.3, 1 - (p.y - BR) * 0.05));
      // Its face: a frown, always; a moment of something else (a grimace
      // as it starts an attack, glee as it gets someone) and back.
      if (B.at !== at) {
        B.at = at;
        if (at.kind !== "rest") (B.mood = "grimace"), (B.moodT = 0.35);
      }
      B.moodT -= dt;
      B.face.set(B.moodT > 0 && B.mood ? B.mood : "frown");
      // Landing: every screen shaken, as hard as it landed.
      if (p.land < 0.2 && !(p.land >= B.land)) {
        const kind = at.kind === "slam" ? "slam" : at.kind === "stomp" ? "stomp" : "roll";
        this.camFx.kick(SHAKE[kind]);
        if (this.active && this.state !== "left") navigator.vibrate?.(BUZZ[kind]);
        this.puffs.puff(p.x, 0.05, 0.4, BR, BR * (kind === "slam" ? 2 : 1.2), 0.6);
      }
      B.land = p.land;
      this._telegraph(at, p, t);
    }

    _telegraph(at, p, t) {
      const s = t - at.t0;
      const show = (mesh, on, alpha) => {
        mesh.setEnabled(on);
        if (on) mesh.material.alpha = alpha;
      };
      const pulse = (u) => (0.25 + 0.35 * u) * (0.8 + 0.2 * Math.sin(this.clock * (10 + 20 * u)));
      const slam = at.kind === "slam" && s < at.tele + Rules.FALL && !this.round.over;
      show(this.column, slam, pulse(p.wind));
      show(this.mark, slam, 0.25 + 0.35 * p.wind);
      if (slam) {
        this.column.position.set(at.x1, 7, Z_BACK);
        this.column.scaling.set(2 * CR, 16, 1);
        this.mark.position.set(at.x1, 0.05, 0.4);
        this.mark.scaling.setAll((CR / 0.85) * (0.4 + 0.6 * p.wind));
      }
      const roll = at.kind === "roll" && (s < at.tele || p.rolling) && !this.round.over;
      show(this.band, roll, p.rolling ? 0.45 : 0.1 + pulse(p.wind));
      if (roll) {
        this.band.position.set(0, BR, Z_BACK);
        this.band.scaling.set(2 * C.APPLE_X_LIMIT + 2, 2 * BR, 1);
      }
      const stomp = at.kind === "stomp" && s < at.tele + (at.n - 1) * Rules.STOMP_GAP + 0.2 && !this.round.over;
      show(this.strip, stomp, pulse(p.wind));
      if (stomp) {
        this.strip.position.set(0, WAVE_H, Z_BACK); // (up past the grass behind, its soft edges past the waves')
        this.strip.scaling.set(2 * C.APPLE_X_LIMIT + 2, 2 * WAVE_H + 0.4, 1);
      }
      // The waves on their way (at the same time as the Big Apple).
      const waves = this.round.waves.filter((w) => t >= w.t0 && Math.abs(waveX(w, t)) < Rules.WAVE_END);
      this.waveMeshes.forEach((mesh, k) => {
        const w = waves[k];
        mesh.setEnabled(!!w);
        if (w) {
          mesh.position.set(waveX(w, t), 0.1, FRONT - 0.1); // (in front of the grass the apples stand in)
          const grow = Math.min(1, (t - w.t0) / 0.15);
          mesh.scaling.set(grow, grow, grow);
        }
      });
    }

    // The camera: fixed, side on, back far enough to see the whole stage
    // (its width, its top platform) on this screen; shaken by landings.
    // The tree and the clouds kept to it: each as big on the screen, the
    // tree's foot on the ground's back edge, as Branch Climber's lobby has
    // them (seen square on, there).
    _aim(dt) {
      const cam = this.camera;
      const aspect = this.engine.getAspectRatio(cam);
      const tanV = Math.tan(FOV / 2);
      const halfH = (VIEW.top - VIEW.bottom) / 2;
      const D = Math.max(halfH / tanV, VIEW.x / (tanV * aspect));
      const cy = (VIEW.top + VIEW.bottom) / 2;
      // On a tall screen there's sky to spare: the stage kept to the lower part of it.
      const spare = D * tanV - halfH;
      cam.position.set(0, cy + spare * 0.8 + D * Math.sin(PITCH), -D * Math.cos(PITCH));
      cam.rotation.set(PITCH, 0, 0);
      // What's seen at the stage (z 0).
      this.viewHalfW = D * tanV * aspect;
      this.viewBottom = VIEW.bottom - 0.2 * spare;
      const viewTop = VIEW.top + 1.8 * spare;
      // z back, as much bigger than at the ground's back edge as it is farther.
      const { y, z } = cam.position;
      const far = (zb) => (zb - z) / (BACK - z);
      const k = far(COLUMN_Z);
      this.tree.position.set(0, y - y * k, COLUMN_Z);
      this.tree.scaling.setAll(((VIEW.x + 3) / COLUMN_R) * k);
      const kc = far(CLOUD_Z);
      this.sky = { left: -this.viewHalfW * kc, right: this.viewHalfW * kc, bottom: y - y * kc, top: y + (viewTop - y) * kc, unit: (kc * (viewTop - this.viewBottom)) / (2 * C.CAMERA_HALF_HEIGHT) };
      this.camFx.apply(cam, dt, this.clock);
    }
  }

  Object.assign(BigApple, { Mode: BigAppleMode, NAME, HOW_TO });
})();
