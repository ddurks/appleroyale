// Big Apple's drawing: the stage side on, the apples, the Big Apple and its
// telegraphs, and the camera (modes/bigapple.js has the rules). Needs
// common.js, arena3d.js, sliceBurst.js and bigapple.js; adds the game to
// window.BigApple.

(function () {
  "use strict";

  const { Rules } = BigApple;
  const { Round, DT, N, LEAD, STAGE, BR, CR, SKY, WAVE_H, pose, waveX, CORE } = Rules;
  const { C } = CORE;
  const FOOT = C.APPLE_FOOT;

  const NAME = "big apple";
  const HOW_TO = "the big apple wants you squashed!\ndodge its slams, hop its shockwaves,\nhold to jump high over its roll";
  const KEYS = "A/D or arrows to move · Space: tap to hop, hold to jump higher";
  const GESTURES = "drag to move · tap to hop · hold and let go to jump high"; // on a touch screen (arena3d.js Stick)
  const { GO_T, OVER_WAIT } = PARTY3D.T;
  const FOV = 0.7;
  const PITCH = 0.1; // the camera, looking down this far (radians)
  const VIEW = { x: 12.6, bottom: -1, top: 11.6 }; // what it keeps in sight (the names under the ground's apples too)
  const Z_BACK = 4; // the telegraphs, behind the apples and the Big Apple
  const BOSS_Z = 1.2; // the Big Apple, a little behind the apples (so one beside it isn't hidden)
  const BOSS_K = (2 * BR) / 1.77; // the Big Apple: apple.glb this many times over (as wide as it crushes)
  // The apples falling in as the round counts in (online3d.js's _fall).
  const FALL_FROM = 10;
  const FALL_G = 40;
  const FALL_GAP = 0.12;
  const FALL_WAIT = 30;
  // The camera shaken as the Big Apple lands, by how hard: a slam, a
  // stomp's hop, the hop to a roll's edge.
  const SHAKE = { slam: 0.06, stomp: 0.035, roll: 0.02 };
  const BUZZ = { slam: 40, stomp: 20, roll: 10 };
  const lerp = (a, b, t) => a + (b - a) * t;
  const RED = new BABYLON.Color3(0.95, 0.12, 0.08);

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
      this.stick = new Stick(canvas, { hold: true });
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
      const [apple] = await Promise.all([BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "apple.glb", scene), this.burst.preload()]);
      this._buildStage();
      this._buildMarks();
      this.apples = Array.from({ length: N }, (_, i) => this._addApple(apple, i));
      this._buildBoss(apple);
      this.canvas.addEventListener("pointerdown", () => this._again());
      window.addEventListener("keydown", (e) => e.code === "KeyR" && this._again());
      this.quality = new Quality([() => this.engine.setHardwareScalingLevel(1.5)]);
      this._newRound();
      await new Promise((r) => scene.executeWhenReady(r));
      window.bigApple = this; // handy for debugging in the console
    }

    // The stage: grass going back from the front, a hill or two behind, a
    // tree trunk at either end, and the platforms as branches between, all
    // plain shapes (few triangles, for phones).
    _buildStage() {
      const scene = this.scene;
      const ground = BABYLON.MeshBuilder.CreateGround("ground", { width: 200, height: 120 }, scene);
      ground.position.z = 58;
      ground.material = Grass.soil(scene);
      ground.isPickable = false;
      const front = BABYLON.MeshBuilder.CreateBox("front", { width: 200, height: 6, depth: 1 }, scene);
      front.position.set(0, -3, -2.5);
      front.material = flatMaterial(scene, "earth", "#5a3a1e");
      front.isPickable = false;
      const hillMat = flatMaterial(scene, "hill", "#3f7a2a");
      [[-30, 70, 40], [25, 80, 55], [0, 110, 70]].forEach(([x, z, r], i) => {
        const hill = BABYLON.MeshBuilder.CreateSphere(`hill${i}`, { diameter: 2 * r, segments: 8 }, scene);
        hill.scaling.y = 0.35;
        hill.position.set(x, -2, z);
        hill.material = hillMat;
        hill.isPickable = false;
      });
      const bark = new BABYLON.StandardMaterial("baBark", scene);
      const tex = new BABYLON.Texture("./assets/bark.png", scene);
      bark.diffuseTexture = tex;
      bark.specularColor = new BABYLON.Color3(0.05, 0.05, 0.05);
      for (const side of [-1, 1]) {
        const trunk = BABYLON.MeshBuilder.CreateCylinder("trunk", { height: 40, diameter: 1.8, tessellation: 10 }, scene);
        trunk.position.set(side * (C.APPLE_X_LIMIT + 1.1), 18, 0.3);
        trunk.material = bark;
        trunk.isPickable = false;
      }
      for (const s of STAGE) {
        if (s.ground) continue;
        const b = BABYLON.MeshBuilder.CreateCylinder("ledge", { height: s.w, diameter: 0.7, tessellation: 10 }, scene);
        b.rotation.z = Math.PI / 2;
        b.position.set(s.x, s.top - 0.35, 0);
        b.material = bark;
        b.isPickable = false;
      }
      this.clouds = new Clouds(scene, { band: () => ({ left: -60, right: 60, bottom: 14, top: 40 }), z: 80, widths: [14, 24], speeds: [0.3, 0.8] });
      this.clouds.scatter();
    }

    // What's drawn on the stage: a shadow under each apple, and the
    // Big Apple's telegraphs (each a red plane just behind the apples,
    // coming up as the moment nears): a slam's column over its mark, a
    // roll's band along the ground as high as it is, a stomp's strip along
    // the ground as high as its waves; the waves themselves, rings standing
    // across the ground; and the puffs of a landing.
    _buildMarks() {
      const scene = this.scene;
      this.shadow = blobShadow(scene);
      this.shadow.isVisible = false;
      const warn = (name) => {
        const mesh = BABYLON.MeshBuilder.CreatePlane(name, { size: 1 }, scene);
        const mat = new BABYLON.StandardMaterial(`${name}Mat`, scene);
        mat.disableLighting = true;
        mat.emissiveColor = RED;
        mat.alpha = 0;
        mesh.material = mat;
        mesh.isPickable = false;
        mesh.setEnabled(false);
        return mesh;
      };
      this.column = warn("slamColumn");
      this.band = warn("rollBand");
      this.strip = warn("stompStrip");
      this.mark = blobShadow(scene); // the slam's shadow on the ground
      this.mark.scaling.setAll(CR / 0.85);
      this.mark.material = this.mark.material.clone("markMat");
      this.mark.setEnabled(false);
      const ring = BABYLON.MeshBuilder.CreateTorus("wave", { diameter: 1.6, thickness: 0.3, tessellation: 16 }, scene);
      const wm = new BABYLON.StandardMaterial("waveMat", scene);
      wm.disableLighting = true;
      wm.emissiveColor = new BABYLON.Color3(1, 0.93, 0.75);
      wm.alpha = 0.85;
      ring.material = wm;
      ring.rotation.z = Math.PI / 2; // (standing across the ground, its hole along x)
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
      const rig = rigApple(this.scene, container, "ba", i);
      const v = {
        i, ...rig,
        face: new Face(rig.root, this.faces, `baFace${i}`),
        shadow: Object.assign(this.shadow.createInstance(`baShadow${i}`), { rotation: new V3(Math.PI / 2, 0, 0) }),
        px: 0, pz: 0, py: 0, turn: 0, hurt: 0, out: false, flat: -1,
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
      this.boss = {
        ...rig,
        face: new Face(rig.root, this.faces, "bigAppleFace"),
        shadow: Object.assign(this.shadow.createInstance("bigAppleShadow"), { rotation: new V3(Math.PI / 2, 0, 0) }),
        spin: 0, x: 0, mood: null, moodT: 0, land: Infinity, at: null,
      };
      this.boss.shadow.scaling.setAll(BR / 0.85);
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

    // A new round, counting in as everyone falls onto the stage.
    // (Online, the server's seed: online3d.js.)
    _newRound(seed = (Math.random() * 2 ** 32) >>> 0) {
      const level = +store.get("appleRoyale.difficulty", "1");
      this.round = new Round(seed, Array.from({ length: N }, (_, i) => (i === 0 ? null : level)));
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
        Object.assign(v, { px: a.x, py: a.y, pz: 0, prevX: a.x, prevY: a.y, hurt: 0, out: false, flat: -1, turn: -0.5 * a.facing });
        v.node.setEnabled(true);
        v.shadow.setEnabled(true);
        v.face.set(null);
        v.squash.scaling.setAll(1);
      });
      Object.assign(this.boss, { spin: 0, mood: null, moodT: 0, land: Infinity, at: null });
      this.boss.face.set("frown");
      this.puffs.hide();
      const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
      if (this.active && !this.online) showBanner(`${NAME}\n${HOW_TO}\n${touch ? GESTURES : KEYS}`, true);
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

    _update(dt) {
      this.clock += dt;
      this.fallT += dt;
      this.clouds.update(dt, 0.6);
      const r = this.round;
      if (this.online) this.online.update(dt); // the server's round (online3d.js); it sets each view's px, py
      else if (this.state !== "left") {
        this.acc += dt;
        while (this.acc >= DT) {
          this.acc -= DT;
          const s = this.stick.read();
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
      this._hud();
      this.tags.update(this.apples.map((v) => (this.active && !v.out && v.node.position.y < 20 ? this.spots[v.i].set(v.node.position.x, v.node.position.y - 0.1, 0) : null)));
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
      if (v.flat >= 0) {
        // Crushed: a pancake a moment, then slices.
        v.flat += dt;
        v.squash.scaling.set(1.7, 0.15, 1.7);
        v.node.position.set(x, Math.max(0, Math.min(y, v.node.position.y)), 0);
        if (v.flat > 0.5) {
          this.burst.burst({ center: new V3(x, Math.max(0.6, y + 0.4), 0), colour: v.colour, ...PARTY3D.BURST });
          v.out = true;
          v.node.setEnabled(false);
          v.shadow.setEnabled(false);
        }
        return;
      }
      v.node.position.set(x, y, 0);
      // Turned three quarters the way it's going, its face to the camera.
      v.turn += (-0.75 * a.facing - v.turn) * (1 - Math.exp(-10 * dt));
      v.yaw.rotation.y = v.turn;
      v.squash.scaling.set(a.scaleX, a.scaleY, a.scaleX);
      // Its shadow on whatever's under it.
      let floor = 0;
      for (const s of STAGE) if (s.top <= y + 0.05 && Math.abs(x - s.x) < s.w / 2 && s.top > floor) floor = s.top;
      v.shadow.position.set(x, floor + 0.03, 0);
      v.shadow.scaling.setAll(Math.max(0.3, 1 - (y - floor) * 0.1));
      v.shadow.setEnabled(y < 25);
      if (v.cone) v.cone.position.y = 2.2 + 0.15 * Math.sin(this.clock * 4);
      // Its face: hurt, winning, worried as the Big Apple comes for it, up high.
      v.hurt -= dt;
      const b = this.bossPose;
      let face = null;
      if (r.over && v.i === r.winner) face = "elated";
      else if (v.hurt > 0) face = "grimace";
      else if (b && (b.harm || b.wind > 0.3) && Math.abs(b.x - x) < CR + 2.5) face = "o";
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
      const p = (this.bossPose = pose(at, t));
      const B = this.boss;
      // Rolling: turned as far as it's gone.
      if (p.rolling) B.spin -= (p.x - B.x) / BR;
      B.x = p.x;
      // Winding up: squashed down, and shaking as it's about to go.
      const wind = at.kind === "stomp" || (at.kind === "roll" && !p.rolling && p.land < Infinity) ? p.wind : 0;
      const sq = 1 - 0.18 * wind * (p.harm || p.rolling ? 0 : 1);
      const shake = wind > 0 && wind < 1 ? 0.08 * wind * Math.sin(this.clock * 50) : 0;
      B.node.position.set(p.x + shake, p.y - BR * (1 - sq), BOSS_Z);
      B.lean.rotation.z = B.spin;
      B.lean.scaling.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
      B.shadow.position.set(p.x, 0.04, BOSS_Z);
      B.shadow.scaling.setAll((BR / 0.85) * Math.max(0.3, 1 - (p.y - BR) * 0.05));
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
        this.puffs.puff(p.x, 0.05, 0.4, BR, BR * (kind === "slam" ? 2 : 1.2), 0.6);
      }
      B.land = p.land;
      this._telegraph(at, p, t);
    }

    _telegraph(at, p, t) {
      const s = t - at.t0;
      const show = (mesh, on, alpha) => {
        mesh.setEnabled(on);
        if (on) mesh.material.alpha = alpha;
      };
      const pulse = (u) => (0.15 + 0.25 * u) * (0.75 + 0.25 * Math.sin(this.clock * (10 + 20 * u)));
      const slam = at.kind === "slam" && s < at.tele + Rules.FALL && !this.round.over;
      show(this.column, slam, pulse(p.wind));
      show(this.mark, slam, 0.25 + 0.35 * p.wind);
      if (slam) {
        this.column.position.set(at.x1, 7, Z_BACK);
        this.column.scaling.set(2 * CR, 16, 1);
        this.mark.position.set(at.x1, 0.05, 0.4);
        this.mark.scaling.setAll((CR / 0.85) * (0.4 + 0.6 * p.wind));
      }
      const roll = at.kind === "roll" && (s < at.tele || p.rolling) && !this.round.over;
      show(this.band, roll, p.rolling ? 0.35 : 0.1 + pulse(p.wind));
      if (roll) {
        this.band.position.set(0, BR, Z_BACK);
        this.band.scaling.set(2 * C.APPLE_X_LIMIT + 2, 2 * BR, 1);
      }
      const stomp = at.kind === "stomp" && s < at.tele + (at.n - 1) * Rules.STOMP_GAP + 0.2 && !this.round.over;
      show(this.strip, stomp, pulse(p.wind));
      if (stomp) {
        this.strip.position.set(0, WAVE_H / 2, Z_BACK);
        this.strip.scaling.set(2 * C.APPLE_X_LIMIT + 2, WAVE_H, 1);
      }
      // The waves on their way (at the same time as the Big Apple).
      const waves = this.round.waves.filter((w) => t >= w.t0 && Math.abs(waveX(w, t)) < Rules.WAVE_END);
      this.waveMeshes.forEach((mesh, k) => {
        const w = waves[k];
        mesh.setEnabled(!!w);
        if (w) {
          mesh.position.set(waveX(w, t), 0.1, 0);
          const grow = Math.min(1, (t - w.t0) / 0.15);
          mesh.scaling.set(grow, grow, grow);
        }
      });
    }

    // The camera: fixed, side on, back far enough to see the whole stage
    // (its width, its top platform) on this screen; shaken by landings.
    _aim(dt) {
      const cam = this.camera;
      const aspect = this.engine.getAspectRatio(cam);
      const tanV = Math.tan(FOV / 2);
      const halfH = (VIEW.top - VIEW.bottom) / 2;
      const D = Math.max(halfH / tanV, VIEW.x / (tanV * aspect));
      const cy = (VIEW.top + VIEW.bottom) / 2;
      // On a tall screen there's sky to spare: the stage kept to the lower part of it.
      const spare = D * tanV - halfH;
      cam.position.set(0, cy + spare * 0.8 + D * Math.sin(PITCH), -D * Math.cos(PITCH));
      cam.rotation.set(PITCH, 0, 0);
      this.camFx.apply(cam, dt, this.clock);
    }
  }

  Object.assign(BigApple, { Mode: BigAppleMode, NAME, HOW_TO });
})();
