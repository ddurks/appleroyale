// Apple Copter: Flappy Bird with the helicopter apple. Your apple flies
// sideways through the orchard, the leaves on its stem spinning like a
// rotor, between trunks standing up from the ground and limbs hanging down
// from above. Tap (or Space) for a beat of the rotor, a lift up; gravity
// pulls it down meanwhile. Touch anything, or leave the screen, and the
// run's over. The score is gaps passed; it gets faster and tighter as it
// goes. The apple faces you all the way, pulling faces at what's coming.

// Needs common.js, logo.js and sliceBurst.js.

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

  // The course: a trunk up from the ground and a limb down from above every
  // so far along, the gap between them. It gets harder the more gaps you've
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
  const TRUNK_R = 0.85;
  const LIMB_R = 0.7;
  const POSTS = 9; // trunks and limbs made once, and used again
  const POST_LONG = 60; // each runs on this far past its end, out of sight
  const BARK_TILE = 3; // how much trunk one copy of the bark picture covers, up it

  // The orchard behind: a field, trees standing at its far edge, clouds.
  const FIELD_D = 34; // how far back the field goes
  const TREE_Z = 30;
  const TREE_SCALE = 0.36;
  const TREE_GAP = [7, 13]; // from one tree to the next
  const TREES = 12;
  const CLOUD_Z = 170;
  const CLOUD_W = [0.05, 0.17]; // as Apple Toss's
  const CLOUD_SPEED = [0.03, 0.05];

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
  const FACE_NEAR = 1.1; // grimace: within this of a trunk or limb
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

      const [apple, leaf, tree] = await Promise.all(
        ["apple", "leaf", "tosstree"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene)),
      );
      this._addApple(apple);
      this._buildField();
      this._buildTrees(tree);
      this._buildPosts(leaf);
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();

      this.intro = await Intro.create(this);
      this._bindInput();
      this.quality = new Quality([() => this.engine.setHardwareScalingLevel(1.5)]); // fewer pixels, on a device struggling to keep up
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
    // where the trees stand, kept under the camera.
    _buildField() {
      const field = BABYLON.MeshBuilder.CreateBox("field", { width: 600, height: 40, depth: FIELD_D + 6 }, this.scene);
      field.material = flatMaterial(this.scene, "fieldMat", "#4f8f2c");
      field.isPickable = false;
      this.field = field;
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

    // The trunks and limbs, made once: a post is a trunk standing up to the
    // gap and a limb hanging down to it, each running on far past the
    // screen's edge, bark all round (assets/bark.png), with a few of the
    // tree's leaves (assets/leaf.glb) on twigs off their sides.
    _buildPosts(leafContainer) {
      const scene = this.scene;
      const bark = new BABYLON.StandardMaterial("bark", scene);
      bark.diffuseTexture = new BABYLON.Texture("./assets/bark.png", scene);
      bark.specularColor = BABYLON.Color3.Black();
      leafContainer.addAllToScene();
      const leaf = leafContainer.meshes.find((m) => m.getTotalVertices() > 0);
      leaf.setParent(null);
      leaf.material.backFaceCulling = false;
      leaf.isVisible = false; // only its copies
      const wood = (name, r) => {
        const uv = new BABYLON.Vector4(0, 0, 2, POST_LONG / BARK_TILE);
        const m = BABYLON.MeshBuilder.CreateCylinder(name, { height: POST_LONG, diameter: 2 * r, tessellation: 18, faceUV: [uv, uv, uv] }, scene);
        m.material = bark;
        m.isPickable = false;
        return m;
      };
      // Leaves off the sides of a piece of wood (its end at its origin, its
      // length going `dir`, up or down): along it a way, pointing out and
      // a little forward or back.
      const leaves = (parent, r, dir) => {
        for (const [side, along, z] of [[-1, 2.2, -0.5], [1, 3.4, 0.4], [-1, 5, 0.3]]) {
          const l = leaf.createInstance("leaf");
          l.parent = parent;
          l.position.set(side * r, dir * along, z);
          l.rotation.set(0, side > 0 ? 0.5 : -0.5, -side * (dir > 0 ? 0.9 : 2.2));
          l.scaling.setAll(0.42);
        }
      };
      this.posts = [];
      for (let i = 0; i < POSTS; i++) {
        const post = { trunk: new BABYLON.TransformNode(`trunk${i}`, scene), limb: new BABYLON.TransformNode(`limb${i}`, scene) };
        const t = wood("trunkWood", TRUNK_R);
        t.parent = post.trunk;
        t.position.y = -POST_LONG / 2;
        leaves(post.trunk, TRUNK_R, -1);
        const l = wood("limbWood", LIMB_R);
        l.parent = post.limb;
        l.position.y = POST_LONG / 2;
        leaves(post.limb, LIMB_R, 1);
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
      Object.assign(post, { on: true, passed: false, x: this.nextX, gapY: mid, gapH });
      post.trunk.position.set(post.x, mid - gapH / 2, 0);
      post.limb.position.set(post.x, mid + gapH / 2, 0);
      post.trunk.setEnabled(true);
      post.limb.setEnabled(true);
      this.nextX += mix(SPACING);
    }

    // How far the apple's middle is from the post's wood (as the screen
    // shows it: a trunk or limb is a rectangle side on), less the apple's
    // own reach.
    _clearance(post) {
      const away = (r, dy) => Math.hypot(Math.max(0, Math.abs(this.x - post.x) - r), Math.max(0, dy));
      const trunk = away(TRUNK_R, this.y - (post.gapY - post.gapH / 2));
      const limb = away(LIMB_R, post.gapY + post.gapH / 2 - this.y);
      return Math.min(trunk, limb) - HIT_R;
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

    // Touched something: knocked back off a trunk or limb, or down from the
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
