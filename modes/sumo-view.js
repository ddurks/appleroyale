// Stump Sumo's drawing: the stump, the apples and the camera (modes/sumo.js
// has the rules and the game's description). Needs common.js, grass.js,
// arena3d.js and sumo.js; adds the game to window.StumpSumo.

(function () {
  "use strict";

  const { Rules } = StumpSumo;
  const { Round, DT, N, R, WIND_MIN, RINGS, CORE_R, WARN, GROUND_Y, travel, winding } = Rules;
  const TAU = 2 * Math.PI;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "stump sumo";
  const HOW_TO = "swipe to lunge and knock them off the stump!\nlonger swipes wind up longer and hit harder";
  const KEYS = "WASD or arrows to move · swipe with the mouse to lunge";
  const GESTURES = "drag to move"; // on a touch screen (arena3d.js Stick)
  const LOBBY_TIME = 8; // seconds on the stump, nothing cracking, before the round (royale.js's)
  const GO_T = 0.6; // "go!" up this long as it starts (royale.js GO_BANNER_TIME)
  const PITCH = 1; // the camera, looking down this far from level (radians)
  const FOV = 0.8;
  const TOP_ROOM = 0.8; // of the screen's top half kept for the stump (the HUD over the rest)
  const SIDE_ROOM = 0.94;
  const ZOOM = 1.5; // 1/s, the camera easing in as the stump shrinks
  const FALL_IN = 1.1; // seconds of the camera tipping down from the sky, coming in
  const OVER_WAIT = 1; // before a tap plays again
  const DROP_GAP = 0.12; // seconds between apples dropping onto the stump, in the lobby
  const CRACK = new BABYLON.Color3(0.15, 0.03, 0);
  const lerp = (a, b, t) => a + (b - a) * t;

  // The stump is stump.glb, the foot of Apple Toss's tree, big: its bark's edge is the outermost ring's, its top the plane y = 0,
  // its roots' flare going into the ground (GROUND_Y). Its shape as modelled (it's
  // round): the bark, from the flare up to the top, as [radius, height, the
  // bark texture's v], and its normals there (out, up); the cut top's edge,
  // inside a lip of bark; how wide its dark rings are. Each round it's cut
  // up into that round's rings (pieceShape), in its own materials.
  const STUMP_K = RINGS[0].r / 3.5;
  const STUMP_H = 1.5;
  const BARK = [[4.6, 0, 1], [3.96, 0.71, 0.913], [3.5, 1.5, 0.816]];
  const BARK_N = [[0.74, 0.67], [0.8, 0.59], [0.86, 0.5]];
  const CUT_R = 3.22;
  const BAND = 0.18;
  const FOOT = -STUMP_H * STUMP_K;
  const BARK_U = 3 / TAU; // the bark texture's u, a radian round
  const [M_BARK, M_CUT, M_SHADE, M_RING, M_TORN] = [0, 1, 2, 3, 4]; // its materials (Sumo._stumpLook)

  // How far out the bark is at height y (0 at the top, down to FOOT).
  function barkR(y) {
    const h = y / STUMP_K + STUMP_H;
    for (let j = 1; j < BARK.length; j++) {
      if (h <= BARK[j][1]) return STUMP_K * lerp(BARK[j - 1][0], BARK[j][0], (h - BARK[j - 1][1]) / (BARK[j][1] - BARK[j - 1][1]));
    }
    return STUMP_K * BARK[BARK.length - 1][0];
  }

  // One ring's piece of the stump (or the core: ring RINGS.length), as
  // plain triangles round its own top middle, in groups by material: its
  // top the cut wood (every other ring a touch darker), with a dark ring
  // at its edge as the model's; the outermost ring's top a lip of bark at
  // the edge, and its outside the model's bark, down the flare; inside
  // and between pieces, wood broken open. Angles are round the heart.
  function pieceShape(round, k, a0, a1) {
    const heart = round.heart;
    const core = k === RINGS.length;
    const steps = Math.max(2, Math.ceil((a1 - a0) / 0.1));
    // How far from the heart, at angle a, a circle's edge is.
    const reach = (c, a) => {
      const ux = Math.cos(a), uz = Math.sin(a);
      const wx = heart.x - c.x, wz = heart.z - c.z;
      const b = wx * ux + wz * uz;
      return -b + Math.sqrt(b * b - (wx * wx + wz * wz - c.r * c.r));
    };
    const outer = (a) => reach(round.circles[k], a);
    const inner = (a) => (core ? 0 : reach(round.circles[k + 1], a));
    const lip = (a) => reach({ x: 0, z: 0, r: CUT_R * STUMP_K }, a);
    const at = (a, r, y) => [heart.x + r * Math.cos(a), y, heart.z + r * Math.sin(a)];
    // Its top middle, which it's drawn round, so it can tip about it.
    const am = (a0 + a1) / 2;
    const mid = core ? [heart.x, 0, heart.z] : at(am, (inner(am) + outer(am)) / 2, 0);
    // The bark at angle t round the stump's middle, at point j of its shape.
    const bark = (t, j) => [STUMP_K * BARK[j][0] * Math.cos(t), (BARK[j][1] - STUMP_H) * STUMP_K, STUMP_K * BARK[j][0] * Math.sin(t)];
    const groups = Array.from({ length: 5 }, () => ({ pos: [], nor: [], uv: [] }));
    const tri = (g, vs, ns, uvs) => {
      const G = groups[g];
      // No normals given: the triangle's own, facing out of the piece
      // (away from its top middle). (Both sides are drawn, lit by these.)
      if (!ns) {
        const [p, q, r] = vs;
        const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const out = [0, 1, 2].reduce((d, c) => d + n[c] * ((p[c] + q[c] + r[c]) / 3 - mid[c]), 0);
        const l = (out < 0 ? -1 : 1) * (Math.hypot(...n) || 1);
        ns = [0, 1, 2].map(() => n.map((c) => c / l));
      }
      for (let i = 0; i < 3; i++) {
        G.pos.push(...vs[i]);
        G.nor.push(...ns[i]);
        G.uv.push(...(uvs ? uvs[i] : [0.5, 0.5]));
      }
    };
    const quad = (g, vs, ns, uvs) => {
      const pick = (arr, ids) => arr && ids.map((i) => arr[i]);
      tri(g, pick(vs, [0, 1, 2]), pick(ns, [0, 1, 2]), pick(uvs, [0, 1, 2]));
      tri(g, pick(vs, [0, 2, 3]), pick(ns, [0, 2, 3]), pick(uvs, [0, 2, 3]));
    };
    const UP = [0, 1, 0];
    const top = (g, a, b, ra, rb, rc, rd) => quad(g, [at(a, ra, 0), at(b, rb, 0), at(b, rc, 0), at(a, rd, 0)], [UP, UP, UP, UP]);
    const angle = (a) => Math.atan2(at(a, outer(a), 0)[2], at(a, outer(a), 0)[0]); // round the middle, of its edge at a
    const cut = k % 2 ? M_SHADE : M_CUT;
    let tp = angle(a0);
    for (let j = 0; j < steps; j++) {
      const p = a0 + ((a1 - a0) * j) / steps;
      const q = a0 + ((a1 - a0) * (j + 1)) / steps;
      const [po, qo, pi, qi] = [outer(p), outer(q), inner(p), inner(q)];
      if (k === 0) {
        // The top: cut wood, then the lip of bark; the outside the bark,
        // down the flare to its foot.
        top(cut, p, q, pi, qi, lip(q), lip(p));
        top(M_BARK, p, q, lip(p), lip(q), qo, po);
        let tq = angle(q);
        tq = tp + Math.atan2(Math.sin(tq - tp), Math.cos(tq - tp));
        for (let s = BARK.length - 1; s > 0; s--) {
          const n = (t, s) => [BARK_N[s][0] * Math.cos(t), BARK_N[s][1], BARK_N[s][0] * Math.sin(t)];
          const uv = (t, s) => [BARK_U * t, BARK[s][2]];
          quad(M_BARK, [bark(tp, s), bark(tq, s), bark(tq, s - 1), bark(tp, s - 1)], [n(tp, s), n(tq, s), n(tq, s - 1), n(tp, s - 1)], [uv(tp, s), uv(tq, s), uv(tq, s - 1), uv(tp, s - 1)]);
        }
        tp = tq;
      } else {
        // The top: cut wood, then the dark ring at its edge; the outside
        // broken open (seen once the ring outside it's gone).
        const band = Math.min(BAND * STUMP_K, (po - pi) / 4);
        top(cut, p, q, pi, qi, qo - band, po - band);
        top(M_RING, p, q, po - band, qo - band, qo, po);
        quad(M_TORN, [at(p, po, 0), at(q, qo, 0), at(q, qo, FOOT), at(p, po, FOOT)]);
      }
      if (!core) quad(M_TORN, [at(p, pi, 0), at(q, qi, 0), at(q, qi, FOOT), at(p, pi, FOOT)]);
    }
    // Its ends, broken open: the outermost ring's out to the bark's shape.
    if (!core) {
      for (const a of [a0, a1]) {
        const i0 = at(a, inner(a), 0);
        const t = angle(a);
        const rim = k === 0 ? BARK.map((_, s) => bark(t, BARK.length - 1 - s)) : [at(a, outer(a), 0), at(a, outer(a), FOOT)];
        const edge = [...rim, at(a, inner(a), FOOT)];
        for (let s = 0; s + 1 < edge.length; s++) tri(M_TORN, [i0, edge[s], edge[s + 1]]);
      }
    }
    for (const G of groups) for (let i = 0; i < G.pos.length; i += 3) for (let c = 0; c < 3; c++) G.pos[i + c] -= mid[c];
    return { groups, mid };
  }

  class Sumo {
    static async create(engine, canvas) {
      const sumo = new Sumo(engine, canvas);
      await sumo._init();
      return sumo;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.jolt = new Jolt();
      this.stick = new Stick(canvas, { swipe: true });
      this.shake = 0;
      this.clock = 0;
      this.acc = 0;
      this.pieceViews = [];
      this.puffs = [];
      this.view = { x: 0, z: 0, r: RINGS[0].r + 1 };
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
      this.spots = Array.from({ length: N }, () => new V3());
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", new V3(0, 20, -20), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.5;
      this.camera.maxZ = 400;
      this.faces = loadFaces(scene);
      this.burst = new AppleSliceBurstEffect(scene);
      this.tags = new NameTags(scene, this.camera, N);
      const [apple, tree, stump] = await Promise.all([
        BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "apple.glb", scene),
        BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "tosstree.glb", scene),
        BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "stump.glb", scene),
        this.burst.preload(),
      ]);
      this._buildOrchard(tree);
      this._stumpLook(stump);
      this._buildMarks();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, fewer pixels.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.sumo = this; // handy for debugging in the console
    }

    // The orchard: bare dirt beneath the stump, grass swaying beyond it, and
    // apple trees round about, as tall as Apple Toss's against an apple
    // (some fifteen to twenty apples), far enough back that the camera's
    // never in one. The trees are one tree drawn thirty times (instances:
    // a draw for each of its parts, not for each tree, and only the trees
    // in view, most of them out of it, each some 70k vertices).
    _buildOrchard(tree) {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateGround("ground", { width: 400, height: 400 }, scene);
      ground.position.y = GROUND_Y;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      const baseRadius = barkR(GROUND_Y);
      this.grass = Grass.field(scene, { y: GROUND_Y, r0: baseRadius - 0.3, r1: 30 });
      this.grass.bare({ x: 0, z: 0, rx: baseRadius, rz: baseRadius, oval: true }, ground.material);
      const far = new Float32Array(16 * 15000);
      for (let i = 0; i < 15000; i++) {
        const r = Math.sqrt(lerp(30 * 30, 110 * 110, Math.random()));
        const a = TAU * Math.random();
        Grass.blade(far, i, r * Math.cos(a), GROUND_Y, r * Math.sin(a), 0.18 + 0.08 * Math.random(), 0.5 + 0.4 * Math.random());
      }
      this.grass.addLayer(far, 1);
      // Where the trees stand: two rounds, staggered.
      const places = [];
      for (let i = 0; i < 30; i++) {
        const outer = i >= 13;
        const k = outer ? i - 13 : i;
        const n = outer ? 17 : 13;
        const a = ((k + (outer ? 0.5 : 0)) / n) * TAU + 0.15 * Math.sin(i * 7);
        const r = (outer ? 66 : 48) + 6 * ((i * 0.618) % 1);
        const size = 1.2 + 0.4 * ((i * 0.37) % 1); // (the tree is 27 high as modelled, an apple 2.5)
        places.push({ size, yaw: a * 5, at: new V3(r * Math.cos(a), GROUND_Y, r * Math.sin(a)) });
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
    }

    // stump.glb's materials, for the stump's pieces (_buildStump): its bark,
    // its cut top (and a touch darker), its dark rings; and wood broken
    // open, the cut's, lighter. (The model itself isn't drawn whole.)
    _stumpLook(container) {
      container.addAllToScene();
      for (const m of container.meshes) m.setEnabled(false);
      // (Copies lit by the normals as given, both sides: the model's light
      // its back faces as their backs, and these pieces aren't the model's
      // way round.)
      const mat = (name) => {
        const m = container.materials.find((m) => m.name === name).clone(`sumo_${name}`);
        m.twoSidedLighting = false;
        return m;
      };
      const cut = mat("tt_cut");
      const shade = cut.clone("tt_cut_shade");
      shade.albedoColor = cut.albedoColor.scale(0.93);
      const torn = cut.clone("tt_torn");
      torn.albedoColor = new BABYLON.Color3(0.8, 0.62, 0.4);
      const mats = [];
      [mats[M_BARK], mats[M_CUT], mats[M_SHADE], mats[M_RING], mats[M_TORN]] = [mat("tt_bark"), cut, shade, mat("tt_cut_ring"), torn];
      this.stumpMat = new BABYLON.MultiMaterial("stump", this.scene);
      this.stumpMat.subMaterials = mats;
    }

    // What's drawn on the stump: a shadow under each apple, the arrow of a
    // lunge being wound, the ring under yours, the puffs of a hit or a
    // thump on the grass.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.isVisible = false;
      // An arrow along +z, 0 to 1 long.
      const arrow = new BABYLON.Mesh("arrow", scene);
      const data = new BABYLON.VertexData();
      data.positions = [-0.18, 0, 0, 0.18, 0, 0, 0.18, 0, 0.62, -0.18, 0, 0.62, -0.45, 0, 0.62, 0.45, 0, 0.62, 0, 0, 1];
      data.indices = [0, 2, 1, 0, 3, 2, 4, 6, 5];
      data.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
      data.applyToMesh(arrow);
      const am = new BABYLON.StandardMaterial("arrowMat", scene);
      am.disableLighting = true;
      am.emissiveColor = new BABYLON.Color3(1, 1, 1);
      am.alpha = 0.75;
      am.backFaceCulling = false;
      arrow.material = am;
      arrow.isVisible = false;
      this.arrow = arrow;
      // A thin ring lying flat, for puffs and for yours.
      const ring = BABYLON.MeshBuilder.CreateTorus("puff", { diameter: 2, thickness: 0.12, tessellation: 32 }, scene);
      const pm = new BABYLON.StandardMaterial("puffMat", scene);
      pm.disableLighting = true;
      pm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      ring.material = pm;
      ring.setEnabled(false);
      for (let i = 0; i < 10; i++) {
        const m = ring.clone(`puff${i}`);
        m.setEnabled(false);
        this.puffs.push({ mesh: m, t: 1, life: 1, grow: 1 });
      }
      this.youRing = BABYLON.MeshBuilder.CreateTorus("youRing", { diameter: 2 * R + 0.3, thickness: 0.1, tessellation: 32 }, scene);
      const ym = new BABYLON.StandardMaterial("youRingMat", scene);
      ym.disableLighting = true;
      ym.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
      this.youRing.material = ym;
    }

    // An apple, as Royale's: the model (squashed from its feet), its own
    // face, its shadow and its arrow; yours with the yellow cone over it.
    _addApple(container, i) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`sumo${i}`, scene);
      const yaw = new BABYLON.TransformNode(`sumoYaw${i}`, scene);
      const lean = new BABYLON.TransformNode(`sumoLean${i}`, scene);
      const squash = new BABYLON.TransformNode(`sumoSquash${i}`, scene);
      yaw.parent = node;
      lean.parent = yaw;
      squash.parent = lean;
      const inst = container.instantiateModelsToScene((n) => `s${i}_${n}`, false);
      const root = inst.rootNodes[0];
      root.parent = squash;
      for (const ag of inst.animationGroups) ag.stop();
      const idle = inst.animationGroups.find((ag) => /idle/i.test(ag.name));
      if (idle) {
        idle.start(true, 1.8 + 0.5 * Math.random());
        idle.goToFrame(idle.from + Math.random() * (idle.to - idle.from));
      }
      const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
      const v = {
        i, node, yaw, lean, squash, root, body,
        red: body.material,
        face: new Face(root, this.faces, `sumoFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`shadow${i}`), { rotation: new V3(Math.PI / 2, 0, 0) }),
        arrow: this.arrow.createInstance(`arrow${i}`),
        tall: 1, tallV: 0, tilt: 0, heading: 0, hurt: 0, hop: 0,
        drop: new DropIn(40),
      };
      if (i === 0) {
        const cone = BABYLON.MeshBuilder.CreateCylinder("you", { height: 0.9, diameterTop: 0, diameterBottom: 0.8, tessellation: 6 }, scene);
        const cm = new BABYLON.StandardMaterial("youMat", scene);
        cm.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
        cm.disableLighting = true;
        cone.material = cm;
        cone.rotation.x = Math.PI;
        cone.parent = node;
        cone.renderingGroupId = 1; // over everything: yours is never lost
        v.cone = cone;
      }
      return v;
    }

    // ─── Rounds ──────────────────────────────────────────────────────

    enter() {
      this.active = true;
      this.fallIn = 0;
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

    // A new round, from its lobby: everyone dropping onto the stump, free
    // to mill about (the stump holding them) till it starts.
    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
      this.acc = 0;
      this.youOut = false;
      this.stick.enable(false);
      // Colours: yours as picked on the title, the bots' as in Royale.
      const yours = appleColour();
      this.apples.forEach((v, i) => {
        v.colour = i === 0 ? yours : otherColour(i - 1, yours);
        v.body.material = appleSkin(v.red, v.colour);
        const a = this.round.apples[i];
        v.px = a.x;
        v.pz = a.z;
        v.heading = Math.atan2(-a.fx, -a.fz);
        v.tall = 1;
        v.tallV = v.tilt = v.hurt = 0;
        v.node.setEnabled(true);
        v.shadow.setEnabled(true);
        v.root.setEnabled(true);
        v.face.set(null);
        v.drop.start(DROP_FROM + 3);
        v.dropAt = DROP_GAP * ((i * 3) % N); // not round in order
        v.out = false;
      });
      this._buildStump();
      const m = this.round.middle();
      this.view = { x: m.x, z: m.z, r: m.r + 1.2 };
      for (const p of this.puffs) p.mesh.setEnabled(false);
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      if (this.active) showBanner(`${NAME}\n${HOW_TO}\n${touch ? GESTURES : KEYS}`, true);
      this._hud();
    }

    // The stump for this round's rings (the heart moves round to round).
    _buildStump() {
      for (const pv of this.pieceViews) if (pv.mesh) pv.mesh.dispose();
      if (this.core) this.core.dispose();
      const r = this.round;
      this.pieceViews = r.pieces.map((piece) => {
        const { groups, mid } = pieceShape(r, piece.ring, piece.a0, piece.a1);
        return { piece, groups, home: new V3(...mid), mesh: null, vy: 0, tip: 0, gone: false, landed: false };
      });
      const core = pieceShape(r, RINGS.length, 0, TAU);
      this.core = this._stumpMesh("core", [{ groups: core.groups, at: [0, 0, 0] }]);
      this.core.position.set(...core.mid);
      this._wholeStump();
    }

    // The pieces still whole, as one mesh (a draw for each material, not
    // for each piece): made again as each comes loose and gets its own.
    _wholeStump() {
      if (this.whole) this.whole.dispose();
      const whole = this.pieceViews.filter((pv) => !pv.mesh);
      this.whole = whole.length ? this._stumpMesh("stump", whole.map((pv) => ({ groups: pv.groups, at: pv.home.asArray() }))) : null; // (none once they've all come loose)
    }

    // A mesh of pieces of the stump (pieceShape's groups, each moved by
    // `at`), in a part for each of stump.glb's materials.
    _stumpMesh(name, shapes) {
      const pos = [], nor = [], uv = [], parts = [];
      for (let m = 0; m < 5; m++) {
        const from = pos.length / 3;
        for (const { groups, at } of shapes) {
          const g = groups[m];
          for (let i = 0; i < g.pos.length; i++) pos.push(g.pos[i] + at[i % 3]);
          for (const n of g.nor) nor.push(n);
          for (const u of g.uv) uv.push(u);
        }
        parts.push([m, from, pos.length / 3 - from]);
      }
      const mesh = new BABYLON.Mesh(name, this.scene);
      const data = new BABYLON.VertexData();
      Object.assign(data, { positions: pos, normals: nor, uvs: uv, indices: Array.from({ length: pos.length / 3 }, (_, i) => i) });
      data.applyToMesh(mesh);
      mesh.subMeshes = [];
      for (const [m, from, n] of parts) if (n) new BABYLON.SubMesh(m, from, n, from, n, mesh);
      mesh.material = this.stumpMat;
      mesh.isPickable = false;
      mesh.overlayColor = CRACK;
      return mesh;
    }

    // Royale's status line, top left (royale.js _updateHUD, _aliveStatus).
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

    // ─── A frame ─────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      this.grass.update(dt, 1 + 0.5 * Math.sin(0.25 * this.clock) + 0.3 * Math.sin(0.61 * this.clock)); // a breeze, rising and falling
      const r = this.round;
      if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else if (this.state === "lobby" || this.state === "play") {
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          const s = this.stick.read();
          const you = [{ x: s.x, z: s.y, button: s.button }];
          for (const v of this.apples) {
            v.px = r.apples[v.i].x;
            v.pz = r.apples[v.i].z;
          }
          if (this.state === "lobby") r.lobby(you);
          else r.step(you);
          this._events();
        }
        if (this.state === "lobby") {
          // Yours moves once it's dropped in; at the end, the round starts
          // from where everyone stands.
          if (!this.stick.on && this.apples[0].drop.landed) this.stick.enable(this.active);
          this.lobbyT -= dt;
          if (this.lobbyT <= 0) {
            r.start();
            this.state = "play";
            this.goT = GO_T;
            if (this.active) showBanner("go!");
          }
        } else if (this.goT > 0 && (this.goT -= dt) <= 0 && this.active && this.state === "play") showBanner("");
      } else {
        // Over: the rules run on for apples still falling and the winner's
        // last slide.
        if (this.state === "over") this.overT += dt;
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          for (const v of this.apples) {
            v.px = r.apples[v.i].x;
            v.pz = r.apples[v.i].z;
          }
          r.step([]);
          this._events();
        }
      }
      const alpha = this.acc / DT;
      for (const v of this.apples) this._drawApple(v, dt, alpha);
      this._drawStump(dt);
      this._drawPuffs(dt);
      this._aim(dt);
      this._hud();
      // The names under the apples, as Royale's.
      this.tags.update(this.apples.map((v) => (this.active && !v.out && v.node.position.y < 25 ? this.spots[v.i].copyFrom(v.node.position) : null)));
      // The grass giving way under an apple come down onto it.
      this.grass.press(this.apples.map((v) => (!v.out && r.apples[v.i].state === "fall" && v.node.position.y < GROUND_Y + 1.5 ? { x: v.node.position.x, y: GROUND_Y, z: v.node.position.z, r: 1.2 } : null)));
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "crack") {
          // (drawn by _drawStump)
        } else if (e.type === "lunge") {
          v.tallV += 4;
        } else if (e.type === "hit" || e.type === "clash") {
          const w = this.apples[e.j];
          w.hurt = 0.7;
          w.tallV -= 9;
          v.tallV -= 4;
          if (e.type === "clash") v.hurt = 0.5;
          const a = r.apples[e.i], b = r.apples[e.j];
          this._puff((a.x + b.x) / 2, 0.5, (a.z + b.z) / 2, 0.5, 1.6, 0.3);
          if (e.i === 0 || e.j === 0) {
            this.shake = Math.max(this.shake, e.j === 0 ? 0.03 : 0.015);
            navigator.vibrate?.(e.j === 0 ? 40 : 20); // and the phone, harder for the one hit
          }
        } else if (e.type === "bump") {
          this.apples[e.j].tallV -= 3;
        } else if (e.type === "fall") {
          v.face.set("woah");
          if (e.i === 0) {
            this.youOut = true;
            this.stick.enable(false);
            this.jolt.start();
          }
        } else if (e.type === "thump") {
          // Down on the grass: a puff of dust, and it bursts, as Royale's.
          const a = r.apples[e.i];
          this._puff(a.x, GROUND_Y + 0.05, a.z, 0.4, 3, 0.8);
          this._burst(v, a);
          v.node.setEnabled(false);
          v.shadow.setEnabled(false);
          v.out = true;
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active) showBanner(wonWords(e.i === 0 ? "you win" : `${NameTags.nameOf(e.i)} wins`));
        }
      }
      r.events.length = 0;
    }

    // The apple burst into slices, in its own colour.
    _burst(v, a) {
      this.burst.burst({
        center: new V3(a.x, GROUND_Y + 0.6, a.z),
        colour: v.colour,
        lifetimeMs: 1800,
        radialMin: 0.6,
        radialMax: 1.6,
        upMin: 3.5,
        upMax: 5.5,
        gravity: -26,
      });
    }

    _drawApple(v, dt, alpha) {
      if (v.out) return;
      const r = this.round;
      const a = r.apples[v.i];
      let x = lerp(v.px, a.x, alpha);
      let z = lerp(v.pz, a.z, alpha);
      let y = a.y;
      // Going over the edge: down the bark's flare, not through it.
      if (a.state === "fall" && y < 0) {
        const d = Math.hypot(x, z);
        const rim = RINGS[0].r - 0.3;
        const p0 = d > RINGS[0].r - R && r.pieceAt((x / d) * rim, (z / d) * rim);
        const clear = barkR(y) + 0.9 * R * Math.min(1, -y / R);
        if (p0 && p0.state !== "gone" && d < clear) (x *= clear / d), (z *= clear / d);
      }
      // Dropping in, through the 3-2-1.
      if (this.state === "lobby" || v.drop.y > 0 || v.drop.t < 0.3) {
        if (LOBBY_TIME - this.lobbyT < v.dropAt) y = 30;
        else {
          const was = v.drop.landed;
          v.drop.update(dt);
          y = v.drop.y;
          if (!was && v.drop.landed) this._puff(x, 0.03, z, 0.6, 1.5, 0.25);
        }
      }
      v.node.position.set(x, y, z);

      // Turned the way it faces (its face is its -z).
      const want = Math.atan2(-a.fx, -a.fz);
      let d = want - v.heading;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      v.heading += d * (1 - Math.exp(-14 * dt));
      v.yaw.rotation.y = v.heading;

      // Squash: a spring for its height, aimed by what it's doing; a lean
      // back winding up, forward lunging; a hop as it walks.
      let tall = 1;
      let tilt = 0;
      const speed = Math.hypot(a.vx, a.vz);
      if (winding(a)) {
        tall = 1 - 0.32 * a.charge - 0.05;
        tilt = 0.12 + 0.3 * a.charge;
      } else if (a.state === "lunge") {
        tall = 1.12;
        tilt = -0.35;
      } else if (a.state === "stun") {
        tilt = 0.25 * Math.sin(a.st * 30);
      } else if (a.state === "fall") {
        tilt = v.tilt + 6 * dt;
      }
      v.tallV += (90 * (tall - v.tall) - 9 * v.tallV) * dt;
      v.tall += v.tallV * dt;
      if (a.state === "fall") v.tilt = tilt;
      else v.tilt += (tilt - v.tilt) * (1 - Math.exp(-12 * dt));
      const tl = v.tall * (this.state === "lobby" ? v.drop.tall : 1);
      const wide = 1 / Math.sqrt(Math.max(0.4, tl));
      v.squash.scaling.set(wide, tl, wide);
      v.lean.rotation.x = v.tilt;
      const walking = (a.state === "free" || a.state === "recover") && speed > 1.2 && a.y === 0;
      v.hop = walking ? v.hop + dt * (6 + speed) : 0;
      v.squash.position.y = walking ? 0.18 * Math.abs(Math.sin(v.hop)) : 0;
      if (r.over && v.i === r.winner) {
        // The winner jumps for joy.
        v.hop += dt * 7;
        v.squash.position.y = 0.9 * Math.abs(Math.sin(v.hop));
      }

      // Its shadow, on the wood or the grass; its arrow, winding up.
      const onWood = r.holds(x, z);
      const ground = onWood && a.y > -0.5 ? 0.03 : GROUND_Y + 0.03;
      v.shadow.position.set(x, ground, z);
      v.shadow.scaling.setAll(Math.max(0.3, 1 - (y - ground) * 0.08));
      v.shadow.setEnabled(y < 25);
      if (a.state === "swipe" || (a.state === "wind" && a.st >= WIND_MIN)) {
        v.arrow.setEnabled(true);
        const len = travel(a.charge);
        v.arrow.position.set(x + a.fx * R, 0.05, z + a.fz * R);
        v.arrow.rotation.y = Math.atan2(a.fx, a.fz);
        v.arrow.scaling.set(1, 1, len);
      } else v.arrow.setEnabled(false);
      if (v.cone) {
        v.cone.position.y = 2.9 + 0.15 * Math.sin(this.clock * 4);
        this.youRing.setEnabled(a.alive && y === 0);
        this.youRing.position.set(x, 0.04, z);
      }

      // Its face: what it's doing, and where it is.
      v.hurt -= dt;
      let face = null;
      if (a.state === "fall") face = "woah";
      else if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0) face = "grimace";
      else if (winding(a) || a.state === "lunge") face = "frown";
      else if (this.state === "play" && !r.holds(x + a.vx * 0.3, z + a.vz * 0.3)) face = "o";
      v.face.set(face);
    }

    // Pieces cracking (shaking, darkening in pulses), dropping and tipping
    // down to the grass (a puff as it lands) and into the earth; the core
    // crumbling at its rim.
    _drawStump(dt) {
      const r = this.round;
      let loose = false;
      for (const pv of this.pieceViews) {
        const p = pv.piece;
        if (p.state === "whole") continue;
        if (!pv.mesh) {
          pv.mesh = this._stumpMesh("piece", [{ groups: pv.groups, at: [0, 0, 0] }]);
          pv.mesh.position.copyFrom(pv.home);
          loose = true;
        }
        const m = pv.mesh;
        if (p.state === "crack") {
          const f = Math.min(1, (r.t - p.crackAt) / WARN);
          m.renderOverlay = true;
          m.overlayAlpha = (0.25 + 0.35 * f) * (0.5 + 0.5 * Math.sin(r.t * (8 + 14 * f)));
          const j = 0.03 + 0.07 * f;
          m.position.set(pv.home.x + j * Math.sin(this.clock * 61), pv.home.y - 0.12 * f, pv.home.z + j * Math.cos(this.clock * 53));
        } else if (!pv.gone) {
          m.renderOverlay = false;
          // Tipping outward from the heart as it drops.
          pv.vy -= 26 * dt;
          m.position.y += pv.vy * dt;
          pv.tip += dt * 1.6;
          const ox = pv.home.x - r.heart.x, oz = pv.home.z - r.heart.z;
          const ol = Math.hypot(ox, oz) || 1;
          m.rotationQuaternion = BABYLON.Quaternion.RotationAxis(new V3(oz / ol, 0, -ox / ol), -pv.tip);
          if (!pv.landed && m.position.y < GROUND_Y + 1) {
            pv.landed = true;
            this._puff(m.position.x, GROUND_Y + 0.05, m.position.z, 1, 4, 0.9);
          }
          if (m.position.y < GROUND_Y - 4) {
            // (Down in the earth, out of sight.)
            pv.gone = true;
            m.setEnabled(false);
          }
        }
      }
      if (loose) this._wholeStump();
      const s = r.coreR / CORE_R;
      this.core.scaling.set(s, 1, s);
    }

    // A ring spreading and fading: a hit, a landing, a thump.
    _puff(x, y, z, size, grow, life) {
      const p = this.puffs.find((q) => q.t >= q.life) || this.puffs[0];
      p.t = 0;
      p.life = life;
      p.size = size;
      p.grow = grow;
      p.mesh.position.set(x, y, z);
      p.mesh.setEnabled(true);
    }

    _drawPuffs(dt) {
      for (const p of this.puffs) {
        if (p.t >= p.life) continue;
        p.t += dt;
        const f = Math.min(1, p.t / p.life);
        p.mesh.scaling.setAll(p.size + p.grow * (1 - (1 - f) ** 2));
        p.mesh.visibility = 1 - f;
        if (f >= 1) p.mesh.setEnabled(false);
      }
    }

    // The camera: fixed, looking down at a steep three-quarter, back far
    // enough to see what's left of the stump (and a little round it) on
    // this screen; easing in as the stump shrinks, onto the winner at the
    // end.
    _aim(dt) {
      const r = this.round;
      let want;
      if (r.over && r.winner >= 0) {
        const w = r.apples[r.winner];
        want = { x: w.x, z: w.z + 2.4, r: 3.5 }; // it low on the screen, under the words
      } else {
        const m = r.middle();
        want = { x: m.x, z: m.z, r: Math.max(m.r, 2.5) + 1.2 };
      }
      const k = 1 - Math.exp(-ZOOM * dt);
      const v = this.view;
      v.x += (want.x - v.x) * k;
      v.z += (want.z - v.z) * k;
      v.r += (want.r - v.r) * k;
      const D = this._fit(v.r);
      const cam = this.camera;
      cam.position.set(v.x, D * Math.sin(PITCH), v.z - D * Math.cos(PITCH));
      cam.rotation.set(PITCH, 0, 0);
      if (this.fallIn < FALL_IN) {
        this.fallIn += dt;
        cam.rotation.x -= INTRO_PITCH * (1 - fallEase(Math.min(1, this.fallIn / FALL_IN)));
      }
      this.shake *= Math.exp(-10 * dt);
      cam.rotation.x += this.shake * Math.cos(47 * this.clock);
      cam.rotation.y += this.shake * Math.sin(61 * this.clock);
      this.jolt.update(dt, cam);
    }

    // How far back the camera has to be for a circle of radius rad on the
    // stump (and apples standing on its rim) to fit the screen.
    _fit(rad) {
      const aspect = this.engine.getAspectRatio(this.camera);
      const tanV = Math.tan(FOV / 2);
      const tanH = tanV * aspect;
      const sp = Math.sin(PITCH), cp = Math.cos(PITCH);
      const fits = (D) => {
        for (let i = 0; i < 16; i++) {
          const px = rad * Math.cos((i * Math.PI) / 8);
          const pz = rad * Math.sin((i * Math.PI) / 8);
          for (const py of [0, 2.4]) {
            // From the camera (looking at the origin from D back).
            const dx = px, dy = py - D * sp, dz = pz + D * cp;
            const depth = -dy * sp + dz * cp;
            const up = dy * cp + dz * sp;
            if (Math.abs(dx) > SIDE_ROOM * tanH * depth) return false;
            if (up > TOP_ROOM * tanV * depth || up < -SIDE_ROOM * tanV * depth) return false;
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
  }

  Object.assign(StumpSumo, { Mode: Sumo, NAME, HOW_TO });
})();
