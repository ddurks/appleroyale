// Timber!'s drawing: the clearing, the trees, the apples and the camera
// (modes/timber.js has the rules and the game's description). Needs
// common.js, grass.js, sliceBurst.js, arena3d.js and timber.js; adds the
// game to window.Timber.

(function () {
  "use strict";

  const { Rules } = window.Timber;
  const { STEP, N, BODY_R, CLEAR_R, RING_R, SPOTS, CANOPY, LOG, FALL_T, SINK_T, GROW_T, COUNTDOWN, UNDER, Round, Bot, shade, K, TREE_SCALE } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "Timber!";
  const HOW_TO = "Dodge the falling trees: watch for their shadows\nJump the rolling logs";
  const KEYS = "WASD or arrows to move · Space to jump";
  const GESTURES = "drag to move · tap to jump"; // on a touch screen (arena3d.js Stick)
  const LEVEL_KEY = "appleRoyale.difficulty";
  const LOBBY_TIME = 8; // seconds milling about in the clearing before the first tree shakes (as royale.js)
  const GO_TIME = 0.6; // "GO!" stays up this long (royale.js GO_BANNER_TIME)

  // stump.glb, sawn 3.2 round, flaring to 4.6 at the ground: made the
  // trunk's width (1.3 round, 2.3 at its foot).
  const STUMP_SCALE = 0.47 * TREE_SCALE;
  const LEAF_SCALE = 0.45; // a leaf about an apple long
  const LEAVES = 90; // loose leaves at once, at most

  const FOV = 0.5; // narrow, from far back: the tall trees not looming over the camera
  const PITCH = 1.05; // the camera, tipped down from level (radians)
  const ROOM = CLEAR_R + 0.4; // what it keeps in view round the middle, watching (you're out)
  const VIEW = 5.2 * K; // what it keeps in view round you, playing
  const FOLLOW = CLEAR_R - 0.6 * VIEW; // how far from the middle it follows you
  const WIN_ROOM = 2.4 * K; // the winner's close-up
  const GRASS_TOP = 0.5; // a shadow or a log's track lies over the grass in the clearing
  const VIEW_TOP = 0.74; // and below this much of the way up (the HUD's over the rest)
  const VIEW_BOTTOM = -0.95;
  const DESCEND = 1.1; // seconds coming down from the sky as you come in
  const OVER_WAIT = 1; // before a tap starts again

  const SHADE = [0.16, 0.6]; // a shadow's darkness, first shake to falling
  const SHAKE_FALL = 0.012; // the camera's kick at a crash, at its nearest

  // A model's meshes, added to the scene to be drawn only as instances.
  function sources(container) {
    container.addAllToScene();
    const meshes = container.meshes.filter((m) => m.getTotalVertices() > 0);
    for (const m of meshes) {
      m.isVisible = false;
      m.isPickable = false;
    }
    return meshes;
  }

  // An instance of each of `meshes` under `parent`. The models' own root
  // mirrors z (glTF's handedness); `parent` must too, so the faces wind the
  // same way.
  function instances(meshes, name, parent) {
    for (const m of meshes) {
      const inst = m.createInstance(name);
      inst.parent = parent;
      inst.isPickable = false;
    }
  }

  // A fallen tree's shadow, flat, its foot at the origin, falling along +z:
  // the outline of the rules' capsules, round a point inside both.
  function shadowMesh(scene, name) {
    const t = { bx: 0, bz: 0, dx: 0, dz: 1 };
    const px = 0;
    const pz = 6 * TREE_SCALE; // in the trunk and the canopy both
    const pos = [px, 0, pz];
    const RAYS = 72;
    for (let k = 0; k <= RAYS; k++) {
      const a = (2 * Math.PI * k) / RAYS;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      let lo = 0;
      let hi = 12 * K;
      for (let it = 0; it < 30; it++) {
        const mid = (lo + hi) / 2;
        if (shade(px + cx * mid, pz + cz * mid, t) < 0) lo = mid;
        else hi = mid;
      }
      pos.push(px + cx * lo, 0, pz + cz * lo);
    }
    const indices = [];
    for (let k = 1; k <= RAYS; k++) indices.push(0, k + 1, k);
    const mesh = new BABYLON.Mesh(name, scene);
    const vd = new BABYLON.VertexData();
    vd.positions = pos;
    vd.indices = indices;
    vd.normals = pos.map((_, i) => (i % 3 === 1 ? 1 : 0));
    vd.applyToMesh(mesh);
    mesh.isPickable = false;
    return mesh;
  }

  function darkMaterial(scene, name, alpha) {
    const m = new BABYLON.StandardMaterial(name, scene);
    m.diffuseColor = BABYLON.Color3.Black();
    m.specularColor = BABYLON.Color3.Black();
    m.emissiveColor = new BABYLON.Color3(0.02, 0.04, 0.02);
    m.disableLighting = true;
    m.alpha = alpha;
    m.backFaceCulling = false;
    return m;
  }

  // The grass (tufts, as grass.js has it for a camera looking steeply
  // down): short in the clearing, so feet and shadows show; longer out
  // under the trees; sparser and plainer far off.
  function sowGrass(scene) {
    const grass = Grass.field(scene, { r1: CLEAR_R, tall: [0.25, 0.45] });
    const ring = (r0, r1, per, tall, wide, levels) => {
      const n = Math.round(per * Math.PI * (r1 * r1 - r0 * r0));
      const m = new Float32Array(16 * n);
      for (let i = 0; i < n; i++) {
        const r = Math.sqrt(r0 * r0 + Math.random() * (r1 * r1 - r0 * r0));
        const a = Math.random() * 2 * Math.PI;
        Grass.blade(m, i, r * Math.cos(a), 0, r * Math.sin(a), wide[0] + (wide[1] - wide[0]) * Math.random(), tall[0] + (tall[1] - tall[0]) * Math.random());
      }
      grass.addLayer(m, levels);
    };
    ring(CLEAR_R, RING_R + 10, 2, [0.5, 0.95], [0.16, 0.24], 2); // mostly under the trees: fewer, plainer
    ring(RING_R + 10, 80, 0.35, [0.5, 0.9], [0.2, 0.3], 1);
    return grass;
  }

  class Timber {
    static async create(engine, canvas) {
      const game = new Timber(engine, canvas);
      await game._init();
      return game;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.stick = new Stick(canvas);
      this.jolt = new Jolt();
      this.state = "left"; // descend → play → over; left, once you've gone
      this.t = 0;
      this.time = 0;
      this.acc = 0;
      this.shake = 0;
      this.look = null; // where the camera looks, and how far back it is
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("timberCam", V3.Zero(), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.5;
      this.camera.maxZ = 400;

      const ground = BABYLON.MeshBuilder.CreateDisc("ground", { radius: 80, tessellation: 48 }, scene);
      ground.rotation.x = Math.PI / 2;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      this.grass = sowGrass(scene);

      const [apple, tree, leaf, stump] = await Promise.all(
        ["apple", "tosstree", "leaf", "stump"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)),
      );
      this._addTrees(tree);
      this._addStumps(stump);
      this._addLeaves(leaf);
      this._addLogs();
      this._addApples(apple);
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, then fewer pixels, then
      // less grass again.
      this.quality = new Quality([
        () => this.grass.thin(0.5),
        () => this.engine.setHardwareScalingLevel(1.5),
        () => this.grass.thin(0.25),
      ]);
      await new Promise((r) => scene.executeWhenReady(r));
      window.timber = this; // handy for debugging in the console
    }

    // The ring of trees, each an instance of the tree's meshes (one draw for
    // them all, a mesh at a time), on a pivot at its foot to fall about,
    // each turned its own way; and the shadow each lays down before it falls.
    _addTrees(container) {
      const meshes = sources(container);
      this.trees = [];
      for (let i = 0; i < SPOTS; i++) {
        const pivot = new BABYLON.TransformNode(`tree${i}`, this.scene);
        pivot.rotationQuaternion = BABYLON.Quaternion.Identity();
        const body = new BABYLON.TransformNode(`treeBody${i}`, this.scene);
        body.parent = pivot;
        body.rotation.y = Math.random() * 2 * Math.PI;
        instances(meshes, `tree${i}`, body);
        const shadow = shadowMesh(this.scene, `treeShadow${i}`);
        shadow.material = darkMaterial(this.scene, `treeShadowMat${i}`, 0);
        shadow.setEnabled(false);
        this.trees.push({ pivot, body, shadow, sway: Math.random() * 6.28, seen: "" });
      }
    }

    // Low stumps along the open arc (the trees there are long gone), and a
    // stump for each tree, left standing once it's fallen till it grows again.
    _addStumps(container) {
      const meshes = sources(container);
      this.trees.forEach((tv, i) => {
        tv.stump = new BABYLON.TransformNode(`treeStump${i}`, this.scene);
        tv.stump.scaling.set(STUMP_SCALE, STUMP_SCALE, -STUMP_SCALE);
        tv.stump.rotation.y = Math.random() * 6.28;
        tv.stump.setEnabled(false);
        instances(meshes, `treeStump${i}`, tv.stump);
      });
      for (let k = 0; k < 5; k++) {
        const a = -Math.PI / 2 + 0.68 * (k / 2 - 1);
        const node = new BABYLON.TransformNode(`stump${k}`, this.scene);
        node.position.set(RING_R * Math.cos(a), 0, RING_R * Math.sin(a));
        node.scaling.set(STUMP_SCALE, STUMP_SCALE * (0.8 + 0.5 * Math.random()), -STUMP_SCALE);
        node.rotation.y = Math.random() * 6.28;
        instances(meshes, `stump${k}`, node);
      }
    }

    // Loose leaves (the tree's own), knocked off by a crash or a shake.
    _addLeaves(container) {
      const [src] = sources(container);
      this.leaves = [];
      for (let i = 0; i < LEAVES; i++) {
        const mesh = src.createInstance(`leaf${i}`);
        mesh.isPickable = false;
        mesh.scaling.set(LEAF_SCALE, LEAF_SCALE, -LEAF_SCALE);
        mesh.rotationQuaternion = BABYLON.Quaternion.Identity();
        mesh.setEnabled(false);
        this.leaves.push({ mesh, life: 0, v: new V3(), spin: new V3() });
      }
      this.leafNext = 0;
    }

    // `n` leaves flung from about (x, y, z), up to `spread` round it, as fast
    // as `speed`.
    _fling(n, x, y, z, spread, speed) {
      for (let k = 0; k < n; k++) {
        const l = this.leaves[this.leafNext];
        this.leafNext = (this.leafNext + 1) % LEAVES;
        l.mesh.setEnabled(true);
        l.mesh.position.set(x + (Math.random() - 0.5) * 2 * spread, y + Math.random() * spread * 0.6, z + (Math.random() - 0.5) * 2 * spread);
        l.v.set((Math.random() - 0.5) * speed, (0.4 + Math.random()) * speed, (Math.random() - 0.5) * speed);
        l.spin.set(Math.random() * 6 - 3, Math.random() * 6 - 3, Math.random() * 6 - 3);
        l.life = 3.5 + 1.5 * Math.random();
      }
    }

    _updateLeaves(dt) {
      for (const l of this.leaves) {
        if (l.life <= 0) continue;
        l.life -= dt;
        // Falling as a leaf does: slowly, drifting, rocking.
        l.v.y = Math.max(l.v.y - 14 * dt, -2.6);
        l.v.x *= Math.exp(-1.5 * dt);
        l.v.z *= Math.exp(-1.5 * dt);
        const p = l.mesh.position;
        p.addInPlace(l.v.scale(dt));
        p.x += Math.sin(3 * l.life + l.spin.x) * 0.6 * dt;
        if (p.y < 0.05) {
          p.y = 0.05;
          l.v.set(0, 0, 0);
        } else {
          const q = BABYLON.Quaternion.RotationYawPitchRoll(l.spin.y * dt, l.spin.x * dt, l.spin.z * dt);
          l.mesh.rotationQuaternion.multiplyInPlace(q);
        }
        if (l.life <= 0) l.mesh.setEnabled(false);
      }
    }

    // The logs (a bark cylinder, rolled on its own axis) and the track each
    // will roll down, shown while it rocks and rolls.
    _addLogs() {
      const scene = this.scene;
      const len = LOG.s1 - LOG.s0;
      const log = BABYLON.MeshBuilder.CreateCylinder("log", { diameter: 2 * LOG.r, height: len, tessellation: 14 }, scene);
      const bark = new BABYLON.StandardMaterial("logBark", scene);
      const tex = new BABYLON.Texture("./assets/bark.png", scene);
      tex.uScale = 2 * K;
      tex.vScale = 4 * K;
      bark.diffuseTexture = tex;
      bark.specularColor = BABYLON.Color3.Black();
      log.material = bark;
      log.isVisible = false;
      log.isPickable = false;
      const track = BABYLON.MeshBuilder.CreateGround("track", { width: 1, height: 1 }, scene);
      track.material = darkMaterial(scene, "trackMat", 0.2);
      track.isVisible = false;
      track.isPickable = false;
      this.logViews = [];
      for (let i = 0; i < 8; i++) {
        const node = new BABYLON.TransformNode(`log${i}`, scene);
        const roll = new BABYLON.TransformNode(`logRoll${i}`, scene);
        roll.parent = node;
        const inst = log.createInstance(`log${i}`);
        inst.parent = roll;
        inst.rotation.z = Math.PI / 2; // along x
        const tr = track.createInstance(`track${i}`);
        node.setEnabled(false);
        tr.setEnabled(false);
        this.logViews.push({ node, roll, track: tr, log: null });
      }
    }

    // The ten apples (the model, with its clips, face and eyes), each in its
    // colour; yours with the yellow marker over it. Their shadows.
    _addApples(container) {
      const scene = this.scene;
      const textures = loadFaces(scene);
      const shadow = blobShadow(scene);
      shadow.isVisible = false;
      this.apples = [];
      for (let i = 0; i < N; i++) {
        const inst = container.instantiateModelsToScene((n) => `t${i}_${n}`, false);
        const node = new BABYLON.TransformNode(`apple${i}`, scene);
        const yaw = new BABYLON.TransformNode(`appleYaw${i}`, scene);
        yaw.parent = node;
        const root = inst.rootNodes[0];
        root.parent = yaw;
        for (const m of root.getChildMeshes(false)) {
          m.isPickable = false;
          if (i === 0) m.renderingGroupId = 1; // yours, never hidden under a tree
        }
        const anims = {};
        for (const ag of inst.animationGroups) {
          ag.stop();
          for (const ta of ag.targetedAnimations) {
            ta.animation.enableBlending = true;
            ta.animation.blendingSpeed = 0.15;
          }
          const n = ag.name.toLowerCase();
          if (n.includes("idle")) anims.idle = ag;
          else if (n === "move.left" || (n.includes("move") && !anims.walk)) anims.walk = ag;
        }
        const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
        const blob = shadow.createInstance(`appleShadow${i}`);
        blob.position.y = 0.04;
        this.apples.push({
          node,
          yaw,
          root,
          body,
          red: body.material,
          anims,
          playing: "",
          face: new Face(root, textures, `timberFace${i}`),
          blob,
          turn: 0,
          squash: 0, // + flat, − tall, springing back
          squashV: 0,
          hurt: 0,
          px: 0, // where it was a step ago
          py: 0,
          pz: 0,
          gone: false,
          dying: 0,
        });
      }
      const cone = BABYLON.MeshBuilder.CreateCylinder("you", { height: 1.0, diameterTop: 0, diameterBottom: 0.9, tessellation: 6 }, scene);
      const cm = new BABYLON.StandardMaterial("youMat", scene);
      cm.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
      cm.disableLighting = true;
      cone.material = cm;
      cone.rotation.x = Math.PI;
      cone.isPickable = false;
      cone.renderingGroupId = 1;
      this.cone = cone;
      this.tags = new NameTags(scene, this.camera, N); // each one's name under it, as in Royale
    }

    // Yours as picked, the bots' as in Royale.
    _paint() {
      const mine = appleColour();
      this.apples.forEach((v, i) => {
        v.colour = i === 0 ? mine : otherColour(i - 1, mine);
        v.body.material = appleSkin(v.red, v.colour);
      });
    }

    // ─── Coming and going ──────────────────────────────────────────────

    // Into the lobby: down from the sky into the clearing, the apples free to
    // wander it, the trees all standing; the round starts LOBBY_TIME later.
    enter() {
      this.active = true;
      this._paint();
      this._newRound();
      this.state = "descend";
      this.t = 0;
      this.stick.enable(true);
      this._fit(0);
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.stick.enable(false);
      showBanner("");
      this._status("");
      this.tags.update([]);
    }

    // A frame while leaving (royale.js takes its picture): the camera tipping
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
      if (this.active && this.state === "over" && this.t > OVER_WAIT) {
        if (this.onAgain) return this.onAgain();
        this._newRound();
        this.stick.enable(true);
        this.state = "play";
        this.t = 0;
      }
    }

    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0) {
      this.round = new Round(seed, N, LOBBY_TIME);
      const level = clamp(+store.get(LEVEL_KEY, "1") || 0, 0, 2);
      this.bots = this.round.apples.map((_, i) => (i ? new Bot(this.round, i, level, seed + 7 * i) : null));
      this.wanders = [];
      this.acc = 0;
      this.look = null;
      this.apples.forEach((v, i) => {
        const a = this.round.apples[i];
        v.px = a.x;
        v.py = a.y;
        v.pz = a.z;
        v.gone = false;
        v.dying = 0;
        v.squash = v.squashV = v.hurt = 0;
        v.turn = 0;
        v.node.setEnabled(true);
        v.blob.setEnabled(true);
        v.root.scaling.setAll(1);
      });
      this.cone.setEnabled(true);
      for (const tv of this.trees) tv.seen = "";
      for (const lv of this.logViews) {
        lv.log = null;
        lv.node.setEnabled(false);
        lv.track.setEnabled(false);
      }
      document.getElementById("soloHud").textContent = "";
    }

    // Royale's status line, top left (royale.js _updateHUD).
    _status(text) {
      const el = document.getElementById("hud");
      if (el.textContent !== text) el.textContent = text;
    }

    // ─── A frame ───────────────────────────────────────────────────────

    _update(dt) {
      this.t += dt;
      this.time += dt;
      if (this.state === "descend") {
        if (this.t >= DESCEND) {
          this.state = "play";
          this.t = 0;
        }
      } else if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else if (this.state === "play" || this.state === "over") {
        this.acc += dt;
        while (this.acc >= STEP) {
          this.acc -= STEP;
          this._step();
        }
      }
      const alpha = this.acc / STEP;
      this._drawTrees(dt);
      this._drawLogs();
      this._drawApples(dt, alpha);
      this._updateLeaves(dt);
      this.grass.update(dt, 0.6 + 0.35 * Math.sin(0.21 * this.time) + 0.2 * Math.sin(0.53 * this.time + 1)); // a breeze, rising and falling
      // Blades trodden down round the apples' feet (not in the air, or gone).
      this.grass.press(this.round.apples.map((a) => (a.alive && a.y < 0.3 ? { x: a.x, y: 0, z: a.z, r: 1.1 } : null)));
      this._text();
      this._fit(dt);
      this.jolt.update(dt, this.camera);
      if (this.shake > 0.0003) {
        this.camera.rotation.x += this.shake * Math.cos(53 * this.time);
        this.camera.rotation.y += this.shake * Math.sin(67 * this.time);
        this.shake *= Math.exp(-10 * dt);
      }
      const descendTime = this.online ? this.online.fallT : this.state === "descend" ? this.t : DESCEND;
      if (descendTime < DESCEND) this.camera.rotation.x -= INTRO_PITCH * (1 - fallEase(descendTime / DESCEND));
      this._names();
    }

    // Each apple's name at its near side, under it on the screen; none once
    // it's out, or when the game's not being played.
    _names() {
      const r = this.round;
      this.tags.update(this.apples.map((v, i) => (this.active && r.apples[i].alive ? new V3(v.node.position.x, 0, v.node.position.z - BODY_R) : null)));
    }

    _step() {
      const r = this.round;
      this.apples.forEach((v, i) => {
        const a = r.apples[i];
        v.px = a.x;
        v.py = a.y;
        v.pz = a.z;
      });
      const s = this.state === "play" && this.active ? this.stick.read() : { x: 0, y: 0, button: false };
      const inputs = this.bots.map((b, i) => (!b ? { x: s.x, z: s.y, jump: s.button } : r.phase === "count" ? this._wander(i) : b.input()));
      r.step(inputs);
      for (const e of r.events) this._event(e);
      r.events.length = 0;
    }

    // A bot in the lobby, milling about: strolling to one spot in the
    // clearing after another, now and then a hop.
    _wander(i) {
      const r = this.round;
      const a = r.apples[i];
      let w = this.wanders[i];
      if (!w || r.t > w.until || Math.hypot(w.x - a.x, w.z - a.z) < 0.4) {
        const ang = Math.random() * 2 * Math.PI;
        const rad = (CLEAR_R - BODY_R - 1) * Math.sqrt(Math.random());
        w = this.wanders[i] = { x: rad * Math.cos(ang), z: rad * Math.sin(ang), until: r.t + 1.5 + 3 * Math.random(), pace: 0.35 + 0.4 * Math.random() };
      }
      const dx = w.x - a.x;
      const dz = w.z - a.z;
      const d = Math.hypot(dx, dz) || 1;
      return { x: (dx / d) * w.pace, z: (dz / d) * w.pace, jump: Math.random() < 0.004 };
    }

    _event(e) {
      const r = this.round;
      const v = e.i !== undefined && e.i >= 0 ? this.apples[e.i] : null;
      if (e.type === "jump") this._kick(v, -0.35);
      else if (e.type === "land") this._kick(v, Math.min(0.45, 0.04 * e.v));
      else if (e.type === "stomp") {
        this._kick(this.apples[e.j], 0.55);
        this.apples[e.j].hurt = 0.6;
      } else if (e.type === "bump") {
        for (const k of [e.i, e.j]) {
          this._kick(this.apples[k], 0.15);
          this.apples[k].hurt = 0.3;
        }
      } else if (e.type === "crash") {
        const t = r.trees[e.tree];
        const mid = (CANOPY.s0 + CANOPY.s1) / 2;
        this._fling(22, t.bx + t.dx * mid, K, t.bz + t.dz * mid, CANOPY.r, 6);
        const me = r.apples[0];
        const d = me.alive ? Math.max(0, shade(me.x, me.z, t)) : 6 * K;
        this.shake = Math.max(this.shake, SHAKE_FALL / (1 + (0.25 * d) / K));
      } else if (e.type === "out") {
        v.dying = 0.22; // flattened, then in pieces
        v.hurt = 1;
        if (e.i === 0) {
          this.jolt.start();
          this.cone.setEnabled(false);
          this.stick.enable(false); // nothing to steer: the controls go
        }
      } else if (e.type === "log") {
        const t = r.trees[e.log.tree];
        const mid = (CANOPY.s0 + CANOPY.s1) / 2;
        this._fling(16, t.bx + t.dx * mid, K, t.bz + t.dz * mid, CANOPY.r, 5);
        const lv = this.logViews.find((l) => !l.log);
        if (lv) {
          lv.log = e.log;
          lv.node.setEnabled(true);
          lv.track.setEnabled(true);
        }
      } else if (e.type === "logGone") {
        const lv = this.logViews.find((l) => l.log === e.log);
        if (lv) {
          lv.log = null;
          lv.node.setEnabled(false);
          lv.track.setEnabled(false);
        }
      } else if (e.type === "over") {
        this.state = "over";
        this.t = 0;
      }
    }

    _kick(v, amount) {
      v.squash = amount;
      v.squashV = 0;
    }

    // ─── Trees ─────────────────────────────────────────────────────────

    _drawTrees(dt) {
      const r = this.round;
      r.trees.forEach((t, i) => {
        const tv = this.trees[i];
        const { pivot, body, shadow } = tv;
        let fall = 0; // how far over it is (radians)
        let scale = 1;
        let sink = 0;
        let shown = true;
        if (t.state !== tv.seen) {
          // Leaves shaken off as it sinks away.
          if (t.state === "sink") this._fling(14, t.bx + t.dx * CANOPY.s0, K, t.bz + t.dz * CANOPY.s0, CANOPY.r, 5);
          tv.seen = t.state;
        }
        const crash = t.warn - FALL_T;
        if (t.state === "stand") {
          fall = 0.012 * Math.sin(0.9 * this.time + tv.sway);
        } else if (t.state === "shake") {
          // Shaking, harder and faster as its time comes, a leaf or two coming
          // down.
          const u = t.t / crash;
          fall = (0.02 + 0.07 * u) * Math.sin(t.t * (16 + 22 * u)) + 0.04 * u * u;
          if (Math.random() < dt * (2 + 8 * u)) this._fling(1, t.bx + t.dx * 1.5 * K, 6 * K, t.bz + t.dz * 1.5 * K, 1.5 * K, 1.5);
        } else if (t.state === "fall") {
          fall = 0.04 + (Math.PI / 2 - 0.04) * (t.t / FALL_T) ** 2;
        } else if (t.state === "down") {
          fall = Math.PI / 2 - 0.12 * Math.exp(-7 * t.t) * Math.abs(Math.sin(13 * t.t));
        } else if (t.state === "sink") {
          fall = Math.PI / 2;
          sink = 3.2 * (t.t / SINK_T) ** 2;
        } else if (t.state === "grow") {
          const f = t.t / GROW_T;
          scale = 1 - Math.cos(f * Math.PI * 1.5) * (1 - f) ** 2; // springing up, past full and back
          scale = Math.min(1.15, Math.max(0.01, f < 0.25 ? (f / 0.25) * 0.6 : scale));
        } else shown = false;
        pivot.setEnabled(shown);
        const felled = t.state === "fall" || t.state === "down" || t.state === "sink" || t.state === "gone";
        tv.stump.setEnabled(felled);
        if (felled) tv.stump.position.set(t.bx, 0, t.bz);
        if (shown) {
          pivot.position.set(t.bx, -sink, t.bz);
          // Over towards (dx, dz), or in the ring, towards the middle.
          const dx = t.state === "stand" || t.state === "grow" ? -t.bx / RING_R : t.dx;
          const dz = t.state === "stand" || t.state === "grow" ? -t.bz / RING_R : t.dz;
          BABYLON.Quaternion.RotationAxisToRef(new V3(dz, 0, -dx), fall, pivot.rotationQuaternion);
          body.scaling.set(TREE_SCALE * scale, TREE_SCALE * scale, -TREE_SCALE * scale);
        }
        // The shadow where it will land, darkening as its time comes.
        const warned = t.state === "shake" || t.state === "fall";
        shadow.setEnabled(warned);
        if (warned) {
          const u = t.state === "fall" ? 1 : t.t / crash;
          const pulse = u > 0.7 ? 0.08 * Math.sin(t.t * 30) : 0;
          shadow.material.alpha = lerp(SHADE[0], SHADE[1], u) + pulse;
          shadow.position.set(t.bx, GRASS_TOP, t.bz);
          shadow.rotation.y = Math.atan2(t.dx, t.dz);
        }
      });
    }

    _drawLogs() {
      for (const lv of this.logViews) {
        const l = lv.log;
        if (!l) continue;
        const yaw = Math.atan2(l.rx, l.rz); // local z the way it rolls, x along it
        lv.node.position.set(l.x, LOG.r, l.z);
        lv.node.rotation.y = yaw;
        lv.roll.rotation.x = l.t < LOG.rock ? 0.18 * Math.sin(l.t * 16) * (l.t / LOG.rock) : l.turned;
        // Its track, from where it is to the edge.
        const c = l.x * l.rx + l.z * l.rz;
        const len = Math.max(0.01, -c + Math.sqrt(Math.max(0, c * c - (l.x * l.x + l.z * l.z) + (CLEAR_R + 0.5) ** 2)));
        lv.track.position.set(l.x + (l.rx * len) / 2, GRASS_TOP, l.z + (l.rz * len) / 2);
        lv.track.rotation.y = yaw;
        lv.track.scaling.set(2 * l.half, 1, len);
      }
    }

    // ─── Apples ────────────────────────────────────────────────────────

    _drawApples(dt, alpha) {
      const r = this.round;
      const danger = r.trees.filter((t) => t.state === "shake" || t.state === "fall");
      r.apples.forEach((a, i) => {
        const v = this.apples[i];
        if (v.gone) return;
        if (!a.alive) {
          // Flattened, then burst.
          v.dying -= dt;
          v.root.scaling.set(1.7, 0.12, 1.7);
          if (v.dying <= 0) {
            v.gone = true;
            v.node.setEnabled(false);
            v.blob.setEnabled(false);
            this.sliceBurst.burst({
              center: new V3(a.x, 0.6, a.z),
              colour: v.colour,
              lifetimeMs: 2200,
              radialMin: 0.6,
              radialMax: 1.6,
              upMin: 2.5,
              upMax: 4,
              gravity: -20,
            });
          }
          return;
        }
        const winner = r.phase === "over" && r.winner === i;
        const hop = winner ? Math.abs(Math.sin(this.t * 5)) * 1.2 : 0;
        const x = lerp(v.px, a.x, alpha);
        const y = lerp(v.py, a.y, alpha) + hop;
        const z = lerp(v.pz, a.z, alpha);
        v.node.position.set(x, y, z);
        v.blob.position.set(x, 0.04, z);
        v.blob.scaling.setAll(Math.max(0.4, 1 - 0.12 * y));
        // Facing the way it's going (the model looks along +z), or the camera
        // as the winner.
        const want = winner ? Math.PI : Math.atan2(a.fx, a.fz);
        let d = want - v.turn;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        v.turn += d * Math.min(1, 12 * dt);
        v.yaw.rotation.y = v.turn;
        // Squash and stretch about its feet, springing back to round.
        v.squashV += (-170 * v.squash - 14 * v.squashV) * dt;
        v.squash += v.squashV * dt;
        if (winner && hop < 0.05) v.squash = 0.25;
        const sq = a.stun > 0 ? 0.45 : v.squash;
        v.root.scaling.set(1 + 0.6 * sq, 1 - 0.8 * sq, 1 + 0.6 * sq);
        const moving = Math.hypot(a.vx, a.vz) > 0.8 && a.grounded;
        this._play(v, moving ? "walk" : "idle");
        v.hurt -= dt;
        let face = null;
        if (winner) face = "elated";
        else if (v.hurt > 0 || a.stun > 0) face = "grimace";
        else if (danger.some((t) => shade(a.x, a.z, t) < UNDER + 0.4) || this._inLogWay(a)) face = "woah";
        else if (!a.grounded) face = "o";
        v.face.set(face);
        if (i === 0) this.cone.position.set(x, y + 3.3 + 0.18 * Math.sin(this.time * 4), z);
      });
    }

    _inLogWay(a) {
      return this.round.logs.some((l) => {
        const ox = a.x - l.x;
        const oz = a.z - l.z;
        const ahead = ox * l.rx + oz * l.rz;
        return ahead > -0.5 * K && ahead < 3 * K && Math.abs(ox * l.dx + oz * l.dz) < l.half + 0.5 * K;
      });
    }

    _play(v, key) {
      if (v.playing === key) return;
      const ag = v.anims[key];
      if (!ag) return;
      for (const k in v.anims) v.anims[k].stop();
      ag.start(true, key === "walk" ? 3 : 1.8);
      v.playing = key;
    }

    // ─── Words ─────────────────────────────────────────────────────────

    // The banner and status line, as Royale's.
    _text() {
      const r = this.round;
      if (!this.active) return;
      if (this.online) return this._status(this.online.status()); // (and its words: online3d.js)
      let banner = "";
      let how = false;
      let status = "";
      const left = r.apples.filter((a) => a.alive).length;
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      if (this.state === "descend" || r.phase === "count") {
        const wait = Math.max(1, Math.ceil(LOBBY_TIME - (this.state === "descend" ? 0 : r.t)));
        status = `Round starts in ${wait}`;
        if (wait > COUNTDOWN) [banner, how] = [`${NAME}\n${HOW_TO}\n${touch ? GESTURES : KEYS}`, true];
        else banner = String(wait);
      } else if (r.phase === "play") {
        if (r.clock < GO_TIME) banner = "GO!";
        status = r.apples[0].alive ? `${left} apples left` : `You're out · ${left} left`;
      } else if (r.phase === "over") {
        const who = r.winner === 0 ? "You win" : `${NameTags.nameOf(r.winner)} wins`; // there's always one (Round.step)
        banner = this.t > OVER_WAIT ? wonWords(who) : who;
      }
      showBanner(banner, how);
      this._status(status);
    }

    // ─── The camera ────────────────────────────────────────────────────
    // High over the near side, tipped down, following you (but not out past
    // the clearing's edge); the whole clearing once you're out; at the end
    // it closes in on the winner.

    // How far back the camera must be (and how far its middle moved towards
    // the far side) to see a circle `room` round where it looks on this
    // screen, below the HUD.
    _frame(room) {
      const aspect = this.engine.getRenderWidth() / this.engine.getRenderHeight();
      const tan = Math.tan(FOV / 2);
      const sp = Math.sin(PITCH);
      const cp = Math.cos(PITCH);
      // A point's place on the screen (−1 to 1 each way), from a camera
      // `dist` back from (0, 0, tz).
      const project = (x, y, z, tz, dist) => {
        const ry = y - dist * sp;
        const rz = z - tz + dist * cp;
        const depth = -ry * sp + rz * cp;
        return [x / (depth * tan * aspect), (ry * cp + rz * sp) / (depth * tan)];
      };
      const fits = (tz, dist) => {
        for (let k = 0; k < 24; k++) {
          const ang = (2 * Math.PI * k) / 24;
          for (const y of [0, 2]) {
            const [sx, sy] = project(room * Math.cos(ang), y, room * Math.sin(ang), tz, dist);
            if (Math.abs(sx) > 0.97 || sy > VIEW_TOP || sy < VIEW_BOTTOM) return false;
          }
        }
        return true;
      };
      // Back till it fits, then the middle moved to sit midway in the space
      // left, then back again.
      let tz = 0;
      let dist = 10;
      for (let pass = 0; pass < 3; pass++) {
        let lo = 5;
        let hi = 400;
        for (let it = 0; it < 30; it++) {
          dist = (lo + hi) / 2;
          if (fits(tz, dist)) hi = dist;
          else lo = dist;
        }
        dist = hi;
        const top = project(0, 0, room, tz, dist)[1];
        const bottom = project(0, 0, -room, tz, dist)[1];
        const shift = (top + bottom - (VIEW_TOP + VIEW_BOTTOM)) / 2; // screen units to move it down by
        tz += shift * dist * tan * 0.9;
      }
      return [dist, tz];
    }

    _fit(dt) {
      const r = this.round;
      const me = r && r.apples[0];
      let room = VIEW;
      let x = 0;
      let z = 0;
      if (r && r.phase === "over" && r.winner >= 0 && this.t > 0.6) {
        const w = r.apples[r.winner];
        room = WIN_ROOM;
        x = w.x;
        z = w.z + 0.8 * WIN_ROOM; // under the words
      } else if (!me || !me.alive || r.phase === "over") room = ROOM;
      else {
        const d = Math.hypot(me.x, me.z);
        const k = d > FOLLOW ? FOLLOW / d : 1;
        x = me.x * k;
        z = me.z * k;
      }
      const [dist, tz] = this._frame(room);
      const want = { x, z: z + (room === WIN_ROOM ? 0 : tz), d: dist };
      const f = dt && this.look ? Math.min(1, 4 * dt) : 1;
      this.look = this.look || want;
      this.look.x += (want.x - this.look.x) * f;
      this.look.z += (want.z - this.look.z) * f;
      this.look.d += (want.d - this.look.d) * f;
      const d = this.look.d;
      const sp = Math.sin(PITCH);
      const cp = Math.cos(PITCH);
      const cam = this.camera;
      cam.position.set(this.look.x, d * sp, this.look.z - d * cp);
      cam.rotation.set(PITCH, 0, 0);
    }
  }

  Object.assign(window.Timber, { Mode: Timber, NAME, HOW_TO });
})();
