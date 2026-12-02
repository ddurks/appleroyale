// Apple Bowls' drawing: the sapling, the boards, the apples and the camera
// (modes/sling.js has the rules and the game's description). Needs
// common.js, grass.js, arena3d.js and sling.js; adds the game to
// window.AppleBowls.

(function () {
  "use strict";

  const { Rules } = AppleBowls;
  const { DT, N, R, ENDS, BANDS, LAST_TIMES, SEAT_X, SEAT_Y, DECK_L, DECK_R, DECK_H, HOP_T, TURN_T, GRAVITY, MIN_PULL, AIM_LOW, AIM_HIGH, throwOf, holder, Round, pullOf } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "apple bowls";
  const HOW_TO = "stop nearest the flag: most points wins";
  const KEYS = "arrows to aim, Space to let go\nstop by the flag and hold it\nknock the others off";
  const GESTURES = "pull back anywhere, let go\nstop by the flag and hold it\nknock the others off"; // on a touch screen (arena3d.js Stick)
  const LOBBY_TIME = 8; // seconds to throw for nothing, before the round (royale.js's)
  const GO_T = 0.6; // "go!" up this long as it starts (royale.js GO_BANNER_TIME)
  const ROUND_T = 1.1; // …and each later round's number
  const YOURS_T = 0.9; // …and "your throw", if you've not pulled back by then
  // The camera: side on, a little above, looking a touch down, back far
  // enough for the sapling pulled right back and the boards' far end.
  const FOV = 0.5;
  const PITCH = 0.2;
  const VIEW_L = SEAT_X - 2.6; // kept in view: from here…
  const VIEW_R = DECK_R + 1.6; // …to here,
  const VIEW_LOW = -1.2; // from this far under the grass's top…
  const VIEW_HIGH = 7; // …to over the apples on the fence
  const SIDE_ROOM = 0.98;
  const TOP_ROOM = 0.86; // of the screen's top half (the HUD over the rest)
  const LOW_ROOM = 0.96;
  const GROUND_AT = 0.3; // on a tall screen, the grass's top this far up it
  const FALL_IN = 1.1; // seconds of the camera tipping down from the sky, coming in
  const OVER_WAIT = 1; // before a tap plays again
  const DROP_GAP = 0.12; // seconds between apples dropping in, in the lobby
  // Your pull: a drag of PULL_PX (CSS pixels) from where the finger landed
  // is a full one (arena3d.js Stick's `pull`); on a keyboard, the arrows
  // turn and lengthen it, and Space lets go.
  const PULL_PX = 120;
  const KEY_TURN = 1.2; // radians a second
  const KEY_PULL = 0.7; // of a full pull a second
  const PULL_LEN = 1.3; // how far back a full pull draws the sapling's tip
  const ARC_DOTS = 10; // the arc shown: this many dots…
  const ARC_T = 0.045; // …this far apart in time (so, the first part of the flight)
  const TRAIL = 30; // dots left along your flight
  const HIT_STOP = 0.05; // seconds everything holds still as you knock into another
  // The fence behind, where the apples wait, in the order they'll throw
  // (the next to go nearest the sapling), each one's points on the rail
  // under it: across as much of it as the screen shows, no further apart
  // than FENCE_GAP.
  const FENCE_Z = 4.5;
  const FENCE_H = 2.5;
  const FENCE_GAP = 2.2;
  const HOME_T = 0.55; // an apple's hop back to the fence…
  const HOP_H = 2.2; // …this high over the straight way there (and to the sapling)
  const OUT_LIE = 0.4; // seconds an apple lies in the grass before it goes back
  const DECK_Z = 1.3; // the boards: this far towards you and away
  const CLOUD_Z = 170;
  const CLOUD_W = [0.05, 0.17]; // as Apple Toss's
  const CLOUD_SPEED = [0.009, 0.016];
  const SEGS = 10; // pieces along the sapling
  const GOLD = "#ffd23f"; // yours (index.html #names .me)
  const RED = [0.75, 0.08, 0.06]; // the apple's own colour, for the flag (common.js APPLE_COLOURS has none for it)
  const NTH = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];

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

  // A mesh painted one colour (its vertices': the wood shares a material).
  function tint(mesh, hex) {
    const c = BABYLON.Color3.FromHexString(hex);
    const n = mesh.getTotalVertices();
    const colours = new Float32Array(4 * n);
    for (let i = 0; i < n; i++) colours.set([c.r, c.g, c.b, 1], 4 * i);
    mesh.setVerticesData(BABYLON.VertexBuffer.ColorKind, colours);
    return mesh;
  }

  class Sling {
    static async create(engine, canvas) {
      const game = new Sling(engine, canvas);
      await game._init();
      return game;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.jolt = new Jolt();
      this.stick = new Stick(canvas, { pull: PULL_PX });
      this.shake = 0;
      this.clock = 0;
      this.acc = 0;
      this.stop = 0; // seconds of hit-stop left
      this.high = VIEW_HIGH; // how high the camera's keeping in view
      this.fenceHalf = 6; // how far either side of the view's middle the apples on the fence go (_aim)
      this.puffs = [];
      this.lobbyT = LOBBY_TIME;
      this.goT = this.roundT = 0;
      this.yourT = Infinity; // seconds since you might throw
      this.key = { ang: 0.8, power: 0.6, on: false, let: false }; // the keyboard's pull
      this.spots = Array.from({ length: N }, () => new V3());
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", new V3(0, 10, -80), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 1;
      this.camera.maxZ = 700;
      this.faces = loadFaces(scene);
      this.tags = new NameTags(scene, this.camera, N);
      this.clouds = new Clouds(scene, { band: () => this._skyBand(), z: CLOUD_Z, widths: CLOUD_W, speeds: CLOUD_SPEED });
      const [apple, tree, leaf] = await Promise.all(["apple", "tosstree", "leaf"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)));
      this._buildOrchard(tree);
      this._buildSapling(leaf);
      this._buildWood();
      this._buildFlag();
      this._buildMarks();
      this._buildWords();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));

      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      // On a device struggling to keep up: less grass, fewer pixels.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      this._aim(0);
      this.clouds.scatter();
      await new Promise((r) => scene.executeWhenReady(r));
      window.sling = this; // handy for debugging in the console
    }

    // The orchard: grass (grass.js tufts; mown short before the boards, so
    // their marks show) and Apple Toss's tree, as tall as it is there
    // against an apple, in rows behind and one off to each side; the
    // title's clouds over them. The trees are instances of one tree.
    _buildOrchard(tree) {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateGround("ground", { width: 600, height: 600 }, scene);
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      const mown = (x, z) => x > DECK_L - 0.8 && x < DECK_R + 0.8 && z > -3.6 && z < DECK_Z + 0.2;
      this.grass = Grass.field(scene, { z: -4, r1: 24, per: 5, tall: [0.3, 0.6], skip: mown });
      const short = new Float32Array(16 * 900);
      for (let i = 0; i < 900; i++) Grass.blade(short, i, lerp(DECK_L - 0.8, DECK_R + 0.8, Math.random()), 0, lerp(-3.6, -DECK_Z, Math.random()), 0.16 + 0.06 * Math.random(), 0.1 + 0.1 * Math.random());
      this.grass.addLayer(short, 1);
      const far = new Float32Array(16 * 14000);
      for (let i = 0; i < 14000; i++) {
        const r = Math.sqrt(lerp(24 * 24, 120 * 120, Math.random()));
        const a = 2 * Math.PI * Math.random();
        Grass.blade(far, i, r * Math.cos(a), 0, -4 + r * Math.sin(a), 0.2 + 0.1 * Math.random(), 0.5 + 0.4 * Math.random());
      }
      this.grass.addLayer(far, 1);
      const places = [[-11, 40], [9, 48], [-34, 52], [32, 56], [-58, 84], [-24, 88], [3, 94], [30, 88], [56, 92], [-80, 124], [-44, 130], [-10, 134], [24, 128], [62, 132], [-30, 16], [31, 18]];
      const meshes = sources(tree).filter((m) => !/applered/.test(m.material.name)); // (no apples in them: the only apples here are the ones playing)
      places.forEach(([x, z], k) => {
        const node = new BABYLON.TransformNode(`tree${k}`, scene);
        const size = 0.85 + 0.25 * ((k * 0.37) % 1);
        node.position.set(x, 0, z);
        node.rotation.y = k * 2.3;
        node.scaling.set(size, size, -size); // (mirrored in z, as the model's own root: glTF's handedness)
        for (const m of meshes) {
          const inst = m.createInstance(`tree${k}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
        node.getChildMeshes().forEach((m) => m.freezeWorldMatrix());
      });
    }

    // The view out where the clouds are, over the trees.
    _skyBand() {
      const cam = this.camera;
      const depth = CLOUD_Z - cam.position.z;
      const viewH = 2 * depth * Math.tan(FOV / 2);
      const halfW = (viewH / 2) * this.engine.getAspectRatio(cam);
      const mid = cam.position.y - depth * Math.tan(PITCH);
      return { left: cam.position.x - halfW, right: cam.position.x + halfW, bottom: 14, top: Math.max(40, mid + viewH / 2), unit: viewH };
    }

    // The sapling: a whip of bark rooted behind its apple, up and over to
    // a pair of leaves the apple sits in; pulled, its tip comes back, and
    // let go it whips.
    _buildSapling(leaf) {
      const scene = this.scene;
      const bark = new BABYLON.StandardMaterial("sapBark", scene);
      const tex = new BABYLON.Texture("./assets/bark.png", scene);
      tex.uScale = 1;
      tex.vScale = 4;
      bark.diffuseTexture = tex;
      bark.diffuseColor = new BABYLON.Color3(1.5, 1.6, 1.1); // (young wood: paler than the trees behind)
      bark.emissiveColor = new BABYLON.Color3(0.42, 0.38, 0.2);
      bark.specularColor = BABYLON.Color3.Black();
      const [leafSrc] = sources(leaf);
      const s = {
        rootX: SEAT_X - 2.2,
        z: 0.25,
        tipX: SEAT_X - 0.5, // where its tip rests: under the apple, a little behind
        tipY: SEAT_Y - R + 0.05,
        ox: 0, oy: 0, vx: 0, vy: 0, // its tip, off from there, and how fast
        moved: false,
        path: Array.from({ length: SEGS + 1 }, () => new V3()),
        radius: (i) => lerp(0.28, 0.1, i / SEGS),
      };
      this.sap = s;
      this._bend();
      s.mesh = BABYLON.MeshBuilder.CreateTube("sap", { path: s.path, radiusFunction: s.radius, tessellation: 6, updatable: true, cap: BABYLON.Mesh.CAP_END }, scene);
      s.mesh.material = bark;
      s.mesh.isPickable = false;
      s.mesh.alwaysSelectAsActiveMesh = true; // (it moves under its own bounds)
      // The leaves at its tip, splayed under the apple.
      s.tip = new BABYLON.TransformNode("sapTip", scene);
      for (const turn of [-1, 1]) {
        const l = leafSrc.createInstance(`sapLeaf${turn}`);
        l.parent = s.tip;
        l.isPickable = false;
        l.scaling.set(0.3, 0.3, -0.3);
        l.rotation.set(0.9 * turn, 0, 0.5);
        l.position.set(0.2, 0.3, 0.45 * turn);
      }
      s.tip.position.set(s.tipX, s.tipY, 0);
    }

    // The sapling's shape for where its tip is: up from its root, arching over and down to the tip.
    _bend() {
      const s = this.sap;
      const tx = s.tipX + s.ox;
      const ty = s.tipY + s.oy;
      const x0 = s.rootX;
      const x2 = x0 + 0.5 * s.ox + 0.3 * (tx - x0);
      for (let k = 0; k <= SEGS; k++) {
        const t = k / SEGS;
        const u = 1 - t;
        // (A curve through the root, straight up, then round to the tip.)
        s.path[k].set(
          u * u * u * x0 + 3 * u * u * t * x0 + 3 * u * t * t * x2 + t * t * t * tx,
          3 * u * u * t * (ty + 1.6) + 3 * u * t * t * (ty + 2.6) + t * t * t * ty,
          s.z * u,
        );
      }
    }

    // The sapling's tip: held back by the pull of the apple on it, else
    // springing home (a whip, as it's let go); its shape made again while
    // it moves.
    _drawSapling(dt) {
      const s = this.sap;
      const a = this.round.apples.find((b) => b.state === "seat" && b.pulled);
      if (a) {
        const pull = this._pullOf(a);
        const k = 1 - Math.exp(-30 * dt);
        s.ox += (pull.x - s.ox) * k;
        s.oy += (pull.y - s.oy) * k;
        s.vx = s.vy = 0;
        s.moved = true;
      } else if (Math.abs(s.ox) + Math.abs(s.oy) > 0.002 || Math.abs(s.vx) + Math.abs(s.vy) > 0.02) {
        const h = Math.min(dt, 1 / 30);
        s.vx += (-320 * s.ox - 7 * s.vx) * h;
        s.vy += (-320 * s.oy - 7 * s.vy) * h;
        s.ox += s.vx * h;
        s.oy += s.vy * h;
        s.moved = true;
      }
      if (!s.moved) return;
      s.moved = false;
      this._bend();
      BABYLON.MeshBuilder.CreateTube(null, { path: s.path, radiusFunction: s.radius, instance: s.mesh });
      s.tip.position.set(s.tipX + s.ox, s.tipY + s.oy, 0);
      s.tip.rotation.z = 0.5 * s.ox;
    }

    // How far a pulled apple's sapling tip is drawn back: opposite its throw.
    _pullOf(a) {
      const v = throwOf(a.ax, a.ay);
      const k = (-PULL_LEN * Math.min(1, Math.hypot(a.ax, a.ay))) / Math.hypot(v.vx, v.vy);
      return { x: v.vx * k, y: v.vy * k };
    }

    // The wood, all in one material (its colours painted on): the boards,
    // planks on a low frame; and the fence behind, two rails on posts,
    // running off both ways.
    _buildWood() {
      const scene = this.scene;
      const mat = new BABYLON.StandardMaterial("wood", scene);
      mat.specularColor = new BABYLON.Color3(0.06, 0.06, 0.06);
      mat.emissiveColor = new BABYLON.Color3(0.16, 0.16, 0.16);
      const made = (name, parts) => {
        const m = BABYLON.Mesh.MergeMeshes(parts, true, true);
        m.name = name;
        m.material = mat;
        m.isPickable = false;
        m.freezeWorldMatrix();
        return m;
      };
      const box = (w, h, d, x, y, z, hex) => {
        const b = BABYLON.MeshBuilder.CreateBox("b", { width: w, height: h, depth: d }, scene);
        b.position.set(x, y, z);
        return tint(b, hex);
      };
      const long = DECK_R - DECK_L;
      const mid = (DECK_L + DECK_R) / 2;
      const parts = [];
      // Four planks along the top, a board down each side and across each end.
      ["#c9995a", "#bd8c4e", "#cfa164", "#c2924f"].forEach((hex, k) => parts.push(box(long, 0.16, DECK_Z / 2 - 0.03, mid, DECK_H - 0.08, (k - 1.5) * (DECK_Z / 2), hex)));
      for (const z of [-1, 1]) parts.push(box(long - 0.1, DECK_H - 0.16, 0.1, mid, (DECK_H - 0.16) / 2, z * (DECK_Z - 0.08), "#a9773c"));
      for (const x of [DECK_L + 0.06, DECK_R - 0.06]) parts.push(box(0.1, DECK_H - 0.16, 2 * DECK_Z - 0.2, x, (DECK_H - 0.16) / 2, 0, "#9c6c34"));
      this.deck = made("boards", parts);
      const fence = [];
      for (let x = -46; x <= 46; x += 2.6) fence.push(box(0.3, FENCE_H + 0.1, 0.3, x + 0.5, (FENCE_H + 0.1) / 2, FENCE_Z + 0.3, "#a9773c"));
      for (const y of [FENCE_H - 0.13, 1.15]) fence.push(box(96, 0.26, 0.2, 0, y, FENCE_Z + 0.08, "#c9995a"));
      this.fence = made("fence", fence);
    }

    // The flag: a pole stood just behind the boards, its pennant the
    // colour of whoever holds it (white: nobody), and a little one like it
    // over that apple's head; and on the boards round it the marks: red
    // for 3 points, cream either side for 2 (no further than the boards
    // go).
    _buildFlag() {
      const scene = this.scene;
      const M = BABYLON.MeshBuilder;
      const plain = (name, r, g, b) => {
        const m = new BABYLON.StandardMaterial(name, scene);
        m.diffuseColor = new BABYLON.Color3(r, g, b);
        m.emissiveColor = new BABYLON.Color3(0.35 * r, 0.35 * g, 0.35 * b);
        m.specularColor = BABYLON.Color3.Black();
        return m;
      };
      const node = new BABYLON.TransformNode("flag", scene);
      const pole = M.CreateCylinder("flagPole", { height: 4.2, diameter: 0.12, tessellation: 6 }, scene);
      pole.material = plain("poleMat", 0.95, 0.93, 0.85);
      pole.parent = node;
      pole.position.set(0, 2.1, DECK_Z + 0.25);
      pole.isPickable = false;
      const cloth = plain("flagMat", 1, 1, 1);
      cloth.backFaceCulling = false;
      const pennant = M.CreateDisc("pennant", { radius: 0.62, tessellation: 3 }, scene); // (a triangle, pointing right)
      pennant.material = cloth;
      pennant.isPickable = false;
      pennant.scaling.set(1.25, 0.85, 1);
      const fly = new BABYLON.TransformNode("flagFly", scene);
      fly.parent = node;
      fly.position.set(0, 3.75, DECK_Z + 0.25);
      pennant.parent = fly;
      pennant.position.x = 0.4;
      // The little one, on its stick.
      const mini = new BABYLON.TransformNode("flagMini", scene);
      const stick = M.CreateCylinder("miniPole", { height: 1, diameter: 0.07, tessellation: 5 }, scene);
      stick.material = pole.material;
      stick.parent = mini;
      stick.position.y = 0.5;
      stick.isPickable = false;
      const small = pennant.clone("miniPennant");
      small.parent = mini;
      small.scaling.set(0.55, 0.4, 1);
      small.position.set(0.19, 0.82, 0);
      const mark = (name, mat) => {
        const b = M.CreateBox(name, { size: 1 }, scene);
        b.material = mat;
        b.isPickable = false;
        return b;
      };
      const red = plain("mark3", 0.85, 0.2, 0.14);
      const cream = plain("mark2", 0.95, 0.9, 0.76);
      this.flag = { node, fly, cloth, mini, x: (DECK_L + DECK_R) / 2, held: -2, marks: [mark("mark3", red), mark("mark2l", cream), mark("mark2r", cream)] };
    }

    // The flag where it is this round (sliding there from where it was),
    // in its holder's colour; the marks round it.
    _drawFlag(dt) {
      const f = this.flag;
      const r = this.round;
      f.x += (r.flag - f.x) * (1 - Math.exp(-8 * dt));
      f.node.position.x = f.x;
      f.fly.rotation.y = 0.35 * Math.sin(2.6 * this.clock) + 0.15 * Math.sin(4.3 * this.clock);
      const held = this.state === "lobby" ? null : holder(r.apples, r.flag);
      const i = held ? held.i : -1;
      const colour = i < 0 ? -1 : this.apples[i].colour;
      if (i !== f.held || colour !== f.colour) {
        f.held = i;
        f.colour = colour; // (online, an apple's colour can change under it)
        const c = i < 0 ? [1, 1, 1] : APPLE_COLOURS[colour] || RED;
        f.cloth.diffuseColor.set(c[0], c[1], c[2]);
        f.cloth.emissiveColor.set(0.35 * c[0], 0.35 * c[1], 0.35 * c[2]);
      }
      f.mini.setEnabled(i >= 0);
      if (i >= 0) f.mini.position.copyFrom(this.apples[i].node.position).addInPlaceFromFloats(0.25, R - 0.1, 0.3);
      // Each mark: from, to (across the boards), how proud of them.
      const [inner, outer] = BANDS.map((b) => b[0]);
      const spans = [[f.x - inner, f.x + inner, 0.03], [Math.max(DECK_L, f.x - outer), f.x - inner, 0.02], [f.x + inner, Math.min(DECK_R, f.x + outer), 0.02]];
      f.marks.forEach((m, k) => {
        const [x0, x1, proud] = spans[k];
        m.position.set((x0 + x1) / 2, DECK_H / 2 + proud / 2, -proud / 2);
        m.scaling.set(x1 - x0, DECK_H + proud, 2 * DECK_Z + proud);
      });
    }

    // What's drawn round the play: a shadow under each apple, the dots of
    // your arc and of where you've flown, the puffs of a knock or a landing.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.isVisible = false;
      const dot = BABYLON.MeshBuilder.CreateSphere("dot", { diameter: 1, segments: 4 }, scene);
      const dm = new BABYLON.StandardMaterial("dotMat", scene);
      dm.disableLighting = true;
      dm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      dot.material = dm;
      dot.isVisible = false;
      dot.isPickable = false;
      dot.renderingGroupId = 1; // over everything: the arc's never lost behind the fence
      const dots = (name, n) =>
        Array.from({ length: n }, (_, i) => {
          const m = dot.createInstance(`${name}${i}`);
          m.isPickable = false;
          m.setEnabled(false);
          return m;
        });
      this.arc = dots("arc", ARC_DOTS);
      this.trail = dots("trail", TRAIL);
      this.trailN = 0;
      this.trailT = 0;
      // A thin ring, for puffs: lying flat (a landing) or facing you (a knock).
      const ring = BABYLON.MeshBuilder.CreateTorus("puff", { diameter: 2, thickness: 0.12, tessellation: 24 }, scene);
      const pm = new BABYLON.StandardMaterial("puffMat", scene);
      pm.disableLighting = true;
      pm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      ring.material = pm;
      ring.setEnabled(false);
      for (let i = 0; i < 12; i++) {
        const m = ring.clone(`puff${i}`);
        m.isPickable = false;
        m.setEnabled(false);
        this.puffs.push({ mesh: m, t: 1, life: 1, grow: 1 });
      }
    }

    // The words drawn over the play, with the names (index.html #names):
    // each apple's points on the fence under its place, and points as
    // they're won, rising from whoever won them.
    _buildWords() {
      const host = document.getElementById("names");
      const word = (css) => {
        const el = document.createElement("div");
        el.style.cssText = `display:none;font-weight:700;${css}`;
        host.appendChild(el);
        return el;
      };
      this.scoreEls = Array.from({ length: N }, (_, i) => word(i === 0 ? `color:${GOLD};font-size:19px;z-index:1` : "font-size:15px;opacity:0.85"));
      this.pops = Array.from({ length: 12 }, () => word("z-index:2"));
      this.popNext = 0;
    }

    // An apple, as Royale's: the model (turned and squashed about its
    // middle, which is where the rules have it), its own face, its shadow;
    // yours with the yellow cone over it (but on the sapling).
    _addApple(container, i) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`sling${i}`, scene);
      const lean = new BABYLON.TransformNode(`slingLean${i}`, scene);
      const squash = new BABYLON.TransformNode(`slingSquash${i}`, scene);
      lean.parent = node;
      squash.parent = lean;
      const inst = container.instantiateModelsToScene((n) => `g${i}_${n}`, false);
      const root = inst.rootNodes[0];
      root.parent = squash;
      root.position.y = -R; // (the model's origin is its feet)
      for (const ag of inst.animationGroups) ag.stop();
      const idle = inst.animationGroups.find((ag) => /idle/i.test(ag.name));
      if (idle) {
        idle.start(true, 1.8 + 0.5 * Math.random());
        idle.goToFrame(idle.from + Math.random() * (idle.to - idle.from));
      }
      const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
      const v = {
        i, node, lean, squash, root, body,
        red: body.material,
        face: new Face(root, this.faces, `slingFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`shadow${i}`), { rotation: new V3(Math.PI / 2, 0, 0) }),
        px: 0, py: 0, // where the rules had it a step ago
        lagX: 0, lagY: 0, // how far it's drawn off from where the rules have it (catching up, as it's thrown)
        was: "", // what it was doing a frame ago…
        from: new V3(), // …and where it was drawn when that changed: its hop starts there
        tripT: 0, // seconds into its hop back to the fence (under 0: lying in the grass first)
        spot: i, // its place along the fence
        tall: 1, tallV: 0, roll: 0, spin: 0, hurt: 0, glad: 0, hop: 0,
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
      document.getElementById("soloHud").textContent = this.mine = "";
      this._newRound();
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.stick.enable(false);
      showBanner("");
      this._hud();
      this.tags.update([]);
      for (const el of [...this.scoreEls, ...this.pops]) el.style.display = "none";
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

    // A new round, from its lobby: everyone dropping onto the fence, you
    // onto the sapling, to throw for nothing till it starts.
    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
      this.round.lobby();
      this.round.events.length = 0;
      this.state = "lobby";
      this.lobbyT = LOBBY_TIME;
      this.goT = this.roundT = 0;
      this.yourT = Infinity;
      this.acc = this.stop = 0;
      this.key.on = this.key.let = false;
      this.stick.enable(false);
      this.flag.x = this.round.flag;
      // Colours: yours as picked on the title, the bots' as in Royale.
      const yours = appleColour();
      this.apples.forEach((v, i) => {
        v.colour = i === 0 ? yours : otherColour(i - 1, yours);
        v.body.material = appleSkin(v.red, v.colour);
        const a = this.round.apples[i];
        v.px = a.x;
        v.py = a.y;
        v.was = a.state;
        v.spot = this.round.order.indexOf(i);
        v.named = false; // its name under it on the fence (online, a player's in the lobby)
        v.tripT = HOME_T; // (there already)
        v.tall = 1;
        v.tallV = v.roll = v.spin = v.hurt = v.glad = v.lagX = v.lagY = 0;
        v.shown = 0;
        v.face.set(null);
        v.drop.start(DROP_FROM + 3);
        v.dropAt = DROP_GAP * ((i * 3) % N); // not in order
      });
      for (const p of this.puffs) p.mesh.setEnabled(false);
      for (const el of this.pops) el.style.display = "none";
      this._clearTrail();
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      if (this.active) showBanner(`${NAME}\n${touch ? GESTURES : KEYS}`, true);
      this._hud();
    }

    // Royale's status line, top left: which round, and where you stand;
    // top right, your points and whoever's ahead.
    _hud() {
      const el = document.getElementById("hud");
      const r = this.round;
      let text = "";
      let mine = "";
      if (!this.active) text = "";
      else if (this.state === "lobby") text = `round starts in ${Math.max(0, Math.ceil(this.lobbyT))}`;
      else if (this.state === "play" || this.state === "over") {
        const best = r.standing()[0];
        const nth = NTH[r.place(0) - 1];
        if (this.state === "over") text = `you came ${nth}`;
        else text = `round ${r.end + 1} of ${ENDS}${best.score ? ` · you're ${nth}` : ""}`;
        const n = r.apples[0].score;
        mine = `${n} point${n === 1 ? "" : "s"}`;
        if (best.score) mine += `<br>${best.i === 0 ? "you lead" : `${this.online ? this.online.nameOf(best.i) : NameTags.nameOf(best.i)}: ${best.score}`}`;
        // (Online the status line's the room's once it's over: where you came goes here.)
        if (this.online && this.state === "over") mine = `${text}<br>${mine}`;
      }
      this.where = text; // (online: what online.status() says of the round)
      if (this.active && this.online) text = this.online.status();
      if (el.textContent !== text) el.textContent = text;
      const hud = document.getElementById("soloHud");
      if (this.mine !== mine) hud.innerHTML = this.mine = mine;
    }

    // The big words mid-screen while playing: "go!", each later round's
    // number, "your throw" as you may, and the last two seconds you've
    // got to.
    _words(dt) {
      const r = this.round;
      if (!this.active || this.state !== "play") return;
      const yours = r.open && r.up === r.apples[0];
      let text = "";
      if (this.goT > 0) text = "go!";
      else if (this.roundT > 0) text = r.end === ENDS - 1 ? `last round\npoints count ${LAST_TIMES === 2 ? "double" : `${LAST_TIMES} times`}` : `round ${r.end + 1}`;
      else if (yours && TURN_T - r.clock < 2) text = String(Math.ceil(TURN_T - r.clock));
      else if (yours && !r.up.pulled && this.yourT < YOURS_T) text = "your throw";
      this.goT -= dt;
      this.roundT -= dt;
      this.yourT += dt;
      showBanner(text, text.includes("\n"));
    }

    // ─── A frame ─────────────────────────────────────────────────────

    // Your pull, from the pad (arena3d.js Stick): a finger dragged back
    // from where it landed, let go to throw; on a keyboard the arrows turn
    // the aim (up, down) and pull further or less (left, right), and Space
    // lets go.
    _input(dt) {
      const s = this.stick.read();
      const k = this.key;
      if (s.pull) {
        k.on = false;
        return [{ x: s.x, y: s.y, button: true }];
      }
      if (!Tilt.on && (s.x || s.y)) {
        k.ang = clamp(k.ang + s.y * KEY_TURN * dt, AIM_LOW, AIM_HIGH);
        k.power = clamp(k.power - s.x * KEY_PULL * dt, MIN_PULL + 0.05, 1);
        k.on = true;
        k.let = false;
      }
      if (k.on && s.button && this.round.apples[0].pulled) k.let = true;
      return [k.on && !k.let ? pullOf(k.ang, k.power) : { x: 0, y: 0, button: false }];
    }

    _update(dt) {
      this.clock += dt;
      this.grass.update(dt, 1 + 0.5 * Math.sin(0.25 * this.clock) + 0.3 * Math.sin(0.61 * this.clock)); // a breeze, rising and falling
      this.clouds.update(dt, 1);
      const r = this.round;
      const playing = this.state === "lobby" || this.state === "play";
      const you = playing && !this.online ? this._input(dt) : [];
      if (this.state === "over") this.overT += dt;
      // (A moment's stillness as you knock into another.)
      if (this.stop > 0) this.stop -= dt;
      else if (this.online) this.online.update(dt); // the server's round (online3d.js)
      else this.acc += dt;
      while (this.acc >= DT && this.stop <= 0) {
        this.acc -= DT;
        for (const v of this.apples) {
          v.px = r.apples[v.i].x;
          v.py = r.apples[v.i].y;
        }
        if (this.state === "lobby") r.lobby(you);
        else r.step(you);
        this._events();
      }
      if (this.state === "lobby") {
        // Yours can pull once it's dropped in; at the end, the round starts.
        if (!this.stick.on && this.apples[0].drop.landed) this.stick.enable(this.active);
        this.lobbyT -= dt;
        if (this.lobbyT <= 0 && !this.online) {
          r.start();
          this._events();
          this.state = "play";
          this.goT = GO_T;
          this.roundT = 0;
        }
      }
      if (!this.online) this._words(dt);
      const alpha = this.acc / DT;
      this._drawSapling(dt);
      // (The apples on the boards, left to right: their names in two rows,
      // so neighbours' don't run together.)
      const row = r.apples.filter((a) => a.state === "roll").sort((a, b) => a.x - b.x);
      for (const v of this.apples) this._drawApple(v, dt, alpha);
      this._drawFlag(dt);
      this._drawPuffs(dt);
      this._drawArc(dt);
      this._aim(dt);
      this._hud();
      this._drawWords();
      // The names under the apples, as Royale's: of those in play (on the
      // fence it's their points instead); on the boards, down their side.
      this.tags.update(
        this.apples.map((v) => {
          const a = r.apples[v.i];
          if (!this.active || (a.state === "wait" && !v.named) || a.state === "out") return null;
          const p = v.node.position;
          return this.spots[v.i].set(p.x, a.state === "roll" ? DECK_H - 0.1 - 0.6 * (row.indexOf(a) % 2) : p.y - R + 0.25, p.z);
        }),
      );
      // The grass giving way under an apple down in it.
      this.grass.press(this.apples.map((v) => (v.node.position.y < R + 0.4 ? { x: v.node.position.x, y: 0, z: v.node.position.z, r: 1.1 } : null)));
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "end") {
          // A new round: everyone along the fence in the order they'll throw.
          for (const w of this.apples) w.spot = r.order.indexOf(w.i);
          this._clearTrail();
          if (e.n > 0) this.roundT = ROUND_T;
        } else if (e.type === "open") {
          if (e.i === 0) (this.yourT = 0), navigator.vibrate?.(12);
        } else if (e.type === "launch") {
          // Off the sapling, which whips after it.
          const s = this.sap;
          v.lagX = s.ox;
          v.lagY = s.oy;
          s.vx = -26 * s.ox;
          s.vy = -26 * s.oy;
          v.tallV += 5 * e.pull;
          if (e.i === 0) {
            this.key.let = false;
            this._clearTrail();
            navigator.vibrate?.(15);
          }
        } else if (e.type === "bonk") {
          const a = r.apples[e.i];
          const b = r.apples[e.j];
          const w = this.apples[e.j];
          v.hurt = w.hurt = 0.5;
          v.tallV -= 0.5 * e.v;
          w.tallV -= 0.7 * e.v;
          if (a.state === "fly") v.spin += (a.x < b.x ? -1 : 1) * 0.3 * e.v;
          this._puff((a.x + b.x) / 2, (a.y + b.y) / 2, 0.4, 1.4, 0.3, false);
          if (e.i === 0 || e.j === 0) {
            this.shake = Math.max(this.shake, 0.004 + 0.0012 * e.v);
            if (a.by === 0) this.stop = HIT_STOP;
            navigator.vibrate?.(25);
          }
        } else if (e.type === "thud") {
          v.tallV -= Math.min(9, 0.6 * e.v);
          this._puff(r.apples[e.i].x, DECK_H + 0.05, 0.4, 1.2, 0.25, true);
        } else if (e.type === "out") {
          v.tallV -= Math.min(9, 0.6 * e.v);
          v.hurt = OUT_LIE + 0.5;
          this._puff(r.apples[e.i].x, 0.05, 0.5, 1.6, 0.3, true);
          if (e.i === 0) (this.shake = Math.max(this.shake, 0.012)), navigator.vibrate?.(30);
        } else if (e.type === "win") {
          this._pop(v, `+${e.pts}`);
          if (e.how !== "hold") v.glad = 0.8;
          if (e.i === 0) navigator.vibrate?.(10 + 6 * e.pts);
        } else if (e.type === "over") {
          this.state = "over";
          this.overT = 0;
          this.stick.enable(false);
          if (this.active) showBanner(wonWords(e.i === 0 ? "you win" : `${NameTags.nameOf(e.i)} wins`));
        }
      }
      r.events.length = 0;
    }

    // Where apple v waits along the fence, sat on its top rail.
    _home(v, out) {
      return out.set((VIEW_L + VIEW_R) / 2 + this.fenceHalf * ((2 * v.spot) / (N - 1) - 1), FENCE_H + R, FENCE_Z);
    }

    _drawApple(v, dt, alpha) {
      const r = this.round;
      const a = r.apples[v.i];
      const p = v.node.position;
      const flying = a.state === "fly";
      const rolling = a.state === "roll";
      if (v.was !== a.state) {
        // Something new: a hop, if it is one, starts from where it's drawn now.
        v.was = a.state;
        v.from.copyFrom(p);
        v.tripT = a.state === "out" ? -OUT_LIE : 0;
        if (a.state === "wait") v.tripT -= 0.03 * v.spot; // (not all at once)
      }
      const hopTo = (to, f) => {
        const e = f * f * (3 - 2 * f);
        p.set(lerp(v.from.x, to.x, e), lerp(v.from.y, to.y, e) + HOP_H * 4 * f * (1 - f), lerp(v.from.z, to.z, e));
      };
      if (flying || rolling) {
        // Where the rules have it; thrown from where it was pulled back
        // to, and caught up in no time.
        const k = Math.exp(-28 * dt);
        v.lagX *= k;
        v.lagY *= k;
        p.set(lerp(v.px, a.x, alpha) + v.lagX, lerp(v.py, a.y, alpha) + v.lagY, 0);
      } else if (a.state === "seat") p.set(SEAT_X + this.sap.ox, SEAT_Y + this.sap.oy, 0); // on the sapling's tip, wherever that's pulled to
      else if (a.state === "hop") hopTo(this.spots[v.i].set(SEAT_X, SEAT_Y, 0), clamp((a.ht + alpha * DT) / HOP_T, 0, 1));
      else {
        // Back to the fence (out: once it's lain in the grass a moment).
        v.tripT += dt;
        hopTo(this._home(v, this.spots[v.i]), clamp(v.tripT / HOME_T, 0, 1));
      }
      // Dropping in, in the lobby.
      if (this.state === "lobby" && (v.drop.y > 0 || v.drop.t < 0.3)) {
        if (LOBBY_TIME - this.lobbyT < v.dropAt) p.y += 40;
        else {
          const was = v.drop.landed;
          v.drop.update(dt);
          p.y += v.drop.y;
          if (!was && v.drop.landed && a.state === "seat") (this.sap.vy -= 9), (this.sap.moved = true); // the sapling dips under it
        }
      }

      // Leaning the way it flies (nose up rising, down falling), spun by
      // a knock; rolling along the boards, and upright again once it's
      // stopped; on the sapling, turned a little to the boards.
      const speed = Math.hypot(a.vx, a.vy);
      let tall = 1;
      if (flying && speed > 2) {
        const roll = 0.6 * Math.atan2(a.vy, Math.abs(a.vx) + 4) * (a.vx >= 0 ? 1 : -1);
        v.roll += (roll - v.roll) * (1 - Math.exp(-10 * dt));
        tall = 1 - Math.min(0.18, 0.009 * speed); // (longer the way it's going)
      } else if (rolling && a.vx !== 0) v.roll -= (a.vx / R) * dt;
      else {
        v.roll = Math.atan2(Math.sin(v.roll), Math.cos(v.roll)); // (the short way round)
        v.roll -= v.roll * (1 - Math.exp(-9 * dt));
      }
      if (a.state === "seat" && a.pulled) tall = 1 - 0.12 * Math.min(1, Math.hypot(a.ax, a.ay));
      v.spin *= Math.exp(-3 * dt);
      v.roll += v.spin * dt;
      v.tallV += (120 * (tall - v.tall) - 11 * v.tallV) * dt;
      v.tall = clamp(v.tall + v.tallV * dt, 0.55, 1.5);
      const tl = v.tall * (this.state === "lobby" ? v.drop.tall : 1);
      const wide = 1 / Math.sqrt(tl);
      v.squash.scaling.set(wide, tl, wide);
      v.lean.rotation.z = v.roll;
      v.lean.rotation.y = a.state === "seat" || a.state === "hop" ? -0.45 : 0;
      if (r.over && v.i === r.winner && (rolling || (!flying && v.tripT >= HOME_T))) {
        // The winner jumps for joy.
        v.hop += dt * 7;
        p.y += 1.1 * Math.abs(Math.sin(v.hop));
      }

      // Its shadow, on the boards or the grass under it.
      const floor = Math.abs(p.z) < DECK_Z && p.x > DECK_L && p.x < DECK_R ? DECK_H : 0;
      v.shadow.position.set(p.x, floor + 0.04, p.z);
      v.shadow.scaling.setAll(Math.max(0.25, 1 - 0.07 * (p.y - R - floor)));
      v.shadow.setEnabled(p.y < 30);
      if (v.cone) {
        // (Not on the sapling, where it would point at the fence behind.)
        v.cone.position.y = R + 1.15 + 0.15 * Math.sin(this.clock * 4);
        v.cone.setEnabled(a.state !== "seat" && a.state !== "hop");
      }

      v.hurt -= dt;
      v.glad -= dt;
      let face = null;
      if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0) face = "grimace";
      else if (v.glad > 0) face = "elated";
      else if (flying) face = a.touched || a.vy < -9 ? "woah" : "o";
      else if (a.state === "seat" && a.pulled) face = "frown";
      v.face.set(face);
    }

    // The dots of your arc while you're pulled back on the sapling, and
    // of where you've flown since.
    _drawArc(dt) {
      const a = this.round.apples[0];
      const show = this.active && a.state === "seat" && a.pulled && this.state !== "over";
      const v = show ? throwOf(a.ax, a.ay) : null;
      this.arc.forEach((m, k) => {
        m.setEnabled(show);
        if (!show) return;
        const t = (k + 1) * ARC_T;
        m.position.set(SEAT_X + v.vx * t, SEAT_Y + v.vy * t - 0.5 * GRAVITY * t * t, 0);
        m.scaling.setAll(0.34 - 0.016 * k);
      });
      if (a.state !== "fly" || a.touched || this.trailN >= TRAIL || (this.trailT -= dt) > 0) return;
      this.trailT = 0.04;
      const m = this.trail[this.trailN++];
      m.position.copyFrom(this.apples[0].node.position);
      m.scaling.setAll(0.2);
      m.setEnabled(this.active);
    }

    _clearTrail() {
      for (const m of this.trail) m.setEnabled(false);
      this.trailN = 0;
    }

    // A ring spreading and fading: a knock (facing you), a landing (flat).
    _puff(x, y, size, grow, life, flat) {
      const p = this.puffs.find((q) => q.t >= q.life) || this.puffs[0];
      p.t = 0;
      p.life = life;
      p.size = size;
      p.grow = grow;
      p.mesh.position.set(x, y, flat ? 0 : -0.5);
      p.mesh.rotation.x = flat ? 0 : Math.PI / 2;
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

    // Where a point of the play is on the screen (CSS pixels).
    _onScreen(at) {
      const vp = this.camera.viewport.toGlobal(this.canvas.clientWidth, this.canvas.clientHeight);
      return BABYLON.Vector3.Project(at, BABYLON.Matrix.IdentityReadOnly, this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true)), vp);
    }

    // Points won, rising from over whoever won them.
    _pop(v, text) {
      if (!this.active) return;
      const mine = v.i === 0;
      const el = this.pops[this.popNext];
      this.popNext = (this.popNext + 1) % this.pops.length;
      const p = this._onScreen(v.node.position.add(new V3(0, R + 0.5, 0)));
      el.textContent = text;
      el.style.display = "";
      el.style.color = mine ? GOLD : "#fff";
      el.style.fontSize = mine ? "26px" : "17px";
      const at = (dy, s) => `translate(${p.x.toFixed(0)}px, ${(p.y + dy).toFixed(0)}px) translate(-50%, -50%) scale(${s})`;
      const o = mine ? 1 : 0.85;
      el.getAnimations().forEach((an) => an.cancel());
      el.animate([{ transform: at(0, 0.5), opacity: 0 }, { transform: at(-12, 1.2), opacity: o, offset: 0.15 }, { transform: at(-30, 1), opacity: o, offset: 0.6 }, { transform: at(-48, 1), opacity: 0 }], { duration: mine ? 1100 : 800, fill: "forwards" });
    }

    // Each apple's points, on the fence's rail under its place (ticking up
    // to what they are).
    _drawWords() {
      const r = this.round;
      const show = this.active && (this.state === "play" || this.state === "over");
      const at = new V3();
      this.scoreEls.forEach((el, i) => {
        el.style.display = show ? "" : "none";
        if (!show) return;
        const a = r.apples[i];
        const v = this.apples[i];
        if (v.shown < a.score && (v.tick = (v.tick || 0) + 1) % 4 === 0) v.shown++;
        if (v.shown > a.score) v.shown = a.score;
        const text = String(v.shown);
        if (el.textContent !== text) el.textContent = text;
        const p = this._onScreen(this._home(v, at).addInPlaceFromFloats(0, -R - 0.13, 0));
        el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
      });
    }

    // The camera: side on from a little above, back far enough for the
    // sapling and the boards on this screen; on a tall one the grass's top
    // GROUND_AT of the way up (the thumb's room under it), on a wide one
    // the play filling it. Easing back while you're flying higher than it
    // shows.
    _aim(dt) {
      const you = this.round.apples[0];
      const want = Math.max(VIEW_HIGH, you.state === "fly" ? you.y + 2.2 : 0);
      this.high += (want - this.high) * (1 - Math.exp(-(want > this.high ? 8 : 2) * dt));
      const cam = this.camera;
      const tanV = Math.tan(FOV / 2);
      const tanH = tanV * this.engine.getAspectRatio(cam);
      const D = Math.max((VIEW_R - VIEW_L) / 2 / (tanH * SIDE_ROOM), (this.high - VIEW_LOW) / ((TOP_ROOM + LOW_ROOM) * tanV));
      this.fenceHalf = Math.min((D * Math.cos(PITCH) + FENCE_Z) * tanH - 1, (FENCE_GAP * (N - 1)) / 2);
      const half = D * tanV;
      const mid = clamp((1 - 2 * GROUND_AT) * half, this.high - TOP_ROOM * half, VIEW_LOW + LOW_ROOM * half);
      cam.position.set((VIEW_L + VIEW_R) / 2, mid + D * Math.sin(PITCH), -D * Math.cos(PITCH));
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
  }

  Object.assign(AppleBowls, { Mode: Sling, NAME, HOW_TO, YOURS_T });
})();
