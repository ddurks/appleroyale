// Balance's drawing: the slice of log on its stump, the apples and the
// camera (modes/balance.js has the rules and the game's description). Needs
// common.js, grass.js, sliceBurst.js, arena3d.js and balance.js; adds the
// game to window.Balance.

(function () {
  "use strict";

  const { Rules } = Balance;
  const { Round, DT, N, R, PLAT_R, GROUND_Y, tiltMaxAt } = Rules;
  const TAU = 2 * Math.PI;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "balance";
  const HOW_TO = "bump them off the log";
  const KEYS = "WASD to roll";
  const GESTURES = "drag to roll"; // on a touch screen (arena3d.js Stick)
  const { LOBBY_TIME, GO_T, OVER_WAIT, HOW_GONE } = PARTY3D.T;
  const PITCH = 0.75; // the camera, looking down this far from level (radians): low enough to see the slice's edge
  const FOV = 0.8;
  const PORTRAIT_FOV = 0.45;
  const TOP_ROOM = 0.8; // of the screen's top half kept for the slice (the HUD over the rest)
  const SIDE_ROOM = 0.94;
  const ZOOM = 1.5; // 1/s, the camera easing toward its framing
  const DROP_GAP = 0.12; // seconds between apples dropping onto the slice, in the lobby
  // The tilt drawn steeper than the rules' (only up and down: seen from
  // above, the rim and every apple are where the rules have them), on a
  // tall post over grass lowered to make room (so the low side never
  // reaches it); the camera banking a share of it, toward the low side.
  const STEEP = 2;
  const GROUND = GROUND_Y - 4.5; // the grass as drawn (lower than the rules' GROUND_Y: a fall's drawn on its own, _drawApple)
  const FALL_G = 26; // u/s², an apple falling as drawn
  const TUMBLE = 6; // rad/s, …turning over as it goes
  const LEVEL = 0.03; // the slice's slope, near enough level for the winner to start jumping
  const BANK = 0.25;
  const ROLL_UPRIGHT = 1.5; // u/s: slower than this, a rolling apple rights itself (its face to you)
  const SUN = [-0.4, -0.2]; // the slice's shadow on the grass: it's cast along (x, -1, z)
  const lerp = (a, b, t) => a + (b - a) * t;
  const AXIS = new V3(); // (scratch, each frame's)
  const TURN = new BABYLON.Quaternion();
  const UPRIGHT = BABYLON.Quaternion.Identity(); // (never changed)

  // The slice: a disc of log SLAB thick, its top the rules' plane, cut wood
  // in rings (stump.glb's cut and dark-ring looks), a lip of bark at the
  // rim and bark down its side; under its middle, stump.glb, stood up tall
  // and thin from the grass (its bark 3.5 round at the top as modelled, 1.5
  // high), its top a little under the slice's.
  const SLAB = 1.3;
  const SEGMENTS = 48;
  const RINGS = [0.16, 0.3, 0.44, 0.57, 0.7, 0.82, 0.93]; // the dark rings, of the radius
  const BAND = 0.018; // their width, of the radius
  const LIP = 0.955; // where the bark's lip begins
  const BARK_V = [0.816, 1]; // stump.glb's bark texture, top to foot
  const BARK_U = 3 / TAU; // …its u, a radian round
  const POST_TOP = 1.6; // the stump's radius at its top
  const [M_BARK, M_CUT, M_SHADE, M_RING] = [0, 1, 2, 3]; // its materials (_sliceLook)

  // The slice as triangles at unit radius, in groups by material.
  function sliceShape() {
    const groups = Array.from({ length: 4 }, () => ({ pos: [], nor: [], uv: [] }));
    const tri = (g, vs, n, uvs) => {
      const G = groups[g];
      for (let i = 0; i < 3; i++) {
        G.pos.push(...vs[i]);
        G.nor.push(...(Array.isArray(n[0]) ? n[i] : n));
        G.uv.push(...(uvs ? uvs[i] : [0.5, 0.5]));
      }
    };
    const at = (a, r, y) => [r * Math.cos(a), y, r * Math.sin(a)];
    const quad = (g, p, q, s, t, n, uv) => {
      tri(g, [p, s, q], n && Array.isArray(n[0]) ? [n[0], n[2], n[1]] : n, uv && [uv[0], uv[2], uv[1]]);
      tri(g, [q, s, t], n && Array.isArray(n[0]) ? [n[1], n[2], n[3]] : n, uv && [uv[1], uv[2], uv[3]]);
    };
    const UP = [0, 1, 0];
    // The top, ring by ring out from the middle.
    const edges = [0];
    for (const r of RINGS) edges.push(r - BAND / 2, r + BAND / 2);
    edges.push(LIP, 1);
    for (let j = 0; j < SEGMENTS; j++) {
      const a = (j * TAU) / SEGMENTS, b = ((j + 1) * TAU) / SEGMENTS;
      for (let k = 0; k + 1 < edges.length; k++) {
        const [r0, r1] = [edges[k], edges[k + 1]];
        const g = k === edges.length - 2 ? M_BARK : k % 2 ? M_RING : (k / 2) % 2 ? M_SHADE : M_CUT;
        if (r0 === 0) tri(g, [at(a, 0, 0), at(b, r1, 0), at(a, r1, 0)], UP);
        else quad(g, at(a, r0, 0), at(b, r0, 0), at(a, r1, 0), at(b, r1, 0), UP);
      }
      // Its side, bark down to the foot; and its underside.
      const n = (t) => [Math.cos(t), 0, Math.sin(t)];
      const uv = (t, v) => [BARK_U * t * PLAT_R * 0.35, v];
      quad(M_BARK, at(a, 1, 0), at(b, 1, 0), at(a, 1, -SLAB), at(b, 1, -SLAB), [n(a), n(b), n(a), n(b)], [uv(a, BARK_V[0]), uv(b, BARK_V[0]), uv(a, BARK_V[1]), uv(b, BARK_V[1])]);
      tri(M_SHADE, [at(a, 0, -SLAB), at(a, 1, -SLAB), at(b, 1, -SLAB)], [0, -1, 0]);
    }
    return groups;
  }

  class BalanceMode {
    static async create(engine, canvas) {
      const game = new BalanceMode(engine, canvas);
      await game._init();
      return game;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.camFx = new CamFx();
      this.stick = new Stick(canvas);
      this.clock = 0;
      this.acc = 0;
      this.view = { x: 0, z: 0, r: PLAT_R + 1.2 };
      this.bank = 0;
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
      this.spots = Array.from({ length: N }, () => new V3());
      this.tiltQ = BABYLON.Quaternion.Identity();
      this.flat = BABYLON.Quaternion.RotationAxis(new V3(1, 0, 0), Math.PI / 2); // a disc lying flat
      this.sliceM = BABYLON.Matrix.Identity();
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
        ...["apple", "tosstree", "stump"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)),
        this.burst.preload(),
      ]);
      this._buildOrchard(tree);
      this._buildSlice(stump);
      this._buildMarks();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, fewer pixels.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.balance = this; // handy for debugging in the console
    }

    // The orchard, as Stump Sumo's (sumo-view.js _buildOrchard): bare dirt
    // under the slice, grass beyond (tufts, then a sparser far layer), and
    // apple trees far enough back that the camera's never in one, one tree
    // drawn as instances (half sumo's places, for phones).
    _buildOrchard(tree) {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateGround("ground", { width: 400, height: 400 }, scene);
      ground.position.y = GROUND;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      const bare = PLAT_R + 1.5;
      this.grass = Grass.field(scene, { y: GROUND, r0: bare - 0.3, r1: 30 });
      this.grass.bare({ x: 0, z: 0, rx: bare, rz: bare, oval: true }, ground.material);
      const far = new Float32Array(16 * 15000);
      for (let i = 0; i < 15000; i++) {
        const r = Math.sqrt(lerp(30 * 30, 110 * 110, Math.random()));
        const a = TAU * Math.random();
        Grass.blade(far, i, r * Math.cos(a), GROUND, r * Math.sin(a), 0.18 + 0.08 * Math.random(), 0.5 + 0.4 * Math.random());
      }
      this.grass.addLayer(far, 1);
      // Where the trees stand: sumo's two rounds, staggered, every other one.
      const places = [];
      for (let i = 0; i < 30; i += 2) {
        const outer = i >= 13;
        const k = outer ? i - 13 : i;
        const n = outer ? 17 : 13;
        const a = ((k + (outer ? 0.5 : 0)) / n) * TAU + 0.15 * Math.sin(i * 7);
        const r = (outer ? 66 : 48) + 6 * ((i * 0.618) % 1);
        const size = 1.2 + 0.4 * ((i * 0.37) % 1); // (the tree is 27 high as modelled, an apple 2.5)
        places.push({ size, yaw: a * 5, at: new V3(r * Math.cos(a), GROUND, r * Math.sin(a)) });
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

    // The slice (one mesh, a part for each look) and the stump it's on.
    _buildSlice(stump) {
      const scene = this.scene;
      const post = meshSources(stump);
      const node = new BABYLON.TransformNode("post", scene);
      const k = POST_TOP / 3.5;
      node.position.y = GROUND;
      node.scaling.set(k, (-SLAB - 0.05 - GROUND) / 1.5, -k);
      for (const m of post) {
        const inst = m.createInstance(`post_${m.name}`);
        inst.parent = node;
        inst.isPickable = false;
      }
      // stump.glb's looks, lit by the normals as given.
      const mat = (name) => {
        const m = stump.materials.find((m) => m.name === name).clone(`slice_${name}`);
        m.twoSidedLighting = false;
        m.backFaceCulling = false;
        return m;
      };
      const cut = mat("tt_cut");
      const shade = cut.clone("slice_shade");
      shade.albedoColor = cut.albedoColor.scale(0.93);
      const mats = [];
      [mats[M_BARK], mats[M_CUT], mats[M_SHADE], mats[M_RING]] = [mat("tt_bark"), cut, shade, mat("tt_cut_ring")];
      const multi = new BABYLON.MultiMaterial("slice", scene);
      multi.subMaterials = mats;
      const groups = sliceShape();
      const pos = [], nor = [], uv = [], parts = [];
      groups.forEach((g, m) => {
        const from = pos.length / 3;
        pos.push(...g.pos);
        nor.push(...g.nor);
        uv.push(...g.uv);
        parts.push([m, from, pos.length / 3 - from]);
      });
      const mesh = new BABYLON.Mesh("slice", scene);
      const data = new BABYLON.VertexData();
      Object.assign(data, { positions: pos, normals: nor, uvs: uv, indices: Array.from({ length: pos.length / 3 }, (_, i) => i) });
      data.applyToMesh(mesh);
      mesh.subMeshes = [];
      for (const [m, from, n] of parts) if (n) new BABYLON.SubMesh(m, from, n, from, n, mesh);
      mesh.material = multi;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true; // (its matrix is set by hand: _drawSlice)
      // Lit as it tips (its normals turned by the shear, not just carried).
      mesh._updateNonUniformScalingState(true);
      this.slice = mesh;
      // Its shadow on the grass, soft (a square of fading black, unit
      // radius: its matrix set by hand too), and a darker one where the
      // post stands.
      const tex = new BABYLON.DynamicTexture("sliceShadowTex", 128, scene, false);
      const ctx = tex.getContext();
      const fade = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      fade.addColorStop(0, "rgba(0,0,0,1)");
      fade.addColorStop(0.7, "rgba(0,0,0,0.9)");
      fade.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, 128, 128);
      tex.hasAlpha = true;
      tex.update();
      const sm = new BABYLON.StandardMaterial("sliceShadowMat", scene);
      sm.diffuseTexture = tex;
      sm.useAlphaFromDiffuseTexture = true;
      sm.disableLighting = true;
      sm.emissiveColor = BABYLON.Color3.Black();
      sm.specularColor = BABYLON.Color3.Black();
      sm.alpha = 0.6;
      const flat = BABYLON.MeshBuilder.CreateGround("sliceShadow", { width: 2, height: 2 }, scene);
      flat.material = sm;
      flat.isPickable = false;
      flat.alwaysSelectAsActiveMesh = true;
      this.sliceShadow = flat;
      this.shadowM = BABYLON.Matrix.Identity();
      const foot = flat.clone("postShadow");
      foot.alwaysSelectAsActiveMesh = false;
      foot.position.y = GROUND + 0.03;
      foot.scaling.setAll(POST_TOP * 1.8);
      foot.freezeWorldMatrix();
    }

    // What's drawn on the slice: a shadow under each apple, the ring under
    // yours, the puffs of a bump or a thump on the grass.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.isVisible = false;
      this.puffs = new Puffs(scene);
      this.youRing = BABYLON.MeshBuilder.CreateTorus("youRing", { diameter: 2 * R + 0.3, thickness: 0.1, tessellation: 32 }, scene);
      const ym = new BABYLON.StandardMaterial("youRingMat", scene);
      ym.disableLighting = true;
      ym.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
      this.youRing.material = ym;
      this.youRing.rotationQuaternion = BABYLON.Quaternion.Identity();
    }

    // An apple, as Royale's: the model (squashed from its feet), its own
    // face, its shadow; yours with the yellow cone over it.
    _addApple(container, i) {
      const rig = rigApple(this.scene, container, "balance", i);
      NameTags.above(rig.root); // (over the names)
      // Rolling: turned about its middle (R up), between its place and its
      // facing (as Stump Sumo's).
      const roll = new BABYLON.TransformNode(`balanceRoll${i}`, this.scene);
      roll.parent = rig.node;
      roll.position.y = R;
      roll.rotationQuaternion = BABYLON.Quaternion.Identity();
      rig.yaw.parent = roll;
      rig.yaw.position.y = -R;
      const v = {
        i, ...rig, roll,
        face: new Face(rig.root, this.faces, `balanceFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`shadow${i}`), { rotationQuaternion: BABYLON.Quaternion.Identity() }),
        tall: 1, tallV: 0, tilt: 0, heading: 0, hurt: 0, wobble: 0, px: 0, pz: 0, py: 0, fall: null,
        drop: new DropIn(40),
      };
      if (i === 0) {
        v.cone = youCone(this.scene, v.node); // (yours)
        v.glow = youGlow(this.scene, v.node, 5 * APPLE_R, 0, true); // (a pool of light: the camera looks down)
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

    // A new round, from its lobby: everyone dropping onto the slice, free to
    // roll about (its edge holding them) till it starts.
    // (Online, the server's seed: online3d.js.)
    // What to do, on the card (arena3d.js showBanner): for this screen,
    // and whatever steers it now.
    _how() {
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      return `${NAME}\n${HOW_TO}\n${touch ? GESTURES : KEYS}`;
    }

    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.goT = 0;
      this.acc = 0;
      this.youOut = false;
      this.stick.enable(false);
      paintOffline(this.apples);
      this.apples.forEach((v, i) => {
        const a = this.round.apples[i];
        v.px = a.x;
        v.pz = a.z;
        v.py = a.y;
        v.heading = Math.atan2(a.x, a.z); // facing the middle
        v.tall = 1;
        v.tallV = v.tilt = v.hurt = 0;
        v.roll.rotationQuaternion.copyFromFloats(0, 0, 0, 1);
        v.fall = null;
        v.hop = undefined;
        v.node.setEnabled(true);
        v.shadow.setEnabled(true);
        v.root.setEnabled(true);
        v.face.set(null);
        v.drop.start(DROP_FROM + 3);
        v.dropAt = DROP_GAP * ((i * 3) % N); // not round in order
        v.out = false;
      });
      this.view = { x: 0, z: 0, r: PLAT_R + 1.2 };
      this.puffs.hide();
      if (this.active) showBanner(this._how(), true);
      this._hud();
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
      const keep = () => {
        for (const v of this.apples) {
          const a = r.apples[v.i];
          v.px = a.x;
          v.pz = a.z;
          v.py = a.y;
        }
      };
      if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else if (this.state === "lobby" || this.state === "play") {
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          const s = this.stick.read();
          const you = [{ x: s.x, z: s.y }];
          keep();
          if (this.state === "lobby") r.lobby(you);
          else r.step(you);
          this._events();
        }
        if (this.state === "lobby") {
          // Yours rolls once it's dropped in; at the end, the round starts
          // from where everyone stands.
          if (!this.stick.on && this.apples[0].drop.landed) this.stick.enable(this.active);
          this.lobbyT -= dt;
          if (this.active) showBanner(this.lobbyT > HOW_GONE ? this._how() : "", true); // (put away just before it starts)
          if (this.lobbyT <= 0) {
            r.start();
            this.state = "play";
            this.goT = GO_T;
            if (this.active) showBanner("go!");
          }
        } else if (this.goT > 0 && (this.goT -= dt) <= 0 && this.active && this.state === "play") showBanner("");
      } else {
        // Over: the rules run on for apples still falling and the winner
        // rolling to a stop.
        if (this.state === "over") this.overT += dt;
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          keep();
          r.step([]);
          this._events();
        }
      }
      const alpha = this.acc / DT;
      this._drawSlice(dt);
      for (const v of this.apples) this._drawApple(v, dt, alpha);
      this.puffs.update(dt);
      this._aim(dt);
      this._hud();
      // The names under the apples, as Royale's.
      this.tags.update(this.apples.map((v) => (this.active && !v.out && v.node.position.y < 25 ? this.spots[v.i].copyFrom(v.node.position).addInPlaceFromFloats(0, APPLE_R, 0) : null)));
      // The grass giving way under an apple come down onto it.
      this.grass.press(this.apples.map((v) => (!v.out && v.fall && v.node.position.y < GROUND + 1.5 ? { x: v.node.position.x, y: GROUND, z: v.node.position.z, r: 1.2 } : null)));
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "bump") {
          // The one bumped squashed and wincing, a puff between them; yours
          // in it, a knock and a buzz.
          const w = this.apples[e.j];
          const k = Math.min(1, (e.v || 3) / 7);
          w.hurt = 0.5;
          w.tallV -= 4 + 6 * k;
          v.tallV -= 2 + 2 * k;
          const a = r.apples[e.i], b = r.apples[e.j];
          this.puffs.puff((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.5, (a.z + b.z) / 2, 0.4, 0.8 + 1.2 * k, 0.3);
          if (e.i === 0 || e.j === 0) {
            this.camFx.kick((e.j === 0 ? 0.03 : 0.015) * (0.5 + k));
            navigator.vibrate?.(e.j === 0 ? 30 : 15);
          }
        } else if (e.type === "fall") {
          v.face.set("woah");
          if (e.i === 0) {
            this.youOut = true;
            this.stick.enable(false);
            this.camFx.jolt.start();
          }
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active) showBanner(wonWords(e.i === 0 ? "you win" : `${NameTags.nameOf(e.i)} wins`));
        }
      }
      r.events.length = 0;
    }

    // The slice: its top the rules' plane made STEEP times steeper (sheared
    // to it, so its rim stays where the rules have it however far it tips),
    // and its shadow on the grass.
    _drawSlice(dt) {
      const r = this.round;
      const tx = STEEP * r.tilt.x, tz = STEEP * r.tilt.z;
      const s = r.radius;
      BABYLON.Matrix.FromValuesToRef(s, -tx * s, 0, 0, 0, 1, 0, 0, 0, -tz * s, s, 0, 0, 0, 0, 1, this.sliceM);
      this.slice.freezeWorldMatrix(this.sliceM);
      // The shadow: the slice (halfway down its side) cast along SUN onto
      // the grass, so its low side nears it and its high side lifts away.
      const dx = SUN[0], dz = SUN[1];
      const gy = GROUND + 0.02, c = -SLAB / 2 - gy, k = 1.15; // (k: its soft edge, round the rim's)
      BABYLON.Matrix.FromValuesToRef(k * s * (1 - dx * tx), 0, -k * s * dz * tx, 0, 0, 1, 0, 0, -k * s * dx * tz, 0, k * s * (1 - dz * tz), 0, dx * c, gy, dz * c, 1, this.shadowM);
      this.sliceShadow.freezeWorldMatrix(this.shadowM);
      // Turned as its top is, for what lies on it.
      const sl = Math.hypot(tx, tz);
      if (sl > 1e-6) BABYLON.Quaternion.RotationAxisToRef(AXIS.set(tz / sl, 0, -tx / sl), Math.atan(sl), this.tiltQ);
      else this.tiltQ.copyFromFloats(0, 0, 0, 1);
    }

    _drawApple(v, dt, alpha) {
      if (v.out) return;
      const r = this.round;
      const a = r.apples[v.i];
      let x = lerp(v.px, a.x, alpha);
      let z = lerp(v.pz, a.z, alpha);
      const flatTop = r.heightAt(x, z); // the rules' top
      const top = STEEP * flatTop; // …as drawn
      let y = top;
      if (a.state !== "roll") {
        // Gone over (the rules have it out): drawn falling on its own from
        // where it went, under gravity, clear of the slice's side, down to
        // the drawn grass, where it bursts (its thump's ignored: the rules'
        // ground isn't the drawn one). Seen only out, it's just gone.
        if (!v.fall && a.state === "out") return this._gone(v);
        const f = (v.fall = v.fall || { x, z, y: v.node.position.y, vx: a.vx, vz: a.vz, vy: 0 });
        f.vy -= FALL_G * dt;
        f.y += f.vy * dt;
        f.x += f.vx * dt;
        f.z += f.vz * dt;
        const d = Math.hypot(f.x, f.z) || 1;
        const rim = STEEP * r.heightAt((f.x / d) * r.radius, (f.z / d) * r.radius);
        const clear = r.radius + 0.9 * R * Math.min(1, Math.max(0, rim - f.y) / R);
        if (d < clear && f.y > rim - SLAB - R) (f.x *= clear / d), (f.z *= clear / d);
        if (f.y <= GROUND) {
          // Down on the grass: a puff of dust, and it bursts; a knock if it's
          // yours, or near.
          this.puffs.puff(f.x, GROUND + 0.05, f.z, 0.4, 3, 0.8);
          this.burst.burst({ center: new V3(f.x, GROUND + 0.6, f.z), colour: v.colour, ...PARTY3D.BURST });
          if (v.i === 0) navigator.vibrate?.(30);
          if (v.i === 0 || Math.hypot(f.x - this.view.x, f.z - this.view.z) < this.view.r + 4) this.camFx.kick(v.i === 0 ? 0.03 : 0.012);
          return this._gone(v);
        }
        [x, y, z] = [f.x, f.y, f.z];
      }
      // Dropping in, through the 3-2-1.
      if (this.state === "lobby" || v.drop.y > 0 || v.drop.t < 0.3) {
        if (LOBBY_TIME - this.lobbyT < v.dropAt) y = 30;
        else {
          const was = v.drop.landed;
          v.drop.update(dt);
          y = top + v.drop.y;
          if (!was && v.drop.landed) this.puffs.puff(x, top + 0.03, z, 0.6, 1.5, 0.25);
        }
      }
      v.node.position.set(x, y, z);

      // Turned the way it rolls (its face is its -z), leaning into it, a
      // wobble as it goes.
      const speed = Math.hypot(a.vx, a.vz);
      if (speed > 0.6 && a.state === "roll") {
        const want = Math.atan2(-a.vx, -a.vz);
        let d = want - v.heading;
        d -= TAU * Math.round(d / TAU);
        v.heading += d * (1 - Math.exp(-8 * dt));
      }
      v.yaw.rotation.y = v.heading;
      v.wobble += dt * speed * 2.2;
      const stunned = a.stun > 0;
      const tilt = v.fall ? 0 : -Math.min(0.3, 0.045 * speed) + (stunned ? 0.25 * Math.sin(this.clock * 30) : 0);
      v.tilt += (tilt - v.tilt) * (1 - Math.exp(-12 * dt));
      v.lean.rotation.x = v.tilt;
      v.lean.rotation.z = a.state === "roll" ? Math.min(0.12, 0.02 * speed) * Math.sin(v.wobble) : 0;
      // Rolling the way it goes, as far round as it's come (distance over
      // its radius); righting itself as it slows, its face back up.
      if (a.state === "roll" && speed > 0.05 && v.drop.landed) {
        BABYLON.Quaternion.RotationAxisToRef(AXIS.set(a.vz / speed, 0, -a.vx / speed), (speed * dt) / R, TURN).multiplyToRef(v.roll.rotationQuaternion, v.roll.rotationQuaternion);
      }
      // Falling: turning over outward, about its middle (so it meets the
      // grass with its side, not its feet sunk in).
      if (v.fall) {
        const d = Math.hypot(x, z) || 1;
        BABYLON.Quaternion.RotationAxisToRef(AXIS.set(z / d, 0, -x / d), TUMBLE * dt, TURN).multiplyToRef(v.roll.rotationQuaternion, v.roll.rotationQuaternion);
      } else if (speed < ROLL_UPRIGHT) BABYLON.Quaternion.SlerpToRef(v.roll.rotationQuaternion, UPRIGHT, 1 - Math.exp(-5 * dt), v.roll.rotationQuaternion);
      // Squash: a spring for its height.
      v.tallV += (90 * (1 - v.tall) - 9 * v.tallV) * dt;
      v.tall += v.tallV * dt;
      const tl = v.tall * (this.state === "lobby" ? v.drop.tall : 1);
      const wide = 1 / Math.sqrt(Math.max(0.4, tl));
      v.squash.scaling.set(wide, tl, wide);
      v.squash.position.y = 0;
      if (r.over && v.i === r.winner && (v.hop !== undefined || Math.hypot(r.tilt.x, r.tilt.z) < LEVEL)) {
        // The winner jumps for joy, once the slice has come back level.
        v.hop = (v.hop || 0) + dt * 7;
        v.squash.position.y = 0.9 * Math.abs(Math.sin(v.hop));
      }

      // Its shadow on the slice (lying along its top) or the grass.
      const onSlice = a.state === "roll" || (Math.hypot(x, z) < r.radius && y > top - 1);
      const ground = onSlice ? top + 0.04 : GROUND + 0.03;
      v.shadow.position.set(x, ground, z);
      (onSlice ? this.tiltQ : UPRIGHT).multiplyToRef(this.flat, v.shadow.rotationQuaternion);
      v.shadow.scaling.setAll(Math.max(0.3, 1 - (y - ground) * 0.08));
      v.shadow.setEnabled(y < 25);
      if (v.cone) {
        v.cone.position.y = 2.9 + 0.15 * Math.sin(this.clock * 4);
        this.youRing.setEnabled(a.alive && y - top < 0.01);
        this.youRing.position.set(x, top + 0.05, z);
        this.youRing.rotationQuaternion.copyFrom(this.tiltQ);
      }

      // Its face: what it's doing, and where it is.
      v.hurt -= dt;
      let face = null;
      if (v.fall) face = "woah";
      else if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0 || stunned) face = "grimace";
      else if (this.state === "play" && Math.hypot(x + a.vx * 0.4, z + a.vz * 0.4) > r.radius - 0.3) face = "o";
      v.face.set(face);
    }

    // An apple out of sight for the rest of the round.
    _gone(v) {
      v.node.setEnabled(false);
      v.shadow.setEnabled(false);
      v.out = true;
    }

    // The camera: fixed, looking down at a three-quarter, back far enough
    // to see the slice (and a little round it) on this screen however far
    // it could tip now; easing in onto the winner at
    // the end; banked a little toward the slice's low side.
    _aim(dt) {
      const r = this.round;
      const aspect = this.engine.getAspectRatio(this.camera);
      // A longer lens on portrait screens gives the near rim less extra
      // size in perspective, so the whole slice can use more of the width.
      const portrait = aspect < 0.85;
      const pad = portrait ? 0.45 : 1.2;
      const fov = portrait ? PORTRAIT_FOV : FOV;
      let want;
      if (r.over && r.winner >= 0) {
        const w = r.apples[r.winner];
        want = { x: w.x, z: w.z + 2.4, r: 3.5 }; // it low on the screen, under the words
      } else want = { x: 0, z: 0, r: Math.max(r.radius, 2.5) + pad };
      const k = 1 - Math.exp(-ZOOM * dt);
      const v = this.view;
      v.x += (want.x - v.x) * k;
      v.z += (want.z - v.z) * k;
      v.r += (want.r - v.r) * k;
      // The rim, at its lowest and highest as drawn (an apple on it), all round.
      const h = STEEP * tiltMaxAt(Math.max(0, r.t), r.left) * Math.max(0, v.r - pad);
      const points = [];
      for (let i = 0; i < 16; i++) {
        const [px, pz] = [v.r * Math.cos((i * Math.PI) / 8), v.r * Math.sin((i * Math.PI) / 8)];
        points.push([px, -h - SLAB, pz], [px, h + 2.4, pz]);
      }
      const { dist, shift } = fitPoints(fov, PITCH, aspect, points, points, TOP_ROOM, -SIDE_ROOM, portrait ? 0.98 : SIDE_ROOM);
      this.bank += (BANK * Math.atan(STEEP * r.tilt.x) - this.bank) * (1 - Math.exp(-4 * dt));
      const cam = this.camera;
      cam.fov = fov;
      cam.position.set(v.x, dist * Math.sin(PITCH), v.z + shift - dist * Math.cos(PITCH));
      cam.rotation.set(PITCH, 0, this.bank);
      this.camFx.apply(cam, dt, this.clock);
    }
  }

  Object.assign(Balance, { Mode: BalanceMode, NAME, HOW_TO });
})();
