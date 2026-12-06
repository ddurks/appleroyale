// ═══════════════════════════════════════════════════════════════════════
// Apple Royale – battle royale of apples (you + bots)
// Babylon.js renderer over the game core (core.js).
//
// The screen scrolls up. Stay above the thick fog. Last apple wins.
//   • Bounce into another apple  → you bounce off each other.
//   • Land on another apple's HEAD → you bounce up; they get squished and
//     knocked down through a branch.
//
// core.js owns the rules and advances in fixed 1/60 s steps; this file feeds
// it inputs (yours, and the bots' from bots.js) and draws it, interpolating
// between steps so motion stays smooth at any frame rate.
// ═══════════════════════════════════════════════════════════════════════

// Needs common.js, logo.js, grass.js, sliceBurst.js, core.js, net.js, bots.js,
// arena3d.js.
//
// This file holds the shared constants, InputManager, and Game's
// constructor, init, lobby, round, main loop and camera. The rest of Game
// is split over classic scripts that share this top-level scope:
//   royale-views.js   (before this file) RoyaleBranch, AppleView, Trophy, ColumnDepth
//   royale-menu.js    title, menus, the fall and rise, solo games
//   royale-online.js  rooms, the clouds, Branch Climber's snapshots and prediction
//   royale-hud.js     shake, charge ring, colours, names, labels, status, tree column
// The last three add their methods with Object.assign(Game.prototype, ...).
// A top-level name may be declared in only one of these files.

const { C, Round } = APPLE_CORE;
const {
  DT, CAMERA_HALF_HEIGHT, NUM_APPLES, APPLE_FOOT, APPLE_X_LIMIT, JUMP_IMPULSE,
  STOMP_BOUNCE, STOMP_PUSH_DOWN, SCENE_GRAVITY, LOBBY_CAM_Y, LOBBY_GROUND_Y, VIEW_HEIGHT,
} = C;

// ─── Tuning Constants (presentation; the rules live in core.js) ──────

const LOBBY_TIME = 8; // seconds to mill about before the round starts
const GO_BANNER_TIME = 0.6; // "GO!" stays up this long after the countdown

// The server's message format (its engine.ts PROTOCOL): checked along with
// the rules, so a page that speaks an older one is told to reload.
const NET_PROTOCOL = 8;

// Horizontal camera follow, for narrow screens (_updateCameraX).
const CAM_FOLLOW_EDGE = 12; // keep the view within ±this many world units horizontally
const CAM_FOLLOW_LERP = 5; // follow smoothing

// Bot brains (bots.js, trained in bots/) read the round as their `world`.
const BOT_START_JITTER = 0.7; // each bot reacts to "GO!" up to this late, so they don't all launch on one frame
const BOT_TIERS = [
  { name: "Easy", level: 0 },
  { name: "Normal", level: 0.3 },
  { name: "Hard", level: 0.6 },
];
const DIFFICULTY_KEY = "appleRoyale.difficulty";
// The multiplayer games: Royale (core.js) and the 3D party games
// (arena3d.js, modes/*.js).
const MODES = [{ id: "royale", name: "Branch Climber" }];
const MODE_KEY = "appleRoyale.mode";
const games = () => [...MODES, ...PARTY3D.list];
// Every game, in the order the page and the server (its games.ts) list them
// when they compare rules; ONLINE_GAMES: Royale, and each 3D game with an
// `online` part (online3d.js).
const GAME_ORDER = ["royale", "stump", "timber", "vine", "bigapple", "balance", "copterclash", "juggle"];
const RULES_DIGESTS = {}; // each online game's rules fingerprint, once worked out (_goOnline)
const ONLINE_GAMES = GAME_ORDER.filter((id) => id === "royale" || PARTY3D.list.some((m) => m.id === id && m.online));
const LOBBY_SKY_TOP = -6; // about where the tree's leaves begin, over the lobby
// The lobby's grass (grass.js).
const LOBBY_GRASS_PER = 110; // blades to a unit of ground each way
const LOBBY_GRASS_MOST = 40000;
const LOBBY_GRASS_BEHIND = 44; // blades to a unit along the row behind the apples
const APPLE_BODY = 1.7; // how tall an apple stands, without its stem
const LOBBY_GRASS_REACH = 32; // at most this far either side of the middle
// A tall screen's room over and under the play (_buildTall).
const TALL_STATES = ["lobby", "transition", "countdown", "playing", "over"];
const TALL_FOG = [0.3, 5]; // fog starts just outside the play and reaches full opacity
const TALL_FOG_IN = 0.8; // seconds it takes to come in, or go
const TALL_NEAR_MORE = 1; // the lobby's grass under the play goes on this far past the bottom of the screen (for a shake)
const TALL_NEAR_Z = -3; // its ground, in front of the apples (one falling out goes behind it)
const TALL_NEAR_GROW = 2; // its blades at the bottom of the screen this much bigger again than at the top
// The fog: the sky's colour, none at fade.x up to all at fade.y, times
// fade.z; and down from low.x to low.y, times low.z.
BABYLON.Effect.ShadersStore.tallFogVertexShader = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
varying float vY;
void main() {
  vec4 p = world * vec4(position, 1.0);
  vY = p.y;
  gl_Position = viewProjection * p;
}`;
BABYLON.Effect.ShadersStore.tallFogFragmentShader = `
precision highp float;
uniform vec3 sky;
uniform vec3 fade;
uniform vec3 low;
varying float vY;
void main() {
  gl_FragColor = vec4(sky, max(fade.z * smoothstep(fade.x, fade.y, vY), low.z * (1.0 - smoothstep(low.y, low.x, vY))));
}`;
// Clouds (common.js Clouds) in the sky over the treetop and the lobby's.
const CLOUD_W = [2.5, 9]; // world-unit widths, farthest (lowest) to nearest (highest)
const CLOUD_SPEED = [0.35, 1.5]; // units/s, likewise
const NAME_KEY = "appleRoyale.name";
const TOUCH_QUERY = matchMedia("(hover: none) and (pointer: coarse)"); // (it keeps itself up to date: asked once, not each frame)
const isTouch = () => TOUCH_QUERY.matches;
// What to do, in Royale's lobby: the gestures (arena3d.js Stick), or the keys.
const HOW_TO = () =>
  isTouch() ? `${Tilt.live ? "tilt" : "◀ ▶"} to move · tap to jump, hold to charge` : "A/D move · Space jump, hold to charge";

// A key pressed while typing in the name box.
const typing = (e) => e.target && e.target.tagName === "INPUT";

// ─── InputManager ────────────────────────────────────────────────────

class InputManager {
  constructor() {
    this.left = false;
    this.right = false;
    // Space (or ↑ or W) is the one action button: tap = jump, hold then
    // release = charged jump, press in the air = ground-pound (see core.js
    // Apple.step).
    this._held = new Set(); // keys down, so letting go of ← doesn't let go of A
    this._jumpReq = false;
    this._jumpHeld = false;
    this._restartReq = false;

    const keys = new Set([
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "KeyA",
      "KeyD",
      "KeyW",
      "Space",
      "KeyR",
    ]);

    window.addEventListener("keydown", (e) => {
      if (typing(e)) return;
      if (keys.has(e.code)) e.preventDefault();
      this._key(e.code, true);
    });
    window.addEventListener("keyup", (e) => this._key(e.code, false));

    // The pad (arena3d.js Stick): tilt (or ◀ ▶) to move, a finger anywhere
    // the button, as Space. A touch also restarts a finished round.
    const canvas = document.getElementById("renderCanvas");
    this.stick = new Stick(canvas, { arrows: true });
    canvas.addEventListener("pointerdown", () => (this._restartReq = true));
  }

  _key(code, down) {
    if (down) this._held.add(code);
    else this._held.delete(code);
    const held = (...codes) => codes.some((c) => this._held.has(c));
    this.left = held("ArrowLeft", "KeyA");
    this.right = held("ArrowRight", "KeyD");
    const jump = held("Space", "ArrowUp", "KeyW");
    if (jump && !this._jumpHeld) this._jumpReq = true;
    this._jumpHeld = jump;
    if (code === "KeyR" && down) this._restartReq = true;
  }

  // One step's input for the core. The action button counts as held this
  // step if it was pressed since the last one, so a tap shorter than a step
  // still registers (as a press, then a release next step).
  sample() {
    const s = this.stick.read();
    const button = this._jumpHeld || this._jumpReq || s.button;
    this._jumpReq = false;
    const keys = (this.right ? 1 : 0) - (this.left ? 1 : 0);
    return { move: keys || s.x, button };
  }
  consumeRestart() {
    const v = this._restartReq;
    this._restartReq = false;
    return v;
  }
}


// ─── Game ────────────────────────────────────────────────────────────

class Game {
  constructor(canvas) {
    this.engine = new BABYLON.Engine(canvas, true);
    Object.assign(this, makeScene(this.engine));
    this.input = new InputManager();

    this.round = null; // the core round (core.js); also the bots' `world`
    this.views = []; // AppleView per core apple
    this.branchViews = new Map(); // core branch id → RoyaleBranch
    this.brains = []; // per apple: (apple) → input, or null for you

    this.t = 0;
    this.acc = 0; // time not yet stepped through the core
    this.state = "loading";
    this.humanIdx = Math.floor(NUM_APPLES / 2);

    this.hud = document.getElementById("hud");

    this.shakeAmp = 0;
    this.shakeT = 0; // seconds since the current shake started
    this.shakeKind = "hit";
    this.shakeOff = { x: 0, y: 0 }; // applied to the camera for this frame only
    this.difficulty = 1; // Normal
    const d = store.get(DIFFICULTY_KEY);
    if (d !== null && BOT_TIERS[+d]) this.difficulty = +d;
    this.pick = "random"; // the lobby's choice: "random", or one of games()
    if (games().some((m) => m.id === store.get(MODE_KEY))) this.pick = store.get(MODE_KEY);
    this.mode = "royale"; // the game being played, of games()
    this.online = null; // online state while connected (see _goOnline)
    // A friend's room to join as soon as the page is ready (?room=CODE).
    this.invite = (new URLSearchParams(location.search).get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null;
    // (?fresh: an out-of-date page's reload, done; not kept in the address.)
    const here = new URL(location.href);
    if (here.searchParams.has("fresh")) here.searchParams.delete("fresh"), history.replaceState(null, "", here);
    this.solos = {}; // the solo and 3D party games built so far, by id (_buildSolo)
    this.logoIn = null; // how far the logo has faded in (_fadeLogoIn); null once it's all there
    window.addEventListener("keydown", (e) => {
      if (typing(e)) return;
      if (this.state === "title") {
        if (e.code === "Enter" || e.code === "KeyM") this._openSelect("multi");
        if (e.code === "KeyS") this._openSelect("single");
      } else if (this.state === "select") {
        const m = /^Digit([1-3])$/.exec(e.code);
        if (m) this._setDifficulty(+m[1] - 1);
        const main = document.querySelector("#online [data-game]"); // Apple Royale online
        if (e.code === "Enter" && this.selectKind === "multi" && main && !main.disabled) this._pickGame(main.dataset.game, main);
        if (e.code === "Escape") this._backSelect();
        return;
      } else if (e.code === "Escape") this._menu();
      // In the clouds: 1, 2 or 3 votes for that game.
      const m = /^Digit([1-3])$/.exec(e.code);
      if (m && this.state === "clouds") this._vote(+m[1] - 1);
    });
    // The title menu: Multiplayer or Single player.
    document.getElementById("title").addEventListener("click", (e) => {
      const el = e.target.closest("[data-act]");
      if (el && this.state === "title") this._openSelect(el.dataset.act);
    });
    // The choice of game: online, one to practice, random, or back.
    document.getElementById("games").addEventListener("click", (e) => {
      if (this.state !== "select") return;
      const el = e.target.closest("[data-game], [data-solo]");
      if (!el || el.disabled) return;
      if (el.dataset.solo) this._playSolo(el.dataset.solo, el);
      else if (el.dataset.game === "back") this._backSelect();
      else this._pickGame(el.dataset.game, el);
    });
    document.getElementById("games").addEventListener("keydown", (e) => {
      if (e.target.id === "code" && e.key === "Enter") this._pickGame("join", e.target);
    });
    this.roomPanels = new RoomPanels({
      games: games().filter((m) => ONLINE_GAMES.includes(m.id)),
      colour: cssColour,
      inviteUrl: (code) => this._inviteUrl(code),
      onPick: (id) => this.online?.net.pick(id),
      onStart: () => this.online?.net.startNow(),
      onInvite: (share) => this._invite(share),
      onVote: (i) => this._vote(i),
    });
    // The bots, on the multiplayer screen.
    document.getElementById("tiers").addEventListener("click", (e) => {
      const el = e.target.closest("[data-tier]");
      if (el) this._setDifficulty(+el.dataset.tier);
    });
    // Keep the HUD buttons' activation keys out of the game controls.
    this.menuBtn = document.getElementById("menuBtn");
    document.getElementById("gameControls").addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") e.stopPropagation();
    });
    this.menuBtn.addEventListener("click", () => this._menu());
    const tiltReset = document.getElementById("tiltReset");
    tiltReset.addEventListener("click", () => {
      Tilt.calibrate();
      tiltReset.blur();
    });
    document.getElementById("netState").addEventListener("click", (e) => {
      e.currentTarget.blur(); // (Space should jump, not press it again)
      this._retryNet();
    });

    // Tilt steers the games steered across on a touch screen; where it
    // can't, ◀ ▶ (arena3d.js Stick). iOS asks from a tap only: the page's
    // first, and again as a game is picked (_pickGame), if not yet allowed.
    Tilt.on = isTouch();
    if (Tilt.on) window.addEventListener("touchend", () => Tilt.ask(), { once: true });

    // Your apple's colour: the arrows either side of it on the multiplayer screen.
    this.colour = appleColour();
    document.getElementById("me").addEventListener("click", (e) => {
      const el = e.target.closest("[data-step]");
      if (!el || this.state !== "select") return;
      this._setColour(this.colour + +el.dataset.step);
      el.classList.remove("pop");
      void el.offsetWidth; // (again from the start, pressed quickly)
      el.classList.add("pop");
    });
    this._showColour();
    // An easter egg: the title's apple, tapped, takes the next colour.
    window.addEventListener("click", (e) => {
      if (this.state !== "title" || !this.logo || e.target.closest("button, input, a") || !this.logo.hit(e.clientX, e.clientY)) return;
      this._setColour(this.colour + 1);
      this.logo.poke();
    });

    // Your name: on the multiplayer screen; shown under your apple.
    this.playerName = store.get(NAME_KEY, "");
    this.nameEl = document.getElementById("name");
    if (this.nameEl) {
      this.nameEl.value = this.playerName;
      this.nameEl.addEventListener("input", () => this._setPlayerName(this.nameEl.value));
      this.nameEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === "Escape") this.nameEl.blur();
      });
    }
    this.labels = null; // each apple view's name (arena3d.js NameTags, made with the scene's first)

    window.royale = this; // handy for debugging in the console

    this._init().then(() => {
      this.fader = new Fader(this.engine);
      this.trophy = new Trophy(this.engine); // (royale-views.js) over any game you've won
      this.quality = new Quality([() => this.engine.setHardwareScalingLevel(1.5)]); // fewer pixels, on a device struggling to keep up
      // One loop for the page: the title and Royale, or the solo game; over
      // either, the fader.
      this.engine.runRenderLoop(() => {
        const raw = this.engine.getDeltaTime() / 1000;
        // A 60 Hz frame (give or take the clock's jitter) is one step
        // exactly: else a game's steps, lined up with the screen's frames
        // (as they come, starting smoothly), go 0 or 2 a frame by the
        // jitter, and a quick flick's end is never read.
        const dt = Math.abs(raw - DT) < 0.002 ? DT : Math.min(raw, 0.05);
        this.frameTime = raw; // (online inputs keep to the real clock: a slow frame's lost time would lose them)
        const solo = this.solo;
        if (!this.columnBuilding) (solo || this).quality.update(raw); // (the tree's arrival isn't the device struggling)
        this.fader.update(dt);
        this._updateNet();
        const over = () => {
          this.trophy.render(dt, PARTY3D.won);
          this.fader.render();
        };
        // Royale's pad, while it's Royale being played.
        const steer = !solo && document.body.classList.contains("royale");
        if (steer !== this.input.stick.on) this.input.stick.enable(steer);
        const soloTilt = solo && (solo === this.solos.flight || solo === this.solos.maze || (solo.stick?.on && solo.stick.tilt));
        const showTiltReset = Tilt.live && (steer || !!soloTilt);
        if (tiltReset.hidden === showTiltReset) tiltReset.hidden = !showTiltReset;
        if (solo) solo.frame(dt, over);
        else {
          this._update(dt);
          this.scene.render();
          over();
        }
      });
      window.addEventListener("resize", () => {
        this.engine.resize();
        this._updateOrtho();
        if (this.solo && this.solo.resize) this.solo.resize();
      });
      if (this.invite) this._pickOnline("join", document.querySelector('#rooms [data-game="join"]'));
    });
  }

  _updateOrtho() {
    if (!this.camera) return;
    const aspect = this.engine.getAspectRatio(this.camera);
    if (this.state === "clouds" || this.sky?.watch) return this._skyOrtho(aspect); // (or watched, behind Multiplayer)
    // Narrow (portrait) screens zoom out until the play width fits, the
    // play (the floor to the ceiling, CAMERA_HALF_HEIGHT either side of
    // camera.y) in the middle of the screen, the sky's fog over and under
    // it (_updateTall).
    const halfW = Math.max(CAMERA_HALF_HEIGHT * aspect, CAM_FOLLOW_EDGE);
    const halfH = halfW / aspect;
    this.camera.orthoTop = halfH;
    this.camera.orthoBottom = -halfH;
    this.camera.orthoLeft = -halfW;
    this.camera.orthoRight = halfW;
    if (this.round) this.round.fillAhead = this._fillAhead();
  }

  // Build branches far enough ahead to fill this screen's view.
  _fillAhead() {
    return Math.max(VIEW_HEIGHT, CAMERA_HALF_HEIGHT + this.camera.orthoTop) + 6;
  }

  // A tall screen's room over and under the play (_updateOrtho): the
  // sky's fog, thickening from just over the ceiling (as Apple Copter's
  // SkyFade), so what's drawn there has no hard ends. Under it: in the
  // lobby, the lobby's grass on down the screen, nearer and bigger the
  // lower it is; once the round climbs, that's left behind on the ground
  // and the fog comes in under the floor too, the play in the sky.
  _buildTall() {
    const scene = this.scene;
    const fog = BABYLON.MeshBuilder.CreatePlane("tallFog", { size: 400 }, scene);
    const mat = new BABYLON.ShaderMaterial("tallFog", scene, "tallFog", { attributes: ["position"], uniforms: ["world", "viewProjection", "sky", "fade", "low"], needAlphaBlending: true });
    mat.setColor3("sky", SKY);
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    fog.material = mat;
    fog.isPickable = false;
    fog.renderingGroupId = 2;
    this.tall = { fog, mat, w: 0, lw: 0, fade: new V3(), low: new V3(), near: null, depth: 0 };
    scene.onBeforeRenderObservable.add(() => this._updateTall(this.engine.getDeltaTime() / 1000));
  }

  _updateTall(dt) {
    const t = this.tall;
    const cam = this.camera;
    const room = this.state === "clouds" ? 0 : -cam.orthoBottom - CAMERA_HALF_HEIGHT; // over and under the play, each
    if (room > 0.3 && Math.abs(room + TALL_NEAR_MORE - t.depth) > 0.5) this._sowNear(room + TALL_NEAR_MORE);
    const steady = { x: cam.position.x - this.shakeOff.x, y: cam.position.y - this.shakeOff.y };
    // The fog, in Branch Climber (not the title, the clouds or the way up).
    const on = room > 0.3 && TALL_STATES.includes(this.state) ? 1 : 0;
    t.w += Math.sign(on - t.w) * Math.min(Math.abs(on - t.w), Math.min(dt, 0.05) / TALL_FOG_IN);
    const under = on && this.state !== "lobby" ? 1 : 0; // (and under the floor once off the ground)
    t.lw += Math.sign(under - t.lw) * Math.min(Math.abs(under - t.lw), Math.min(dt, 0.05) / TALL_FOG_IN);
    t.fog.setEnabled(t.w > 0);
    const ceil = steady.y + CAMERA_HALF_HEIGHT, floor = steady.y - CAMERA_HALF_HEIGHT;
    t.fog.position.set(steady.x, steady.y, cam.position.z + 1);
    t.mat.setVector3("fade", t.fade.set(ceil + TALL_FOG[0], ceil + TALL_FOG[1], t.w));
    t.mat.setVector3("low", t.low.set(floor - TALL_FOG[0], floor - C.FLOOR_FOG_DEPTH, Math.min(t.w, t.lw)));
    // The grass, on the lobby's ground (left there as the round climbs).
    if (!t.near) return;
    t.near.root.position.set(steady.x, LOBBY_CAM_Y - CAMERA_HALF_HEIGHT, 0);
    t.near.root.setEnabled(room > 0.3 && this.state !== "clouds");
    t.near.grass.update(dt, 1.2 + 0.8 * Math.sin(0.3 * this.t));
  }

  // The grass under the play, `depth` of it down from its top (0 in its
  // root), with its ground behind (grass.js).
  _sowNear(depth) {
    const t = this.tall;
    if (t.near) {
      t.near.root.dispose(false, true);
      t.near.grass.dispose();
    }
    const scene = this.scene;
    const root = new BABYLON.TransformNode("tallNear", scene);
    const W = 2 * (CAM_FOLLOW_EDGE + 2);
    const soil = BABYLON.MeshBuilder.CreatePlane("tallSoil", { width: W, height: depth }, scene);
    soil.material = Grass.soil(scene, "tallSoil");
    soil.position.set(0, -depth / 2, TALL_NEAR_Z);
    soil.parent = root;
    soil.isPickable = false;
    soil.renderingGroupId = 2;
    // Blades bigger (nearer) the lower down, as many fewer to a unit.
    const tries = Math.round(LOBBY_GRASS_PER * W * depth);
    const blades = new Float32Array(16 * tries);
    let n = 0;
    for (let i = 0; i < tries; i++) {
      const down = Math.random(); // 0 at the top, 1 at the bottom
      const k = 1 + TALL_NEAR_GROW * down;
      if (Math.random() * k * k > 1) continue;
      const tall = (0.6 + 0.6 * Math.random()) * k;
      Grass.blade(blades, n++, (Math.random() - 0.5) * W, 0.6 * Math.random() - 0.2 - down * depth - tall, TALL_NEAR_Z - 0.2 - 3 * down, (0.14 + 0.1 * Math.random()) * k, tall);
    }
    const grass = new Grass(scene, blades.slice(0, 16 * n));
    grass.mesh.parent = root;
    grass.mesh.renderingGroupId = 2;
    t.near = { root, grass };
    t.depth = depth;
  }


  async _init() {
    const scene = this.scene;
    // The title's models, fetched side by side (each still put to use in
    // turn below). The tree comes after the title's up (_columnReady).
    const [appleLoad, titleLoad] = ["apple", "title"].map((n) => BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", `${n}.glb`, scene));
    const slices = typeof window.AppleSliceBurstEffect === "function" && new window.AppleSliceBurstEffect(scene);
    const slicesLoad = slices && slices.preload();

    this.camera = new BABYLON.FreeCamera("cam", new V3(0, 0, -18), scene);
    this.camera.setTarget(new V3(0, 0, 0));
    this.camera.minZ = 0.1;
    this.camera.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
    this._updateOrtho();
    this._buildTall();

    this.appleContainer = await appleLoad;
    const titleWords = await titleLoad;
    this.faceTextures = loadFaces(scene, LOGO_FACES.filter((f) => !FACES.includes(f)));
    if (slices) {
      this.sliceBurst = slices;
      await slicesLoad;
    }

    // After animations, so the eyes override the animated bones.
    scene.onAfterAnimationsObservable.add(() => {
      const dt = this.engine.getDeltaTime() / 1000;
      for (const v of this.views) v.updateEyes(dt);
      if (this.lobbyClouds) this.lobbyClouds.update(dt);
      this._updateCharge();
      this._updateColumn(dt);
      if (this.lobbyGrass) this.lobbyGrass.update(dt, 1.2 + 0.8 * Math.sin(0.3 * this.t)); // a breeze, rising and falling (the apples stand in it: it doesn't part round them)
    });

    this.logo = new Logo(scene, this.camera, titleWords, this.appleContainer, this.faceTextures, () => this._logoBand());
    paintApple(this.logo.apple.node, this.colour);
    this._buildCrown();
    // Clouds over the treetop (the title, and the fall from it), from the
    // treetop up to the top of the title's view, so the fall carries them
    // away; and clouds in the lobby's sky, behind the trunk.
    const sides = () => ({ left: this.camera.position.x + this.camera.orthoLeft, right: this.camera.position.x + this.camera.orthoRight });
    const cloudsAt = (z, band) => new Clouds(scene, { z, band, widths: CLOUD_W, speeds: CLOUD_SPEED, margin: 0.5 });
    this.clouds = cloudsAt(19, () => {
      const bottom = this.crown.position.y;
      return { ...sides(), bottom, top: bottom + 1 + this.camera.orthoTop - this.camera.orthoBottom };
    });
    this.clouds.show(false);
    this.lobbyClouds = cloudsAt(130, () => ({ ...sides(), bottom: LOBBY_GROUND_Y, top: LOBBY_SKY_TOP }));
    this.lobbyClouds.show(true);
    this.lobbyClouds.scatter();
    const kind = this.invite ? "multi" : { "/singleplayer": "single", "/multiplayer": "multi" }[location.pathname];
    this._showTitle();
    if (kind) this._openSelect(kind, true); // opened at that choice of game's address

    // Then the tree, not needed till a game's picked (_pickGame waits for
    // it): its own model, Draco decoder and bark and leaf pictures. And the
    // platforms' bark (replaced by the tree's own in _buildColumn).
    const bark = new BABYLON.StandardMaterial("barkWood", scene);
    bark.diffuseTexture = new BABYLON.Texture("./assets/bark.webp", scene);
    bark.specularColor = BABYLON.Color3.Black();
    this.branchMats = { platform: bark };
    this._columnReady().catch(() => {}); // (failed, the game picked asks again, and says so)
  }


  // ── Lobby ──────────────────────────────────────────────────────────

  // Tear down the previous round / lobby.
  _clearRound() {
    this._disposeLobby();
    this._disposeSky();
    for (const v of this.views) v.dispose();
    for (const bv of this.branchViews.values()) bv.dispose();
    this.views = [];
    this.branchViews.clear();
    this._clearLabels();
  }

  _clearLabels() {
    if (this.labels) this.labels.hideFrom(0);
  }

  // A local lobby, for Royale.
  _startLobby() {
    this._hideTitle();
    this.crown.setEnabled(false); // the tree goes on up for ever (the fall from the title puts its top back: _beginDescent)
    this._clearRound();
    this._queueNext();

    this.round = new Round({ seed: (Math.random() * 2 ** 32) >>> 0, fillAhead: this._fillAhead() });
    this.state = "lobby";
    this.lobbyTimer = LOBBY_TIME;
    this.goTimer = 0;
    this.acc = 0;

    this._buildLobby();

    const spread = APPLE_X_LIMIT - 1.5;
    const xs = [];
    for (let i = 0; i < NUM_APPLES; i++) xs.push(-spread + Math.random() * (2 * spread));
    this.round.startLobby(xs);
    for (let i = 0; i < NUM_APPLES; i++) {
      const v = new AppleView(this, i, i === this.humanIdx);
      v.attachModel(this.appleContainer);
      this.views.push(v);
    }
    this.brains = this.views.map((v) => (v.isHuman ? null : lobbyWanderer()));

    this.camera.position.set(0, LOBBY_CAM_Y, -18);
    this.prevCamY = this.round.cameraY;
    this.setBanner("");
    this._updateHUD();
  }

  _buildLobby() {
    const scene = this.scene;
    const root = new BABYLON.TransformNode("lobbyRoot", scene);
    this.lobbyRoot = root;

    const groundH = 40;
    const ground = BABYLON.MeshBuilder.CreatePlane(
      "lobbyGround",
      { width: 140, height: groundH },
      scene,
    );
    ground.parent = root;
    ground.position.set(0, LOBBY_GROUND_Y - groundH / 2, 2.7);
    ground.isPickable = false;
    const gmat = new BABYLON.StandardMaterial("lobbyGroundMat", scene);
    gmat.diffuseColor = BABYLON.Color3.FromHexString(GRASS_SOIL);
    gmat.emissiveColor = gmat.diffuseColor.scale(0.3);
    gmat.specularColor = BABYLON.Color3.Black();
    ground.material = gmat;

    // Grass (grass.js), seen side on. In front of the apples, tips no
    // higher than the ground they stand on, lower blades nearer so they
    // overlap as a lawn does; behind them a row on the top of the green,
    // so the ground reads as having depth.
    const cam = this.camera;
    const depth = LOBBY_GROUND_Y - (LOBBY_CAM_Y - CAMERA_HALF_HEIGHT); // of ground over the floor (under it, a tall screen's grass: _buildTall)
    const reach = Math.min(LOBBY_GRASS_REACH, cam.orthoRight + 3);
    const count = Math.round(Math.min(LOBBY_GRASS_MOST, LOBBY_GRASS_PER * 2 * reach * Math.max(depth, 1)));
    const behind = Math.round(LOBBY_GRASS_BEHIND * 2 * reach);
    const blades = new Float32Array(16 * (count + behind));
    for (let i = 0; i < behind; i++) {
      Grass.blade(blades, count + i, (2 * Math.random() - 1) * reach, LOBBY_GROUND_Y - 0.05, 1.2 + 1.3 * Math.random(), 0.14 + 0.1 * Math.random(), APPLE_BODY * (0.4 + 0.27 * Math.random()));
    }
    for (let i = 0; i < count; i++) {
      const tall = 0.6 + 0.6 * Math.random();
      const down = Math.random(); // 0 just under the top of the green, 1 at the bottom of the view
      const root = LOBBY_GROUND_Y - tall - down * Math.max(0, depth + 0.2 - tall);
      Grass.blade(blades, i, (2 * Math.random() - 1) * reach, root, -1.2 - 1.3 * down, 0.14 + 0.1 * Math.random(), tall);
    }
    this.lobbyGrass = new Grass(scene, blades);
    this.lobbyGrass.mesh.renderingGroupId = 2;

  }

  _disposeLobby() {
    if (this.lobbyRoot) {
      this.lobbyRoot.dispose(false, true);
      this.lobbyRoot = null;
    }
    if (this.lobbyGrass) this.lobbyGrass.dispose();
    this.lobbyGrass = null;
  }

  // Lobby over: everyone is carried up into the tree, and every bot gets a
  // fresh brain at the chosen difficulty.
  _beginTransition() {
    this.state = "transition";
    this.round.beginTransition();
    const level = BOT_TIERS[this.difficulty].level;
    this.brains = this.views.map((v) => {
      if (v.isHuman) return null;
      const brain = APPLE_BOT.create(Math.random, { level });
      const delay = Math.random() * BOT_START_JITTER;
      return (a) => (this.round.roundTime < delay ? undefined : brain.act(a, this.round));
    });
  }

  // ── Main loop ────────────────────────────────────────────────────

  _update(dt) {
    if (this.state === "loading") return;
    this.t += dt;
    if (this.state === "title" || this.state === "select") {
      if (this.sky) this._updateSky(dt); // (the clouds watched, behind Multiplayer)
      else {
        this._placeCrown(); // the view's size may have changed
        this.clouds.update(dt);
      }
      this.logo.update(dt);
      this._fadeLogoIn(dt);
      this._fadeLogoOut(dt);
      return;
    }
    if (this.state === "ascent") {
      this._advanceAscent(dt);
      return;
    }
    const fallY = this._advanceDescent(dt);
    // Take last frame's shake off so the camera follow sees the steady camera.
    this.camera.position.x -= this.shakeOff.x;
    this.camera.position.y -= this.shakeOff.y;
    this.shakeOff.x = this.shakeOff.y = 0;
    if (this.online) {
      if (this.state === "clouds") this._updateSky(dt);
      else this._updateOnline(dt, fallY);
      return;
    }

    // Step the core in fixed steps; draw in between.
    this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= DT && this.state !== "over") {
      this.acc -= DT;
      this._tick();
    }
    const alpha = this.state === "over" ? 1 : this.acc / DT;

    if (this.state === "over" && this.input.consumeRestart()) {
      this._again();
      return;
    }

    const r = this.round;
    this.camera.position.y = fallY ?? this.prevCamY + (r.cameraY - this.prevCamY) * alpha;
    this.ceilingY = r.scrollY + r.ceiling; // the core's ceiling (+ the apple's top)
    for (const v of this.views) v.render(dt, alpha);
    this._syncBranches(alpha);
    this._updateCameraX(dt);

    // In the lobby, what to do.
    const how = r.phase === "lobby" && !this.descent ? `${MODES[0].name}\n${HOW_TO()}` : "";
    if (how !== this.howShown) this.setBanner(how, !!how);
    if (r.phase === "countdown") this.setBanner(String(Math.max(1, Math.ceil(r.countdown))));
    else if (this.goTimer > 0) {
      this.goTimer -= dt;
      this.setBanner(this.goTimer > 0 ? "GO!" : "");
    }

    this._updateShake(dt);
    this._updateBgScroll();
    this._updateLabels();
    this._updateHUD();
  }

  // One core step: inputs in, events out.
  _tick() {
    const r = this.round;
    for (const v of this.views) v.savePrev();
    for (const bv of this.branchViews.values()) bv.savePrev();
    this.prevCamY = r.cameraY;

    // The lobby's countdown, and your input, wait for the fall from the title.
    if (this.state === "lobby" && !this.descent) {
      this.lobbyTimer -= DT;
      if (this.lobbyTimer <= 0) this._beginTransition();
    }
    const yours = this.descent ? { move: 0, button: false } : this.input.sample();
    const events = r.step((a) => {
      const brain = this.brains[a.index];
      return brain ? brain(a) : yours;
    });
    for (const e of events) this._onEvent(e);
  }

  _onEvent(e) {
    if (e.type === "stomp") {
      this.views[e.upper].onStomper(e.pound);
      this.views[e.lower].onStomped(e.pound);
    } else if (e.type === "out") {
      this.views[e.i].eliminate();
    } else if (e.phase === "countdown") {
      this.state = "countdown";
      this._disposeLobby();
    } else if (e.phase === "playing") {
      this.state = "playing";
      this.goTimer = GO_BANNER_TIME;
    } else if (e.phase === "over") {
      this.state = "over";
      this.goTimer = 0; // (its "GO!" running out mustn't clear these words)
      this.input.consumeRestart(); // drop a stale press/tap from mid-round
      const w = this.views[this.round.winner];
      const msg = !w ? "Draw" : w.isHuman ? "you win" : `${this._nameOf(w.index)} wins`;
      this.setBanner(wonWords(msg)); // (yours: the trophy, arena3d.js showBanner)
    }
  }

  // Keep one bark mesh per core branch (the lobby ground is drawn as grass).
  _syncBranches(alpha) {
    const live = (this._liveBranches ||= new Set()); // (one, emptied each frame)
    live.clear();
    const r = this.round;
    for (const b of r.branches) {
      if (b.ground) continue;
      live.add(b.id);
      let bv = this.branchViews.get(b.id);
      if (!bv) {
        bv = new RoyaleBranch(this.scene, b, this.branchMats);
        this.branchViews.set(b.id, bv);
      }
      // Carrier branches move during the transition; the rest stay put.
      bv.setPosition(bv.prevX + (b.x - bv.prevX) * alpha, bv.prevY + (b.y - bv.prevY) * alpha);
      bv.target = b;
    }
    for (const [id, bv] of this.branchViews) {
      if (live.has(id)) continue;
      bv.dispose();
      this.branchViews.delete(id);
    }
  }

  // Pan to keep you on screen, clamped to the play area; on wide screens the
  // whole field fits (bound = 0) and the camera stays centered.
  _updateCameraX(dt) {
    const halfW = this.camera.orthoRight;
    const bound = Math.max(0, CAM_FOLLOW_EDGE - halfW);
    const you = this.views[this.humanIdx];
    const targetX =
      you && you.core.alive ? Math.max(-bound, Math.min(bound, you.x)) : 0;
    this.camera.position.x +=
      (targetX - this.camera.position.x) * (1 - Math.exp(-CAM_FOLLOW_LERP * dt));
  }
}

// ─── Bootstrap ───────────────────────────────────────────────────────
// The page's scripts load synchronously, while readyState is "loading", so
// the Game starts on DOMContentLoaded, after the royale-*.js methods are on
// its prototype. (Loading these scripts defer or async would break that.)

function startGame() {
  new Game(document.getElementById("renderCanvas"));
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", startGame);
} else {
  startGame();
}
