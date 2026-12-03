// Keepy Uppy's drawing: the rules' box side on against the sky (as Apple
// Ninja's: clouds drifting behind), ten balls (plain apples in their
// players' colours, tumbling), each player's own apple (face and all) as
// the bumper while they press, and the camera (modes/juggle.js has the
// rules and the game's description). Its own pointer handling: the rules
// want where the bumper is, so a finger's (or the mouse's) place on the
// screen is turned into the world's, LIFT higher for a finger. Needs
// common.js, sliceBurst.js, arena3d.js and juggle.js; adds the game to
// window.Juggle.

(function () {
  "use strict";

  const { Rules } = Juggle;
  const { Round, DT, N, LEFT, RIGHT, FLOOR, TOP, R, BR, LIFT, G } = Rules;

  const NAME = "keepy uppy";
  const HOW_TO = "keep your apple up";
  const KEYS = "hold the mouse under it, flick up";
  const GESTURES = "hold under it, flick up";
  const { LOBBY_TIME, GO_T, OVER_WAIT, HOW_GONE } = PARTY3D.T;

  // The view, at the balls' depth: the rules' box, MARGIN round it, and
  // under the bottom room for a finger to hold a bumper just over it (and
  // the bumper itself, half under). A screen that's wider than that shows
  // more either side; one that's taller, more over the top.
  const FOV = 0.8;
  const MARGIN = 0.5;
  const BELOW = LIFT + BR + 0.4;
  const OUT_SHADE = 0.2; // how dark the sky outside the box
  const LINE = 0.07; // the box's edges
  const CLOUD_Z = 170;
  const CLOUD_W = [0.05, 0.17];
  const CLOUD_SPEED = [0.03, 0.05];
  const KEY_SPEED = 16; // u/s, the keyboard's bumper

  const MODEL_R = 0.885; // apple.glb's body, across its middle
  const POP = 20; // 1/s, a bumper coming and going
  const SQUASH = 0.28;
  const EYE_YAW = 0.32;
  const EYE_PITCH = 0.22;
  // The others' bumpers: always there, see-through (GHOST[0], or GHOST[1]
  // while pressed), easing after the finger and to how solid.
  const GHOST = [0.3, 0.6];
  const GHOST_EASE = 14; // 1/s
  const GHOST_FADE = 8; // 1/s
  // A ball's moods (u/s, u, rad/s, s).
  const MOOD_RISE = 9; // rising this fast: "o"
  const MOOD_FALL = 9; // falling this fast: "woah"
  const MOOD_LOW = 2.5; // coming down this low: a frown
  const MOOD_JOY = 8; // a hit this hard: elated a moment
  const MOOD_BUMP = 3; // knocked (by a ball, or a wall) this hard: a grimace a moment
  const MOOD_HOLD = 0.15; // a face kept at least this long
  const DIZZY = 14; // spinning this fast: its eyes rolling
  const ROLL = 9; // …this fast
  const LOOK = 5; // its own bumper this near: looked at
  const GAZE = new BABYLON.Quaternion(); // (scratch, each frame's)
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

  class JuggleMode {
    static async create(engine, canvas) {
      const m = new JuggleMode(engine, canvas);
      await m._init();
      return m;
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "lobby"; // lobby → play → over → lobby; left, once you've gone
      this.camFx = new CamFx();
      this.clock = 0;
      this.acc = 0;
      this.lobbyT = LOBBY_TIME;
      this.pointer = null; // the finger (or mouse button) down: { id, px, py, touch }
      this.keys = new Set();
      this.spots = Array.from({ length: N }, () => new V3());
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", V3.Zero(), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.1;
      this._fit();
      this.clouds = new Clouds(scene, { band: () => this._skyBand(), z: CLOUD_Z, widths: CLOUD_W, speeds: CLOUD_SPEED });
      this.faces = loadFaces(scene);
      this.burst = new AppleSliceBurstEffect(scene);
      this.tags = new NameTags(scene, this.camera, N);
      const [apple] = await Promise.all([BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "apple.glb", scene), this.burst.preload()]);
      this.puffs = new Puffs(scene);
      this._buildBox();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));
      this._bindInput();
      this.quality = new Quality([() => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.juggle = this; // handy for debugging in the console
    }

    // The sky outside the box shaded (over the top, either side, under the
    // bottom), and its edges: white at the sides and top, the bottom (out)
    // warm.
    _buildBox() {
      const scene = this.scene;
      const shade = flatMaterial(scene, "juggleShade", "#000000");
      shade.disableLighting = true;
      shade.alpha = OUT_SHADE;
      const plane = (name, w, h, x, y, mat, z = 0.6) => {
        const p = BABYLON.MeshBuilder.CreatePlane(name, { width: w, height: h }, scene);
        p.position.set(x, y, z);
        p.material = mat;
        p.isPickable = false;
        return p;
      };
      const big = 400;
      plane("shadeL", big, 2 * big, LEFT - big / 2, TOP / 2, shade);
      plane("shadeR", big, 2 * big, RIGHT + big / 2, TOP / 2, shade);
      plane("shadeT", RIGHT - LEFT, big, (LEFT + RIGHT) / 2, TOP + big / 2, shade);
      plane("shadeB", RIGHT - LEFT, big, (LEFT + RIGHT) / 2, FLOOR - big / 2, shade);
      const edge = (hex, alpha) => {
        const m = flatMaterial(scene, `juggleEdge${hex}`, "#000000");
        m.disableLighting = true;
        m.emissiveColor = BABYLON.Color3.FromHexString(hex);
        m.alpha = alpha;
        return m;
      };
      const white = edge("#ffffff", 0.55);
      const W = RIGHT - LEFT;
      plane("edgeL", LINE, TOP - FLOOR + BELOW, LEFT - LINE / 2, (TOP + FLOOR - BELOW) / 2, white, 0.5);
      plane("edgeR", LINE, TOP - FLOOR + BELOW, RIGHT + LINE / 2, (TOP + FLOOR - BELOW) / 2, white, 0.5);
      plane("edgeT", W + 2 * LINE, LINE, (LEFT + RIGHT) / 2, TOP + LINE / 2, white, 0.5);
      plane("edgeB", W, 1.5 * LINE, (LEFT + RIGHT) / 2, FLOOR, edge("#ffb347", 0.8), 0.5);
    }

    // A player's two apples: the ball (the model in their colour, tumbling
    // about its middle, its face and eyes its own: _ballFace), and the
    // bumper (their apple, face and all, as the other party games'). Yours:
    // a gold ring round your ball, the yellow cone over it, the yellow glow
    // behind it, and behind your bumper.
    _addApple(container, i) {
      const scene = this.scene;
      const node = new BABYLON.TransformNode(`juggleBall${i}`, scene);
      const spin = new BABYLON.TransformNode(`juggleSpin${i}`, scene);
      spin.parent = node;
      const inst = container.instantiateModelsToScene((n) => `juggleBall${i}_${n}`, false);
      for (const ag of inst.animationGroups) ag.stop();
      const root = inst.rootNodes[0];
      root.parent = spin;
      root.scaling.scaleInPlace(R / MODEL_R);
      root.position.y = (-APPLE_R * R) / MODEL_R;
      const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
      const bone = (skel) => (name) => {
        const b = skel.bones.find((b) => b.name === name).getTransformNode();
        return { node: b, rot: b.rotationQuaternion.clone() };
      };

      const rig = rigApple(scene, container, "juggleBump", i, { yaw: false, idle: false });
      rig.root.position.y = -APPLE_R;
      const v = {
        i, node, spin, body, red: body.material,
        ballEyes: ["eyeball.l", "eyeball.r"].map(bone(inst.skeletons[0])),
        ballFace: new Face(root, this.faces, `juggleBallFace${i}`),
        bump: rig, bumpRed: rig.red,
        bumpMeshes: rig.root.getChildMeshes(false),
        eyes: ["eyeball.l", "eyeball.r"].map(bone(rig.inst.skeletons[0])),
        face: new Face(rig.root, this.faces, `juggleFace${i}`),
        px: 0, py: 0, pbx: 0, pby: 0, pop: 0, squash: 0, squashV: 0, bsquash: 0, bsquashV: 0, cheer: 0, out: false, eyeYaw: 0, eyePitch: 0,
        dbx: 0, dby: 0, seen: 0, // (another's bumper: where it's drawn, how solid)
        mood: null, moodHeld: 0, hurt: 0, joy: 0, lvx: 0, lvy: 0, ballYaw: 0, ballPitch: 0,
      };
      if (i === 0) {
        const ring = BABYLON.MeshBuilder.CreateTorus("youRing", { diameter: 2 * R + 0.3, thickness: 0.13, tessellation: 40 }, scene);
        const m = new BABYLON.StandardMaterial("youRingMat", scene);
        m.disableLighting = true;
        m.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
        ring.material = m;
        ring.rotation.x = Math.PI / 2; // (facing you)
        ring.parent = node;
        ring.isPickable = false;
        v.ring = ring;
        v.cone = youCone(scene, node, 0.7, 0.6);
        v.glow = youGlow(scene, node, 4 * R); // (behind your ball)
        v.bumpGlow = youGlow(scene, rig.node, 4 * MODEL_R); // (behind your bumper, while it's there: its size)
      }
      return v;
    }

    // ─── Input ───────────────────────────────────────────────────────
    // One finger (or the mouse's left button) down: your bumper there (a
    // finger's, LIFT over it), going where it goes, gone when it lifts.
    // On a keyboard, Space holds it, the arrows (or WASD) move it.

    _bindInput() {
      const c = this.canvas;
      c.addEventListener("pointerdown", (e) => {
        if (!this.active) return;
        if (this.state === "over") return this._again();
        if (this.pointer || (e.pointerType === "mouse" && e.button !== 0)) return;
        this.pointer = { id: e.pointerId, px: e.clientX, py: e.clientY, touch: e.pointerType !== "mouse" };
        c.setPointerCapture?.(e.pointerId);
      });
      c.addEventListener("pointermove", (e) => {
        if (!this.pointer || e.pointerId !== this.pointer.id) return;
        this.pointer.px = e.clientX;
        this.pointer.py = e.clientY;
      });
      const up = (e) => {
        if (this.pointer && e.pointerId === this.pointer.id) this.pointer = null;
      };
      c.addEventListener("pointerup", up);
      c.addEventListener("pointercancel", up);
      window.addEventListener("blur", () => ((this.pointer = null), this.keys.clear()));
      window.addEventListener("keydown", (e) => {
        if (!this.active) return;
        if (e.code === "KeyR") this._again();
        if (["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "KeyA", "KeyD", "KeyW", "KeyS"].includes(e.code)) {
          this.keys.add(e.code);
          e.preventDefault();
        }
      });
      window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    }

    // Where a point on the screen (client pixels) is in the world, at the
    // balls' depth (the camera as fitted, not as shaken).
    _world(px, py) {
      const box = this.canvas.getBoundingClientRect();
      return {
        x: this.camX + (((px - box.left) / box.width) * 2 - 1) * this.halfW,
        y: this.camY + (1 - ((py - box.top) / box.height) * 2) * (this.viewH / 2),
      };
    }

    // Your input for a step.
    _input() {
      const k = this.keys;
      const has = (...codes) => codes.some((c) => k.has(c));
      this.kx = clamp(this.kx + KEY_SPEED * DT * (has("ArrowRight", "KeyD") - has("ArrowLeft", "KeyA")), LEFT, RIGHT);
      this.ky = clamp(this.ky + KEY_SPEED * DT * (has("ArrowUp", "KeyW") - has("ArrowDown", "KeyS")), FLOOR - BR, TOP - BR);
      const p = this.pointer;
      if (p) {
        const w = this._world(p.px, p.py);
        return { x: w.x, y: w.y + (p.touch ? LIFT : 0), button: true };
      }
      return { x: this.kx, y: this.ky, button: k.has("Space") };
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
      this.pointer = null;
      this.keys.clear();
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

    // A new round, from its lobby: everyone juggling, nobody out, till it starts.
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
      this.overT = 0;
      this.acc = 0;
      this.youOut = false;
      this.pointer = null;
      this.kx = this.round.apples[0].home;
      this.ky = 3;
      paintOffline(this.apples);
      for (const v of this.apples) v.bump.body.material = appleSkin(v.bumpRed, v.colour);
      this.apples.forEach((v, i) => {
        const a = this.round.apples[i];
        Object.assign(v, { px: a.x, py: a.y, pbx: a.bx, pby: a.by, pop: 0, out: false, squash: 0, squashV: 0, bsquash: 0, bsquashV: 0, cheer: 0 });
        Object.assign(v, { dbx: a.home, dby: 3, seen: 0, mood: null, moodHeld: 0, hurt: 0, joy: 0, lvx: 0, lvy: 0 });
        v.node.setEnabled(true);
        v.bump.node.setEnabled(false);
        v.face.set(null);
        v.ballFace.set(null);
      });
      this.puffs.hide();
      this._fit();
      this.clouds.scatter();
      if (this.active) showBanner(this._how(), true);
      this._hud();
    }

    // Royale's status line, top left.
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

    // ─── The view ────────────────────────────────────────────────────

    // How big the view is at the balls' depth, where it's centred, and how
    // far back the camera: the box (and room under it) fitted, the rest
    // either side or over the top.
    _fit() {
      const aspect = this.engine.getRenderWidth() / this.engine.getRenderHeight();
      const w = RIGHT - LEFT + 2 * MARGIN;
      const h = TOP - FLOOR + MARGIN + BELOW;
      this.viewH = Math.max(h, w / aspect);
      this.halfW = (this.viewH / 2) * aspect;
      this.camD = this.viewH / 2 / Math.tan(FOV / 2);
      this.camX = (LEFT + RIGHT) / 2;
      this.camY = FLOOR - BELOW + this.viewH / 2;
    }

    _skyBand() {
      const viewH = 2 * (CLOUD_Z + this.camD) * Math.tan(FOV / 2);
      const halfW = (viewH * this.halfW) / this.viewH;
      return { left: this.camX - halfW, right: this.camX + halfW, bottom: this.camY - viewH / 2, top: this.camY + viewH / 2, unit: viewH };
    }

    // ─── A frame ─────────────────────────────────────────────────────

    _update(dt) {
      this.clock += dt;
      this._fit();
      const r = this.round;
      const keep = () => {
        for (const v of this.apples) {
          const a = r.apples[v.i];
          (v.px = a.x), (v.py = a.y), (v.pa = a.a), (v.pbx = a.bx), (v.pby = a.by);
        }
      };
      if (this.online) this.online.update(dt);
      else if (this.state !== "left") {
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          keep();
          const you = [this.state === "over" || this.youOut ? null : this._input()];
          if (this.state === "lobby") r.lobby(you);
          else r.step(you);
          this._events();
        }
        if (this.state === "lobby") {
          this.lobbyT -= dt;
          if (this.active) showBanner(this.lobbyT > HOW_GONE ? this._how() : "", true); // (put away just before it starts)
          if (this.lobbyT <= 0) {
            r.start();
            keep();
            this.state = "play";
            this.goT = GO_T;
            if (this.active) showBanner("go!");
          }
        } else if (this.goT > 0 && (this.goT -= dt) <= 0 && this.active && this.state === "play") showBanner("");
        if (this.state === "over") this.overT += dt;
      }
      const alpha = this.acc / DT;
      const cam = this.camera;
      cam.position.set(this.camX, this.camY, -this.camD);
      cam.rotation.set(0, 0, 0);
      this.camFx.apply(cam, dt, this.clock);
      this.clouds.update(dt, 1);
      for (const v of this.apples) this._drawApple(v, dt, alpha);
      this.puffs.update(dt);
      this._hud();
      // The names clear of the balls, and of the bumpers pressed.
      const pressed = this.apples.filter((v) => !v.out && v.bump.node.isEnabled() && (v.i === 0 ? v.pop > 0.5 : this.round.apples[v.i].on)).map((v) => ({ at: v.bump.node.position, r: BR }));
      this.tags.update(this.apples.map((v) => (this.active && !v.out ? this.spots[v.i].copyFrom(v.node.position) : null)), R, pressed);
    }

    _events() {
      const r = this.round;
      for (const e of r.events) {
        const v = this.apples[e.i];
        if (e.type === "hit") {
          const k = Math.min(1, e.v / 15);
          v.squash = SQUASH * (0.3 + 0.7 * k);
          v.squashV = 0;
          v.bsquash = SQUASH * (0.4 + 0.6 * k);
          v.bsquashV = 0;
          v.cheer = 0.5;
          if (e.v > MOOD_JOY) v.joy = 0.6;
          if (e.v > 4) this.puffs.puff(e.x, e.y, -0.3, 0.2, 0.5 + 0.8 * k, 0.3).rotation.x = Math.PI / 2; // (facing you)
          if (e.i === 0) {
            this.camFx.kick(0.004 + 0.01 * k);
            navigator.vibrate?.(8 + Math.round(20 * k));
          }
        } else if (e.type === "knock") {
          const k = Math.min(1, e.v / 12);
          for (const w of [v, this.apples[e.j]]) (w.squash = SQUASH * (0.3 + 0.6 * k)), (w.squashV = 0), e.v > MOOD_BUMP && (w.hurt = 0.4);
          if (e.v > 4) this.puffs.puff(e.x, e.y, -0.3, 0.2, 0.4 + 0.6 * k, 0.25).rotation.x = Math.PI / 2;
          if (e.i === 0 || e.j === 0) navigator.vibrate?.(12);
        } else if (e.type === "out") {
          v.out = true;
          v.node.setEnabled(false);
          v.bump.node.setEnabled(false);
          this.burst.burst({ center: new V3(e.x, FLOOR + 0.2, 0), colour: v.colour, ...PARTY3D.BURST, mass: 0.35, gravity: -G[1] }); // (heavier: not up over the play)
          this.puffs.puff(e.x, FLOOR, -0.3, 0.3, 1.6, 0.5).rotation.x = Math.PI / 2;
          if (e.i === 0) {
            this.youOut = true;
            this.pointer = null;
            this.camFx.jolt.start();
            navigator.vibrate?.([40, 50, 70]);
          }
        } else if (e.type === "win") {
          this.state = "over";
          this.overT = 0;
          if (this.active) showBanner(wonWords(e.i === 0 ? "you win" : `${NameTags.nameOf(e.i)} wins`));
        }
      }
      r.events.length = 0;
    }

    _drawApple(v, dt, alpha) {
      if (v.out) return;
      const r = this.round;
      const a = r.apples[v.i];
      // The ball: tumbling, squashed a moment by a hit.
      v.squashV += (300 * -v.squash - 16 * v.squashV) * dt;
      v.squash += v.squashV * dt;
      v.node.position.set(lerp(v.px, a.x, alpha), lerp(v.py, a.y, alpha), 0);
      v.node.scaling.set(1 + 0.6 * v.squash, 1 - 0.6 * v.squash, 1);
      v.spin.rotation.z = lerp(v.pa ?? a.a, a.a, alpha);
      if (v.cone) v.cone.position.y = R + 1.5 + 0.12 * Math.sin(this.clock * 4);

      // The bumper. Yours pops in while you press, solid, and out again.
      // The others' are always there, see-through, more solid while
      // pressed: where it is then; else easing after the finger (a bot's,
      // which it keeps moving; a player's last place).
      const b = v.bump;
      let bx = a.on ? lerp(v.pbx, a.bx, alpha) : a.bx;
      let by = a.on ? lerp(v.pby, a.by, alpha) : a.by;
      if (v.i === 0) v.pop = clamp(v.pop + (a.on ? 1 : -1) * POP * dt, 0, 1);
      else {
        v.pop = 1;
        if (!a.on) {
          const f = 1 - Math.exp(-GHOST_EASE * dt);
          bx = lerp(v.dbx, a.bot ? a.bot.fx : a.bx, f);
          by = lerp(v.dby, a.bot ? a.bot.fy : a.by, f);
        }
        v.seen = lerp(v.seen, GHOST[+a.on], 1 - Math.exp(-GHOST_FADE * dt));
        for (const m of v.bumpMeshes) m.visibility = v.seen;
      }
      v.dbx = bx;
      v.dby = by;
      this._ballFace(v, a, dt, v.pop > 0.3);
      b.node.setEnabled(v.pop > 0.01);
      if (v.pop <= 0.01) return;
      b.node.position.set(bx, by, 0);
      const pop = 1 - (1 - v.pop) ** 3;
      b.node.scaling.setAll((BR / MODEL_R) * pop);
      v.bsquashV += (260 * -v.bsquash - 14 * v.bsquashV) * dt;
      v.bsquash += v.bsquashV * dt;
      b.squash.scaling.set(1 + 0.5 * v.bsquash, 1 - 0.6 * v.bsquash, 1 + 0.5 * v.bsquash);
      b.lean.rotation.z = clamp(-a.bvx * 0.012, -0.3, 0.3);
      const dx = a.x - bx, dy = a.y - by;
      const d = Math.hypot(dx, dy) || 1;
      const f = 1 - Math.exp(-10 * dt);
      v.eyeYaw = lerp(v.eyeYaw, -EYE_YAW * clamp(dx / d, -1, 1), f);
      v.eyePitch = lerp(v.eyePitch, -EYE_PITCH * clamp(dy / d, -1, 1), f);
      const gaze = BABYLON.Quaternion.FromEulerAnglesToRef(v.eyePitch, v.eyeYaw, 0, GAZE);
      for (const e of v.eyes) gaze.multiplyToRef(e.rot, e.node.rotationQuaternion); // (each bone's own, from the model)
      v.cheer -= dt;
      let face = null;
      if (r.over && v.i === r.winner) face = "elated";
      else if (v.cheer > 0) face = "o";
      else if (a.vy < -8 && a.y < 5) face = "woah";
      v.face.set(face);
    }

    // A ball's face, from what's happening to it: elated sent up by a good
    // hit (or having won), "o" rising fast, "woah" falling fast, a frown
    // coming down low, a grimace knocked (by a ball, or off a wall) and as
    // it goes out; each kept a moment. Its eyes on its own bumper while
    // that's there and near, else the way it's going; rolling, dizzy, while
    // it spins fast. The face tumbles with the ball (its spin shows).
    _ballFace(v, a, dt, bumper) {
      const r = this.round;
      // Off a wall: its speed into it turned round.
      const side = a.x - R < LEFT + 0.05 || a.x + R > RIGHT - 0.05;
      if ((side && a.vx * v.lvx < 0 && Math.abs(v.lvx) > MOOD_BUMP) || (a.y + R > TOP - 0.05 && v.lvy > MOOD_BUMP && a.vy <= 0)) v.hurt = 0.4;
      v.lvx = a.vx;
      v.lvy = a.vy;
      v.hurt -= dt;
      v.joy -= dt;
      v.moodHeld += dt;
      let want = null;
      if (r.over && v.i === r.winner) want = "elated";
      else if (a.y < FLOOR + R && a.vy < 0) want = "grimace";
      else if (v.hurt > 0) want = "grimace";
      else if (v.joy > 0 && a.vy > 0) want = "elated";
      else if (a.vy > MOOD_RISE) want = "o";
      else if (a.y < MOOD_LOW && a.vy < 0) want = "frown";
      else if (a.vy < -MOOD_FALL) want = "woah";
      if (want !== v.mood && v.moodHeld >= MOOD_HOLD) {
        v.mood = want;
        v.moodHeld = 0;
        v.ballFace.set(want);
      }
      if (Math.abs(a.w) > DIZZY) {
        const t = ROLL * this.clock;
        v.ballEyes.forEach((e, k) => {
          const gaze = BABYLON.Quaternion.FromEulerAngles(EYE_PITCH * Math.sin(t), (k ? -1 : 1) * EYE_YAW * Math.cos(t), 0);
          e.node.rotationQuaternion = gaze.multiply(e.rot);
        });
        return;
      }
      // Where it looks, turned into the tumbling ball's own way up.
      let dx = v.dbx - a.x, dy = v.dby - a.y;
      if (!bumper || Math.hypot(dx, dy) > LOOK) (dx = a.vx), (dy = a.vy);
      const d = Math.hypot(dx, dy) || 1;
      const c = Math.cos(a.a), s = Math.sin(a.a);
      const lx = (dx * c + dy * s) / d, ly = (dy * c - dx * s) / d;
      const f = 1 - Math.exp(-10 * dt);
      v.ballYaw = lerp(v.ballYaw, -EYE_YAW * lx, f);
      v.ballPitch = lerp(v.ballPitch, -EYE_PITCH * ly, f);
      const gaze = BABYLON.Quaternion.FromEulerAngles(v.ballPitch, v.ballYaw, 0);
      for (const e of v.ballEyes) e.node.rotationQuaternion = gaze.multiply(e.rot);
    }
  }

  Object.assign(Juggle, { Mode: JuggleMode, NAME, HOW_TO });
})();
