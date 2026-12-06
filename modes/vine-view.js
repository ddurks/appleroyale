// VineTron's drawing: the clearing, the vines, the apples and the camera
// (modes/vine.js has the rules and the game's description). Needs common.js,
// grass.js, sliceBurst.js, arena3d.js and vine.js; adds the game to
// window.VineLine.

(function () {
  "use strict";

  const { Rules } = VineLine;
  const { STEP, N, BODY_R, AX, AZ, FINAL_SCALE, SEG, HOP_WAIT, COUNTDOWN, Round, Bot, outside } = Rules;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smooth = (f) => f * f * (3 - 2 * f);

  // ─── The drawing ─────────────────────────────────────────────────────

  const NAME = "VineTron";
  const HOW_TO = "steer clear of every vine";
  const KEYS = "WASD steer · Space to hop a vine";
  const GESTURES = "drag to steer · tap to hop a vine"; // on a touch screen (arena3d.js Stick)
  // Walking about the clearing LOBBY_TIME before the round; "GO!" up
  // GO_TIME; DESCEND coming down from the sky as you come in.
  const { LOBBY_TIME, GO_T: GO_TIME, FALL_IN: DESCEND, OVER_WAIT } = PARTY3D.T;

  // An orthographic view fills both screen axes. The long side of the
  // clearing follows the long side of the screen.
  const PITCH = 1.33;
  const SEEN = 0.8;
  const APPLE_SCALE = BODY_R / APPLE_R;

  const TREE_SCALE = [0.85, 1.05]; // Apple Toss's tree, 23 to 28 tall: 14 to 17 apples
  const TREES = 20;

  // A vine: a half-round of PROFILE points across, along each piece. Each
  // apple's is one mesh, initially sized for VINE_CAP pieces. Expired
  // pieces make room for new ones when the buffer fills.
  const VINE_CAP = 2200;
  const DRAW_R = 0.4; // its half-width, drawn (a little more than the rules' VINE_R, to read on a phone)
  const PROFILE = 5;
  const GROW_T = 0.8; // a new piece swelling to its full thickness
  const THIN = 0.35; // the thickness it starts at (and a gap's ends)
  const TAPER = 3; // the withering end thins over this much of it
  const LEAF_EVERY = 1.1; // a sprig of leaf along the vine, about this far apart
  const LEAF_CAP = 1100;
  const LEAF_SIZE = 0.34; // the leaf model (3.7 long) to about three quarters of an apple
  const LEAF_GROW = 0.5;

  // Each apple colour's vine (APPLE_COLOURS' order: the model's own red
  // first): bright, so it reads on the grass (green paler, or it's lost in
  // it); a second apple of a colour a shade paler.
  const VINE_TINT = [
    [0.95, 0.25, 0.18],
    [0.8, 0.12, 0.32],
    [1.0, 0.52, 0.12],
    [1.0, 0.86, 0.25],
    [0.8, 1.0, 0.5],
  ];

  const HOP_SEGS = 28; // the ring round your feet: how near your next hop is

  // ─── A vine, drawn ───────────────────────────────────────────────────

  class VineView {
    constructor(scene, i, bark, leafContainer) {
      const mesh = new BABYLON.Mesh(`vine${i}`, scene);
      mesh.alwaysSelectAsActiveMesh = true; // (its bounds are of nothing, as made)
      mesh.isPickable = false;
      this.mat = new BABYLON.StandardMaterial(`vineMat${i}`, scene);
      this.mat.diffuseTexture = bark;
      this.mat.specularColor = BABYLON.Color3.Black();
      this.mat.backFaceCulling = false;
      mesh.material = this.mat;
      this.mesh = mesh;
      this._size(VINE_CAP);
      // Its leaves: the leaf model, flat on the grass, a thin instance each.
      const inst = leafContainer.instantiateModelsToScene((n) => `vineLeaf${i}_${n}`, false);
      const root = inst.rootNodes[0];
      root.computeWorldMatrix(true);
      const leaf = root.getChildMeshes(false).find((m) => m.getTotalVertices() > 0);
      leaf.setParent(null);
      leaf.makeGeometryUnique(); // (shared, the instances' places would be the last vine's for all)
      leaf.bakeCurrentTransformIntoVertices();
      root.dispose();
      leaf.isPickable = false;
      leaf.alwaysSelectAsActiveMesh = true;
      this.leafMats = new Float32Array(16 * LEAF_CAP);
      leaf.thinInstanceSetBuffer("matrix", this.leafMats, 16, false);
      leaf.thinInstanceCount = 0;
      this.leaf = leaf;
      this.m = new BABYLON.Matrix();
      this.q = new BABYLON.Quaternion();
      this.scale = new V3();
      this.at = new V3();
      this.tipSeg = { ax: 0, az: 0, bx: 0, bz: 0, arc: 0, born: 0, first: false, tip: true }; // (write()'s, reused)
      this.reset();
    }

    _size(capacity) {
      const P = PROFILE;
      this.capacity = capacity;
      this.pos = new Float32Array(capacity * 2 * P * 3);
      this.nor = new Float32Array(capacity * 2 * P * 3);
      this.uv = new Float32Array(capacity * 2 * P * 2);
      const idx = new Uint32Array(capacity * (P - 1) * 6);
      let k = 0;
      for (let s = 0; s < capacity; s++) {
        const a = s * 2 * P;
        const b = a + P;
        for (let p = 0; p < P - 1; p++) {
          idx[k++] = a + p;
          idx[k++] = b + p;
          idx[k++] = b + p + 1;
          idx[k++] = a + p;
          idx[k++] = b + p + 1;
          idx[k++] = a + p + 1;
        }
      }
      const vd = new BABYLON.VertexData();
      Object.assign(vd, { positions: this.pos, normals: this.nor, uvs: this.uv, indices: idx });
      vd.applyToMesh(this.mesh, true);
    }

    // In apple colour `colour` (the `shade`-th apple of it).
    paint(colour, shade) {
      const t = VINE_TINT[colour] || VINE_TINT[0];
      const c = t.map((v) => lerp(v, 1, 0.22 * shade));
      this.mat.diffuseColor = new BABYLON.Color3(c[0] * 1.3, c[1] * 1.3, c[2] * 1.3);
      this.mat.emissiveColor = new BABYLON.Color3(c[0] * 0.45, c[1] * 0.45, c[2] * 0.45);
    }

    reset() {
      this.n = 0; // pieces written for good
      this.base = 0; // absolute piece index in buffer slot zero
      this.from = 0; // the first not withered away
      this.leaves = []; // { arc, born, x, z, yaw }
      this.leafFrom = 0;
      this.leafArc = LEAF_EVERY * Math.random();
      this.side = 1;
      this.mesh.subMeshes[0].indexCount = 0;
      this.mesh.setEnabled(false);
      this.leaf.thinInstanceCount = 0;
    }

    // One end of piece `slot` (end 0 or 1): at (x, z), along (dx, dz), w
    // round, v along the bark's picture.
    _ring(slot, end, x, z, dx, dz, w, v) {
      const P = PROFILE;
      const base = (slot * 2 + end) * P;
      for (let p = 0; p < P; p++) {
        const th = (Math.PI * p) / (P - 1);
        const c = Math.cos(th);
        const s = Math.sin(th);
        const o = 3 * (base + p);
        this.pos[o] = x + dz * c * w;
        this.pos[o + 1] = 0.04 + s * w * 0.9;
        this.pos[o + 2] = z - dx * c * w;
        this.nor[o] = dz * c;
        this.nor[o + 1] = s;
        this.nor[o + 2] = -dx * c;
        this.uv[2 * (base + p)] = p / (P - 1);
        this.uv[2 * (base + p) + 1] = v;
      }
    }

    // Brought up to the rules: apple i's vine, its tip at (tx, tz) (where
    // the apple's drawn).
    update(r, i, tx, tz) {
      const a = r.apples[i];
      const segs = a.segs;
      const total = segs.length;
      const cut = a.dist - r.len; // withered behind this, along it
      const S = (k) => r.segs[segs[k]];
      this.from = Math.min(this.from, total);
      while (this.from < total && S(this.from).arc < cut) this.from++;
      const tip = a.laying;
      const h1 = total + (tip ? 1 : 0);
      const rebase = this.from < this.base || h1 - this.base > this.capacity;
      if (rebase) {
        this.base = this.from;
        if (h1 - this.base > this.capacity) this._size(Math.max(this.capacity * 2, h1 - this.base));
      }
      // How thick it is at a point `arc` along it, laid at `born`; and
      // where pieces join, which way it's going (between the two).
      const width = (arc, born, end) => {
        const g = end ? THIN : THIN + (1 - THIN) * smooth(clamp((r.t - born) / GROW_T, 0, 1));
        return DRAW_R * g * clamp((arc - cut) / TAPER, 0.05, 1);
      };
      const write = (k) => {
        let s;
        if (k < total) s = S(k);
        else {
          s = this.tipSeg; // (the tip: from where it was laid to the apple)
          s.ax = a.lx;
          s.az = a.lz;
          s.bx = tx;
          s.bz = tz;
          s.arc = a.dist;
          s.born = r.t;
          s.first = a.fresh || !total;
        }
        const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
        const prev = !s.first && k > 0 ? S(k - 1) : null;
        const next = k + 1 < total ? S(k + 1) : k + 1 === total && tip ? null : undefined;
        const last = s.tip || (k + 1 < total ? S(k + 1).first : !tip);
        const l = len || 1;
        const dx = (s.bx - s.ax) / l;
        const dz = (s.bz - s.az) / l;
        let ax = dx;
        let az = dz;
        if (prev) {
          const pl = Math.hypot(prev.bx - prev.ax, prev.bz - prev.az) || 1;
          const px = (prev.bx - prev.ax) / pl;
          const pz = (prev.bz - prev.az) / pl;
          const m = Math.hypot(px + dx, pz + dz) || 1;
          ax = (px + dx) / m;
          az = (pz + dz) / m;
        }
        let bx = dx;
        let bz = dz;
        if (next && !next.first) {
          const nl = Math.hypot(next.bx - next.ax, next.bz - next.az) || 1;
          const nx = (next.bx - next.ax) / nl;
          const nz = (next.bz - next.az) / nl;
          const m = Math.hypot(nx + dx, nz + dz) || 1;
          bx = (nx + dx) / m;
          bz = (nz + dz) / m;
        } else if (next === null && !a.fresh) {
          const tl = Math.hypot(tx - s.bx, tz - s.bz);
          if (tl > 0.02) {
            const nx = (tx - s.bx) / tl;
            const nz = (tz - s.bz) / tl;
            const m = Math.hypot(nx + dx, nz + dz) || 1;
            bx = (nx + dx) / m;
            bz = (nz + dz) / m;
          }
        }
        const a0 = s.arc - len;
        const wa = prev ? width(a0, prev.born) : width(a0, s.born) * (s.first ? THIN / 0.6 : 1);
        const wb = width(s.arc, s.born, s.tip) * (last && !s.tip ? THIN / 0.6 : 1);
        this._ring(k - this.base, 0, s.ax, s.az, ax, az, Math.min(DRAW_R, wa), a0 / 1.6);
        this._ring(k - this.base, 1, s.bx, s.bz, bx, bz, Math.min(DRAW_R, wb), s.arc / 1.6);
      };
      // Rewritten: the new pieces (and the one before, now it's joined), the
      // young ones still swelling, the tip; and the withering end.
      let h0 = rebase ? this.from : Math.max(this.from, Math.min(this.n - 1, total));
      while (h0 > this.from && r.t - S(h0 - 1).born < GROW_T + STEP) h0--;
      for (let k = h0; k < h1; k++) write(k);
      this._flush(h0 - this.base, h1 - this.base);
      let t1 = this.from;
      while (t1 < Math.min(h0, total) && S(t1).arc - cut < TAPER + SEG) t1++;
      for (let k = this.from; k < t1; k++) write(k);
      this._flush(this.from - this.base, t1 - this.base);
      // Leaves along the new pieces.
      let firstLeaf = this.leafFrom;
      while (firstLeaf < this.leaves.length && this.leaves[firstLeaf].arc < cut) firstLeaf++;
      const compact = firstLeaf > 0 && (firstLeaf >= 64 || firstLeaf === this.leaves.length || this.leaves.length >= this.leafMats.length / 16);
      if (compact) {
        this.leaves.splice(0, firstLeaf);
        this.leafMats.copyWithin(0, 16 * firstLeaf, 16 * (firstLeaf + this.leaves.length));
        this.leafFrom = 0;
      }
      const newLeaves = this.leaves.length;
      for (let k = Math.max(this.n, this.from); k < total; k++) this._sprout(S(k));
      this.n = total;
      const sub = this.mesh.subMeshes[0];
      sub.indexStart = (this.from - this.base) * (PROFILE - 1) * 6;
      sub.indexCount = (h1 - this.from) * (PROFILE - 1) * 6;
      this.mesh.setEnabled(h1 > this.from);
      this._leaves(r, cut, compact, newLeaves);
    }

    _flush(s0, s1) {
      if (s1 <= s0) return;
      const per = 2 * PROFILE;
      this.mesh.getVertexBuffer("position").updateDirectly(this.pos.subarray(s0 * per * 3, s1 * per * 3), s0 * per * 3);
      this.mesh.getVertexBuffer("normal").updateDirectly(this.nor.subarray(s0 * per * 3, s1 * per * 3), s0 * per * 3);
      this.mesh.getVertexBuffer("uv").updateDirectly(this.uv.subarray(s0 * per * 2, s1 * per * 2), s0 * per * 2);
    }

    // A sprig wherever one falls along piece s, either side by turns,
    // pointing on back along the vine.
    _sprout(s) {
      const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
      const a0 = s.arc - len;
      if (s.first || this.leafArc < a0) this.leafArc = Math.max(this.leafArc, a0 + 0.4);
      while (this.leafArc <= s.arc) {
        if (16 * this.leaves.length === this.leafMats.length) {
          const grown = new Float32Array(this.leafMats.length * 2);
          grown.set(this.leafMats);
          this.leafMats = grown;
          this.leaf.thinInstanceSetBuffer("matrix", grown, 16, false);
        }
        const f = len > 0 ? clamp((this.leafArc - a0) / len, 0, 1) : 0;
        const yaw = Math.atan2(s.ax - s.bx, s.az - s.bz) + this.side * (0.9 + 0.4 * Math.random());
        this.leaves.push({ arc: this.leafArc, born: s.born, x: lerp(s.ax, s.bx, f), z: lerp(s.az, s.bz, f), yaw, size: LEAF_SIZE * (0.75 + 0.5 * Math.random()) });
        this.side = -this.side;
        this.leafArc += LEAF_EVERY * (0.7 + 0.6 * Math.random());
      }
    }

    _leaves(r, cut, compact, newLeaves) {
      const ls = this.leaves;
      const setAt = (k) => {
        const l = ls[k];
        const g = smooth(clamp((r.t - l.born) / LEAF_GROW, 0, 1)) * clamp((l.arc - cut) / TAPER, 0, 1);
        const size = l.size * g;
        BABYLON.Quaternion.RotationYawPitchRollToRef(l.yaw, Math.PI / 2 - 0.3, 0, this.q);
        // The leaf's stem (1.5 back from its middle, as modelled) at the vine.
        const out = 1.4 * size;
        BABYLON.Matrix.ComposeToRef(this.scale.setAll(size), this.q, this.at.set(l.x + Math.sin(l.yaw) * out, 0.12 + 0.4 * size, l.z + Math.cos(l.yaw) * out), this.m);
        this.m.copyToArray(this.leafMats, 16 * k);
      };
      const oldFrom = this.leafFrom;
      while (this.leafFrom < ls.length && ls[this.leafFrom].arc < cut) {
        this.leafMats.fill(0, 16 * this.leafFrom, 16 * this.leafFrom + 16);
        this.leafFrom++;
      }
      let y0 = ls.length;
      while (y0 > this.leafFrom && r.t - ls[y0 - 1].born < LEAF_GROW + STEP) y0--;
      y0 = Math.max(this.leafFrom, Math.min(y0, newLeaves));
      let w1 = this.leafFrom;
      while (w1 < y0 && ls[w1].arc - cut < TAPER) w1++;
      for (let k = y0; k < ls.length; k++) setAt(k);
      for (let k = this.leafFrom; k < w1; k++) setAt(k);
      const leaf = this.leaf;
      if (leaf.thinInstanceCount !== ls.length) leaf.thinInstanceCount = ls.length;
      if (!ls.length) return;
      if (compact) {
        leaf.thinInstancePartialBufferUpdate("matrix", ls.length, 0);
        return;
      }
      const lo = Math.min(oldFrom, Math.max(0, this.leafFrom - 1));
      if (w1 > lo) leaf.thinInstancePartialBufferUpdate("matrix", w1 - lo, lo);
      if (ls.length > y0) leaf.thinInstancePartialBufferUpdate("matrix", ls.length - y0, y0);
    }
  }

  // ─── The game ────────────────────────────────────────────────────────

  class Vine {
    static async create(engine, canvas) {
      return initMode(new Vine(engine, canvas), "vine");
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.stick = new Stick(canvas);
      // Its way on the screen, read as a way on the ground (by _step, and
      // online3d.js): the camera's turned a quarter round on a wide screen.
      const read = this.stick.read.bind(this.stick);
      this.stick.read = () => {
        const s = read();
        const c = Math.cos(this.yaw);
        const sn = Math.sin(this.yaw);
        return { x: s.x * c + s.y * sn, y: -s.x * sn + s.y * c, button: s.button };
      };
      this.jolt = new Jolt();
      this.state = "left"; // descend → play → over; left, once you've gone
      this.t = 0;
      this.time = 0;
      this.acc = 0;
      this.yaw = 0; // the camera's turn: 0, or a quarter round on a wide screen
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("vineCam", V3.Zero(), scene);
      this.camera.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
      this.camera.minZ = 1;
      this.camera.maxZ = 500;

      const ground = BABYLON.MeshBuilder.CreateDisc("ground", { radius: 120, tessellation: 48 }, scene);
      ground.rotation.x = Math.PI / 2;
      this.soil = ground.material = Grass.soil(scene);
      ground.isPickable = false;
      this.grass = this._sowGrass();
      const corners = [[-AX, -AZ], [AX, -AZ], [AX, AZ], [-AX, AZ], [-AX, -AZ]];
      this.arenaWarning = BABYLON.MeshBuilder.CreateLines("arenaWarning", {
        points: corners.map(([x, z]) => new V3(x, 0.08, z)),
      }, scene);
      this.arenaWarning.color.set(1, 0.68, 0.17);
      this.arenaWarning.isPickable = false;
      this.arenaWarning.setEnabled(false);

      const [apple, tree, leaf] = await Promise.all(["apple", "tosstree", "leaf"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)));
      this.vineBark = new BABYLON.Texture("./assets/bark.webp", scene);
      this.vineBark.level = 2.2; // (bark.webp is dark: lightened, so the vines' colours show)
      this._addTrees(tree);
      this.vines = Array.from({ length: N }, (_, i) => new VineView(scene, i, this.vineBark, leaf));
      this._addApples(apple);
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();

      bindPartyReplay(this);
      // On a device struggling to keep up: less grass, then fewer pixels, then
      // less grass again.
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5), () => this.grass.thin(0.25)]);
      await new Promise((r) => scene.executeWhenReady(r));
    }

    // The grass: none in the clearing (bare earth, so the vines show);
    // long round it and out under the trees.
    _sowGrass() {
      return Grass.field(this.scene, { r0: AX * FINAL_SCALE - 1, r1: AZ + 14, per: 1.6, tall: [0.45, 0.9], wide: [0.16, 0.24], levels: 2, skip: (x, z) => Math.abs(x) < AX * FINAL_SCALE - 0.5 && Math.abs(z) < AZ * FINAL_SCALE - 0.5 });
    }

    // Apple Toss's tree round the clearing, far enough out that its crown
    // doesn't hide the edge; one tree drawn many times (instances).
    _addTrees(container) {
      const meshes = meshSources(container);
      for (let i = 0; i < TREES; i++) {
        const a = (2 * Math.PI * (i + 0.3 * Math.sin(i * 7))) / TREES;
        const out = 12 + 4 * ((i * 0.618) % 1);
        const node = new BABYLON.TransformNode(`vineTree${i}`, this.scene);
        const x = Math.cos(a);
        const z = Math.sin(a);
        const edge = 1 / Math.max(Math.abs(x) / AX, Math.abs(z) / AZ);
        node.position.set((edge + out) * x, 0, (edge + out) * z);
        const size = lerp(TREE_SCALE[0], TREE_SCALE[1], (i * 0.37) % 1);
        node.scaling.set(size, size, -size); // (the model's root mirrors z: glTF's handedness)
        node.rotation.y = i * 2.3;
        for (const m of meshes) {
          const inst = m.createInstance(`vineTree${i}_${m.name}`);
          inst.parent = node;
          inst.isPickable = false;
        }
      }
    }

    // The ten apples (the model, with its clips, face and eyes), each in its
    // colour; yours with the yellow marker over it and the ring at its feet.
    _addApples(container) {
      const scene = this.scene;
      const textures = loadFaces(scene, ["toothy-grin", "wail"]);
      const shadow = blobShadow(scene);
      shadow.isVisible = false;
      this.apples = [];
      for (let i = 0; i < N; i++) {
        const inst = container.instantiateModelsToScene((n) => `v${i}_${n}`, false);
        const node = new BABYLON.TransformNode(`vineApple${i}`, scene);
        const yaw = new BABYLON.TransformNode(`vineAppleYaw${i}`, scene);
        yaw.parent = node;
        yaw.scaling.setAll(APPLE_SCALE);
        const root = inst.rootNodes[0];
        root.parent = yaw;
        NameTags.above(root); // (over the names)
        for (const m of root.getChildMeshes(false)) m.isPickable = false;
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
        const blob = shadow.createInstance(`vineShadow${i}`);
        blob.position.y = 0.05;
        this.apples.push({ node, yaw, root, body, red: body.material, anims, playing: "", rate: 0, face: new Face(root, textures, `vineFace${i}`), blob, turn: 0, squash: 0, squashV: 0, px: 0, py: 0, pz: 0, gone: false, dying: 0 });
      }
      this.cone = youCone(scene, null, 1.0, 0.9); // (over yours)
      this.glow = youGlow(scene, this.apples[0].node, 5 * APPLE_R, 0, true); // (a pool of light round yours: the camera looks down)
      this._addHopRing();
      this.tags = new NameTags(scene, this.camera, N); // each one's name under it, as in Royale
    }

    // A flat ring round your feet in HOP_SEGS pieces, as many shown as your
    // next hop is near; gold, and whole, once it's ready.
    _addHopRing() {
      const pos = [];
      const idx = [];
      for (let k = 0; k < HOP_SEGS; k++) {
        const a0 = Math.PI / 2 - (2 * Math.PI * k) / HOP_SEGS;
        const a1 = Math.PI / 2 - (2 * Math.PI * (k + 0.82)) / HOP_SEGS;
        const b = pos.length / 3;
        for (const [a, r] of [[a0, 1.15], [a0, 1.4], [a1, 1.4], [a1, 1.15]]) pos.push(r * Math.cos(a), 0, r * Math.sin(a));
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const ring = new BABYLON.Mesh("hopRing", this.scene);
      const vd = new BABYLON.VertexData();
      Object.assign(vd, { positions: pos, indices: idx, normals: pos.map((_, k) => (k % 3 === 1 ? 1 : 0)) });
      vd.applyToMesh(ring);
      const m = new BABYLON.StandardMaterial("hopRingMat", this.scene);
      m.disableLighting = true;
      m.backFaceCulling = false;
      ring.material = m;
      ring.isPickable = false;
      ring.renderingGroupId = 1;
      this.hopRing = ring;
    }

    // Who's which colour this round: you yours, the bots' as in Royale; the
    // vines to match.
    _paint() {
      paintOffline(this.apples);
      this._tint();
    }

    // Each vine in its apple's colour. (Online the apples' are their
    // players': online3d.js.)
    _tint() {
      const seen = {};
      this.apples.forEach((v, i) => {
        seen[v.colour] = (seen[v.colour] || 0) + 1;
        this.vines[i].paint(v.colour, seen[v.colour] - 1);
      });
    }

    // ─── Coming and going ──────────────────────────────────────────────

    // Into the lobby: down from the sky into the clearing, the apples free to
    // wander it; the round starts LOBBY_TIME later.
    enter() {
      this.active = true;
      this._paint();
      this._newRound();
      this.state = "descend";
      this.t = 0;
      this.stick.enable(true);
      this._fit();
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
        this.state = "play";
        this.t = 0;
      }
    }

    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0) {
      this.round = new Round(seed, N, LOBBY_TIME);
      const level = clamp(PARTY3D.level() || 0, 0, 2);
      this.bots = this.round.apples.map((_, i) => (i ? new Bot(this.round, i, level, seed + 7 * i) : null));
      this.wanders = [];
      this.acc = 0;
      this.apples.forEach((v, i) => {
        const a = this.round.apples[i];
        v.px = a.x;
        v.py = a.y;
        v.pz = a.z;
        v.turn = Math.atan2(Math.cos(a.h), Math.sin(a.h));
        v.gone = false;
        v.dying = 0;
        v.squash = v.squashV = 0;
        v.node.setEnabled(true);
        v.blob.setEnabled(true);
        v.root.scaling.setAll(1);
        this.vines[i].reset();
      });
      this.cone.setEnabled(true);
      this.hopRing.setEnabled(true);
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
      this._drawApples(dt, alpha);
      this.grass.update(dt, 0.6 + 0.35 * Math.sin(0.21 * this.time) + 0.2 * Math.sin(0.53 * this.time + 1)); // a breeze, rising and falling
      this._press();
      this._text();
      this._fit();
      this.jolt.update(dt, this.camera);
      this._names();
    }

    // Blades trodden down round the apples' feet (not in the air, or gone):
    // into lists kept, not made anew each frame.
    _press() {
      const apples = this.round.apples;
      const pressed = (this.pressed ||= []);
      const presses = (this.presses ||= []);
      for (let i = 0; i < apples.length; i++) {
        const a = apples[i];
        const p = (presses[i] ||= { x: 0, y: 0, z: 0, r: 1.1 });
        p.x = a.x;
        p.z = a.z;
        pressed[i] = a.alive && a.y < 0.3 ? p : null;
      }
      this.grass.press(pressed);
    }

    // Each apple's name under it on the screen; none once it's out, or
    // when the game's not being played.
    _names() {
      const r = this.round;
      const spots = (this.spots = this.spots || this.apples.map(() => new V3()));
      const shown = (this.shown = this.shown || []);
      this.apples.forEach((v, i) => (shown[i] = this.active && r.apples[i].alive ? spots[i].set(v.node.position.x, v.node.position.y + BODY_R, v.node.position.z) : null));
      this.tags.update(shown);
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
      const you = { x: s.x, z: s.y, hop: s.button };
      const inputs = this.bots.map((b, i) => (!b ? you : r.phase === "count" ? this._wander(i) : b.input()));
      r.step(inputs);
      for (const e of r.events) this._event(e);
      r.events.length = 0;
    }

    // A bot in the lobby, milling about: strolling to one spot in the
    // clearing after another.
    _wander(i) {
      const r = this.round;
      const a = r.apples[i];
      let w = this.wanders[i];
      if (!w || r.t > w.until || Math.hypot(w.x - a.x, w.z - a.z) < 0.4) {
        const ang = Math.random() * 2 * Math.PI;
        const rad = 0.85 * Math.sqrt(Math.random());
        w = this.wanders[i] = { x: rad * (AX - 2) * Math.cos(ang), z: rad * (AZ - 2) * Math.sin(ang), until: r.t + 1.5 + 3 * Math.random(), pace: 0.35 + 0.4 * Math.random() };
      }
      const dx = w.x - a.x;
      const dz = w.z - a.z;
      const d = Math.hypot(dx, dz) || 1;
      return { x: (dx / d) * w.pace, z: (dz / d) * w.pace, hop: false };
    }

    _event(e) {
      const v = e.i !== undefined && e.i >= 0 ? this.apples[e.i] : null;
      if (e.type === "hop") this._kick(v, -0.35);
      else if (e.type === "land") this._kick(v, 0.3);
      else if (e.type === "out") {
        v.dying = 0.22; // squashed, then in pieces
        if (e.i === 0) {
          this.jolt.start();
          this.cone.setEnabled(false);
          this.hopRing.setEnabled(false);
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

    // ─── Apples ────────────────────────────────────────────────────────

    _drawApples(dt, alpha) {
      const r = this.round;
      r.apples.forEach((a, i) => {
        const v = this.apples[i];
        const vine = this.vines[i];
        const x = lerp(v.px, a.x, alpha);
        const z = lerp(v.pz, a.z, alpha);
        vine.update(r, i, a.alive ? x : a.x, a.alive ? z : a.z);
        if (v.gone) return;
        if (!a.alive) {
          // Squashed against what it ran into, then burst.
          v.dying -= dt;
          v.root.scaling.set(1.5, 0.3, 1.5);
          if (v.dying <= 0) {
            v.gone = true;
            v.node.setEnabled(false);
            v.blob.setEnabled(false);
            this.sliceBurst.burst({ center: new V3(a.x, 0.6, a.z), colour: v.colour, lifetimeMs: 2000, radialMin: 0.6, radialMax: 1.6, upMin: 2.5, upMax: 4, gravity: -20 });
          }
          return;
        }
        const winner = r.phase === "over" && r.winner === i;
        const hop = winner ? Math.abs(Math.sin(this.t * 5)) * 1.2 : 0;
        const y = lerp(v.py, a.y, alpha) + hop;
        v.node.position.set(x, y, z);
        v.blob.position.set(x, 0.05, z);
        v.blob.scaling.setAll(APPLE_SCALE * Math.max(0.4, 1 - 0.15 * y));
        // Facing the way it's going (the model looks along +z), or the camera
        // as the winner.
        const want = winner ? this.yaw + Math.PI : Math.atan2(Math.cos(a.h), Math.sin(a.h));
        let d = want - v.turn;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        v.turn += d * Math.min(1, 16 * dt);
        v.yaw.rotation.y = v.turn;
        // Squash and stretch about its feet, springing back to round.
        v.squashV += (-170 * v.squash - 14 * v.squashV) * dt;
        v.squash += v.squashV * dt;
        if (winner && hop < 0.05) v.squash = 0.25;
        v.root.scaling.set(1 + 0.6 * v.squash, 1 - 0.8 * v.squash, 1 + 0.6 * v.squash);
        // Walking (faster the faster it goes) or standing.
        const speed = r.phase === "play" ? r.speed : r.phase === "count" ? Math.hypot(a.vx, a.vz) : 0;
        this._play(v, speed > 0.8 && a.y <= 0 && !winner ? "walk" : "idle", speed);
        // Its face: woah heading into something, o in the air, elated when
        // it's won.
        let face = null;
        if (winner) face = "toothy-grin";
        else if (a.y > 0) face = "o";
        else if (r.phase === "play" && this._trouble(i)) face = "wail";
        v.face.set(face);
        if (i === 0) {
          this.cone.position.set(x, y + 3.3 + 0.18 * Math.sin(this.time * 4), z);
          // How near the next hop is.
          const ready = a.wait <= 0;
          const f = ready ? 1 : 1 - a.wait / HOP_WAIT;
          this.hopRing.position.set(x, 0.08, z);
          this.hopRing.subMeshes[0].indexCount = 6 * Math.max(1, Math.floor(f * HOP_SEGS));
          const pulse = ready ? 0.85 + 0.15 * Math.sin(this.time * 6) : 0.55;
          this.hopRing.material.emissiveColor.set(ready ? pulse : pulse, ready ? 0.82 * pulse : pulse, ready ? 0.1 : pulse);
          this.hopRing.material.alpha = ready ? 1 : 0.7;
          this.hopRing.setEnabled(r.phase === "play");
        }
      });
    }

    // Whether apple i is about to run into something (a vine or the edge,
    // just ahead).
    _trouble(i) {
      const r = this.round;
      const a = r.apples[i];
      for (const d of [1, 2]) {
        const x = a.x + Math.cos(a.h) * d;
        const z = a.z + Math.sin(a.h) * d;
        if (outside(x, z, 0, r.arenaScale) || r.vineAt(x, z, i) >= 0) return true;
      }
      return false;
    }

    _play(v, key, speed) {
      const ag = v.anims[key];
      if (!ag) return;
      const rate = key === "walk" ? 0.5 * speed : 1.8;
      if (v.playing === key) {
        if (Math.abs(rate - v.rate) > 0.2) ag.speedRatio = v.rate = rate;
        return;
      }
      for (const k in v.anims) v.anims[k].stop();
      ag.start(true, rate);
      v.playing = key;
      v.rate = rate;
    }

    // ─── Words ─────────────────────────────────────────────────────────

    // What to do, for this screen (online3d.js's too).
    _how() {
      return PARTY3D.how(NAME, HOW_TO, KEYS, GESTURES);
    }

    // In Royale's words and places: in the lobby the game and what to do,
    // then 3, 2, 1, with the round's start counted down top left; then GO!,
    // how many are left; at the end who won.
    _text() {
      const r = this.round;
      if (!this.active) return;
      if (this.online) {
        // (Its words are online3d.js's.)
        return this._status(this.online.status());
      }
      let banner = "";
      let how = false;
      let status = "";
      const left = r.apples.filter((a) => a.alive).length;
      if (this.state === "descend" || r.phase === "count") {
        const wait = Math.max(1, Math.ceil(LOBBY_TIME - (this.state === "descend" ? 0 : r.t)));
        status = `Round starts in ${wait}`;
        if (wait > COUNTDOWN) [banner, how] = [this._how(), true];
        else banner = String(wait);
      } else if (r.phase === "play") {
        if (r.clock < GO_TIME) banner = "GO!";
        status = r.apples[0].alive ? `${left} apples left` : `You're out · ${left} left`;
      } else if (r.phase === "over") {
        const who = r.winner === 0 ? "You win" : `${this.tags.nameOf(r.winner)} wins`; // there's always one (Round.step)
        banner = this.t > OVER_WAIT ? wonWords(who) : who;
      }
      showBanner(banner, how);
      this._status(status);
    }

    // ─── The camera ────────────────────────────────────────────────────

    _fit() {
      const w = this.engine.getRenderWidth();
      const h = this.engine.getRenderHeight();
      const wide = w > h;
      this.yaw = wide ? Math.PI / 2 : 0;
      const { arenaScale, arenaTarget, phase } = this.round;
      if (this.fitted?.scale !== arenaScale) this.grass.bare({ x: 0, z: 0, rx: AX * arenaScale, rz: AZ * arenaScale }, this.soil);
      const warning = phase === "play" && arenaTarget < arenaScale;
      this.arenaWarning.setEnabled(warning);
      if (warning) {
        this.arenaWarning.scaling.set(arenaTarget, 1, arenaTarget);
        this.arenaWarning.alpha = 0.6 + 0.3 * Math.sin(this.time * 8);
      }
      if (this.fitted?.wide !== wide || this.fitted.scale !== arenaScale) {
        const halfWidth = (wide ? AZ : AX) * arenaScale + SEEN;
        const halfDepth = ((wide ? AX : AZ) * arenaScale + SEEN) * Math.sin(PITCH);
        this.camera.orthoLeft = -halfWidth;
        this.camera.orthoRight = halfWidth;
        this.camera.orthoBottom = -halfDepth;
        this.camera.orthoTop = halfDepth + 0.7; // room above apples at the far edge
        this.fitted = { wide, scale: arenaScale };
      }
      const dist = 50;
      const back = dist * Math.cos(PITCH);
      this.camera.position.set(wide ? -back : 0, dist * Math.sin(PITCH), wide ? 0 : -back);
      this.camera.rotation.set(PITCH, this.yaw, 0);
    }
  }

  Object.assign(VineLine, { Mode: Vine, NAME, HOW_TO });
})();
