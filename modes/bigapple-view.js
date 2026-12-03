// Big Apple's drawing: the foot of the tree side on, as Branch Climber's
// lobby, with its branches up to the canopy, the apples, the Big Apple and
// its telegraphs, and the camera (modes/bigapple.js has the rules). Needs
// common.js, grass.js, arena3d.js, sliceBurst.js and bigapple.js, and (by
// the time it's played) royale-views.js's PLATFORM_D and barkSide and
// royale-hud.js's COLUMN_* (Branch Climber's tree); adds the game to
// window.BigApple.

(function () {
  "use strict";

  const { Rules } = BigApple;
  const { Round, DT, N, CEIL, BR, CR, Y, WAVE_H, pose, waveX, waveTimes, rollPath, apexOf, floorUnder, CORE } = Rules;
  const { C } = CORE;
  const FOOT = C.APPLE_FOOT;

  const NAME = "big apple";
  const HOW_TO = "don't get squashed";
  const KEYS = "A/D move · Space hop, hold to jump higher";
  const GESTURES = () => `${Tilt.live ? "tilt" : "◀ ▶"} to move · tap to hop, hold to jump higher`; // on a touch screen (arena3d.js Stick)
  const { GO_T, OVER_WAIT, HOW_GONE } = PARTY3D.T;
  // Seen nearly flat, as Branch Climber is (its camera's orthographic; this
  // one's narrow, so the shared shake and fall-in still work).
  const FOV = 0.4;
  const PITCH = 0.03; // the camera, looking down this far (radians)
  const VIEW = { x: 12.2, bottom: -1.2, top: CEIL + 3.5 }; // what it keeps in sight: the stage, the names under the ground's apples, up to the canopy
  const Z_BACK = 0.9; // the telegraphs, just behind the apples (the Big Apple through them)
  const BOSS_Z = 1.2; // the Big Apple, a little behind the apples (so one beside it isn't hidden)
  const BOSS_K = (2 * BR) / 1.77; // the Big Apple: apple.glb this many times over (as wide as it crushes)
  const HALO = 3.6 * BR; // its red glow's width (a soft disc behind it, its middle a little over the Big Apple's)
  // The apples falling in as the round counts in (online3d.js's _fall).
  const FALL_FROM = 10;
  const FALL_G = 40;
  const FALL_GAP = 0.12;
  const FALL_WAIT = 30;
  // The camera shaken as the Big Apple lands, by how hard: a pounce, a
  // stomp's hop, a roll's drop onto a branch.
  const SHAKE = { slam: 0.035, stomp: 0.02, roll: 0.014 }; // (radians: as much of the screen as at a wider view's 0.06, 0.035, 0.02)
  const BUZZ = { slam: 40, stomp: 20, roll: 10 };
  const lerp = (a, b, t) => a + (b - a) * t;
  const PLATFORM_Z = 0.5; // the branches' middle, just behind the apples
  // Branch Climber's lobby, seen side on: the ground's top (from FRONT back
  // to BACK) under the apples, grass in front of them and a row behind;
  // its tree far back (its canopy's bottom over the top branches, where
  // the apples can go no higher), a tree like it each side (just the inner
  // edge of its trunk at the side of the stage, its canopy joining the
  // middle one's); its clouds farther.
  const FRONT = -1.2; // (the blades in front, from here to 1.3 nearer)
  const BACK = 2.6;
  const SCALE = 1.6; // the trees, as seen at the stage: this many times their own size (Branch Climber's lobby's, at its least)
  const LIFT = (CEIL - 0.6) / SCALE - 5.5; // their canopies, raised up their trunks (their own size), their lowest leaves to the top of the stage
  const TRUNK_R = 0.55; // a trunk's half width by the branches (its own size)
  const SIDE_X = Rules.SIDE - 0.3; // a side tree's trunk, its inner edge (as seen at the stage: its branches from just in it)
  const CLOUD_Z = 130;
  const CLOUD_W = [2.5, 9]; // as royale.js's, for a view 2 * CAMERA_HALF_HEIGHT tall
  const CLOUD_SPEED = [0.35, 1.5];
  // Grass (grass.js), as Branch Climber's lobby's (royale.js LOBBY_GRASS_*).
  const GRASS_PER = 110; // blades to a unit of ground each way
  const GRASS_MOST = 40000;
  const GRASS_BEHIND = 44; // blades to a unit along the row behind the apples
  const GRASS_BACK = 1.2; // …from this far behind them
  // A tall screen (a phone held upright): the play in the middle of it, the
  // ground and its grass coming on toward you under it (LAWN_PER blades to
  // a unit of it as seen at the stage), and over it the canopy fading into
  // the sky (as seen at the stage, from SKY_FADE[0] to [1]).
  const LAWN_PER = 80;
  const SKY_FADE = [CEIL + 1, CEIL + 4.5];
  const BAND_MOST = 12; // a roll's way shaded: no more pieces than this
  // The telegraphs: a glow in its own gold (its halo's, the trophy's),
  // deepening as the moment nears.
  const SHADE = new BABYLON.Color3(1, 0.72, 0.15);

  // What's over the play on a tall screen fading into the sky (as Apple
  // Copter's boughs do): each pixel mixed toward the fog's colour (the
  // sky's; the fog itself set too far off to be seen) by how high it's
  // seen at the stage (z 0) from the camera, so near and far fade along
  // the same line; `at()` is [camera y, camera z, from, to]. (The colour's
  // `finalColor` in a PBR material's shader, `color` in a standard one's.)
  class SkyFade extends BABYLON.MaterialPluginBase {
    constructor(material, at) {
      super(material, "BigAppleSkyFade", 200, { BIGAPPLE_SKYFADE: false });
      this.at = at;
      this.colour = material instanceof BABYLON.PBRMaterial ? "finalColor" : "color";
      this._enable(true);
    }

    getClassName() {
      return "BigAppleSkyFade";
    }

    prepareDefines(defines) {
      defines.BIGAPPLE_SKYFADE = true;
    }

    getUniforms() {
      return { ubo: [{ name: "skyFadeAt", size: 4, type: "vec4" }], fragment: "uniform vec4 skyFadeAt;" };
    }

    bindForSubMesh(uniformBuffer) {
      const [y, z, from, to] = this.at();
      uniformBuffer.updateFloat4("skyFadeAt", y, z, from, to);
    }

    getCustomCode(shaderType) {
      if (shaderType !== "fragment") return null;
      return {
        CUSTOM_FRAGMENT_BEFORE_FOG: `
        #ifdef FOG
        float skySeen = skyFadeAt.x + (vPositionW.y - skyFadeAt.x) * -skyFadeAt.y / (vPositionW.z - skyFadeAt.y);
        ${this.colour}.rgb = mix(${this.colour}.rgb, vFogColor, smoothstep(skyFadeAt.z, skyFadeAt.w, skySeen));
        #endif
        `,
      };
    }
  }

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
      // As Branch Climber's (royale.js): tilt (or ◀ ▶) to move, a finger
      // anywhere the button.
      this.stick = new Stick(canvas, { arrows: true });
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
      // The eyes after the animations (they override the animated bones).
      scene.onAfterAnimationsObservable.add(() => {
        const dt = this.engine.getDeltaTime() / 1000;
        for (const v of this.apples) if (!v.out) v.gait.eyes(dt, this.round.apples[v.i]);
      });
      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      this.quality = new Quality([() => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.bigApple = this; // handy for debugging in the console
    }

    // The stage, as Branch Climber's lobby: grassy ground, its tree far
    // back and one each side, clouds; and the branches in its bark, up to
    // its canopy.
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
      // (On a tall screen, the ground on toward you: _aim.)
      this.lawn = BABYLON.MeshBuilder.CreateGround("lawn", { width: 200, height: 150 }, scene);
      this.lawn.position.z = FRONT - 75;
      this.lawn.material = top.material;
      this.lawn.isPickable = false;
      this._buildTree(tree);
      this.bark = tree.materials.find((m) => /bark/.test(m.name));
      this.ledges = [];
      this.clouds = new Clouds(scene, { band: () => this.sky, z: CLOUD_Z, widths: CLOUD_W, speeds: CLOUD_SPEED, margin: 0.5 });
      // The trees and clouds over the play fading into the sky (SkyFade),
      // its colour the fog's: fog too far off to be seen otherwise.
      scene.fogMode = BABYLON.Scene.FOGMODE_LINEAR;
      scene.fogColor = new BABYLON.Color3(SKY.r, SKY.g, SKY.b);
      scene.fogStart = 1e4;
      scene.fogEnd = 2e4;
      const fade = () => [this.camera.position.y, this.camera.position.z, ...this.skyFade];
      for (const m of [...tree.materials, this.clouds.clouds[0].mesh.material]) new SkyFade(m, fade);
      this._aim(0);
      this._cull();
      this.clouds.scatter();
      this._sow();
    }

    // Branch Climber's tree (royale-hud.js _buildColumn), whole as in its
    // lobby: its far half without the leaves inside (the canopy's dark
    // skin shows through instead), its near half's leaves mirrored through
    // the cut, and only its bottom and top (not the repeating middle). The
    // leaves, seen from afar, each in a few triangles (lightLeaves). The
    // trees each side are copies of it (the same meshes over again).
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
      for (const r of [root, frontRoot]) r.getChildren().find((n) => /top$/.test(n.name)).position.y = COLUMN_BASE_H + LIFT;
      // (The canopy up on its trunk, its bottom over the top branches.)
      for (const n of frontRoot.getChildren().filter((n) => /base$/.test(n.name))) n.position.y += LIFT;
      for (const m of root.getChildren().find((n) => /base$/.test(n.name)).getChildMeshes(false)) if (!/bark/.test(m.material.name)) m.position.y += LIFT;
      const leaves = (r) => r.getChildMeshes(false).filter((m) => m.material && m.material.name === "leaf_painted");
      const off = (m) => {
        m.setEnabled(false);
        m.metadata = { ...m.metadata, off: true }; // (for good: _cull leaves it be)
      };
      for (const m of leaves(root)) off(m);
      for (const m of root.getChildMeshes(false)) if (m.material && /apple/.test(m.material.name)) off(m); // (and its apples, behind them)
      lightLeaves({ meshes: leaves(frontRoot) });
      for (const m of column.getChildMeshes(false)) m.isPickable = false;
      this.tree = column;
      // The side trees as it, but lighter: just its trunk and its canopy's
      // lowest leaves (the near half's, under its top), no apples.
      this.sideTrees = [-1, 1].map((side) => {
        const t = Object.assign(column.clone(`sideTree${side}`), { side });
        for (const m of t.getChildMeshes(false)) {
          const name = m.material ? m.material.name : "bark"; // (a node that's no mesh of its own: kept)
          const keep = /bark/.test(name) || (name === "leaf_painted" && /front_base/.test(m.parent.name));
          if (!keep) off(m);
        }
        return t;
      });
    }

    // The round's branches (its stage's: each round's are its own), in the
    // trunks' bark.
    _buildBranches() {
      for (const b of this.ledges) b.dispose();
      this.ledges = this.round.S.filter((s) => !s.ground).map((s) => {
        const b = BABYLON.MeshBuilder.CreateCylinder("ledge", { height: s.w, diameter: PLATFORM_D, tessellation: 12, faceUV: barkSide(s.w, PLATFORM_D) }, this.scene);
        b.rotation.z = Math.PI / 2;
        b.position.set(s.x, s.top - PLATFORM_D / 2, PLATFORM_Z); // its top where the rules have it
        b.material = this.bark;
        b.isPickable = false;
        return b;
      });
    }

    // Grass, as Branch Climber's lobby's (royale.js _buildLobby): in front
    // of the apples, tips as high as the ground the row behind them stands
    // on (as this camera sees it, looking down a little: a blade nearer,
    // higher; none of the green between showing), so
    // the apples stand in it, lower blades nearer so they overlap as a
    // lawn does; behind them a row on the top of the green. It doesn't
    // part round the apples (they're in it). Sown again for a new shape of
    // screen.
    // On a tall screen, the ground comes on toward you under the stage (the
    // lawn), so the blades in front just stand on it, and more on it,
    // nearer, down past the bottom of the screen: evenly as seen, none
    // higher than the row behind the apples is seen (as those in front).
    _sow() {
      if (this.grass) this.grass.dispose();
      const depth = this.tall ? 0 : -this.viewBottom; // of ground in view
      const reach = this.viewHalfW + 3;
      const count = Math.round(Math.min(GRASS_MOST, GRASS_PER * 2 * reach * Math.max(depth, 1)));
      const behind = Math.round(GRASS_BEHIND * 2 * reach);
      const lawnTop = -0.3; // (as seen at the stage: from just under the blades in front…)
      const lawnBottom = this.viewBottom - 2; // (…to past the bottom of the screen)
      const lawn = this.tall ? Math.round(Math.min(GRASS_MOST, LAWN_PER * 2 * reach * (lawnTop - lawnBottom))) : 0;
      const cam = this.camera.position;
      const blades = new Float32Array(16 * (count + behind + lawn));
      for (let i = 0; i < lawn; i++) {
        const seen = lawnBottom + (lawnTop - lawnBottom) * Math.random();
        const z = cam.z - (cam.y * cam.z) / (cam.y - seen); // (the ground there)
        const tip = cam.y + (cam.y * (z - cam.z)) / (cam.z - GRASS_BACK);
        const x = (2 * Math.random() - 1) * reach * ((z - cam.z) / -cam.z);
        Grass.blade(blades, count + behind + i, x, 0, z, 0.14 + 0.1 * Math.random(), Math.min(tip, 0.6 + 0.6 * Math.random()));
      }
      for (let i = 0; i < behind; i++) {
        Grass.blade(blades, count + i, (2 * Math.random() - 1) * reach, -0.05, GRASS_BACK + 1.3 * Math.random(), 0.14 + 0.1 * Math.random(), APPLE_BODY * (0.4 + 0.27 * Math.random()));
      }
      for (let i = 0; i < count; i++) {
        const down = Math.random(); // 0 just under the top of the green, 1 at the bottom of the view
        const z = -1.2 - 1.3 * down;
        // The top ones up to where the row behind stands, as seen from
        // here at z (no green between them): taller by as much.
        const tip = cam.y + (cam.y * (z - cam.z)) / (cam.z - GRASS_BACK);
        const tall = 0.6 + 0.6 * Math.random() + Math.max(0, tip);
        const root = tip - tall - down * Math.max(0, depth + 0.2 - tall);
        Grass.blade(blades, i, (2 * Math.random() - 1) * reach, root, z, 0.14 + 0.1 * Math.random(), tall);
      }
      this.grass = new Grass(this.scene, blades);
    }

    resize() {
      this._aim(0);
      this._sow();
      this._cull();
    }

    // The trees' leaves drawn only where they're seen: a wide screen sees
    // no more than their canopies' bottoms (and the side trees', only the
    // tree's own way). (Babylon's own culling keeps them all.)
    _cull() {
      const cam = this.camera.position;
      const k0 = (COLUMN_Z - cam.z) / -cam.z;
      for (const t of [this.tree, ...this.sideTrees]) {
        for (const m of t.getChildMeshes(false)) {
          if (!m.material || !/leaf|apple/.test(m.material.name) || m.metadata?.off) continue;
          m.setEnabled(true);
          m.computeWorldMatrix(true);
          const bb = m.getBoundingInfo().boundingBox;
          const seen = (w) => cam.y + (w - cam.y) / k0; // (as at the stage)
          const x0 = bb.minimumWorld.x / k0;
          const x1 = bb.maximumWorld.x / k0;
          m.setEnabled(seen(bb.minimumWorld.y) < this.viewTop + 0.5 && x1 > -this.viewHalfW - 0.5 && x0 < this.viewHalfW + 0.5);
        }
      }
    }

    // What's drawn on the stage: a shadow under each apple, and the
    // Big Apple's telegraphs (each a shade just behind the apples, soft at
    // its edges, deepening as the moment nears): a pounce's column down
    // onto its mark, a roll's way along the branches and down off their
    // ends, a stomp's strip along the row (and its drop through); the waves
    // themselves, rings standing across the branches; and the puffs of a
    // landing.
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
      this.strips = [warn("stompStrip"), warn("stompStrip2")];
      this.drop = warn("stompDrop");
      this.bands = Array.from({ length: BAND_MOST }, (_, i) => warn(`rollBand${i}`));
      this.mark = blobShadow(scene); // the pounce's shadow on its mark
      this.mark.material = this.mark.material.clone("markMat");
      this.mark.setEnabled(false);
      const ring = BABYLON.MeshBuilder.CreateTorus("wave", { diameter: 1.6, thickness: 0.3, tessellation: 16 }, scene);
      const wm = new BABYLON.StandardMaterial("waveMat", scene);
      wm.disableLighting = true;
      wm.emissiveColor = new BABYLON.Color3(1, 0.93, 0.75);
      wm.alpha = 0.85;
      ring.material = wm;
      ring.rotation.z = Math.PI / 2; // (standing across the branch, its hole along x)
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
      const rig = rigApple(this.scene, container, "ba", i, { yaw: false, idle: false }); // (facing you, as Branch Climber's)
      const v = {
        i, ...rig,
        gait: new AppleGait(rig.inst),
        face: new Face(rig.root, this.faces, `baFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`baShadow${i}`), { rotation: new V3(Math.PI / 2, 0, 0) }),
        px: 0, pz: 0, py: 0, hurt: 0, out: false, flat: -1,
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
      // Its glow, so it stands out against the bark and the leaves: a soft
      // gold disc behind it (the trophy's gold), its middle hidden
      // by the Big Apple, the branches in front of it.
      const tex = new BABYLON.DynamicTexture("bigAppleGlow", 128, this.scene, true);
      const g = tex.getContext();
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0.45, "rgba(255, 205, 70, 0.6)");
      grad.addColorStop(0.62, "rgba(255, 190, 40, 0.3)");
      grad.addColorStop(1, "rgba(255, 190, 40, 0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      tex.update();
      tex.hasAlpha = true;
      const mat = new BABYLON.StandardMaterial("bigAppleGlowMat", this.scene);
      mat.emissiveTexture = mat.opacityTexture = tex;
      mat.disableLighting = true;
      mat.disableDepthWrite = true;
      const halo = BABYLON.MeshBuilder.CreatePlane("bigAppleGlowDisc", { size: HALO }, this.scene);
      halo.material = mat;
      halo.isPickable = false;
      this.boss = {
        ...rig,
        halo,
        face: new Face(rig.root, this.faces, "bigAppleFace"),
        shadow: Object.assign(this.shadow.createInstance("bigAppleShadow"), { rotation: new V3(Math.PI / 2, 0, 0) }),
        spin: 0, x: 0, mood: null, moodT: 0, land: Infinity, at: null,
      };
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
      chargeRing(null);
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

    // A new round, counting in as everyone falls onto the bottom branch.
    // (Online, the server's seed: online3d.js.)
    // What to do, on the card (arena3d.js showBanner): for this screen,
    // and whatever steers it now.
    _how() {
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      return `${NAME}\n${HOW_TO}\n${touch ? GESTURES() : KEYS}`;
    }

    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this._buildBranches();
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
        Object.assign(v, { px: a.x, py: a.y, pz: 0, prevX: a.x, prevY: a.y, hurt: 0, out: false, flat: -1 });
        v.node.setEnabled(true);
        v.shadow.setEnabled(true);
        v.face.set(null);
        v.squash.scaling.setAll(1);
      });
      Object.assign(this.boss, { spin: 0, mood: null, moodT: 0, land: Infinity, at: null });
      this.boss.face.set("frown");
      this.puffs.hide();
      if (this.active && !this.online) showBanner(this._how(), true);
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

    // Your stick for a step.
    read() {
      return this.stick.read();
    }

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
          const s = this.read();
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
          if (this.active && !this.online) showBanner(-r.t > HOW_GONE ? this._how() : "", true); // (put away just before it starts)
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
      // Your charge (arena3d.js), round the middle of your apple's body.
      const me = this.apples[0];
      chargeRing(this.active && !me.out ? r.apples[0] : null, this.camera, new V3(me.node.position.x, me.node.position.y + APPLE_BODY / 2, 0));
      this._hud();
      this.tags.update(this.apples.map((v) => (this.active && !v.out && v.node.position.y < CEIL ? this.spots[v.i].set(v.node.position.x, v.node.position.y - 0.1, 0) : null)));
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
      const S = r.S;
      const floor = S[floorUnder(S, x, y + 0.05)].top; // (the branch under it)
      if (v.flat >= 0) {
        // Crushed: a pancake a moment, then slices.
        v.flat += dt;
        v.squash.scaling.set(1.7, 0.15, 1.7);
        v.node.position.set(x, Math.max(floor, Math.min(y, v.node.position.y)), 0);
        if (v.flat > 0.5) {
          this.burst.burst({ center: new V3(x, Math.max(floor, y) + 0.6, 0), colour: v.colour, ...PARTY3D.BURST });
          v.out = true;
          v.node.setEnabled(false);
          v.shadow.setEnabled(false);
        }
        return;
      }
      v.node.position.set(x, y, 0);
      // Facing you, hopping as it goes (its eyes the way: _init).
      v.gait.walk(a);
      v.squash.scaling.set(a.scaleX, a.scaleY, a.scaleX);
      // Its shadow on the branch under it.
      v.shadow.position.set(x, floor + 0.03, 0.3);
      v.shadow.scaling.setAll(Math.max(0.3, 1 - (y - floor) * 0.15));
      v.shadow.setEnabled(y - floor < 5);
      if (v.cone) v.cone.position.y = 2.2 + 0.15 * Math.sin(this.clock * 4);
      // Its face: hurt, winning, worried as the Big Apple comes for it, falling fast.
      v.hurt -= dt;
      const b = this.bossPose;
      let face = null;
      if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0) face = "grimace";
      else if (b && (b.harm || b.wind > 0.3) && Math.hypot(b.x - x, b.y - y) < CR + 3) face = "o";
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
      const S = r.S;
      const p = (this.bossPose = pose(S, at, t));
      const B = this.boss;
      // Rolling: turned as far as it's gone (and upright again after).
      if (p.rolling) B.spin -= (p.x - B.x) / BR;
      else B.spin += (2 * Math.PI * Math.round(B.spin / (2 * Math.PI)) - B.spin) * (1 - Math.exp(-8 * dt));
      B.x = p.x;
      // Winding up: squashed down, and shaking as it's about to go.
      const wind = (at.kind === "stomp" || at.kind === "roll") && !p.rolling && !p.air && p.land === Infinity ? p.wind : 0;
      const sq = 1 - 0.18 * wind;
      const shake = wind > 0 && wind < 1 ? 0.08 * wind * Math.sin(this.clock * 50) : 0;
      B.node.position.set(p.x + shake, p.y - BR * (1 - sq), BOSS_Z);
      B.lean.rotation.z = B.spin;
      B.lean.scaling.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
      B.halo.position.set(p.x + shake, p.y - BR * (1 - sq) + 0.3 * BR, BOSS_Z);
      B.halo.scaling.setAll(1 + 0.04 * Math.sin(2.2 * this.clock));
      const floor = S[floorUnder(S, p.x, p.y - BR + 0.05)].top;
      B.shadow.position.set(p.x, floor + 0.04, BOSS_Z);
      B.shadow.scaling.setAll((BR / 0.85) * Math.max(0.3, 1 - (p.y - BR - floor) * 0.08));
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
        this.puffs.puff(p.x, floor + 0.05, 0.4, BR, BR * (kind === "slam" ? 2 : 1.2), 0.6);
      }
      B.land = p.land;
      this._telegraph(at, p, t);
    }

    _telegraph(at, p, t) {
      const S = this.round.S;
      const s = t - at.t0;
      const over = this.round.over;
      const show = (mesh, on, alpha) => {
        mesh.setEnabled(on);
        if (on) mesh.material.alpha = alpha;
      };
      // A shade over the box from (x0, y0) to (x1, y1).
      const box = (mesh, x0, y0, x1, y1) => {
        mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, Z_BACK);
        mesh.scaling.set(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      };
      const pulse = (u) => (0.25 + 0.35 * u) * (0.8 + 0.2 * Math.sin(this.clock * (10 + 20 * u)));
      // A pounce: a column down onto its mark, from where it hangs.
      const slam = at.kind === "slam" && s < at.tele + Rules.FALL && !over;
      show(this.column, slam, pulse(p.wind));
      show(this.mark, slam, 0.25 + 0.35 * p.wind);
      if (slam) {
        box(this.column, at.x1 - CR, Y(S, at.f1) - CR + 0.3, at.x1 + CR, apexOf(S, at) + BR);
        this.mark.position.set(at.x1, S[at.f1].top + 0.05, 0.4);
        this.mark.scaling.setAll((CR / 0.85) * (0.4 + 0.6 * p.wind));
      }
      // A roll: its way, along each branch (as high as it is) and down off
      // their ends, what's still to come of it.
      const path = at.kind === "roll" && !over ? rollPath(S, at) : [];
      const r = s - at.tele;
      const ways = path.filter((q) => q.kind !== "pause" && q.t + q.d > r);
      this.bands.forEach((mesh, k) => {
        const q = ways[k];
        show(mesh, !!q, r < 0 ? 0.1 + pulse(p.wind) : 0.35);
        if (!q) return;
        if (q.kind === "roll") {
          const dir = Math.sign(q.x1 - q.x0);
          box(mesh, q.x0 - dir * BR, S[q.f].top, q.x1 + dir * BR, S[q.f].top + 2 * BR);
        } else {
          const x1 = Math.max(-Rules.EDGE, Math.min(Rules.EDGE, q.x0 + q.vx * q.d));
          box(mesh, Math.min(q.x0, x1) - BR, S[q.f].top, Math.max(q.x0, x1) + BR, q.y0 + BR);
        }
      });
      // A stomp: a strip along its row as high as its waves (and the next
      // row down's, through its branch, with the way down).
      const stomp = at.kind === "stomp" && s < at.tele + (at.n - 1) * Rules.STOMP_GAP + Rules.dropTime(S, at) + 0.2 && !over;
      const rows = stomp ? [...new Set(waveTimes(S, at).map((w) => w.lv))] : [];
      this.strips.forEach((mesh, k) => {
        show(mesh, k < rows.length, pulse(p.wind));
        if (k < rows.length) {
          const top = S.find((q) => q.level === rows[k]).top;
          box(mesh, -C.APPLE_X_LIMIT - 1, top - 0.2, C.APPLE_X_LIMIT + 1, top + WAVE_H + 0.5);
        }
      });
      const through = stomp && at.f1 !== at.f0;
      show(this.drop, through, pulse(p.wind));
      if (through) box(this.drop, at.x0 - CR, Y(S, at.f1) - CR + 0.3, at.x0 + CR, Y(S, at.f0));
      // The waves on their way (at the same time as the Big Apple).
      const waves = this.round.waves.filter((w) => t >= w.t0 && Math.abs(waveX(w, t)) < Rules.WAVE_END);
      const cam = this.camera.position;
      this.waveMeshes.forEach((mesh, k) => {
        const w = waves[k];
        mesh.setEnabled(!!w);
        if (w) {
          const z = w.lv ? -0.9 : FRONT - 1.4; // (in front of the apples, and of the grass they stand in, raised as it is)
          mesh.position.set(waveX(w, t), S.find((q) => q.level === w.lv).top + 0.1 + (w.lv ? 0 : (cam.y * z) / cam.z), z);
          const grow = Math.min(1, (t - w.t0) / 0.15);
          mesh.scaling.set(grow, grow, grow);
        }
      });
    }

    // The camera: fixed, side on, back far enough to see the whole stage
    // (its width, up to the canopy) on this screen; shaken by landings. On
    // a tall screen (a phone held upright), the play in the middle, the
    // ground coming on toward you under it (its grass: _sow), the canopy
    // fading into the sky over it (SkyFade).
    // The tree, the side trees and the clouds kept to it, as Branch
    // Climber's lobby has them (seen square on, there): the tree's foot on
    // the ground's back edge, its canopy's bottom at the top of the stage.
    _aim(dt) {
      const cam = this.camera;
      const aspect = this.engine.getAspectRatio(cam);
      const tanV = Math.tan(FOV / 2);
      const halfH = (VIEW.top - VIEW.bottom) / 2;
      const D = Math.max(halfH / tanV, VIEW.x / (tanV * aspect));
      // (Its middle: the stage's; a tall screen's, the play's, from the
      // names under the ground's apples up to the canopy's bottom.)
      const tall = (this.tall = aspect < 1);
      const mid = tall ? (VIEW.bottom + CEIL) / 2 : (VIEW.top + VIEW.bottom) / 2;
      this.lawn.setEnabled(tall);
      this.skyFade = tall ? SKY_FADE : [1e4, 2e4];
      cam.position.set(0, mid + D * Math.sin(PITCH), -D * Math.cos(PITCH));
      cam.rotation.set(PITCH, 0, 0);
      // What's seen at the stage (z 0).
      this.viewHalfW = D * tanV * aspect;
      this.viewBottom = mid - D * tanV;
      const viewTop = (this.viewTop = mid + D * tanV);
      // z back, as much bigger than at the ground's back edge as it is farther.
      const { y, z } = cam.position;
      const far = (zb) => (zb - z) / (BACK - z);
      const k = far(COLUMN_Z);
      const k0 = (COLUMN_Z - z) / -z; // (as at the stage)
      this.tree.position.set(0, y - y * k, COLUMN_Z);
      this.tree.scaling.setAll(SCALE * k0);
      for (const t of this.sideTrees) {
        t.position.set(t.side * (SIDE_X + TRUNK_R * SCALE) * k0, y - y * k, COLUMN_Z);
        t.scaling.setAll(SCALE * k0);
      }
      const kc = far(CLOUD_Z);
      const ks = (CLOUD_Z - z) / -z; // (as much wider than at the stage, where viewHalfW is: the whole width seen there)
      this.sky = { left: -this.viewHalfW * ks, right: this.viewHalfW * ks, bottom: y - y * kc, top: y + (viewTop - y) * kc, unit: (kc * (viewTop - this.viewBottom)) / (2 * C.CAMERA_HALF_HEIGHT) };
      this.camFx.apply(cam, dt, this.clock);
    }
  }

  Object.assign(BigApple, { Mode: BigAppleMode, NAME, HOW_TO });
})();
