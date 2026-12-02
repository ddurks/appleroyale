// One of the Bunch's drawing: the pen, the apples and the camera
// (modes/bunch.js has the rules and the game's description). Needs
// common.js, grass.js, sliceBurst.js, arena3d.js and bunch.js; adds the
// game to window.OneOfTheBunch.

(function () {
  "use strict";

  const { Rules } = OneOfTheBunch;
  const { Round, DT, N, M, LEAD, PEN_X, PEN_Z, STUMBLE_T, WIGGLE, IDLE, MARCH } = Rules;
  const TAU = 2 * Math.PI;

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "one of the bunch";
  const HOW_TO = "which one is you? move and see\nwalk as the windfalls do\ntap to lunge at a player\nhit a windfall and you're shown";
  const LOBBY_TIME = 8; // seconds in the pen as yourselves, before the bunch is tipped in (royale.js's)
  const FIND_T = 1.5; // "which one is you?" up this long into a round
  const NOTE_T = 2.5; // a word to you alone (top right) stays this long
  const WARN = 1.2; // you're warned this long before standing or walking on gives you away
  const PITCH = 1.15; // the camera, looking down this far from level (radians): steep, so no apple hides another
  const FOV = 0.7;
  const VIEW_TOP = 0.8; // the pen's kept under this (of the way from mid-screen to the top: the HUD's over the rest)…
  const VIEW_BOTTOM = -0.95; // …over this, and inside VIEW_SIDE
  const VIEW_SIDE = 0.95;
  const WIDE = 1.15; // a screen wider than this, against its height: the camera turned a quarter round, the pen lying across it
  const ZOOM = 1.5; // 1/s, the camera easing in as the pen closes, and onto the winner
  const FALL_IN = 1.1; // seconds of the camera tipping down from the sky, coming in
  const OVER_WAIT = 1; // before a tap plays again
  const DROP_GAP = 0.12; // seconds between apples dropping into the pen, in the lobby
  const TUMBLE = 0.85; // seconds over which the bunch starts to fall, as it's tipped in (all down within LEAD)
  const PICK_T = 0.5; // a windfall picked: up and away, this long
  const OUT_TAG = 1.6; // seconds a knocked-out apple's name stays where it burst
  const LOG_R = 0.45; // the pen's logs
  const lerp = (a, b, t) => a + (b - a) * t;
  const buzz = (ms) => navigator.vibrate && navigator.vibrate(ms);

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

  class Bunch {
    static async create(engine, canvas) {
      const game = new Bunch(engine, canvas);
      await game._init();
      return game;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.jolt = new Jolt();
      this.stick = new Stick(canvas);
      // Read the way the camera's turned (online3d.js reads it too).
      const read = this.stick.read.bind(this.stick);
      this.stick.read = () => {
        const s = read();
        const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
        return { x: s.x * c + s.y * sn, y: -s.x * sn + s.y * c, button: s.button };
      };
      this.shake = 0;
      this.clock = 0;
      this.acc = 0;
      this.yaw = 0; // the camera's turn: 0, or a quarter round on a wide screen
      this.puffs = [];
      this.view = { x: 0, z: 0, ax: PEN_X + 1.2, az: PEN_Z + 1.2 };
      this.lobbyT = LOBBY_TIME;
      this.spots = Array.from({ length: N }, () => new V3());
      this.outTags = [];
      this.note = null; // { text, t }: a word to you alone
      // Each slot's apple in the bunch, as it's drawn: one matrix each
      // (all nought: not drawn), and its shadow's.
      this.matrices = new Float32Array(16 * M);
      this.shadowM = new Float32Array(16 * M);
      this.m = new BABYLON.Matrix();
      this.q = new BABYLON.Quaternion();
      this.scale = new V3();
      this.at = new V3();
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", new V3(0, 20, -20), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.5;
      this.camera.maxZ = 500;
      this.faces = loadFaces(scene);
      this.burst = new AppleSliceBurstEffect(scene);
      this.tags = new NameTags(scene, this.camera, N);
      const [apple, tree, stump] = await Promise.all([
        ...["apple", "tosstree", "stump"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)),
        this.burst.preload(),
      ]);
      this._buildOrchard(tree, stump);
      this._buildPen();
      this._buildMarks();
      this._bunchLook(apple);
      this.stars = Array.from({ length: N }, (_, k) => this._addStar(apple, k));
      this.slots = Array.from({ length: M }, (_, s) => ({ s, px: 0, pz: 0, tall: 1, tallV: 0, tilt: 0, heading: 0, hop: 0, pick: 0, drop: new DropIn(40), dropAt: 0, dropping: false }));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, fewer pixels.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.bunch = this; // handy for debugging in the console
    }

    // The orchard round the pen: short grass in it, longer outside; Apple
    // Toss's tree beyond the pen's far end and its right side only (the far
    // sides of the two ways the camera looks), so nothing tall is ever
    // between the camera and the pen. Stumps on the other two sides. The
    // trees are instances of one tree.
    _buildOrchard(tree, stump) {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateDisc("ground", { radius: 140, tessellation: 48 }, scene);
      ground.rotation.x = Math.PI / 2;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      const edge = Math.hypot(PEN_X, PEN_Z) + 1.5;
      this.grass = Grass.field(scene, { r1: edge, tall: [0.25, 0.45] });
      const ring = (r0, r1, per, tall, wide, levels) => {
        const n = Math.round(per * Math.PI * (r1 * r1 - r0 * r0));
        const m = new Float32Array(16 * n);
        for (let i = 0; i < n; i++) {
          const r = Math.sqrt(lerp(r0 * r0, r1 * r1, Math.random()));
          const a = TAU * Math.random();
          Grass.blade(m, i, r * Math.cos(a), 0, r * Math.sin(a), lerp(wide[0], wide[1], Math.random()), lerp(tall[0], tall[1], Math.random()));
        }
        this.grass.addLayer(m, levels);
      };
      ring(edge, 36, 2, [0.5, 0.9], [0.16, 0.24], 2);
      ring(36, 100, 0.25, [0.5, 0.9], [0.2, 0.3], 1);

      const places = [];
      const row = (n, from, to, spread) => {
        for (let k = 0; k < n; k++) {
          const f = (k + 0.5) / n + 0.02 * Math.sin(k * 7 + from[0]);
          const j = spread * ((k * 0.618 + from[1] * 0.1) % 1);
          places.push({ size: 0.85 + 0.3 * ((k * 0.37 + from[0] * 0.1) % 1), yaw: k * 2.4 + from[0], at: new V3(lerp(from[0], to[0], f) + j * Math.sign(from[0] + to[0]), 0, lerp(from[1], to[1], f) + j * Math.sign(from[1] + to[1])) });
        }
      };
      // Beyond the far end (z), and beyond the right side (x): three rows each.
      row(5, [-34, PEN_Z + 16], [26, PEN_Z + 16], 3);
      row(6, [-46, PEN_Z + 30], [40, PEN_Z + 30], 4);
      row(7, [-60, PEN_Z + 48], [60, PEN_Z + 48], 8);
      row(5, [PEN_X + 22, -30], [PEN_X + 22, 30], 3);
      row(6, [PEN_X + 36, -44], [PEN_X + 36, 44], 4);
      row(7, [PEN_X + 54, -60], [PEN_X + 54, 60], 8);
      const meshes = sources(tree);
      places.forEach(({ size, yaw, at }, k) => {
        const node = new BABYLON.TransformNode(`tree${k}`, scene);
        node.position.copyFrom(at);
        node.rotation.y = yaw;
        node.scaling.set(size, size, -size); // (mirrored in z, as the model's own root: glTF's handedness)
        for (const m of meshes) {
          const inst = m.createInstance(`tree${k}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
        node.getChildMeshes().forEach((m) => m.freezeWorldMatrix());
      });
      // Stumps on the near sides, where trees once stood, and a couple
      // just past the far end and the right side (all a steep camera sees
      // of the orchard beyond the logs).
      const stumps = sources(stump);
      [[-PEN_X - 9, -12], [-PEN_X - 12, 6], [-PEN_X - 8, 17], [-4, -PEN_Z - 9], [7, -PEN_Z - 12], [-13, -PEN_Z - 7], [-4, PEN_Z + 5], [5, PEN_Z + 7], [PEN_X + 5, -9], [PEN_X + 7, 8]].forEach(([x, z], k) => {
        const node = new BABYLON.TransformNode(`stump${k}`, scene);
        node.position.set(x, 0, z);
        const s = 0.3 + 0.05 * (k % 3);
        node.scaling.set(s, s * (0.8 + 0.2 * (k % 3)), -s);
        node.rotation.y = k * 2.1;
        for (const m of stumps) {
          const inst = m.createInstance(`stump${k}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
      });
    }

    // The pen: four logs (bark.png, as timber!'s), two down its sides and
    // two across its ends, their ends crossing; they roll in as the pen
    // closes (_drawPen).
    _buildPen() {
      const scene = this.scene;
      const bark = new BABYLON.StandardMaterial("penBark", scene);
      const tex = new BABYLON.Texture("./assets/bark.png", scene);
      tex.uScale = 3;
      tex.vScale = 14;
      bark.diffuseTexture = tex;
      bark.specularColor = BABYLON.Color3.Black();
      // side: which side of the pen (-1 or 1); along: "z" for a log down a side, "x" for one across an end.
      this.logs = [["z", -1], ["z", 1], ["x", -1], ["x", 1]].map(([along, side], k) => {
        const len = 2 * (along === "z" ? PEN_Z : PEN_X) + 5;
        const node = new BABYLON.TransformNode(`penLog${k}`, scene);
        node.rotation[along === "z" ? "x" : "z"] = Math.PI / 2; // lying down, its length along z or x
        const mesh = BABYLON.MeshBuilder.CreateCylinder(`penLogMesh${k}`, { diameter: 2 * LOG_R * (1 + 0.08 * Math.sin(k * 3)), height: len, tessellation: 14 }, scene);
        mesh.material = bark;
        mesh.parent = node;
        mesh.isPickable = false;
        return { node, mesh, along, side };
      });
    }

    // What's drawn on the grass: a shadow under each apple (one disc,
    // drawn once for each: thin instances), the puffs of a lunge landing.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.bakeCurrentTransformIntoVertices(); // (lying flat as made, so its instances' matrices are plain places)
      this.shadow.thinInstanceSetBuffer("matrix", this.shadowM, 16, false);
      this.shadow.alwaysSelectAsActiveMesh = true;
      // A thin ring lying flat, for puffs.
      const ring = BABYLON.MeshBuilder.CreateTorus("puff", { diameter: 2, thickness: 0.12, tessellation: 32 }, scene);
      const pm = new BABYLON.StandardMaterial("puffMat", scene);
      pm.disableLighting = true;
      pm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      ring.material = pm;
      ring.setEnabled(false);
      for (let i = 0; i < 14; i++) {
        const m = ring.clone(`puff${i}`);
        m.setEnabled(false);
        this.puffs.push({ mesh: m, t: 1, life: 1, grow: 1 });
      }
    }

    // The bunch: apple.glb as it stands (no bones, no life of its own),
    // each of its parts drawn once for every slot (thin instances, all on
    // the one list of matrices: _drawApples). Every apple in it is the
    // same apple, whoever's it is: that's the game.
    _bunchLook(container) {
      const inst = container.instantiateModelsToScene((n) => `bunch_${n}`, false);
      for (const ag of inst.animationGroups) ag.stop();
      const root = inst.rootNodes[0];
      root.computeWorldMatrix(true);
      this.parts = root.getChildMeshes(false).filter((m) => m.getTotalVertices() > 0);
      for (const m of this.parts) {
        m.makeGeometryUnique(); // (the players' own apples share the model's)
        m.skeleton = null;
        m.computeWorldMatrix(true);
        m.setParent(null);
        m.bakeCurrentTransformIntoVertices();
        m.thinInstanceSetBuffer("matrix", this.matrices, 16, false);
        m.alwaysSelectAsActiveMesh = true;
        m.isPickable = false;
      }
      root.dispose();
    }

    // A player's own apple, as Royale's: the model (squashed from its
    // feet), its own face, in its own colour, yours with the yellow cone
    // over it. Seen in the lobby, while it's shown, and when it's won; the
    // rest of the time its player's just one of the bunch.
    _addStar(container, k) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`bunchStar${k}`, scene);
      const yaw = new BABYLON.TransformNode(`bunchYaw${k}`, scene);
      const lean = new BABYLON.TransformNode(`bunchLean${k}`, scene);
      const squash = new BABYLON.TransformNode(`bunchSquash${k}`, scene);
      yaw.parent = node;
      lean.parent = yaw;
      squash.parent = lean;
      const inst = container.instantiateModelsToScene((n) => `b${k}_${n}`, false);
      const root = inst.rootNodes[0];
      root.parent = squash;
      for (const ag of inst.animationGroups) ag.stop();
      const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
      const star = { k, node, yaw, lean, squash, root, body, red: body.material, face: new Face(root, this.faces, `bunchFace${k}`), colour: 0 };
      if (k === 0) {
        const cone = BABYLON.MeshBuilder.CreateCylinder("you", { height: 0.9, diameterTop: 0, diameterBottom: 0.8, tessellation: 6 }, scene);
        const cm = new BABYLON.StandardMaterial("youMat", scene);
        cm.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
        cm.disableLighting = true;
        cone.material = cm;
        cone.rotation.x = Math.PI;
        cone.parent = node;
        cone.renderingGroupId = 1; // over everything: yours is never lost
        star.cone = cone;
      }
      return star;
    }

    // ─── Rounds ──────────────────────────────────────────────────────

    enter() {
      this.active = true;
      this.fallIn = 0;
      document.getElementById("soloHud").textContent = this.mine = "";
      this._newRound();
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.mirrored = !!this.online; // (the server's round: left as it stands, not played on here)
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

    // A new round, from its lobby: the players dropping into the pen as
    // themselves (their colours, their names), free to mill about till
    // the bunch is tipped in. (Online, the server's seed: online3d.js.)
    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      const r = (this.round = new Round(seed, Array.from({ length: N }, (_, k) => (k === 0 ? null : level))));
      r.lobby(); // (everyone to their place in it)
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.acc = 0;
      this.youOut = false;
      this.mirrored = false;
      this.note = null;
      this.outTags = [];
      this.stick.enable(false);
      // Colours: yours as picked on the title, the bots' as in Royale.
      const yours = appleColour();
      this.stars.forEach((star, k) => {
        star.colour = k === 0 ? yours : otherColour(k - 1, yours);
        star.body.material = appleSkin(star.red, star.colour);
        star.face.set(null);
      });
      for (const v of this.slots) {
        const a = r.apples[v.s];
        this._place(v, a);
        v.dropping = a.who >= 0;
        v.dropAt = DROP_GAP * ((a.who * 3) % N); // not round in order
      }
      for (const p of this.puffs) p.mesh.setEnabled(false);
      this.view = { x: 0, z: 0, ax: PEN_X + 1.2, az: PEN_Z + 1.2 };
      if (this.active) showBanner(`${NAME}\n${HOW_TO}`, true);
      this._hud();
    }

    // A slot's apple where the rules have it, standing, about to drop in.
    _place(v, a) {
      v.px = a.x;
      v.pz = a.z;
      v.heading = Math.atan2(-a.fx, -a.fz);
      v.tall = 1;
      v.tallV = v.tilt = v.hop = v.pick = 0;
      v.drop.start(DROP_FROM + 3);
    }

    // The round: the players gone from the pen (a puff where each stood),
    // and the whole bunch tipped in, the players somewhere in it.
    _begin() {
      const r = this.round;
      for (const p of r.players) this._puff(r.apples[p.slot].x, 0.5, r.apples[p.slot].z, 0.6, 1.6, 0.3);
      r.start();
      this._tip();
    }

    // The bunch, from where the rules have dealt it, about to tumble in.
    _tip() {
      this.state = "play";
      for (const v of this.slots) {
        this._place(v, this.round.apples[v.s]);
        v.dropping = true;
        v.dropAt = TUMBLE * ((v.s * 0.618) % 1);
      }
    }

    // Royale's status line, top left (royale.js _updateHUD); top right,
    // what only you know: whether you can lunge, what's just happened to
    // you, your thick skin, and a warning when your apple's about to give
    // itself away (Watch).
    _hud() {
      const el = document.getElementById("hud");
      const r = this.round;
      let text = "";
      let mine = "";
      if (!this.active) text = "";
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(this.lobbyT))}`;
      else if (this.state === "play") {
        text = this._left();
        if (!this.youOut && r.t >= 0) {
          const a = r.apples[r.players[0].slot];
          mine = this.note ? this.note.text : a.cool > 0 ? `lunge in ${Math.ceil(a.cool)}` : "lunge ready";
          const w = r.watch;
          if (w.quiet[a.s] > IDLE - WARN) mine += "<br>too still: turn!";
          else if (w.run[a.s] > MARCH - WARN) mine += "<br>too far: stop!";
          else if (w.heat[a.s] > WIGGLE - 0.5) mine += "<br>too fidgety!";
          else if (a.skin) mine += "<br>thick skin";
        }
      }
      if (this.active && this.online) text = this.online.status();
      if (el.textContent !== text) el.textContent = text;
      const hud = document.getElementById("soloHud");
      if (this.mine !== mine) hud.innerHTML = this.mine = mine;
    }

    // How many players are left, as the status line says it.
    _left() {
      return this.youOut ? `you're out · ${this.round.left} left` : `${this.round.left} players left`;
    }

    // ─── A frame ─────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      const r = this.round;
      this.grass.update(dt, 0.8 + 0.4 * Math.sin(0.25 * this.clock) + 0.3 * Math.sin(0.61 * this.clock)); // a breeze, rising and falling
      if (this.state === "over") this.overT += dt;
      if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else if (!this.mirrored) {
        const s = this.state === "lobby" || this.state === "play" ? this.stick.read() : { x: 0, y: 0, button: false };
        const you = [{ x: s.x, z: s.y, button: s.button }];
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          for (const v of this.slots) {
            v.px = r.apples[v.s].x;
            v.pz = r.apples[v.s].z;
          }
          if (this.state === "lobby") r.lobby(you);
          else r.step(you); // (over: the rules run on for the winner's last slide)
          this._events();
        }
        if (this.state === "lobby") {
          // Yours moves once it's dropped in; at the end, the bunch is tipped in.
          if (!this.stick.on && this.slots[r.players[0].slot].drop.landed) this.stick.enable(this.active);
          this.lobbyT -= dt;
          if (this.lobbyT <= 0) this._begin();
        }
        if (this.active && this.state === "play") showBanner(!this.youOut && r.t < FIND_T ? "which one is you?" : "");
      }
      if (this.note && (this.note.t -= dt) <= 0) this.note = null;
      const alpha = this.acc / DT;
      this._drawApples(dt, alpha);
      this._drawPen();
      this._drawPuffs(dt);
      this._aim(dt);
      this._hud();
      // The names under the apples, as Royale's: in the lobby, and then
      // only under one that's shown, or where one's just been knocked out.
      const shown = this.stars.map((star) => (star.node.isEnabled() && star.node.position.y < 25 ? this.spots[star.k].copyFrom(star.node.position) : null));
      this.outTags.forEach((tag, k) => {
        if (tag && (tag.t -= dt) > 0) shown[k] = tag.at;
      });
      this.tags.update(this.active ? shown : []);
      // The grass giving way round their feet (not the bunch's: too many).
      this.grass.press(this.stars.map((star) => (star.node.isEnabled() && star.node.position.y < 1 ? { x: star.node.position.x, y: 0, z: star.node.position.z, r: 1.1 } : null)));
    }

    // A word to you alone, top right.
    _tell(text) {
      this.note = { text, t: NOTE_T };
    }

    _events() {
      const r = this.round;
      const mine = r.players[0].slot;
      for (const e of r.events) {
        const v = this.slots[e.s];
        const a = r.apples[e.s];
        if (e.type === "dash") {
          v.tallV += 4;
          if (e.s === mine) buzz(15);
        } else if (e.type === "bonk" || e.type === "shove" || e.type === "bounce" || e.type === "clash") {
          const b = r.apples[e.j];
          this.slots[e.j].tallV -= 8;
          v.tallV -= 3;
          this._puff((a.x + b.x) / 2, 0.5, (a.z + b.z) / 2, 0.5, 1.6, 0.3);
          if (e.type === "bounce") this._puff((a.x + b.x) / 2, 0.5, (a.z + b.z) / 2, 0.8, 3.2, 0.45); // a thick skin: a bigger ring
          if (e.s === mine || e.j === mine) {
            this.shake = Math.max(this.shake, 0.02);
            buzz(e.type === "shove" ? 20 : [40, 40, 40]);
            if (e.type === "bonk" && e.s === mine) this._tell("a windfall! you're shown");
            else if (e.type === "bounce") this._tell(e.s === mine ? "bounced off a thick skin!" : "your thick skin's spent");
          }
        } else if (e.type === "pick") {
          v.pick = 1e-4;
          this._puff(a.x, 0.1, a.z, 0.5, 1.2, 0.3);
        } else if (e.type === "out") {
          // Knocked out: in pieces, in its own colour, its name left there a moment.
          this._burst(this.stars[e.k], a.x, 0.9, a.z);
          this._puff(a.x, 0.4, a.z, 0.6, 2.4, 0.4);
          this.outTags[e.k] = { t: OUT_TAG, at: new V3(a.x, 0, a.z) };
          v.pick = 0;
          if (e.k === 0) {
            this.youOut = true;
            this.stick.enable(false);
            this.jolt.start();
            buzz([60, 40, 60]);
          } else if (e.by === 0) {
            this._tell("got one!");
            buzz(30);
          }
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active) showBanner(wonWords(e.k === 0 ? "you win" : `${NameTags.nameOf(e.k)} wins`));
        }
      }
      r.events.length = 0;
    }

    _burst(star, x, y, z) {
      this.burst.burst({
        center: new V3(x, y, z),
        colour: star.colour,
        lifetimeMs: 1800,
        radialMin: 0.6,
        radialMax: 1.6,
        upMin: 3.5,
        upMax: 5.5,
        gravity: -26,
      });
    }

    // Every slot's apple: where it is and how it stands, from what the
    // rules have it doing (nothing here knows a player's apple from a
    // windfall), and then drawn: as one of the bunch, or, in the lobby
    // and while it's shown, as its player's own.
    _drawApples(dt, alpha) {
      const r = this.round;
      const lobby = this.state === "lobby";
      for (const star of this.stars) star.on = false;
      for (const v of this.slots) {
        const a = r.apples[v.s];
        const at = 16 * v.s;
        let x = lerp(v.px, a.x, alpha);
        let z = lerp(v.pz, a.z, alpha);
        let y = 0;
        if (!a.here) {
          // Picked: up and away, spinning. (Knocked out: gone at once.)
          if (v.pick > 0 && (v.pick += dt) < PICK_T) {
            const f = v.pick / PICK_T;
            y = 34 * f * f;
            v.heading += 12 * dt;
            v.tall = 1 - 0.6 * f; // (smaller as it goes: off into the sky, not into the camera)
            (x = a.x), (z = a.z);
          } else {
            v.pick = 0;
            this.matrices.fill(0, at, at + 16);
            this.shadowM.fill(0, at, at + 16);
            continue;
          }
        } else if (v.dropping) {
          // Dropping in: the players into the lobby, the whole bunch as the round starts.
          if ((lobby ? LOBBY_TIME - this.lobbyT : r.t + LEAD) < v.dropAt) y = 30;
          else {
            const was = v.drop.landed;
            if (v.drop.update(dt) === "ready") v.dropping = false;
            y = v.drop.y;
            if (!was && v.drop.landed && lobby) this._puff(x, 0.03, z, 0.6, 1.5, 0.25);
          }
        }

        // Turned the way it faces (its face is its -z).
        if (a.here) {
          let d = Math.atan2(-a.fx, -a.fz) - v.heading;
          d -= TAU * Math.round(d / TAU);
          v.heading += d * (1 - Math.exp(-14 * dt));
        }
        // Squash: a spring for its height; stretched and leaning in a
        // lunge, crouched and wobbling after one that met nothing, flat
        // on its face sprawling, reeling knocked on; a hop as it walks.
        let tall = 1;
        let tilt = 0;
        const speed = Math.hypot(a.vx, a.vz);
        if (a.state === "dash") (tall = 1.12), (tilt = -0.4);
        else if (a.state === "miss") (tall = 0.85), (tilt = 0.2 * Math.sin(a.st * 18));
        else if (a.state === "down") tilt = a.downT >= STUMBLE_T ? -1.2 : 0.25 * Math.sin(a.st * 30);
        v.tallV += (90 * (tall - v.tall) - 9 * v.tallV) * dt;
        v.tall += v.tallV * dt;
        v.tilt += (tilt - v.tilt) * (1 - Math.exp(-12 * dt));
        const tl = v.tall * (v.dropping ? v.drop.tall : 1);
        const wide = a.here ? 1 / Math.sqrt(Math.max(0.4, tl)) : tl;
        const walking = a.here && (a.state === "free" || a.state === "hit") && speed > 1.2 && y === 0;
        const won = r.over && a.who === r.winner; // (jumping for joy)
        v.hop = won ? v.hop + dt * 7 : walking ? v.hop + dt * (6 + speed) : 0;
        const lift = (won ? 0.9 : walking ? 0.18 : 0) * Math.abs(Math.sin(v.hop));

        const sh = y < 25 ? Math.max(0.3, 1 - y * 0.08) : 0;
        BABYLON.Matrix.ScalingToRef(sh, sh, sh, this.m);
        this.m.setTranslationFromFloats(x, 0.03, z);
        this.m.copyToArray(this.shadowM, at);

        const star = a.who >= 0 && (lobby || a.shown > 0) ? this.stars[a.who] : null;
        if (star) {
          this.matrices.fill(0, at, at + 16);
          star.on = true;
          star.node.position.set(x, y, z);
          star.yaw.rotation.y = v.heading;
          star.lean.rotation.x = v.tilt;
          star.squash.scaling.set(wide, tl, wide);
          star.squash.position.y = lift;
          star.face.set(won ? "elated" : a.state === "down" ? "grimace" : a.state === "dash" ? "frown" : a.state === "miss" ? "o" : null);
          if (star.cone) star.cone.position.y = 3 + 0.15 * Math.sin(this.clock * 4);
        } else {
          BABYLON.Quaternion.RotationYawPitchRollToRef(v.heading, v.tilt, 0, this.q);
          BABYLON.Matrix.ComposeToRef(this.scale.set(wide, tl, wide), this.q, this.at.set(x, y + lift, z), this.m);
          this.m.copyToArray(this.matrices, at);
        }
      }
      for (const star of this.stars) star.node.setEnabled(star.on);
      for (const m of this.parts) m.thinInstanceBufferUpdated("matrix");
      this.shadow.thinInstanceBufferUpdated("matrix");
    }

    // The logs, where the pen's edge is now: each rolled in as far as
    // it's come.
    _drawPen() {
      const r = this.round;
      for (const log of this.logs) {
        const half = log.along === "z" ? r.hx : r.hz;
        const full = log.along === "z" ? PEN_X : PEN_Z;
        const d = log.side * (half + LOG_R);
        if (log.along === "z") log.node.position.set(d, LOG_R * 0.9, 0);
        else log.node.position.set(0, LOG_R * 0.9 + 0.3, d); // (lying over the side logs' ends)
        log.mesh.rotation.y = (log.side * (full - half)) / LOG_R;
      }
    }

    // A ring spreading and fading: a lunge landing, an apple landing.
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

    // The camera: fixed (it never follows your apple: that would tell
    // you which it is), looking steeply down on the whole pen, back far
    // enough to see all of it on this screen; easing in as the pen
    // closes, and onto the winner at the end. On a wide screen it's
    // turned a quarter round, so the pen lies across it.
    _aim(dt) {
      const r = this.round;
      const aspect = this.engine.getAspectRatio(this.camera);
      this.yaw = aspect > WIDE ? Math.PI / 2 : 0;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      let want = { x: 0, z: 0, ax: r.hx + 2 * LOG_R + 0.3, az: r.hz + 2 * LOG_R + 0.3 };
      if (r.over && r.winner >= 0) {
        const w = r.apples[r.players[r.winner].slot];
        want = { x: w.x + 1.5 * fx, z: w.z + 1.5 * fz, ax: 3.5, az: 3.5 }; // it low on the screen, under the words
      }
      const k = 1 - Math.exp(-ZOOM * dt);
      const v = this.view;
      for (const key of ["x", "z", "ax", "az"]) v[key] += (want[key] - v[key]) * k;
      const { dist, shift } = this._fit(this.yaw ? v.az : v.ax, this.yaw ? v.ax : v.az, aspect);
      const sp = Math.sin(PITCH), cp = Math.cos(PITCH);
      const cam = this.camera;
      cam.position.set(v.x + fx * (shift - dist * cp), dist * sp, v.z + fz * (shift - dist * cp));
      cam.rotation.set(PITCH, this.yaw, 0);
      if (this.fallIn < FALL_IN) {
        this.fallIn += dt;
        cam.rotation.x -= INTRO_PITCH * (1 - fallEase(Math.min(1, this.fallIn / FALL_IN)));
      }
      this.shake *= Math.exp(-10 * dt);
      cam.rotation.x += this.shake * Math.cos(47 * this.clock);
      cam.rotation.y += this.shake * Math.sin(61 * this.clock);
      this.jolt.update(dt, cam);
    }

    // How far back the camera has to be, and how far on along its look
    // its middle, for a patch of ground `across` by `along` (half each
    // way, and apples standing at its edge) to fill the screen between
    // VIEW_BOTTOM and VIEW_TOP (vine.js's).
    _fit(across, along, aspect) {
      const tan = Math.tan(FOV / 2);
      const sp = Math.sin(PITCH), cp = Math.cos(PITCH);
      const project = (x, y, z, shift, dist) => {
        const ry = y - dist * sp;
        const rz = z - shift + dist * cp;
        const depth = -ry * sp + rz * cp;
        return [x / (depth * tan * aspect), (ry * cp + rz * sp) / (depth * tan)];
      };
      const fits = (shift, dist) => {
        for (const z of [-along, 0, along]) {
          for (const y of [0, 2.5]) {
            const [sx, sy] = project(across, y, z, shift, dist);
            if (sx > VIEW_SIDE || sy > VIEW_TOP || sy < VIEW_BOTTOM) return false;
          }
        }
        return true;
      };
      let shift = 0, dist = 10;
      for (let pass = 0; pass < 3; pass++) {
        let lo = 3, hi = 600;
        for (let n = 0; n < 26; n++) {
          dist = (lo + hi) / 2;
          if (fits(shift, dist)) hi = dist;
          else lo = dist;
        }
        dist = hi;
        const top = project(0, 2.5, along, shift, dist)[1];
        const bottom = project(0, 0, -along, shift, dist)[1];
        shift += ((top + bottom - (VIEW_TOP + VIEW_BOTTOM)) / 2) * dist * tan * 0.9;
      }
      return { dist, shift };
    }
  }

  Object.assign(OneOfTheBunch, { Mode: Bunch, NAME, HOW_TO, FIND_T });
})();
