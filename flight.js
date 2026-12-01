// Apple Flight: the helicopter apple (Apple Copter's) flies on by itself,
// low over the grass, through an orchard without end: rows of Apple Toss's
// tree, small, each crown a thing to fly between. You only steer, left and
// right: tilt the phone (if tilt's chosen), drag, or the arrow keys. It
// gets faster and the rows closer the farther you go; touch a tree and the
// run's over. The score is how far, and a little more for each crown
// brushed past. Seen from behind and above: the apple looks back over its
// shoulder at you after a close one, and turns to face you when it's hit.

// Needs common.js, logo.js, grass.js, sliceBurst.js, arena3d.js (Tilt), and
// isTouch from royale.js.

(function () {
  "use strict";

  // It flies along x; z is across (the screen's right is −z); the ground
  // is y = 0.

  // The view from behind: so far back from the apple and up from the
  // ground, looking down enough to put the apple APPLE_DOWN of the way from
  // mid-screen to the bottom. On a tall screen it's wider up and down, so
  // that there's still VIEW_SIDE (a tangent) to see either side.
  const FOV = 0.8;
  const VIEW_SIDE = 0.36;
  const CAM_BACK = 10.5;
  const CAM_UP = 7.4; // (over the tallest tree's top, so it never flies through a crown)
  const APPLE_DOWN = 0.38;
  const CAM_KEEP_UP = 8; // 1/s: it falls behind a little, the faster the apple goes
  const CAM_ACROSS = 5; // 1/s: and follows it across, so the apple leads into a turn
  const CAM_ROLL = 0.1; // banked with the apple, at full turn (radians)

  // Flying: so high (its middle), always on; steering sets how fast it goes
  // across, eased, and it banks as it does.
  const FLY_Y = 2.4;
  const STEER_EASE = 0.09; // seconds
  const BANK = 0.5; // radians, at full turn
  const LEAN = 0.22; // tipped forward as it flies
  const SPEED_UP = 2.5; // 1/s, from a standstill
  const DRAG_PX = 60; // a drag this far is a full turn
  const HIT_R = 0.72; // round the body's middle, what can touch things (a little inside the skin)
  const GRAVITY = 30; // once it's knocked

  // The course: rows of trees across the way, every so far along, each
  // tree in its own stretch of its row (or none there), not quite in line.
  // It gets harder the farther you've flown (hardness, 0 easiest to 1):
  // faster, the rows closer, more trees to a row, smaller gaps. Each pair
  // below is easiest, hardest. What keeps it fair: no two trees of a row
  // are ever nearer than GAP (between where they can be touched), so every
  // gap can be flown; and rows are far enough apart, for the speed, to get
  // from a gap of one to a gap of the next (checked headless, the README
  // says how it came out: change these and check again).
  const HARD_AT = 900; // by here it's two thirds of the way to its hardest
  const hardness = (far) => 1 - Math.exp(-far / HARD_AT);
  const SPEED = [14, 30];
  const STEER = [11, 17]; // across, at full turn
  const ROW_GAP = [22, 19]; // from one row to the next
  const PITCH = [11, 7.6]; // a tree's stretch of its row
  const EMPTY = [0.4, 0.12]; // the share of stretches with no tree
  const GAP = [5.5, 3.6];
  const ROW_LOOSE = 2.5; // how far before or behind its row a tree may stand
  const FIRST = 45; // the first row, this far ahead
  // A tree: Apple Toss's (assets/tosstree.glb), small. Its canopy is a ball
  // CROWN_R round (as modelled: 9.6 round, its middle 17.4 up, the trunk to
  // 12 of its 27), which at these sizes comes down to the apple: the crown
  // is what's flown between, and what's touched, CROWN_HIT of the way out
  // (the leaves beyond can be brushed through).
  const TREE_SIZE = [0.2, 0.26];
  const CROWN_MID = 17.4;
  const CROWN_R = 9.6;
  const CROWN_HIT = 0.8;
  const BRUSH = 0.45; // passing a crown this close is a near miss…
  const BRUSH_SCORE = 5; // …worth this
  const MILESTONE = 250; // every this far, elated

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const ramp = ([from, to], v) => clamp((v - from) / (to - from), 0, 1);

  // A number from 0 to 1, the same every time for the same whole numbers.
  function chance(a, b, c, d) {
    let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b + 0x632be5ab, 0x85ebca6b) ^ Math.imul(c + 0x1b873593, 0xc2b2ae35) ^ Math.imul(d + 1, 0x27d4eb2f);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  }

  // A course from `from` on, the same for the same `seed`: its rows, made
  // as far as they're asked for, and each row's trees, to either side
  // without end.
  class Course {
    constructor(seed, from) {
      this.seed = seed;
      this.from = from;
      this.rows = [];
      this.at = 0; // the first row not yet well behind where nearest() was last asked
    }

    // How fast the apple flies, and can go across, `far` into a course.
    static speed(far) {
      return lerp(SPEED[0], SPEED[1], hardness(far));
    }

    static steer(far) {
      return lerp(STEER[0], STEER[1], hardness(far));
    }

    // Rows out to x.
    grow(x) {
      for (;;) {
        const last = this.rows[this.rows.length - 1];
        const at = last ? last.x + last.next : this.from + FIRST;
        if (at > x) return;
        const h = hardness(at - this.from);
        const mix = ([easy, hard]) => lerp(easy, hard, h);
        const k = this.rows.length;
        this.rows.push({ k, x: at, next: mix(ROW_GAP), pitch: mix(PITCH), gap: mix(GAP), empty: mix(EMPTY), shift: chance(this.seed, k, 0, 0), trees: new Map() });
      }
    }

    // Which stretch of `row` z is in.
    cell(row, z) {
      return Math.floor(z / row.pitch - row.shift);
    }

    // The tree in stretch i of `row` ({ x, z, size, hit: how far round it
    // can be touched }), or null.
    tree(row, i) {
      let t = row.trees.get(i);
      if (t !== undefined) return t;
      const rnd = (n) => chance(this.seed, row.k, i, n);
      t = null;
      if (rnd(1) >= row.empty) {
        const size = lerp(TREE_SIZE[0], TREE_SIZE[1], rnd(2));
        const hit = CROWN_HIT * CROWN_R * size;
        const loose = Math.max(0, (row.pitch - row.gap) / 2 - hit); // as far from its stretch's middle as keeps the gaps
        t = { x: row.x + ROW_LOOSE * (2 * rnd(3) - 1), z: (i + 0.5 + row.shift) * row.pitch + loose * (2 * rnd(4) - 1), size, hit, flip: rnd(5) < 0.5 };
      }
      row.trees.set(i, t);
      return t;
    }

    // The tree nearest an apple at (x, z), and how far it is from touching
    // it (`clear`: below 0, it has). Asked for places further and further
    // along.
    nearest(x, z) {
      const reach = ROW_LOOSE + CROWN_HIT * CROWN_R * TREE_SIZE[1] + HIT_R + BRUSH;
      this.grow(x + reach);
      while (this.at < this.rows.length && this.rows[this.at].x < x - reach) this.at++;
      let best = { tree: null, clear: Infinity };
      for (let k = this.at; k < this.rows.length && this.rows[k].x < x + reach; k++) {
        const row = this.rows[k];
        const mid = this.cell(row, z);
        for (let i = mid - 1; i <= mid + 1; i++) {
          const tree = this.tree(row, i);
          if (!tree) continue;
          const clear = Math.hypot(tree.x - x, tree.z - z) - tree.hit - HIT_R;
          if (clear < best.clear) best = { tree, clear };
        }
      }
      return best;
    }
  }

  // The trees, drawn: the same few meshes at every tree in sight (thin
  // instances), in three makes by how far off. All but a few thousand of
  // a tree's 137,000 triangles are its 813 leaves, 158 each, so: near, the
  // leaves themselves; farther, each leaf a kite of two triangles (its tip,
  // its stalk and its two sides); far off, in the haze, those without the
  // apples, over a plainer ball. Leaves round the back are in none.
  const TREE_NEAR = 20;
  const TREE_MID = 58;
  const TREES_MOST = [24, 70, 200]; // of each make at once
  const LEAF_BACK = 0.45; // leaves this far round the back (of the crown's radius) aren't made
  const KITE = 1.3; // a kite, against its leaf: bigger, to cover as much
  const BALL_GREEN = [0.04, 0.13, 0.025]; // the ball under the kites, where it shows between them
  const SEE = 128; // trees from this far ahead (they're all haze by HAZE[1])
  const SEE_EDGE = 6; // …and this far past the screen's edge
  const SHADE_Y = 0.75; // the shadows lie on the grass, not under it
  const SHADE = 0.3;
  // A tree gone by shrinks from between the camera and the apple: not at
  // all till it's DUCK_BEHIND[0] behind the apple, as far as it's going to
  // by DUCK_BEHIND[1]; to nothing within DUCK_OFF[0] crown radii of the
  // line between them, not at all from DUCK_OFF[1].
  const DUCK_BEHIND = [0, 3];
  const DUCK_OFF = [0.5, 1.5];

  // The haze: everything fades into the sky's colour from HAZE[0] off to
  // HAZE[1], where the trees come out of it.
  const HAZE = [42, 120];
  const HAZE_Y = 1.3; // the ground's haze, a sheet just over the grass
  const CLOUD_Z = 400;
  const CLOUD_W = [0.05, 0.17]; // as Apple Toss's
  const CLOUD_SPEED = [0.01, 0.02];

  // The grass (grass.js), in three sowings: each a square of blades, drawn
  // again and again wherever the camera sees ground, so many of its blades
  // by how far off it is: the thick near sowing all there to `out[0]` and
  // none by `out[1]`, the sparser ones coming in over `in` as it goes.
  // (`most`: squares of it at once.)
  const GRASS = [
    { tile: 8, blades: 1900, levels: 3, wide: [0.16, 0.26], in: [-2, -1], out: [12, 30], most: 30 },
    { tile: 16, blades: 2300, levels: 2, wide: [0.22, 0.34], in: [8, 20], out: [40, 70], most: 34 },
    { tile: 32, blades: 2600, levels: 1, wide: [0.4, 0.6], in: [25, 50], out: [85, 105], most: 24 },
  ];
  const GRASS_TALL = [0.5, 1];
  const DOWNWASH = 2.4; // the rotor's wind flattens the grass, this far round under it

  // The apple: its rotor (the leaves), and how it turns to look.
  const ROTOR_SIZE = 1.5; // the leaves, bigger than the model's, to be a rotor
  const ROTOR_IDLE = 11; // rad/s
  const ROTOR_FLY = 24;
  const ROTOR_FAST = 38; // as it sets off, easing back
  const ROTOR_EASE = 2.5; // 1/s
  const HOVER = 0.25; // up and down while waiting to go
  const ENTER_TIME = 0.55; // a new apple flying down into place
  const AHEAD = -Math.PI / 2; // the model turned to face the way it flies…
  const YOU = Math.PI / 2; // …or the camera
  const GLANCE = 2.5; // how far round it looks back (radians)
  const GLANCE_T = 0.7;
  const TURN = 12; // 1/s
  const DAZE = 9; // rad/s, the eyes rolling after a knock

  const OVER_WAIT = 0.5; // before a tap starts again
  const Y = new V3(0, 1, 0);

  class Flight {
    static Course = Course; // (to be checked on its own, without a screen)

    static async create(engine, canvas) {
      const flight = new Flight(engine, canvas);
      await flight._init();
      return flight;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "intro"; // intro → ready → fly → dead → over → ready …; left, once you've gone
      this.x = 0; // the apple's way along, and across
      this.z = 0;
      this.y = FLY_Y;
      this.camX = -CAM_BACK;
      this.camZ = 0;
      this.clock = 0;
      this.keys = new Set();
      this.drag = null; // a finger steering: where its stick's middle is, and where it is
      this.grassShare = 1; // of the blades drawn (Quality)
      this.treeNear = TREE_NEAR; // (likewise)
      this.jolt = new Jolt();
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", V3.Zero(), scene);
      this.camera.minZ = 0.1;
      this._fit();
      // The clouds, far ahead: common.js's drift across x and face z, so
      // they hang off a holder turned the way the camera looks.
      this.sky = new BABYLON.TransformNode("sky", scene);
      this.sky.rotation.y = Math.PI / 2;
      this.clouds = new Clouds(scene, { band: () => this._skyBand(), z: CLOUD_Z, widths: CLOUD_W, speeds: CLOUD_SPEED });
      scene.fogMode = BABYLON.Scene.FOGMODE_LINEAR;
      scene.fogColor = new BABYLON.Color3(SKY.r, SKY.g, SKY.b);
      scene.fogStart = HAZE[0];
      scene.fogEnd = HAZE[1];
      for (const c of this.clouds.clouds) {
        c.mesh.parent = this.sky;
        c.mesh.applyFog = false;
      }

      const [apple, tree] = await Promise.all(["apple", "tosstree"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)));
      this._addApple(apple);
      this._buildField();
      this._buildTrees(tree);
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();

      this.intro = await Intro.create(this);
      this._bindInput();
      // On a device struggling to keep up: less grass, then kites for
      // leaves from half as far, then fewer pixels.
      this.quality = new Quality([() => (this.grassShare = 0.5), () => (this.treeNear = TREE_NEAR / 2), () => this.engine.setHardwareScalingLevel(1.5)]);
      await new Promise((r) => scene.executeWhenReady(r));
      window.flight = this; // handy for debugging in the console
    }

    // In from the title: the logo's apple (fitted in `band`) falls to where
    // ours hovers, waiting for the first tap.
    enter(band) {
      this.active = true;
      paintApple(this.body, appleColour());
      this.state = "intro";
      this.x = this.z = this.camZ = 0;
      this.camX = -CAM_BACK;
      this._fit();
      this._clear();
      this.holder.setEnabled(false); // the logo's apple, until it's there
      this.clouds.scatter();
      this._msg("");
      this.intro.start(band);
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.keys.clear();
      this.drag = null;
      this._msg("");
    }

    // A frame while leaving (not drawn here: royale.js takes its picture):
    // the camera swung up the sky, f (0 to 1) of the way.
    out(dt, f) {
      this._update(dt);
      this.camera.rotation.x -= INTRO_PITCH * fallEase(f);
    }

    // A frame: the game, then what's drawn over it (`over`), then the logo.
    frame(dt, over) {
      this._update(dt);
      this.scene.render();
      over();
      this.intro.render();
    }

    // The camera's angle for the screen's shape, how far down it looks,
    // and how far to each side it sees of what's a unit ahead.
    _fit() {
      const aspect = this.engine.getRenderWidth() / this.engine.getRenderHeight();
      const up = Math.max(Math.tan(FOV / 2), VIEW_SIDE / aspect);
      this.camera.fov = 2 * Math.atan(up);
      this.pitch = Math.atan2(CAM_UP - FLY_Y, CAM_BACK) - Math.atan(APPLE_DOWN * up);
      this.seeSide = up * aspect;
    }

    // The sky the clouds keep to, as their holder has it: across, and up
    // from the haze.
    _skyBand() {
      const viewH = 2 * CLOUD_Z * Math.tan(this.camera.fov / 2);
      const halfW = 1.3 * CLOUD_Z * this.seeSide;
      return { left: -halfW, right: halfW, bottom: 0.03 * viewH, top: CLOUD_Z * Math.tan(this.camera.fov / 2 - this.pitch), unit: Math.min(viewH, 2 * halfW) };
    }

    // ─── Building ──────────────────────────────────────────────────────

    // Your apple: holder (where it is, banked and leaning) ← body (turned
    // to face ahead, or you; about its middle) ← the model, origin at its
    // feet. Its leaves are the rotor: they hang off two bones (named for
    // eyebrows), turned together about the stem, as Apple Copter's.
    _addApple(container) {
      const scene = this.scene;
      this.holder = new BABYLON.TransformNode("appleHolder", scene);
      this.body = new BABYLON.TransformNode("apple", scene);
      this.body.parent = this.holder;
      const inst = container.instantiateModelsToScene((n) => `apple_${n}`, false);
      inst.rootNodes[0].parent = this.body;
      inst.rootNodes[0].position.y = -APPLE_R;
      for (const ag of inst.animationGroups) ag.stop();
      this.face = new Face(this.body, loadFaces(scene));
      const { min, max } = inst.rootNodes[0].getHierarchyBoundingVectors(true);
      this.appleH = max.y - min.y; // feet to leaf tips
      const bone = (name) => {
        const node = inst.skeletons[0].bones.find((b) => b.name === name).getTransformNode();
        return { node, pos: node.position.clone(), rot: node.rotationQuaternion.clone() };
      };
      this.rotor = ["eyebrow1.l", "eyebrow1.r"].map(bone);
      for (const b of this.rotor) b.node.scaling.setAll(ROTOR_SIZE);
      this.eyes = ["eyeball.l", "eyeball.r"].map(bone);
      this.rotorA = 0;
      this.rotorV = ROTOR_IDLE;
      this.shadow = blobShadow(scene);
      this.shadow.material.fogEnabled = false; // (the ground's haze is over it)
      this.shadow.alphaIndex = 0;
    }

    // The ground, kept under the camera; its grass; and its haze, a sheet
    // just over the grass, clear out to HAZE[0] round the camera and all
    // sky from HAZE[1] on (grass.js's blades and soil don't take the
    // scene's fog).
    _buildField() {
      const scene = this.scene;
      this.field = BABYLON.MeshBuilder.CreateGround("field", { width: 2 * HAZE[1] + 40, height: 2 * HAZE[1] + 40 }, scene);
      this.field.material = Grass.soil(scene);
      this.field.isPickable = false;

      // Each sowing: its blades over one square, and the meshes that draw
      // it (the first of all is the Grass's own).
      this.sowings = GRASS.map((g) => {
        const blades = new Float32Array(16 * g.blades);
        for (let i = 0; i < g.blades; i++) {
          Grass.blade(blades, i, g.tile * Math.random(), 0, g.tile * Math.random(), lerp(g.wide[0], g.wide[1], Math.random()), lerp(GRASS_TALL[0], GRASS_TALL[1], Math.random()));
        }
        const mesh = () => (this.grass ? this.grass.addLayer(blades, g.levels) : (this.grass = new Grass(scene, blades, { levels: g.levels })).mesh);
        return { ...g, meshes: Array.from({ length: g.most }, mesh) };
      });
      // They're moved about every frame: the engine isn't to measure every
      // blade of one again each time it is (33 ms a frame, when it did).
      for (const m of this.grass.meshes) m.doNotSyncBoundingInfo = true;

      const sides = 48;
      const rings = [HAZE[0], HAZE[1], 5000];
      const positions = [];
      const colors = [];
      const indices = [];
      rings.forEach((r, k) => {
        for (let i = 0; i < sides; i++) {
          const a = (2 * Math.PI * i) / sides;
          positions.push(r * Math.cos(a), 0, r * Math.sin(a));
          colors.push(SKY.r, SKY.g, SKY.b, k ? 1 : 0);
          if (k) {
            const [a0, a1, b0, b1] = [(k - 1) * sides + i, (k - 1) * sides + ((i + 1) % sides), k * sides + i, k * sides + ((i + 1) % sides)];
            indices.push(a0, b0, a1, a1, b0, b1);
          }
        }
      });
      this.haze = new BABYLON.Mesh("haze", scene);
      Object.assign(new BABYLON.VertexData(), { positions, colors, indices }).applyToMesh(this.haze);
      this.haze.material = new BABYLON.StandardMaterial("hazeMat", scene);
      this.haze.material.emissiveColor = BABYLON.Color3.White();
      this.haze.material.disableLighting = true;
      this.haze.material.backFaceCulling = false;
      this.haze.material.fogEnabled = false;
      this.haze.hasVertexAlpha = true;
      this.haze.alphaIndex = 1; // over the trees' shadows
      this.haze.isPickable = false;
    }

    // The trees' meshes (see TREE_NEAR): bark, canopy ball, apples and
    // leaves, each drawn wherever `spots` (16 numbers a tree) says, and
    // their shadows.
    _buildTrees(container) {
      const scene = this.scene;
      const root = container.instantiateModelsToScene((n) => `tree_${n}`, false).rootNodes[0];
      const part = (name) => {
        const m = root.getChildMeshes(false).find((m) => m.material && m.material.name === name);
        m.makeGeometryUnique();
        m.setParent(null);
        m.bakeCurrentTransformIntoVertices(); // so a spot is just where the tree stands
        return m;
      };
      const [bark, canopy, apples, leaves] = ["tt_bark", "tt_canopy", "simpleapplered", "leaf_painted"].map(part);
      root.dispose();
      const ball = BABYLON.MeshBuilder.CreateIcoSphere("ball", { radius: CROWN_R, subdivisions: 3, flat: false }, scene);
      ball.position.y = CROWN_MID;
      ball.bakeCurrentTransformIntoVertices();
      ball.material = canopy.material.clone("tt_ball");
      ball.material.albedoColor = BABYLON.Color3.FromArray(BALL_GREEN);

      // The leaves, each a piece of the mesh on its own (triangles sharing
      // corners), those round the back left out; and a kite for each: its
      // two corners farthest apart, and the farthest out to either side of
      // the line between them.
      const corners = leaves.getIndices();
      const [at, uv, colour] = ["position", "uv", "color"].map((kind) => leaves.getVerticesData(kind));
      const leafOf = Array.from({ length: at.length / 3 }, (_, i) => i);
      const find = (v) => {
        while (leafOf[v] !== v) v = leafOf[v] = leafOf[leafOf[v]];
        return v;
      };
      for (let t = 0; t < corners.length; t += 3) leafOf[find(corners[t + 1])] = leafOf[find(corners[t + 2])] = find(corners[t]);
      const byLeaf = new Map();
      for (const c of corners) {
        const leaf = find(c);
        if (!byLeaf.has(leaf)) byLeaf.set(leaf, []);
        byLeaf.get(leaf).push(c);
      }
      const p = (c) => V3.FromArray(at, 3 * c);
      const farthest = (cs, far) => cs.reduce((a, b) => (far(b) > far(a) ? b : a));
      const seen = [];
      const kites = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
      for (const leaf of byLeaf.values()) {
        const cs = [...new Set(leaf)];
        const tip = farthest(cs, (c) => V3.DistanceSquared(p(c), p(cs[0])));
        const stalk = farthest(cs, (c) => V3.DistanceSquared(p(c), p(tip)));
        if ((p(tip).x + p(stalk).x) / 2 > LEAF_BACK * CROWN_R) continue;
        for (const c of leaf) seen.push(c);
        const along = p(stalk).subtract(p(tip)).normalize();
        const out = (c) => p(c).subtract(p(tip)).subtract(along.scale(V3.Dot(p(c).subtract(p(tip)), along)));
        const side = farthest(cs, (c) => out(c).lengthSquared());
        const other = farthest(cs, (c) => -V3.Dot(out(c), out(side)));
        const first = kites.positions.length / 3;
        const middle = p(tip).add(p(stalk)).scale(0.5);
        const outward = middle.subtract(new V3(0, CROWN_MID, 0)).normalize(); // lit as the crown's ball would be
        for (const c of [tip, side, stalk, other]) {
          kites.positions.push(...V3.Lerp(middle, p(c), KITE).asArray());
          kites.normals.push(...outward.asArray());
          kites.uvs.push(uv[2 * c], uv[2 * c + 1]);
          kites.colors.push(colour[3 * c], colour[3 * c + 1], colour[3 * c + 2], 1);
        }
        kites.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
      leaves.setIndices(seen);
      const kiteLeaves = new BABYLON.Mesh("kiteLeaves", scene);
      Object.assign(new BABYLON.VertexData(), kites).applyToMesh(kiteLeaves);
      kiteLeaves.material = leaves.material;

      const shade = BABYLON.MeshBuilder.CreateDisc("treeShadow", { radius: CROWN_R, tessellation: 24 }, scene);
      shade.rotation.x = Math.PI / 2;
      shade.bakeCurrentTransformIntoVertices();
      shade.material = flatMaterial(scene, "treeShadowMat", "#000000");
      shade.material.alpha = SHADE;
      shade.material.disableLighting = true;
      shade.material.fogEnabled = false; // (the ground's haze is over them)
      shade.alphaIndex = 0;

      // (A copy of its own each: where it's drawn is kept with the shape.)
      const own = (m) => {
        const c = m.clone(m.name);
        c.makeGeometryUnique();
        return c;
      };
      const drawn = (meshes, most) => {
        const spots = new Float32Array(16 * most);
        for (const m of meshes) {
          m.thinInstanceSetBuffer("matrix", spots, 16, false);
          m.alwaysSelectAsActiveMesh = true;
          m.isPickable = false;
        }
        return { meshes, spots, n: 0 };
      };
      this.makes = [
        [bark, canopy, apples, leaves],
        [own(bark), own(ball), own(apples), own(kiteLeaves)],
        [own(bark), ball, kiteLeaves],
      ].map((meshes, n) => drawn(meshes, TREES_MOST[n]));
      this.shades = drawn([shade], TREES_MOST[0] + TREES_MOST[1] + TREES_MOST[2]);
    }

    // ─── Input ─────────────────────────────────────────────────────────
    // A tap anywhere (or Space, Enter) to set off and to go again;
    // steering by a finger dragged left or right from wherever it went
    // down, the arrows or A and D, or the phone's lean (arena3d.js Tilt,
    // when it's chosen).

    _bindInput() {
      const steer = { ArrowLeft: 1, ArrowRight: 1, KeyA: 1, KeyD: 1 };
      const go = { Space: 1, Enter: 1, ArrowUp: 1, KeyW: 1 };
      window.addEventListener("keydown", (e) => {
        if (!this.active || !(steer[e.code] || go[e.code])) return;
        e.preventDefault();
        if (steer[e.code]) this.keys.add(e.code);
        if (!e.repeat) this._tap();
      });
      window.addEventListener("keyup", (e) => this.keys.delete(e.code));
      window.addEventListener("blur", () => this.keys.clear());
      this.canvas.addEventListener("pointerdown", (e) => {
        if (!this.active) return;
        e.preventDefault();
        this._tap();
        this.drag = { id: e.pointerId, x0: e.clientX, x: e.clientX };
      });
      this.canvas.addEventListener("pointermove", (e) => {
        const d = this.drag;
        if (!d || e.pointerId !== d.id) return;
        d.x = e.clientX;
        d.x0 = clamp(d.x0, d.x - DRAG_PX, d.x + DRAG_PX); // dragged on past a full turn, its middle comes along: turning back is never far
      });
      for (const ev of ["pointerup", "pointercancel"]) {
        window.addEventListener(ev, (e) => {
          if (this.drag && e.pointerId === this.drag.id) this.drag = null;
        });
      }
    }

    // Which way to steer, −1 (left) to 1 (right): a finger dragging, else
    // the keys, else the phone's lean.
    _steer() {
      const k = this.keys;
      if (this.drag && this.drag.x !== this.drag.x0) return (this.drag.x - this.drag.x0) / DRAG_PX;
      if (k.size) return (k.has("ArrowRight") || k.has("KeyD")) - (k.has("ArrowLeft") || k.has("KeyA"));
      return Tilt.on ? Tilt.x : 0;
    }

    _tap() {
      if (this.state === "ready" && this.enterT >= ENTER_TIME) {
        this.state = "fly";
        this.rotorV = ROTOR_FAST;
        this._msg("");
      } else if (this.state === "over" && this.t > OVER_WAIT) this._restart();
    }

    _howTo() {
      return `${!isTouch() ? "Arrows or drag" : Tilt.on ? "Tilt" : "Drag"} to steer\nTap to fly`;
    }

    _msg(text) {
      const el = document.getElementById("msg");
      if (el.textContent !== text) el.textContent = text;
    }

    _best() {
      return +store.get("flight.best", 0);
    }

    // The score: how far, and what brushing past crowns has earned; under
    // it, the last of those for a moment.
    _score() {
      return Math.floor(this.far) + this.bonus;
    }

    _hud() {
      const text = `Score ${this._score()} · Best ${Math.max(this._best(), this._score())}${this.brushT > 0 ? `\n+${BRUSH_SCORE} close!` : ""}`;
      if (text === this.hudText) return;
      this.hudText = text;
      document.getElementById("soloHud").innerText = text;
    }

    // ─── A run ─────────────────────────────────────────────────────────

    // A new course from where the apple is, the apple still.
    _clear() {
      this.course = new Course(Math.floor(2 ** 31 * Math.random()), this.x);
      this.far = 0; // how far it's flown
      this.bonus = 0;
      this.brushT = 0;
      this.miles = 0;
      this.y = FLY_Y;
      this.vx = this.vy = this.vz = 0;
      this.speed = 0;
      this.bank = 0;
      this.tumble = 0;
      this.yaw = YOU;
      this.glance = 0; // seconds left of looking back…
      this.glanceSide = 1; // …over which shoulder
      this.happy = false;
      this.enterT = ENTER_TIME;
      this.holder.setEnabled(true);
      for (const e of this.eyes) e.node.rotationQuaternion = e.rot.clone();
      this.hudText = null;
      this._hud();
    }

    // Again, at once: a new apple flies down into place to wait for a tap.
    _restart() {
      this._clear();
      this.enterT = 0;
      this.state = "ready";
    }

    _fly(dt) {
      this.speed += (Course.speed(this.far) - this.speed) * (1 - Math.exp(-SPEED_UP * dt));
      const across = Course.steer(this.far);
      this.vz += (-clamp(this._steer(), -1, 1) * across - this.vz) * (1 - Math.exp(-dt / STEER_EASE));
      this.x += this.speed * dt;
      this.z += this.vz * dt;
      this.far = this.x - this.course.from;
      this.bank = (BANK * this.vz) / across;

      const { tree, clear } = this.course.nearest(this.x, this.z);
      if (clear < 0) return this._crash(tree);
      // Past a crown, close by it: a near miss, and a look back at you over
      // the shoulder it went by.
      if (clear < BRUSH && this.x > tree.x && !tree.brushed) {
        tree.brushed = true;
        this.bonus += BRUSH_SCORE;
        this.brushT = 1;
        this._look(tree.z > this.z ? 1 : -1, false);
        navigator.vibrate?.(10);
      }
      if (Math.floor(this.far / MILESTONE) > this.miles) {
        this.miles = Math.floor(this.far / MILESTONE);
        this._look(this.glanceSide, true);
        navigator.vibrate?.([15, 60, 15]);
      }
      this.brushT -= dt;
      this._hud();
    }

    // A look back at you, over the shoulder on `side` (1: its left).
    _look(side, happy) {
      this.glance = GLANCE_T;
      this.glanceSide = side;
      this.happy = happy;
    }

    // Into a tree: knocked back off it and aside, tumbling, turned to face you.
    _crash(tree) {
      this.state = "dead";
      this.jolt.start();
      this.t = 0;
      this.vx = -0.3 * this.speed;
      this.vy = 7;
      this.vz = 3 * Math.sign(this.z - tree.z);
      this.tumble = 0.4 * this.vz * Math.PI;
      this.brushT = 0;
      this.newBest = this._score() > this._best();
      if (this.newBest) store.set("flight.best", this._score());
      this._hud();
    }

    // Knocked: falling, tumbling, to the ground, and there in slices.
    _fall(dt) {
      this.x += this.vx * dt;
      this.z += this.vz * dt;
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.holder.isEnabled() && this.y - HIT_R < 0) {
        this.holder.setEnabled(false);
        this.sliceBurst.burst({ center: new V3(this.x, 0.3, this.z), colour: appleColour(), lifetimeMs: 2500, radialMin: 0.7, radialMax: 2.0, upMin: 4, upMax: 6, planarDir: null, gravity: -GRAVITY });
        navigator.vibrate?.([40, 50, 70]);
      }
    }

    _over() {
      this.state = "over";
      this.t = 0;
      this._msg(`${this._score()}${this.newBest ? "\nNew best!" : ""}\n\nTap to play again`);
    }

    // ─── A frame ───────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      this._fit();
      if (this.state === "ready") {
        // Flying down into place (after a restart), then hovering.
        this.enterT = Math.min(ENTER_TIME, this.enterT + dt);
        const f = 1 - (1 - this.enterT / ENTER_TIME) ** 3;
        this.y = lerp(FLY_Y + 9, FLY_Y, f) + HOVER * Math.sin(3 * this.clock) * f;
        this._msg(this.enterT < ENTER_TIME ? "" : this._howTo());
      } else if (this.state === "fly") this._fly(dt);
      else if (this.state === "dead") {
        this._fall(dt);
        if ((this.t += dt) > 1.1) this._over();
      } else if (this.state === "over") this.t += dt;
      this._draw(dt);
    }

    _draw(dt) {
      const cam = this.camera;
      const knocked = this.state === "dead" || this.state === "over";
      const flying = this.state === "fly";
      this.camX += (this.x - CAM_BACK - this.camX) * (1 - Math.exp(-CAM_KEEP_UP * dt));
      this.camZ += (this.z - this.camZ) * (1 - Math.exp(-CAM_ACROSS * dt));
      cam.position.set(this.camX, CAM_UP, this.camZ);
      cam.rotation.set(this.pitch, Math.PI / 2, knocked ? 0 : (CAM_ROLL * this.bank) / BANK);
      this.field.position.set(this.camX, 0, this.camZ);
      this.haze.position.set(this.camX, HAZE_Y, this.camZ);
      this.sky.position.set(this.camX, CAM_UP, this.camZ);
      this.clouds.update(dt, -1);

      // The rotor: whirring as it sets off, steady in flight; winding down
      // after a knock.
      const idle = knocked ? 0 : flying ? ROTOR_FLY : ROTOR_IDLE;
      this.rotorV += (idle - this.rotorV) * (1 - Math.exp(-(knocked ? 1 : ROTOR_EASE) * dt));
      this.rotorA += this.rotorV * dt;
      const turn = BABYLON.Quaternion.RotationAxis(Y, this.rotorA);
      for (const b of this.rotor) {
        b.pos.rotateByQuaternionToRef(turn, b.node.position);
        b.node.rotationQuaternion = turn.multiply(b.rot);
      }

      // The apple: banked into its turn and tipped forward, facing ahead;
      // looking back at you for a moment; knocked, facing you, turning
      // cartwheels.
      this.glance = Math.max(0, this.glance - dt);
      if (knocked) this.bank += this.tumble * dt;
      const facing = !flying ? YOU : this.glance > 0 ? AHEAD + this.glanceSide * GLANCE : AHEAD;
      this.yaw += (facing - this.yaw) * (1 - Math.exp(-TURN * dt));
      this.holder.position.set(this.x, this.y, this.z);
      this.holder.rotation.x = this.bank;
      if (!knocked) this.holder.rotation.z = flying ? (-LEAN * this.speed) / SPEED[1] : 0.05 * Math.sin(1.5 * this.clock);
      this.body.rotation.y = this.yaw;
      this.shadow.setEnabled(this.holder.isEnabled());
      this.shadow.position.set(this.x, SHADE_Y, this.z);
      this.shadow.scaling.setAll(Math.max(0.4, 1.3 - 0.1 * this.y));
      this.face.set(knocked ? "grimace" : this.state === "ready" && this.enterT < ENTER_TIME ? "woah" : this.glance > 0 ? (this.happy ? "elated" : "woah") : null);
      if (knocked) {
        // The eyes rolling round in a daze.
        const a = DAZE * this.clock;
        this.eyes.forEach((e, i) => {
          const gaze = BABYLON.Quaternion.FromEulerAngles(0.22 * Math.sin(a), (i ? -1 : 1) * 0.3 * Math.cos(a), 0);
          e.node.rotationQuaternion = gaze.multiply(e.rot);
        });
      }

      if (this.state === "intro") {
        // The logo's apple (logo.js Intro) falls to where ours will hover.
        this.intro.update(dt, new V3(this.x, FLY_Y - APPLE_R, this.z), this.appleH);
        this.intro.aim(cam);
        if (!this.intro.running) {
          this.holder.setEnabled(true);
          this.state = "ready";
        }
      }
      this.jolt.update(dt, cam);
      this._showTrees();
      this._showGrass(dt);
    }

    // The trees in sight, each in the make for how far off it is, and
    // their shadows.
    _showTrees() {
      const cam = this.camera.position;
      const course = this.course;
      course.grow(cam.x + SEE);
      for (const make of this.makes) make.n = 0;
      this.shades.n = 0;
      const spot = (to, t, size, y, flip) => {
        if (16 * to.n === to.spots.length) return;
        to.spots.set([size, 0, 0, 0, 0, size, 0, 0, 0, 0, flip ? -size : size, 0, t.x, y, t.z, 1], 16 * to.n++);
      };
      // A tree the apple's gone by that would come between it and the
      // camera shrinks out of the way (its shadow stays): by how far it is
      // behind the apple, and from the line between the two.
      const [ax, az] = [this.x - cam.x, this.z - cam.z];
      const shrunk = (t) => {
        const f = clamp(((t.x - cam.x) * ax + (t.z - cam.z) * az) / (ax * ax + az * az), 0, 1);
        const off = Math.hypot(t.x - cam.x - f * ax, t.z - cam.z - f * az) / (CROWN_R * t.size);
        return 1 - ramp(DUCK_BEHIND, this.x - t.x) * (1 - ramp(DUCK_OFF, off));
      };
      for (let k = Math.max(0, course.at - 1); k < course.rows.length && course.rows[k].x < cam.x + SEE; k++) {
        const row = course.rows[k];
        const reach = Math.max(0, row.x - cam.x) * 1.3 * this.seeSide + SEE_EDGE; // (the camera banks)
        for (let i = course.cell(row, cam.z - reach); i <= course.cell(row, cam.z + reach); i++) {
          const t = course.tree(row, i);
          if (!t) continue;
          const far = Math.hypot(t.x - cam.x, t.z - cam.z);
          spot(this.makes[far < this.treeNear ? 0 : far < TREE_MID ? 1 : 2], t, t.size * shrunk(t), 0, t.flip);
          spot(this.shades, t, t.size, SHADE_Y, false);
        }
      }
      for (const to of [...this.makes, this.shades]) {
        for (const m of to.meshes) {
          m.setEnabled(to.n > 0); // (with none, it would be drawn as itself)
          m.thinInstanceBufferUpdated("matrix");
          m.thinInstanceCount = to.n;
        }
      }
    }

    // The grass: each sowing's squares wherever the camera sees ground
    // within its reach, so many blades of each by how far it is; leaning in
    // the wind the apple flies into, flattened under the rotor.
    _showGrass(dt) {
      const cam = this.camera;
      const planes = BABYLON.Frustum.GetPlanes(cam.getTransformationMatrix());
      const seen = (x, z, size) => planes.every((p) => p.normal.x * (p.normal.x > 0 ? x + size : x) + p.normal.y * (p.normal.y > 0 ? 1.5 : 0) + p.normal.z * (p.normal.z > 0 ? z + size : z) + p.d >= 0);
      for (const g of this.sowings) {
        let n = 0;
        const reach = g.out[1];
        for (let i = Math.floor((cam.position.x - reach) / g.tile); i * g.tile < cam.position.x + reach; i++) {
          for (let j = Math.floor((cam.position.z - reach) / g.tile); j * g.tile < cam.position.z + reach; j++) {
            const far = Math.hypot((i + 0.5) * g.tile - cam.position.x, (j + 0.5) * g.tile - cam.position.z);
            const blades = Math.floor(this.grassShare * ramp(g.in, far) * (1 - ramp(g.out, far)) * g.blades);
            if (!blades || n === g.meshes.length || !seen(i * g.tile, j * g.tile, g.tile)) continue;
            const m = g.meshes[n++];
            m.setEnabled(true);
            m.position.set(i * g.tile, 0, j * g.tile);
            m.thinInstanceCount = blades;
          }
        }
        for (; n < g.meshes.length; n++) g.meshes[n].setEnabled(false);
      }
      this.grass.update(dt, -0.6 - this.speed / 20);
      this.grass.press([this.holder.isEnabled() && { x: this.x, y: 0, z: this.z, r: DOWNWASH }]);
    }
  }

  window.Flight = Flight;
})();
