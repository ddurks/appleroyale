// Apple Copter: Flappy Bird with the helicopter apple. Your apple flies
// sideways through the orchard, the leaves on its stem spinning like a
// rotor, between the crowns of little trees standing up from the ground
// and of boughs hanging down from above (Apple Toss's tree, as the ones
// behind). Tap (or Space) for a beat of the rotor, a lift up; gravity
// pulls it down meanwhile. Touch anything, or leave the screen, and the
// run's over. The score is gaps passed; it gets faster and tighter as it
// goes. The apple faces you all the way, pulling faces at what's coming.

// Needs common.js, logo.js, grass.js and sliceBurst.js.

(function () {
  "use strict";

  // The view where the apple flies (its middle the origin): at least this
  // tall and this wide, so the apple's about as big held upright as on a
  // wide screen.
  const VIEW_MIN_H = 15;
  const VIEW_MIN_W = 13;
  const FOV = 0.8;
  const APPLE_AT = 0.28; // the apple's place across the screen, from the left
  const GROUND = 0.1; // the ground's height, a share of the view's (at least GROUND_MIN)
  const GROUND_MIN = 1.5;

  // Flying: each tap a beat of the rotor, the apple's rise set to FLAP_V,
  // as Flappy Bird's (a tap is a clean thing to do anywhere on a phone's
  // screen, and every one feels the same).
  const GRAVITY = 30;
  const FLAP_V = 10.5;
  const FALL_MAX = 16;
  const HIT_R = 0.72; // round the body's middle, what can touch things (a little inside the skin)
  const TOP_R = 0.4; // how far over the top of the screen the leaves may go

  // The course: a tree up from the ground and a bough down from above every
  // so far along, the gap between their crowns. It gets harder the more gaps you've
  // passed (hardness, 0 easiest to 1): faster, closer together, smaller
  // gaps, further up or down from one to the next. Each pair below is
  // easiest, hardest.
  const HARD_GAPS = 30; // by here it's two thirds of the way to its hardest
  const hardness = (n) => 1 - Math.exp(-n / HARD_GAPS);
  const SPEED = [5, 7.5];
  const SPACING = [9.5, 7.5]; // from one trunk to the next
  const GAP_H = [6.2, 4.6];
  const STEP = [2.5, 6]; // how far the gap's middle may move from one to the next
  const FIRST = 1.3; // the first trunk, this many screens' widths ahead
  const POSTS = 9; // trees and boughs made once, and used again
  const POST_LONG = 60; // each one's wood runs on this far, out of sight
  const BARK_TILE = 2.5; // how much wood one copy of the bark picture covers, along it
  // A crown: Apple Toss's tree (assets/tosstree.glb) without its trunk, its
  // canopy a ball CROWN_R round (as modelled: 9.6 round, its middle 17.4 up)
  // at its biggest. Each is as big as there's room for between the gap and
  // the ground (or the top of the screen), CROWN_FILL of it, so wood shows
  // too: a sapling under a low gap, a big tree under a high one; never less
  // than CROWN_LEAST of the biggest.
  const CROWN_SCALE = 0.2;
  const CROWN_MID = 17.4 * CROWN_SCALE;
  const CROWN_R = 9.6 * CROWN_SCALE;
  const CROWN_FILL = 0.7;
  const CROWN_LEAST = 0.45;
  const WOOD_R = 0.32; // the trunk or bough it's on

  // The orchard behind: a field, trees standing at its far edge, clouds.
  const FIELD_D = 34; // how far back the field goes
  const TREE_Z = 30;
  const TREE_SCALE = 0.36;
  const TREE_GAP = [7, 13]; // from one tree to the next
  const TREES = 12;
  const CLOUD_Z = 170;
  const CLOUD_W = [0.05, 0.17]; // as Apple Toss's
  const CLOUD_SPEED = [0.03, 0.05];
  const HAZE = [8, 260]; // the trees behind a little into the sky's colour (from this far past the course; all of it by this far), so the ones to fly between stand out

  // The grass (grass.js), sown over a stretch GRASS_TILE long and drawn
  // GRASS_TILES times, end to end, each moved on ahead once it's passed:
  // thick at the near edge, thinning to the far (where a blade's a few
  // pixels, in one piece).
  const GRASS_TILE = 34;
  const GRASS_TILES = 4;
  const GRASS_BLADES = 6500; // to a stretch
  const GRASS_NEAR = -7; // its near edge (in front of the course, so trunks stand in it)
  const GRASS_FINE = 3; // out to here, blades in 3 pieces
  const DOWNWASH = 2.2; // the rotor's wind flattens the grass, this low over it

  // The apple: its rotor (the leaves) and how it moves under it.
  const ROTOR_SIZE = 1.5; // the leaves, bigger than the model's, to be a rotor
  const ROTOR_IDLE = 11; // rad/s
  const ROTOR_FAST = 38; // just after a beat, easing back
  const ROTOR_EASE = 2.5; // 1/s
  const LEAN = 0.14; // tipped forward as it flies (radians)…
  const LEAN_V = 0.022; // …back as it rises, forward as it falls (per unit/s)
  const WOBBLE = 3.2; // the kick a beat gives the tilt (rad/s)
  const SQUASH_KICK = 0.32; // flat and wide on a beat…
  const STRETCH = 0.14; // …then tall and thin while rising
  const HOVER = 0.25; // up and down while waiting to go
  const ENTER_TIME = 0.55; // a new apple flying down into place

  // Faces (common.js FACES): the model's own, focused, unless something's up.
  const FACE_RISE = 2.6; // "o": climbed this far since it last stopped falling
  const FACE_FALL = 13; // "woah": falling this fast
  const FACE_NEAR = 1.1; // grimace: within this of a tree or bough
  const FACE_LOW = 1.4; // frown: within this of the ground
  const MILESTONE = 10; // every this many gaps, elated…
  const MILESTONE_T = 1;
  const FACE_MIN_HOLD = 0.15; // (no flicker)
  const EYE_YAW = 0.3; // looking on ahead
  const EYE_PITCH = 0.22;
  const DAZE = 9; // rad/s, the eyes rolling after a knock

  const OVER_WAIT = 0.5; // before a tap starts again
  const HOW_TO = "Tap to fly";
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const Y = new V3(0, 1, 0);

  class Copter {
    static async create(engine, canvas) {
      const copter = new Copter(engine, canvas);
      await copter._init();
      return copter;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "intro"; // intro → ready → fly → dead → over → ready …; left, once you've gone
      this.x = 0; // the apple's way along; the course and the camera go by it
      this.y = 0;
      this.clock = 0;
      this.jolt = new Jolt();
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

      const [apple, tree] = await Promise.all(["apple", "tosstree"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)));
      this._addApple(apple);
      this._buildField();
      this._buildTrees(tree);
      this._buildPosts(tree);
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();

      this.intro = await Intro.create(this);
      this._bindInput();
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]); // less grass, then fewer pixels, on a device struggling to keep up
      await new Promise((r) => scene.executeWhenReady(r));
      window.copter = this; // handy for debugging in the console
    }

    // In from the title: the logo's apple (fitted in `band`) falls to where
    // ours hovers, waiting for the first tap.
    enter(band) {
      this.active = true;
      paintApple(this.body, appleColour());
      this.state = "intro";
      this._fit();
      this._clear();
      this.body.setEnabled(false); // the logo's apple, until it's there
      this.clouds.scatter();
      this._scatterTrees();
      this._msg("");
      this.intro.start(band);
    }

    leave() {
      this.active = false;
      this.state = "left";
      this._msg("");
    }

    // A frame while leaving (not drawn here: royale.js takes its picture):
    // the camera swung up the sky, f (0 to 1) of the way.
    out(dt, f) {
      this._update(dt);
      this.camera.rotation.x = -INTRO_PITCH * fallEase(f);
    }

    // A frame: the game, then what's drawn over it (`over`), then the logo.
    frame(dt, over) {
      this._update(dt);
      this.scene.render();
      over();
      this.intro.render();
    }

    // The view (viewH tall, halfW either side) for the screen's shape, the
    // camera back far enough to see it, and the ground's top.
    _fit() {
      const aspect = this.engine.getRenderWidth() / this.engine.getRenderHeight();
      this.viewH = Math.max(VIEW_MIN_H, VIEW_MIN_W / aspect);
      this.halfW = (this.viewH / 2) * aspect;
      this.camD = this.viewH / 2 / Math.tan(FOV / 2);
      this.top = this.viewH / 2;
      this.groundY = -this.viewH / 2 + Math.max(GROUND_MIN, GROUND * this.viewH);
      this.scene.fogStart = this.camD + HAZE[0];
      this.scene.fogEnd = this.camD + HAZE[1];
    }

    // Where the camera is across: the apple APPLE_AT of the way over.
    _camX() {
      return this.x + this.halfW * (1 - 2 * APPLE_AT);
    }

    // The view out where the clouds are, above the field's far edge.
    _skyBand() {
      const viewH = 2 * (CLOUD_Z + this.camD) * Math.tan(FOV / 2);
      const halfW = (viewH * this.halfW) / this.viewH;
      const x = this._camX();
      return { left: x - halfW, right: x + halfW, bottom: -0.05 * viewH, top: viewH / 2, unit: viewH };
    }

    // ─── Building ──────────────────────────────────────────────────────

    // Your apple: body (where it is, its tilt and squash, about its middle)
    // ← the model, origin at its feet. Its leaves are the rotor: they hang
    // off two bones (named for eyebrows), turned together about the stem.
    _addApple(container) {
      const scene = this.scene;
      this.body = new BABYLON.TransformNode("apple", scene);
      const inst = container.instantiateModelsToScene((n) => `apple_${n}`, false);
      inst.rootNodes[0].parent = this.body;
      inst.rootNodes[0].position.y = -APPLE_R;
      for (const ag of inst.animationGroups) ag.stop();
      this.face = new Face(this.body, loadFaces(scene));
      this.faceName = null;
      this.faceHeld = 0;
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
    }

    // The ground: a long block of field under the course, going back to
    // where the trees stand, kept under the camera; and its grass.
    _buildField() {
      const field = BABYLON.MeshBuilder.CreateBox("field", { width: 600, height: 40, depth: FIELD_D + 6 }, this.scene);
      field.material = Grass.soil(this.scene);
      field.isPickable = false;
      this.field = field;
      const bands = [new Float32Array(16 * GRASS_BLADES), new Float32Array(16 * GRASS_BLADES)];
      const counts = [0, 0];
      for (let i = 0; i < GRASS_BLADES; i++) {
        const z = GRASS_NEAR + (FIELD_D - GRASS_NEAR) * Math.random() ** 2;
        const b = z < GRASS_FINE ? 0 : 1;
        const wide = 0.16 + 0.1 * Math.random() + 0.006 * (z - GRASS_NEAR); // far blades a little wider, to fill in
        Grass.blade(bands[b], counts[b]++, GRASS_TILE * Math.random(), 0, z, wide, 0.6 + 0.6 * Math.random());
      }
      const [fine, far] = bands.map((m, b) => m.slice(0, 16 * counts[b]));
      this.grass = new Grass(this.scene, fine, { levels: 3 });
      this.grass.addLayer(far, 1);
      for (let i = 1; i < GRASS_TILES; i++) {
        this.grass.addLayer(fine, 3);
        this.grass.addLayer(far, 1);
      }
    }

    // Apple Toss's tree (assets/tosstree.glb), a row of them along the
    // field's far side, passed slowly.
    _buildTrees(container) {
      this.trees = [];
      for (let i = 0; i < TREES; i++) {
        const root = container.instantiateModelsToScene((n) => `tree${i}_${n}`, false).rootNodes[0];
        root.scaling.scaleInPlace(TREE_SCALE);
        for (const m of root.getChildMeshes(false)) m.isPickable = false;
        this.trees.push(root);
      }
    }

    // The trees along from just off the left of the screen, at their depth.
    _scatterTrees() {
      const reach = (this.halfW * (this.camD + TREE_Z)) / this.camD;
      let x = this._camX() - reach - 10;
      for (const t of this.trees) {
        x += lerp(TREE_GAP[0], TREE_GAP[1], Math.random());
        t.position.x = x;
        t.rotation.y = 2 * Math.PI * Math.random();
      }
    }

    // The trees and boughs, made once. A post is a tree standing up to the
    // gap and a bough hanging down to it: each a crown (the tree behind's,
    // small, without its trunk) on wood in the same bark, running on far
    // past the screen's edge. `trunk` and `limb` are where they meet the gap.
    _buildPosts(tree) {
      const scene = this.scene;
      const bark = tree.materials.find((m) => m.name === "tt_bark");
      const wood = (name, parent, y) => {
        const uv = new BABYLON.Vector4(0, 0, 1, POST_LONG / BARK_TILE);
        const m = BABYLON.MeshBuilder.CreateCylinder(name, { height: POST_LONG, diameter: 2 * WOOD_R, tessellation: 12, faceUV: [uv, uv, uv] }, scene);
        m.material = bark;
        m.isPickable = false;
        m.parent = parent;
        m.position.y = y;
      };
      // A crown, its middle `y` from the gap's edge, turned any way round.
      const crown = (name, parent, y) => {
        const root = tree.instantiateModelsToScene((n) => `${name}_${n}`, false).rootNodes[0];
        for (const m of root.getChildMeshes(false)) {
          m.isPickable = false;
          if (m.material === bark) m.dispose();
        }
        root.scaling.scaleInPlace(CROWN_SCALE);
        root.rotate(Y, 2 * Math.PI * Math.random());
        root.parent = parent;
        root.position.y = y - CROWN_MID;
      };
      this.posts = [];
      for (let i = 0; i < POSTS; i++) {
        const post = { trunk: new BABYLON.TransformNode(`trunk${i}`, scene), limb: new BABYLON.TransformNode(`limb${i}`, scene) };
        wood("trunkWood", post.trunk, -CROWN_R - POST_LONG / 2);
        crown(`trunkCrown${i}`, post.trunk, -CROWN_R);
        wood("limbWood", post.limb, CROWN_R + POST_LONG / 2);
        crown(`limbCrown${i}`, post.limb, CROWN_R);
        this._hidePost(post);
        this.posts.push(post);
      }
    }

    _hidePost(post) {
      post.on = false;
      post.trunk.setEnabled(false);
      post.limb.setEnabled(false);
    }

    // ─── Input ─────────────────────────────────────────────────────────
    // The whole screen is the button (Space, ↑ or W on a keyboard).

    _bindInput() {
      this.canvas.addEventListener("pointerdown", (e) => {
        if (!this.active) return;
        e.preventDefault();
        this._tap();
      });
      window.addEventListener("keydown", (e) => {
        if (!this.active || e.repeat || !["Space", "ArrowUp", "KeyW"].includes(e.code)) return;
        e.preventDefault();
        this._tap();
      });
    }

    _tap() {
      if (this.state === "ready") {
        this.state = "fly";
        this._msg("");
        this._flap();
      } else if (this.state === "fly") this._flap();
      else if (this.state === "over" && this.t > OVER_WAIT) this._restart();
    }

    // A beat of the rotor: up, the rotor whirring, squashed, wobbling.
    _flap() {
      this.vy = FLAP_V;
      this.rotorV = ROTOR_FAST;
      this.squash = SQUASH_KICK;
      this.squashV = 0;
      this.tiltV += WOBBLE;
    }

    _msg(text) {
      document.getElementById("msg").textContent = text;
    }

    _best() {
      return +store.get("copter.best", 0);
    }

    _hud() {
      document.getElementById("soloHud").textContent = `Score ${this.score} · Best ${this._best()}`;
    }

    // ─── A run ─────────────────────────────────────────────────────────

    // Nothing on the course, the apple at the start, still.
    _clear() {
      for (const p of this.posts) this._hidePost(p);
      this.score = 0;
      this.y = 0;
      this.vy = 0;
      this.vx = 0;
      this.low = 0; // where it last stopped falling
      this.tilt = -LEAN;
      this.tiltV = 0;
      this.spin = 0; // the tumble after a knock
      this.squash = 0;
      this.squashV = 0;
      this.happy = 0;
      this.enterT = ENTER_TIME;
      this.speed = SPEED[0];
      this.nextX = this.x + FIRST * 2 * this.halfW; // where the next post stands
      this.lastGap = 0;
      this.body.setEnabled(true);
      this.body.rotation.set(0, 0, 0);
      this._hud();
    }

    // Again, at once: a new apple flies down into place to wait for a tap.
    _restart() {
      this._clear();
      this.enterT = 0;
      this.state = "ready";
      this._msg(HOW_TO);
    }

    // The logo's apple is there: ours takes over, waiting.
    _landed() {
      this.state = "ready";
      this._msg(HOW_TO);
    }

    // The next post along, its gap a step up or down from the last.
    _addPost() {
      const post = this.posts.find((p) => !p.on);
      if (!post) return;
      const h = hardness(this.score + this.posts.filter((p) => p.on && !p.passed).length);
      const mix = ([easy, hard]) => lerp(easy, hard, h);
      const gapH = mix(GAP_H);
      const lo = this.groundY + gapH / 2 + 0.8;
      const hi = Math.max(lo, this.top - gapH / 2 - 1.2);
      const step = mix(STEP);
      const mid = clamp(this.lastGap + (2 * Math.random() - 1) * step, lo, hi);
      this.lastGap = mid;
      const size = (room) => clamp((CROWN_FILL * room) / (2 * CROWN_R), CROWN_LEAST, 1);
      const sizes = [size(mid - gapH / 2 - this.groundY), size(this.top - mid - gapH / 2)]; // the tree's, the bough's
      Object.assign(post, { on: true, passed: false, x: this.nextX, gapY: mid, gapH, sizes });
      post.trunk.position.set(post.x, mid - gapH / 2, 0);
      post.limb.position.set(post.x, mid + gapH / 2, 0);
      post.trunk.scaling.setAll(sizes[0]);
      post.limb.scaling.setAll(sizes[1]);
      post.trunk.setEnabled(true);
      post.limb.setEnabled(true);
      this.nextX += mix(SPACING);
    }

    // How far the apple's middle is from the post (as the screen shows it,
    // side on: each crown a circle, the wood beyond its middle a
    // rectangle), less the apple's own reach.
    _clearance(post) {
      const dx = this.x - post.x;
      const [under, over] = post.sizes;
      const lo = post.gapY - post.gapH / 2 - CROWN_R * under; // the crowns' middles
      const hi = post.gapY + post.gapH / 2 + CROWN_R * over;
      const crown = (y, size) => Math.hypot(dx, this.y - y) - CROWN_R * size;
      const wood = (dy, size) => Math.hypot(Math.max(0, Math.abs(dx) - WOOD_R * size), Math.max(0, dy));
      return Math.min(crown(lo, under), crown(hi, over), wood(this.y - lo, under), wood(hi - this.y, over)) - HIT_R;
    }

    _fly(dt) {
      const h = hardness(this.score);
      this.speed = lerp(SPEED[0], SPEED[1], h);
      this.x += this.speed * dt;
      this.vy = Math.max(-FALL_MAX, this.vy - GRAVITY * dt);
      this.y += this.vy * dt;
      if (this.vy <= 0) this.low = this.y;

      while (this.nextX < this._camX() + this.halfW + 4 && this.posts.some((p) => !p.on)) this._addPost();
      this.near = Infinity;
      for (const post of this.posts) {
        if (!post.on) continue;
        if (post.x < this._camX() - this.halfW - 4) {
          this._hidePost(post);
          continue;
        }
        const c = this._clearance(post);
        this.near = Math.min(this.near, c);
        if (c < 0) return this._crash("post", post);
        if (!post.passed && this.x > post.x) {
          post.passed = true;
          this.score++;
          this._hud();
          if (this.score % MILESTONE === 0) {
            this.happy = MILESTONE_T;
            navigator.vibrate?.([15, 60, 15]);
          } else navigator.vibrate?.(10);
        }
      }
      if (this.y - HIT_R < this.groundY) return this._crash("ground");
      if (this.y + this.appleH - APPLE_R - TOP_R > this.top) return this._crash("top");
    }

    // Touched something: knocked back off a tree or bough, or down from the
    // top of the screen, to fall in a daze; into the ground, slices.
    _crash(how, post) {
      this.state = "dead";
      this.jolt.start();
      this.t = 0;
      if (how === "ground") this._burst();
      else {
        this.vx = -4;
        this.vy = how === "top" ? -3 : post && this.y > post.gapY ? 2 : 5;
        this.spin = -5;
      }
      this.newBest = this.score > this._best();
      if (this.newBest) store.set("copter.best", this.score);
      this._hud();
    }

    // The apple gone, its slices flying up from where it hit the ground.
    _burst() {
      this.body.setEnabled(false);
      const p = new V3(this.x, this.groundY + 0.3, 0);
      this.sliceBurst.burst({ center: p, colour: appleColour(), lifetimeMs: 2500, radialMin: 0.7, radialMax: 2.0, upMin: 4, upMax: 6, planarDir: null, gravity: -GRAVITY });
      navigator.vibrate?.([40, 50, 70]);
    }

    // Knocked: falling, tumbling, to the ground.
    _tumble(dt) {
      this.x += this.vx * dt;
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      this.tilt += this.spin * dt;
      if (this.body.isEnabled() && this.y - HIT_R < this.groundY) {
        this.y = this.groundY + HIT_R;
        this._burst();
      }
    }

    _over() {
      this.state = "over";
      this.t = 0;
      this._msg(`${this.score} ${this.score === 1 ? "gap" : "gaps"}${this.newBest ? "\nNew best!" : ""}\n\nTap to play again`);
    }

    // ─── A frame ───────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      this._fit();
      if (this.state === "ready") {
        // Flying down into place (after a restart), then hovering.
        this.enterT = Math.min(ENTER_TIME, this.enterT + dt);
        const f = 1 - (1 - this.enterT / ENTER_TIME) ** 3;
        this.y = lerp(this.top + 2, 0, f) + HOVER * Math.sin(3 * this.clock) * f;
        this.vy = 0;
      } else if (this.state === "fly") this._fly(dt);
      else if (this.state === "dead") {
        this._tumble(dt);
        if ((this.t += dt) > 1.1) this._over();
      } else if (this.state === "over") this.t += dt;
      this._draw(dt);
    }

    _draw(dt) {
      const cam = this.camera;
      const camX = this._camX();
      cam.position.set(camX, 0, -this.camD);
      cam.rotation.set(0, 0, 0);
      this.field.position.set(camX, this.groundY - 20, FIELD_D / 2 - 3);
      // The grass: its stretches (a near and a far mesh each) end to end
      // about the camera, in a wind against the way you fly, flattened
      // under the rotor.
      const first = Math.round(camX / GRASS_TILE) - GRASS_TILES / 2;
      this.grass.meshes.forEach((m, i) => {
        const t = first + ((((i >> 1) - first) % GRASS_TILES) + GRASS_TILES) % GRASS_TILES;
        m.position.set(t * GRASS_TILE, this.groundY, 0);
      });
      this.grass.update(dt, -1.1 - 0.5 * Math.sin(0.3 * this.clock));
      const low = this.body.isEnabled() && this.y - HIT_R - this.groundY < DOWNWASH;
      this.grass.press([low && { x: this.x, y: this.groundY, z: 0, r: 2 }]);
      this.clouds.update(dt, -1);
      const reach = (this.halfW * (this.camD + TREE_Z)) / this.camD;
      const last = Math.max(...this.trees.map((t) => t.position.x));
      for (const t of this.trees) {
        t.position.y = this.groundY;
        t.position.z = TREE_Z;
        if (t.position.x < camX - reach - 12) t.position.x = Math.max(last, camX + reach + 12) + lerp(TREE_GAP[0], TREE_GAP[1], Math.random());
      }

      // The rotor: faster after a beat, slowing back; winding down after a knock.
      const knocked = this.state === "dead" || this.state === "over";
      const idle = knocked ? 0 : ROTOR_IDLE;
      this.rotorV += (idle - this.rotorV) * (1 - Math.exp(-(knocked ? 1 : ROTOR_EASE) * dt));
      this.rotorA += this.rotorV * dt;
      const turn = BABYLON.Quaternion.RotationAxis(Y, this.rotorA);
      for (const b of this.rotor) {
        b.pos.rotateByQuaternionToRef(turn, b.node.position);
        b.node.rotationQuaternion = turn.multiply(b.rot);
      }

      // Squash and stretch: a spring, kicked flat by each beat, pulled tall
      // while rising.
      const want = -STRETCH * clamp(this.vy / FLAP_V, 0, 1);
      this.squashV += (220 * (want - this.squash) - 14 * this.squashV) * dt;
      this.squash += this.squashV * dt;
      const s = this.squash;
      if (!knocked) {
        // Tipped forward flying, back as it climbs, wobbling after a beat.
        const lean = this.state === "fly" ? -LEAN + LEAN_V * this.vy : -0.05 * Math.sin(1.5 * this.clock);
        this.tiltV += (90 * (lean - this.tilt) - 7 * this.tiltV) * dt;
        this.tilt += this.tiltV * dt;
      }
      this.body.position.set(this.x, this.y, 0);
      this.body.rotation.z = this.tilt;
      this.body.scaling.set(1 + 0.6 * s, 1 - 0.7 * s, 1 + 0.6 * s);

      this._updateFace(dt);
      this._updateEyes(dt);

      if (this.state === "intro") {
        // The logo's apple (logo.js Intro) falls to where ours will hover.
        this.intro.update(dt, new V3(this.x, -APPLE_R, 0), this.appleH);
        this.intro.aim(cam);
        if (!this.intro.running) {
          this.body.setEnabled(true);
          this._landed();
        }
      }
      this.jolt.update(dt, cam);
    }

    // The face by what's going on: knocked, a grimace; a milestone, elated;
    // close by a trunk or limb, a grimace; low over the ground, a frown;
    // climbing well, "o"; falling fast, "woah"; else its own, focused.
    _updateFace(dt) {
      this.faceHeld += dt;
      this.happy = Math.max(0, this.happy - dt);
      let want = null;
      if (this.state === "dead" || this.state === "over") want = "grimace";
      else if (this.state === "ready") want = this.enterT < ENTER_TIME ? "woah" : null;
      else if (this.state === "fly") {
        if (this.happy > 0) want = "elated";
        else if (this.near < FACE_NEAR) want = "grimace";
        else if (this.y - HIT_R - this.groundY < FACE_LOW && this.vy < 0) want = "frown";
        else if (this.vy > 0 && this.y - this.low > FACE_RISE) want = "o";
        else if (this.vy < -FACE_FALL) want = "woah";
      }
      if (want !== this.faceName && this.faceHeld >= FACE_MIN_HOLD) {
        this.faceName = want;
        this.faceHeld = 0;
        this.face.set(want);
      }
    }

    // The eyes on the next gap, ahead; knocked, rolling round in a daze.
    _updateEyes(dt) {
      let yaw, pitch;
      if (this.state === "dead" || this.state === "over") {
        const a = DAZE * this.clock;
        this.eyes.forEach((e, i) => {
          const gaze = BABYLON.Quaternion.FromEulerAngles(EYE_PITCH * Math.sin(a), (i ? -1 : 1) * EYE_YAW * Math.cos(a), 0);
          e.node.rotationQuaternion = gaze.multiply(e.rot);
        });
        return;
      }
      const next = this.posts.filter((p) => p.on && !p.passed).sort((a, b) => a.x - b.x)[0];
      yaw = EYE_YAW;
      pitch = next ? -EYE_PITCH * clamp((next.gapY - this.y) / Math.max(2, next.x - this.x), -1, 1) : 0;
      const f = 1 - Math.exp(-7 * dt);
      this.eyeYaw = lerp(this.eyeYaw || 0, yaw, f);
      this.eyePitch = lerp(this.eyePitch || 0, pitch, f);
      const gaze = BABYLON.Quaternion.FromEulerAngles(this.eyePitch, this.eyeYaw, 0);
      for (const e of this.eyes) e.node.rotationQuaternion = gaze.multiply(e.rot);
    }
  }

  window.Copter = Copter;
})();
