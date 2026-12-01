// ═══════════════════════════════════════════════════════════════════════
// Apple Royale – battle royale of apples (you + bots)
// Babylon.js renderer over the game core (core.js).
//
// The screen scrolls up. Stay in frame to stay alive. Last apple wins.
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

const { C, Round } = APPLE_CORE;
const {
  DT, CAMERA_HALF_HEIGHT, NUM_APPLES, APPLE_FOOT, APPLE_X_LIMIT, JUMP_IMPULSE,
  STOMP_BOUNCE, STOMP_PUSH_DOWN, SCENE_GRAVITY, LOBBY_CAM_Y, LOBBY_GROUND_Y, VIEW_HEIGHT,
} = C;

// ─── Tuning Constants (presentation; the rules live in core.js) ──────

const ANIM_BLEND_SPEED = 0.15; // per-frame blend weight step between clips (~0.1s)

// Faces (common.js FACES) swapped on the face decal to match the moment.
const FACE_HURT_TIME = 0.7; // grimace this long after being stomped
const FACE_DANGER = 4; // frown within this of the bottom of the screen
const FACE_TOP = 7; // elated within this of the top of the screen
const FACE_MIN_HOLD = 0.15; // keep a face at least this long (no flicker)

// Eyes glance toward the direction of travel.
const EYE_MAX_YAW = 0.32;
const EYE_MAX_PITCH = 0.22;
const EYE_LERP = 7;

const LOBBY_TIME = 8; // seconds to mill about before the round starts
// The tree: the Apple Toss tree opened down its middle and seen from the
// front (assets/treecolumn.glb, from appletree.blend's RoyaleColumn scene):
// its trunk up from the ground, the far half of its canopy's rounded
// bottom, then the far half of its leafy wall, a piece that repeats
// exactly, stacked on up for ever. It's shown big enough that its sides are
// past the screen's (_updateBgScroll). Sizes are the model's.
const COLUMN_R = 10; // its wall's radius
const COLUMN_SCALE_MIN = 1.6;
const COLUMN_Z = 60; // all of it (the near half too) behind the apples and grass, and in front of the lobby's clouds
const COLUMN_BASE_H = 16.1; // ground to where the wall starts
const COLUMN_H = 3 * 2 * Math.PI * 1.3; // one repeat of the wall
const COLUMN_TILES = 3; // enough to fill the tallest view at its smallest
const COLUMN_TOP_H = 9.7; // the dome at its top, scallops and all
const COLUMN_DEEP = 0.34; // how dark its leaves get, deepest inside
const COLUMN_OPEN_TIME = 1.4; // seconds for the near half to fade away as a round begins
const GO_BANNER_TIME = 0.6; // "GO!" stays up this long after the countdown
const ASCENT_TIME = 2; // seconds for the view to rise back up to the title's sky
const LOGO_OUT_TIME = 0.3; // the logo fading as the choice of game comes in
const LOGO_IN_TIME = 0.7; // …where the logo fades in over this long, from when the view's all but there
const SOLO_OUT = [0.35, 0.9]; // a solo game's picture fades from over the sky between these shares of the way up

// Online (net.js): other apples are drawn this many steps behind the newest
// snapshot (67 ms: two snapshot gaps), so there's always one to blend toward.
const INTERP_STEPS = 4;
// The server's message format (its engine.ts PROTOCOL): checked along with
// the rules, so a page that speaks an older one is told to reload.
const NET_PROTOCOL = 7;
// Why a room couldn't be joined (net.js onNoRoom), on the title.
const NO_ROOM = {
  none: "There's no lobby with that code.",
  full: "That lobby's full.",
  busy: "Too many tries: wait a minute and try again.",
};
// A snapshot's `me` (our apple in full) lists these, in the server's order.
const ME_FIELDS = [
  "alive", "x", "y", "vx", "vy", "grounded", "coyote", "jumpBuffer", "jumpWindup",
  "_pendingJump", "bounceVx", "facing", "pounding", "poundHang", "charging", "charge",
  "dropThrough", "squish", "squishV", "squishHold", "button",
];
const CORRECTION_DECAY = 12; // 1/s: how fast a prediction correction is eased out
// Online, between matches, everyone's in their room's clouds (modes/clouds.js,
// drawn here on the title's sky): your apple drops from its place on the
// multiplayer screen to them as the view comes in, the clouds rising into
// it; or, back from a match, the view fades in and it drops in from above.
const SKY_DROP_TIME = 1.1; // your apple, from the multiplayer screen to where it's falling to
const SKY_RISE_TIME = 0.9; // the clouds rising into the view meanwhile
const SKY_RISE = 9; // from this far under their places
// A Branch Climber match begins with the core's carry up to the start slots
// (its transition), drawn online as everyone falling from the sky into their
// places, one after another, then landing with a squash.
const FALL_G = 60; // units/s²
const FALL_GAP = 0.07; // seconds between one slot's apple setting off and the next's
const FALL_START = { id: "start", x: 0, y: 0, w: 2 * (APPLE_X_LIMIT + 0.5) }; // the start branch, as the core makes it once they're up

// Horizontal camera follow — keeps the human on screen on narrow (mobile)
// aspect ratios; on wide screens the whole field fits and the camera stays put.
const CAM_FOLLOW_EDGE = 12; // keep the view within ±this many world units horizontally
const CAM_FOLLOW_LERP = 5; // follow smoothing

// Screen shake. Getting stomped on: a jittery wobble ("hit"). Stomping on
// someone: a single vertical thump that springs back ("bounce"). Pounds are
// stronger in both cases. Knocked out: the hardest wobble.
const SHAKE_STOMP = 0.18; // peak camera offset, world units
const SHAKE_POUND = 0.32;
const SHAKE_OUT = 0.45;
const SHAKE_DECAY = 9; // 1/s, exponential falloff
const SHAKE_BOUNCE = 0.14;
const SHAKE_BOUNCE_POUND = 0.24;
const SHAKE_BOUNCE_FREQ = 30; // rad/s — one slow bob, vs the hit's fast jitter
const SHAKE_BOUNCE_DECAY = 7;

const INDICATOR_Y = 2.2; // "you" arrow rest height (well above the stem)

// Bot brains (bots.js, trained in bots/) read the round as their `world`.
const BOT_START_JITTER = 0.7; // each bot reacts to "GO!" up to this late, so they don't all launch on one frame
const BOT_TIERS = [
  { name: "Easy", level: 0 },
  { name: "Normal", level: 0.3 },
  { name: "Hard", level: 0.6 },
];
const DIFFICULTY_KEY = "appleRoyale.difficulty";
// The games of ten apples, picked after Local or Online (or one at random
// each round): Royale (core.js) and the 3D party games (arena3d.js,
// modes/*.js).
const MODES = [{ id: "royale", name: "Branch Climber" }];
const MODE_KEY = "appleRoyale.mode";
const games = () => [...MODES, ...PARTY3D.list];
// Every game there is, in the one order the page and the server (its
// games.ts) list them when they compare rules; and of those, the ones played
// online: Royale, and each 3D game with an `online` part (online3d.js).
const GAME_ORDER = ["royale", "stump", "timber", "snatch", "vine", "bunch", "sling"];
const RULES_DIGESTS = {}; // each online game's rules fingerprint, once worked out (_goOnline)
const ONLINE_GAMES = GAME_ORDER.filter((id) => id === "royale" || PARTY3D.list.some((m) => m.id === id && m.online));
// The single-player games, on the single player screen (their classes:
// _buildSolo).
const SOLOS = [
  { id: "toss", name: "Toss" },
  { id: "run", name: "Run" },
  { id: "ninja", name: "Ninja" },
  { id: "maze", name: "Maze" },
  { id: "copter", name: "Copter" },
  { id: "flight", name: "Flight" },
];
// Leaving the title, the camera falls from the sky past the treetop (its
// crown sits CROWN_SCREENS screens of canopy above the lobby's view) and
// down to the lobby (logo.js FALL_TIME), the logo's apple coming along.
const CROWN_SCREENS = 2;
const LOBBY_SKY_TOP = -6; // about where the tree's leaves begin, over the lobby
// The lobby's grass (grass.js).
const LOBBY_GRASS_PER = 110; // blades to a unit of ground each way
const LOBBY_GRASS_MOST = 40000;
const LOBBY_GRASS_BEHIND = 44; // blades to a unit along the row behind the apples
const APPLE_BODY = 1.7; // how tall an apple stands, without its stem
const LOBBY_GRASS_REACH = 32; // at most this far either side of the middle
// Clouds (common.js Clouds) in the sky over the treetop and the lobby's.
const CLOUD_W = [2.5, 9]; // world-unit widths, farthest (lowest) to nearest (highest)
const CLOUD_SPEED = [0.35, 1.5]; // units/s, likewise
const NAME_KEY = "appleRoyale.name";
const TILT_KEY = "appleRoyale.tilt"; // steering by tilt (arena3d.js Tilt) in every game, or not
const isTouch = () => matchMedia("(hover: none) and (pointer: coarse)").matches;
// What to do, in Royale's lobby: the gestures (arena3d.js Stick), or the keys.
const HOW_TO = () =>
  isTouch() ? "drag to move · tap to jump\nhold to charge, let go to launch\nswipe down to pound" : "A/D to move · Space to jump\nhold to charge · in the air to pound";
// Bot names, by seat (so every online client agrees). One fewer than the
// seats, as at least one is a player: a bot in the last seat takes the name
// the first player's seat leaves unused.
const BOT_NAMES = [
  "Jimmy", "Applebert", "Fear", "Applito", "Hugo", "Abi Al-Apple", "Urpple", "Ahhpple", "Applefonso",
];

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

    // A finger (or a mouse) on the game view is the pad, as in every game
    // in the tree (arena3d.js Stick): drag to move, tap to jump (to pound in
    // the air), hold still to charge and let go to launch; a flick up jumps,
    // one down pounds in the air. A touch also restarts a finished round.
    const canvas = document.getElementById("renderCanvas");
    this.you = () => null; // your apple (core.js), for the flicks; set by Game
    this.stick = new Stick(canvas, {
      hold: true,
      onFlick: (dir) => {
        const a = this.you();
        const onBranch = a && (a.grounded || a.coyote > 0);
        if (a && (dir > 0 ? onBranch : !onBranch)) this._jumpReq = true;
      },
    });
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

// ─── RoyaleBranch ────────────────────────────────────────────────────
// The bark mesh for one core branch (core.js decides who lands on it).

// A platform: the same bark as the trunk, the picture the same size on it.
const PLATFORM_D = 0.62; // its thickness (the core's top is 0.25 over its middle)
const PLATFORM_Z = 2.6;
const BARK_TILE = 9.5; // world units across the bark picture, as on the trunk

// Side UVs for a round piece of wood `length` long and `diameter` thick.
function barkSide(length, diameter) {
  const side = new BABYLON.Vector4(0, 0, (Math.PI * diameter) / BARK_TILE, length / BARK_TILE);
  return [side, side, side];
}

class RoyaleBranch {
  constructor(scene, b, mats) {
    const { x, y, w } = b;
    this.x = x;
    this.y = y;
    this.w = w;
    this.prevX = x; // the core branch's position last step (for interpolation)
    this.prevY = y;
    this.target = null; // the core branch drawn

    this.visual = BABYLON.MeshBuilder.CreateCylinder(
      "branchVis",
      { height: w, diameter: PLATFORM_D, tessellation: 12, faceUV: barkSide(w, PLATFORM_D) },
      scene,
    );
    this.visual.position.set(x, y + 0.25 - PLATFORM_D / 2, PLATFORM_Z); // its top where the core's is
    this.visual.rotation.z = Math.PI / 2;
    this.visual.material = mats.platform;
    this.visual.isPickable = false;
  }

  setPosition(x, y) {
    this.x = x;
    this.y = y;
    this.visual.position.x = x;
    this.visual.position.y = y + 0.25 - PLATFORM_D / 2;
  }

  savePrev() {
    if (!this.target) return;
    this.prevX = this.target.x;
    this.prevY = this.target.y;
  }

  dispose() {
    this.visual.dispose(false, false); // the material is shared
  }
}

// ─── AppleView ───────────────────────────────────────────────────────
// How one core apple looks: model, squash, animation, face, eyes, marker.
// Its position is interpolated between the last two core steps.

class AppleView {
  constructor(game, index, isHuman) {
    this.game = game;
    this.scene = game.scene;
    this.index = index;
    this.isHuman = isHuman;

    // Face expression
    this.face = "default";
    this.faceHeld = 0;
    this.hurt = 0;

    // Animation
    this.anims = {};
    this.currentAnim = "";

    // Previous core step (for interpolation)
    const a = this.core;
    this.prevX = a.x;
    this.prevY = a.y;
    this.prevSquish = a.squish;

    this.mesh = new BABYLON.TransformNode("apple" + index, this.scene);
    this.mesh.position.set(a.x, a.y, 0);
    // Online: where prediction drew you minus where the server put you,
    // eased out so a correction never snaps.
    this.errX = this.errY = 0;
  }

  // This apple's state in the core.
  get core() {
    return this.game.round.apples[this.index];
  }
  get x() {
    return this.mesh.position.x;
  }
  get y() {
    return this.mesh.position.y;
  }

  // Call before each core step.
  savePrev() {
    const a = this.core;
    this.prevX = a.x;
    this.prevY = a.y;
    this.prevSquish = a.squish;
  }

  // In its colour (the game's _colourOf): yours, or online whoever's it is.
  paint() {
    this.colour = this.game._colourOf(this.index);
    paintApple(this.root, this.colour);
  }

  attachModel(container) {
    const inst = container.instantiateModelsToScene(
      (n) => `a${this.index}_${n}`,
      false,
    );
    this.inst = inst;
    this.root = inst.rootNodes[0];
    // Squash pivot at the apple's feet, so squishing keeps it on its branch.
    this.squashNode = new BABYLON.TransformNode(`sq${this.index}`, this.scene);
    this.squashNode.parent = this.mesh;
    this.squashNode.position.set(0, -0.6, 0);
    this.root.parent = this.squashNode;
    for (const m of this.root.getChildMeshes(false)) m.renderingGroupId = 2;
    // Each apple gets its own face material so expressions don't sync up.
    this.faceSwap = new Face(this.root, this.game.faceTextures, `face${this.index}`);
    this.paint();

    for (const ag of inst.animationGroups) {
      ag.stop();
      // Ease between clips instead of cutting: the jump clip ends with the
      // body raised, so a hard switch to idle on landing snapped it down.
      for (const ta of ag.targetedAnimations) {
        ta.animation.enableBlending = true;
        ta.animation.blendingSpeed = ANIM_BLEND_SPEED;
      }
      const n = ag.name.toLowerCase();
      if (n.includes("jump")) this.anims.jump = ag;
      else if (n.includes("idle")) this.anims.idle = ag;
      else if (n.includes("001") || n.includes("right")) this.anims.moveR = ag;
      else if (
        n.includes("move") ||
        n.includes("left") ||
        n.includes("walk") ||
        n.includes("run")
      )
        this.anims.moveL = ag;
    }
    // Desync each apple's idle so they don't all breathe in unison.
    this.idlePhase = Math.random();
    this.idleSpeed = 1.8 + Math.random() * 0.5;
    this._play("idle");

    // Eyes — glance toward the direction of travel (applied post-animation).
    this.eyeL = this.eyeR = null;
    if (inst.skeletons.length) {
      const sk = inst.skeletons[0];
      const bL = sk.bones.find((b) => b.name === "eyeball.l");
      const bR = sk.bones.find((b) => b.name === "eyeball.r");
      if (bL) this.eyeL = bL.getTransformNode();
      if (bR) this.eyeR = bR.getTransformNode();
    }
    this.eyeLRest = this.eyeL?.rotationQuaternion?.clone() ?? null;
    this.eyeRRest = this.eyeR?.rotationQuaternion?.clone() ?? null;
    this.eyeYaw = 0;
    this.eyePitch = 0;

    // "You" marker — bobbing chevron above the human apple
    if (this.isHuman) {
      const cone = BABYLON.MeshBuilder.CreateCylinder(
        "you",
        { height: 1.0, diameterTop: 0, diameterBottom: 0.9, tessellation: 6 },
        this.scene,
      );
      const cm = new BABYLON.StandardMaterial("youMat", this.scene);
      cm.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
      cm.disableLighting = true;
      cone.material = cm;
      cone.parent = this.mesh;
      cone.position.set(0, INDICATOR_Y, 0); // above the stem so it isn't hidden
      cone.rotation.x = Math.PI;
      cone.renderingGroupId = 2;
      cone.isPickable = false;
      this.indicator = cone;
    }

  }

  _play(key, loop = true) {
    if (this.currentAnim === key) return;
    const ag = this.anims[key];
    if (!ag) return;
    for (const k in this.anims) this.anims[k] && this.anims[k].stop();
    ag.start(loop);
    if (key === "moveL" || key === "moveR") ag.speedRatio = 4;
    else if (key === "idle") {
      ag.speedRatio = this.idleSpeed || 2;
      ag.goToFrame(ag.from + (this.idlePhase || 0) * (ag.to - ag.from));
    } else if (key === "jump") ag.speedRatio = 2;
    else ag.speedRatio = 1;
    this.currentAnim = key;
  }

  // Draw at `alpha` of the way from the previous core step to the current one.
  render(dt, alpha) {
    const a = this.core;
    if (!a.alive) return;
    const lerp = (p, c) => p + (c - p) * alpha;
    const ease = Math.exp(-CORRECTION_DECAY * dt);
    this.errX *= ease;
    this.errY *= ease;
    this.mesh.position.set(lerp(this.prevX, a.x) + this.errX, lerp(this.prevY, a.y) + this.errY, 0);

    if (this.indicator) {
      this.indicator.position.y = INDICATOR_Y + Math.sin(this.game.t * 4) * 0.18;
    }

    // Animation: walk clips follow the intended direction (knockback aside);
    // in the air the squash spring does the jump pose.
    const vx = a.vx - a.bounceVx;
    if (a.grounded && a.jumpWindup <= 0) {
      if (Math.abs(vx) > 0.1) this._play(a.facing > 0 ? "moveR" : "moveL");
      else this._play("idle");
    } else if (!a.grounded) {
      this._play("idle");
    }

    if (this.squashNode) {
      const s = lerp(this.prevSquish, a.squish);
      this.squashNode.scaling.set(1 + 0.6 * s, 1 - 0.7 * s, 1 + 0.6 * s);
    }

    this._updateFace(dt);
  }

  // Expression by priority: stomped > pounding > near the bottom of the
  // screen > rising in a jump > near the top of the screen > default.
  _updateFace(dt) {
    const a = this.core;
    if (this.hurt > 0) this.hurt -= dt;
    this.faceHeld += dt;
    let want = "default";
    const cam = this.game.camera;
    const playing = this.game.round.phase === "playing";
    if (this.hurt > 0) want = "grimace";
    else if (a.pounding) want = "woah";
    else if (playing && this.y - (cam.position.y + cam.orthoBottom) < FACE_DANGER) want = "frown";
    else if (!a.grounded && a.vy > 1) want = "o";
    else if (playing && this.game.ceilingY - this.y < FACE_TOP) want = "elated";
    if (want !== this.face && this.faceHeld >= FACE_MIN_HOLD) this._setFace(want);
  }

  _setFace(name) {
    if (!this.faceSwap) return;
    this.face = name;
    this.faceHeld = 0;
    this.faceSwap.set(name === "default" ? null : name);
  }
  // Rotate the eyeballs toward the direction of travel. Runs after the
  // animation pass so it overrides the animated bone pose.
  updateEyes(dt) {
    const a = this.core;
    if (!a.alive || (!this.eyeL && !this.eyeR)) return;
    const targetYaw = a.facing * EYE_MAX_YAW;
    let targetPitch = 0;
    if (a.vy < -1) targetPitch = EYE_MAX_PITCH * Math.min(1, Math.abs(a.vy) / 8);
    else if (a.vy > 1) targetPitch = -EYE_MAX_PITCH * 0.6;

    const f = 1 - Math.exp(-EYE_LERP * dt);
    this.eyeYaw += (targetYaw - this.eyeYaw) * f;
    this.eyePitch += (targetPitch - this.eyePitch) * f;

    const gaze = BABYLON.Quaternion.FromEulerAngles(this.eyePitch, this.eyeYaw, 0);
    if (this.eyeL && this.eyeLRest) this.eyeL.rotationQuaternion = gaze.multiply(this.eyeLRest);
    if (this.eyeR && this.eyeRRest) this.eyeR.rotationQuaternion = gaze.multiply(this.eyeRRest);
  }

  // Stomped on: grimace, and shake the screen if it's you.
  onStomped(pound) {
    this.hurt = FACE_HURT_TIME;
    if (this.isHuman) this.game.shake(pound ? SHAKE_POUND : SHAKE_STOMP);
  }

  // Bounced off someone's head: a thump on the screen if it's you.
  onStomper(pound) {
    if (this.isHuman) this.game.shake(pound ? SHAKE_BOUNCE_POUND : SHAKE_BOUNCE, "bounce");
  }

  // Knocked out: the apple bursts into slices, and the screen shakes if
  // it's you.
  eliminate() {
    if (this.isHuman) this.game.shake(SHAKE_OUT);
    const pos = this.mesh.position.clone();
    if (this.root) this.root.setEnabled(false);
    if (this.indicator) this.indicator.setEnabled(false);

    const burst = this.game.sliceBurst;
    if (burst) {
      burst.burst({
        center: pos,
        colour: this.colour,
        lifetimeMs: 2500,
        radialMin: 0.7,
        radialMax: 2.0,
        upMin: 3,
        upMax: 5.5,
        planarDir: new V3(Math.random() - 0.5, 0, 0),
        planarJitter: 0.9,
        gravity: SCENE_GRAVITY,
      });
    }
  }

  // Gone, with all it made: else every round would leave its clips playing
  // on, its skeleton, its face (and that face's pictures) and its marker's
  // material behind.
  dispose() {
    if (this.inst) {
      for (const ag of this.inst.animationGroups) ag.dispose();
      for (const sk of this.inst.skeletons) sk.dispose();
      this.faceSwap.set(null); // its own pictures back on, to go with it
      this.faceSwap.mat.dispose(false, true);
    }
    if (this.root) this.root.dispose();
    if (this.indicator) this.indicator.dispose(false, true);
    this.mesh.dispose();
  }
}

// Lobby wander for bots: amble left/right, occasional hop, turn at the edges.
function lobbyWanderer() {
  let timer = Math.random() * 1.2;
  let dir = 0;
  return (a) => {
    let button = false;
    timer -= DT;
    if (timer <= 0) {
      timer = 0.6 + Math.random() * 1.6;
      const r = Math.random();
      dir = r < 0.4 ? 0 : r < 0.7 ? 1 : -1;
      if (a.grounded && Math.random() < 0.2) button = true; // a one-step tap: a hop
    }
    const edge = APPLE_X_LIMIT - 1;
    if (a.x > edge) dir = -1;
    else if (a.x < -edge) dir = 1;
    return { move: dir, button };
  };
}

// Online: copy a snapshot apple ([x, y, vx, vy, squish, flags, facing]) onto
// a core apple, blended from p (if given) by f.
function setFromSnapshot(a, q, p = q, f = 1) {
  const lerp = (i) => p[i] + (q[i] - p[i]) * f;
  const flags = (f < 0.5 ? p : q)[5];
  a.x = lerp(0);
  a.y = lerp(1);
  a.vx = lerp(2);
  a.vy = lerp(3);
  a.squish = lerp(4);
  a.alive = !!(flags & 1);
  a.grounded = !!(flags & 2);
  a.charging = !!(flags & 4);
  a.pounding = !!(flags & 8);
  a.facing = q[6];
  a.bounceVx = 0;
  a.jumpWindup = 0;
}

// The clouds' view on a screen this shape (width / height): how far it
// sees either side and up and down from its middle (modes/clouds.js).
function skyView(aspect) {
  const halfH = Math.max(CLOUDS.MIN_HALF_H, CLOUDS.HALF_W / aspect);
  return { halfW: halfH * aspect, halfH };
}

// An apple colour (APPLE_COLOURS' index) for the page's own words: a room's
// members, the vote's.
function cssColour(c) {
  return APPLE_COLOURS[c] ? `rgb(${APPLE_COLOURS[c].map((v) => Math.round(255 * v ** (1 / 2.2))).join(",")})` : "#d8262b";
}

// Online: the server's full state of our apple: ME_FIELDS in order (true/false
// as 1/0), then its standing and pass branches by id.
function applyFullState(a, st, round) {
  const byId = (id) => (id === null ? null : round.branches.find((b) => b.id === id) || null);
  ME_FIELDS.forEach((k, i) => {
    a[k] = typeof a[k] === "boolean" ? !!st[i] : st[i];
  });
  a.standingBranch = byId(st[ME_FIELDS.length]);
  a.passBranch = byId(st[ME_FIELDS.length + 1]);
}

// ─── Trophy ──────────────────────────────────────────────────────────
// What winning gets you, in the middle of the screen in place of any
// words: a golden apple (the apple model, all gold but its face) on a low
// block of wood with a gold plaque on each side engraved "apple royale",
// turning round and round, level, in a gold glow; the title's "apple
// royale" over it. Drawn in front of everything.

const TROPHY_H = 0.2; // the apple and block's height, in the view's heights
const TROPHY_TALL = 3.64; // …and in the model's units
const TROPHY_BLOCK = 1.1; // the block's height: the plaque's and a little
const TROPHY_TURN = 1.3; // radians a second

class Trophy {
  constructor(game, wordsContainer) {
    this.game = game;
    const scene = game.scene;
    this.root = new BABYLON.TransformNode("trophy", scene);
    this.spin = new BABYLON.TransformNode("trophySpin", scene);
    this.spin.parent = this.root;
    this.t = 0;

    const gold = new BABYLON.StandardMaterial("gold", scene);
    gold.diffuseColor = new BABYLON.Color3(0.85, 0.62, 0.1);
    gold.emissiveColor = new BABYLON.Color3(0.35, 0.24, 0.02);
    gold.specularColor = new BABYLON.Color3(1, 0.95, 0.6);
    gold.specularPower = 20;

    const wood = new BABYLON.StandardMaterial("trophyWood", scene);
    wood.diffuseTexture = new BABYLON.Texture("./assets/bark.png", scene);
    wood.diffuseTexture.vScale = TROPHY_BLOCK / 2;
    wood.specularColor = BABYLON.Color3.Black();
    const block = BABYLON.MeshBuilder.CreateBox("trophyBlock", { width: 2, depth: 2, height: TROPHY_BLOCK }, scene);
    block.position.y = TROPHY_BLOCK / 2;
    block.material = wood;
    block.parent = this.spin;

    // The plaques: on each side a gold plate, and its lettering on a sheet
    // just proud of it.
    const tex = new BABYLON.DynamicTexture("trophyText", { width: 512, height: 256 }, scene, true);
    const wordsMat = new BABYLON.StandardMaterial("trophyWordsMat", scene);
    wordsMat.diffuseTexture = tex;
    wordsMat.emissiveColor = new BABYLON.Color3(0.35, 0.35, 0.35);
    wordsMat.specularColor = gold.specularColor;
    wordsMat.specularPower = gold.specularPower;
    for (let i = 0; i < 4; i++) {
      const side = new BABYLON.TransformNode(`trophySide${i}`, scene);
      side.parent = this.spin;
      side.rotation.y = (i * Math.PI) / 2;
      const plate = BABYLON.MeshBuilder.CreateBox("trophyPlate", { width: 1.7, height: 0.9, depth: 0.08 }, scene);
      plate.position.set(0, TROPHY_BLOCK / 2, -1.03);
      plate.material = gold;
      plate.parent = side;
      const words = BABYLON.MeshBuilder.CreatePlane("trophyWords", { width: 1.6, height: 0.8 }, scene);
      words.position.set(0, TROPHY_BLOCK / 2, -1.075);
      words.material = wordsMat;
      words.parent = side;
    }
    // Engraved: dark letters with a bright lip along their lower right edge.
    const engrave = () => {
      const ctx = tex.getContext();
      ctx.fillStyle = "#d9a520";
      ctx.fillRect(0, 0, 512, 256);
      const font = (px) => `${px}px "DrawvidHand", "Comic Sans MS", cursive`;
      ctx.font = font(100);
      // As big as fits the plate's width (the font's letters are small for their size).
      const px = Math.min(190, (100 * 0.84 * 512) / Math.max(ctx.measureText("apple").width, ctx.measureText("royale").width));
      ctx.font = font(px);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const [dx, colour] of [[4, "#f8e08a"], [0, "#6e4a08"]]) {
        ctx.fillStyle = colour;
        ctx.fillText("apple", 256 + dx, 76 + dx);
        ctx.fillText("royale", 256 + dx, 180 + dx);
      }
      tex.update();
    };
    engrave();
    document.fonts.load('100px "DrawvidHand"').then(engrave); // again once the font is in

    const inst = game.appleContainer.instantiateModelsToScene((n) => `trophy_${n}`, false);
    inst.rootNodes[0].parent = this.spin;
    inst.rootNodes[0].position.y = TROPHY_BLOCK;
    // Held in the idle's first pose; gold all over but the face and pupils.
    for (const ag of inst.animationGroups) ag.stop();
    const idle = inst.animationGroups.find((ag) => ag.name.toLowerCase().includes("idle"));
    if (idle) {
      idle.start(true);
      idle.goToFrame(idle.from);
      idle.pause();
    }
    for (const m of inst.rootNodes[0].getChildMeshes(false)) {
      if (!/_face$/.test(m.name) && !(m.material && /pupil/i.test(m.material.name))) m.material = gold;
    }

    // The title's words over it, half as wide again as the block (as on the
    // title, the export faces away from our camera).
    const words = new BABYLON.TransformNode("trophyTitle", scene);
    words.parent = this.root;
    wordsContainer.instantiateModelsToScene((n) => `trophyTitle_${n}`, false).rootNodes[0].parent = words;
    words.rotation.y = Math.PI;
    for (const m of words.getChildMeshes(false)) m.computeWorldMatrix(true);
    const { min, max } = words.getHierarchyBoundingVectors();
    const k = 4.2 / (max.x - min.x);
    words.scaling.setAll(k);
    words.position.y = TROPHY_TALL + 0.5 - k * min.y;

    // The glow: a soft gold disc behind it all, breathing a little.
    const glowTex = new BABYLON.DynamicTexture("trophyGlow", 256, scene, true);
    const g = glowTex.getContext();
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, "rgba(255, 236, 150, 0.95)");
    grad.addColorStop(0.35, "rgba(255, 205, 70, 0.55)");
    grad.addColorStop(1, "rgba(255, 190, 40, 0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    glowTex.update();
    glowTex.hasAlpha = true;
    const glowMat = new BABYLON.StandardMaterial("trophyGlowMat", scene);
    glowMat.emissiveTexture = glowTex;
    glowMat.opacityTexture = glowTex;
    glowMat.disableLighting = true;
    this.glow = BABYLON.MeshBuilder.CreatePlane("trophyGlowDisc", { size: 11 }, scene);
    this.glow.material = glowMat;
    this.glow.position.set(0, TROPHY_TALL / 2, 3);
    this.glow.parent = this.root;

    for (const m of this.root.getChildMeshes(false)) {
      m.renderingGroupId = 3;
      m.isPickable = false;
    }
    this.root.setEnabled(false);
  }

  // Shown (popping in) while on; sized and placed by the camera's view.
  update(dt, on) {
    this.root.setEnabled(on);
    if (!on) {
      this.t = 0;
      return;
    }
    this.t += dt;
    const cam = this.game.camera;
    const viewH = cam.orthoTop - cam.orthoBottom;
    const viewW = cam.orthoRight - cam.orthoLeft;
    const pop = Math.min(1, this.t / 0.25);
    const scale = Math.min((TROPHY_H * viewH) / TROPHY_TALL, (0.55 * viewW) / 4.2);
    this.root.scaling.setAll(scale * pop * (2 - pop));
    // The apple and block's middle on the middle of the screen.
    this.root.position.set(cam.position.x, cam.position.y + (cam.orthoTop + cam.orthoBottom) / 2 - (scale * TROPHY_TALL) / 2, 0);
    this.spin.rotation.y = TROPHY_TURN * this.t;
    this.glow.scaling.setAll(1 + 0.06 * Math.sin(2.2 * this.t));
  }
}

// ─── Game ────────────────────────────────────────────────────────────

class Game {
  constructor(canvas) {
    this.engine = new BABYLON.Engine(canvas, true);
    Object.assign(this, makeScene(this.engine));
    this.input = new InputManager();
    this.input.you = () => {
      const v = this.views[this.humanIdx];
      return v && v.core.alive ? v.core : null;
    };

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
    // A friend's lobby to join, from an invite (?room=CODE): the multiplayer
    // screen opens online with a button for it.
    this.invite = (new URLSearchParams(location.search).get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null;
    this.solos = {}; // the solo and 3D party games built so far, by id (_buildSolo)
    this.logoIn = null; // how far the logo has faded in (_fadeLogoIn); null once it's all there
    window.addEventListener("keydown", (e) => {
      if (typing(e)) return;
      if (this.state === "title") {
        const m = /^Digit([1-3])$/.exec(e.code);
        if (e.code === "Enter" || e.code === "KeyM") this._openSelect("multi");
        if (e.code === "KeyS") this._openSelect("single");
      } else if (this.state === "select") {
        const m = /^Digit([1-3])$/.exec(e.code);
        if (m) this._setDifficulty(+m[1] - 1);
        const main = document.querySelector("#random [data-game]"); // Random, or online Play online
        if (e.code === "Enter" && main && !main.disabled) this._pickGame(main.dataset.game, main);
        if (e.code === "Escape") this._closeSelect();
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
    // The choice of game: vs bots or online, one, random, or back.
    document.getElementById("games").addEventListener("click", (e) => {
      if (this.state !== "select") return;
      const where = e.target.closest("[data-where]");
      if (where) return this._openSelect("multi", where.dataset.where === "online");
      const el = e.target.closest("[data-game], [data-solo]");
      if (!el || el.disabled) return;
      if (el.dataset.solo) this._playSolo(el.dataset.solo, el);
      else if (el.dataset.game === "back") this._closeSelect();
      else this._pickGame(el.dataset.game, el);
    });
    document.getElementById("games").addEventListener("keydown", (e) => {
      if (e.target.id === "code" && e.key === "Enter") this._pickGame("join", e.target);
    });
    // A private lobby's panel: its game (the host's to pick), start, invite.
    document.getElementById("room").addEventListener("click", (e) => {
      const el = e.target.closest("[data-pick], [data-room]");
      const o = this.online;
      if (!el || !o) return;
      if (el.dataset.pick) o.net.pick(el.dataset.pick);
      else if (el.dataset.room === "go") o.net.startNow();
      else if (el.dataset.room === "share") this._invite(true);
      else if (el.dataset.room === "copy") this._invite(false);
    });
    // The vote's cards, in the clouds (a card is its own element: the canvas,
    // the pad, never hears the tap, so it's no jump).
    document.getElementById("vote").addEventListener("click", (e) => {
      const el = e.target.closest("[data-vote]");
      if (!el) return;
      el.blur(); // (Space, the jump, mustn't press it again)
      this._vote(+el.dataset.vote);
    });
    // The bots, on the multiplayer screen.
    document.getElementById("tiers").addEventListener("click", (e) => {
      const el = e.target.closest("[data-tier]");
      if (el) this._setDifficulty(+el.dataset.tier);
    });
    // Drag or tilt, at the top in a lobby or a round of any game (touch
    // screens).
    document.getElementById("controls").addEventListener("click", (e) => {
      const el = e.target.closest("[data-ctl]");
      if (el) this._setTilt(el.dataset.ctl === "tilt");
    });
    // Menu, top left: its own element (the canvas is the pad).
    this.menuBtn = document.getElementById("menuBtn");
    this.menuBtn.addEventListener("click", () => this._menu());

    // Tilt, if it was on last time (iOS is asked again when a game is
    // picked: _pickGame).
    if (store.get(TILT_KEY) && isTouch()) this._applyTilt(true);

    // Your apple's colour: the arrows either side of your apple, by your
    // name on the multiplayer screen.
    this.colour = appleColour();
    document.getElementById("me").addEventListener("click", (e) => {
      const el = e.target.closest("[data-step]");
      if (el && this.state === "select") this._setColour(this.colour + +el.dataset.step);
    });
    this._showColour();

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
    this.namesEl = document.getElementById("names");
    this.labels = []; // name label element per apple view

    window.royale = this; // handy for debugging in the console

    this._init().then(() => {
      this.fader = new Fader(this.engine);
      this.quality = new Quality([() => this.engine.setHardwareScalingLevel(1.5)]); // fewer pixels, on a device struggling to keep up
      // One loop for the page: the title and Royale, or the solo game being
      // played; over either, the last one's picture fading away.
      this.engine.runRenderLoop(() => {
        const raw = this.engine.getDeltaTime() / 1000;
        const dt = Math.min(raw, 0.05);
        const solo = this.solo;
        (solo || this).quality.update(raw);
        this.fader.update(dt);
        const over = () => this.fader.render();
        // Royale's pad, while it's Royale being played.
        const steer = !solo && document.body.classList.contains("royale");
        if (steer !== this.input.stick.on) this.input.stick.enable(steer);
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
    });
  }

  _setDifficulty(i) {
    if (this.state !== "select" || !BOT_TIERS[i]) return;
    this.difficulty = i;
    store.set(DIFFICULTY_KEY, String(i));
    this._renderTitleMenu();
  }

  // The game to play: the one picked, or one at random (not the one just
  // played).
  _chooseGame() {
    if (this.pick !== "random") return this.pick;
    const ids = games().map((m) => m.id).filter((id) => id !== this.mode);
    return ids[Math.floor(Math.random() * ids.length)];
  }

  _setTilt(on) {
    if (on) Tilt.ask().then((ok) => this._applyTilt(ok));
    else this._applyTilt(false);
  }

  // With tilt on, leaning the phone steers in every game (tipped from how
  // it's held now); a drag still steers too, and taps, holds and flicks act.
  _applyTilt(on) {
    Tilt.on = on;
    Tilt.calibrate();
    store.set(TILT_KEY, on ? "1" : "");
    this._renderTitleMenu();
  }

  // The radio groups, showing the current choices: the title's bots, and
  // the controls (shown in lobbies and rounds on touch screens: index.html).
  _renderTitleMenu() {
    const radio = (attr, opts, on) =>
      opts.map(([v, label]) => `<button data-${attr}="${v}" role="radio" aria-checked="${v === on}">${label}</button>`).join("");
    document.getElementById("tiers").innerHTML = radio("tier", BOT_TIERS.map((t, i) => [String(i), t.name]), String(this.difficulty));
    document.getElementById("controls").innerHTML = radio("ctl", [["drag", "Drag"], ["tilt", "Tilt"]], Tilt.on ? "tilt" : "drag");
  }

  // ── Title ──────────────────────────────────────────────────────────

  // The title screen: plain sky (no round, no scenery). A message (why
  // online play ended) shows above the menu.
  _showTitle(message) {
    this._clearRound();
    this.round = null;
    this.state = "title";
    this.column.setEnabled(true); // (gone while in the clouds)
    this.descent = null;
    document.body.classList.remove("falling");
    const camY = this.camera.position.y;
    this._placeCrown();
    this.crown.setEnabled(true);
    // Risen to: the sky's already there (brought down with the treetop, if
    // that stood higher for the rise).
    if (this.ascent) for (const c of this.clouds.clouds) c.mesh.position.y += this.camera.position.y - camY;
    else this.clouds.scatter();
    this.ascent = null;
    this.clouds.show(true);
    this.logo.show(true);
    document.body.classList.remove("arriving", "royale");
    document.body.classList.add("titlescreen");
    document.getElementById("titlemsg").textContent = message || (this.invite ? `You're invited to lobby ${this.invite}: Multiplayer to join.` : "");
    this._renderTitleMenu();
    this.setBanner("");
    this._updateHUD();
  }

  // Where the logo fits: between the name box and the title's menu, in CSS
  // pixels down from the canvas's top.
  _logoBand() {
    const box = this.engine.getRenderingCanvas().getBoundingClientRect();
    return { top: 64, bottom: document.getElementById("title").getBoundingClientRect().top - box.top - 16 };
  }

  _hideTitle() {
    this.logoIn = null;
    this.logo.fade(1);
    this.logo.show(false);
    document.body.classList.remove("titlescreen");
  }

  // The treetop: where the tree's dome stands during the title and the
  // fall from it (a round's climb goes on up for ever without it).
  _buildCrown() {
    this.crown = new BABYLON.TransformNode("crown", this.scene);
    this.crown.setEnabled(false);
  }

  // The crown CROWN_SCREENS screens above the top of the lobby's view (or of
  // a view at height `from`: a round's, to rise from), and the title's
  // camera just clear of it, all sky.
  _placeCrown(from = LOBBY_CAM_Y) {
    const cam = this.camera;
    const viewH = cam.orthoTop - cam.orthoBottom;
    this.crown.position.y = from + cam.orthoTop + CROWN_SCREENS * viewH;
    cam.position.set(0, this.crown.position.y - cam.orthoBottom + 1, -18);
    this._updateBgScroll();
  }

  // From the title: fall to the lobby's view, leaving the logo in the sky.
  _beginDescent(fromY) {
    this.descent = { t: 0, from: fromY, launchY: fromY };
    document.body.classList.add("falling"); // name labels wait for the landing
    this.logo.show(true);
    this.logo.startFall();
    this.crown.setEnabled(true);
  }

  // Where your apple stands (feet), for the logo's apple to land on.
  _landingSpot() {
    const v = this.views[this.humanIdx];
    return { x: v.core.x, y: v.core.y - APPLE_FOOT };
  }

  // The camera's height while falling from the title (null when not). The
  // end is the lobby's view, wherever that is this frame.
  _advanceDescent(dt) {
    const d = this.descent;
    if (!d) return null;
    d.t += dt;
    this.clouds.update(dt);
    const to = LOBBY_CAM_Y;
    // Your apple is the logo's until it lands.
    const you = this.views[this.humanIdx];
    if (d.t >= FALL_END) {
      this.descent = null;
      document.body.classList.remove("falling");
      this.logo.show(false);
      this.crown.setEnabled(false);
      this.clouds.show(false);
      if (you) you.mesh.setEnabled(true);
      return to;
    }
    if (you) you.mesh.setEnabled(false);
    const camAt = (t) => d.from + (to - d.from) * fallEase(t / FALL_TIME);
    const camY = camAt(d.t);
    const viewH = this.camera.orthoTop - this.camera.orthoBottom;
    this.logo.fallFrame(d.t, dt, camY, camAt(FALL_SHRINK), to, this._landingSpot(), viewH);
    return camY;
  }

  // Back to the title, the fall in reverse: the view rises up the tree,
  // past its top, to the sky, where the logo fades in and then the menu.
  // The round stays as it was. From a solo game (`solo`) the sky's already
  // all round: its own camera swings up to it (the way in, backwards) as its
  // picture fades from over the title's.
  _beginAscent(message, solo) {
    const cam = this.camera;
    if (this.state === "clouds") {
      this.state = "ascent";
      this._updateOrtho(); // (the clouds' view is its own)
    }
    let from = { x: cam.position.x - this.shakeOff.x, y: cam.position.y - this.shakeOff.y };
    this.shakeOff.x = this.shakeOff.y = 0;
    // The treetop two screens above wherever the view is, the title above it.
    this._placeCrown(solo ? undefined : Math.max(LOBBY_CAM_Y, from.y));
    this.crown.setEnabled(true);
    this.clouds.scatter();
    this.clouds.show(true);
    const to = cam.position.y;
    if (solo) from = { x: 0, y: to };
    cam.position.x = from.x;
    cam.position.y = from.y;
    this._updateBgScroll();
    // The menu laid out, unseen, for the logo to fit over (_logoBand).
    document.getElementById("titlemsg").textContent = message || "";
    document.body.classList.remove("royale");
    document.body.classList.add("arriving");
    this.logo.show(true);
    this.logo.fade(0);
    this.logoIn = 0;
    this.descent = null;
    document.body.classList.remove("falling");
    const you = this.views[this.humanIdx];
    if (you) you.mesh.setEnabled(true);
    this.ascent = { t: 0, from, to, message, solo };
    this.state = "ascent";
    if (solo) this.fader.from(solo.scene, solo.camera);
    this._clearLabels();
    this.setBanner("");
    this._updateHUD();
  }

  _advanceAscent(dt) {
    const a = this.ascent;
    a.t += dt;
    this.clouds.update(dt);
    const f = Math.min(1, a.t / ASCENT_TIME);
    const e = fallEase(f);
    this.camera.position.x = a.from.x * (1 - e);
    this.camera.position.y = a.from.y + (a.to - a.from.y) * e;
    this._updateBgScroll();
    if (a.solo) {
      a.solo.out(dt, f);
      const [f0, f1] = SOLO_OUT;
      const gone = Math.min(1, Math.max(0, (f - f0) / (f1 - f0)));
      this.fader.again(1 - gone * gone * (3 - 2 * gone));
    }
    this.logo.update(dt);
    if (e > 0.97) this._fadeLogoIn(dt);
    if (a.t >= ASCENT_TIME) this._showTitle(a.message);
  }

  // The logo, fading out as the choice of game comes in.
  _fadeLogoOut(dt) {
    if (this.logoOut == null) return;
    this.logoOut = Math.min(1, this.logoOut + dt / LOGO_OUT_TIME);
    this.logo.fade(1 - this.logoOut);
    if (this.logoOut < 1) return;
    this.logo.show(false);
    this.logoOut = null;
  }

  // The logo, fading in at the end of the way back up (and on, in the title).
  _fadeLogoIn(dt) {
    if (this.logoIn === null) return;
    this.logoIn = Math.min(1, this.logoIn + dt / LOGO_IN_TIME);
    this.logo.fade(this.logoIn);
    if (this.logoIn === 1) this.logoIn = null;
  }

  // Multiplayer or Single player (`kind`), from the title: the title fades
  // away and, in the same sky, that choice of games fades in (index.html
  // #games). Multiplayer's is vs bots (their difficulty) or online, then a
  // game or random; online, a public lobby of one, or a private lobby made or
  // joined by its code (open online at once for an invite). Called again
  // to switch between vs bots and online.
  _openSelect(kind, online = !!this.invite) {
    const multi = kind === "multi";
    this.selectOnline = multi && online;
    document.getElementById("gamesCaption").textContent = multi ? "Multiplayer" : "Single player";
    const radio = (attr, opts, on) =>
      opts.map(([v, label]) => `<button data-${attr}="${v}" role="radio" aria-checked="${v === on}">${label}</button>`).join("");
    const where = document.getElementById("where");
    where.innerHTML = multi ? radio("where", [["bots", "vs bots"], ["online", "online"]], online ? "online" : "bots") : "";
    where.hidden = document.getElementById("me").hidden = !multi; // your name and colour: only among other apples
    document.getElementById("tiers").hidden = !multi || online; // online, the server's bots
    // Each game's picture (assets/thumbs, made by tools/thumbs.js), left out if it has none.
    const thumb = (id) => `<img src="assets/thumbs/${id}.webp" alt="" onerror="this.remove()">`;
    const button = (id, name, note, pic = "") =>
      `<button data-game="${id}">${pic}<span>${name}${note ? `<small>${note}</small>` : ""}</span></button>`;
    // Online there's no choosing: a public room votes on each game (a
    // private room's host picks it there).
    const game = (m) => button(m.id, m.name, "", thumb(m.id));
    document.getElementById("gamelist").innerHTML = !multi
      ? SOLOS.map((m) => `<button data-solo="${m.id}">${thumb(m.id)}<span>${m.name}</span></button>`).join("")
      : online
        ? ""
        : games().map(game).join("");
    document.getElementById("random").innerHTML = !multi
      ? ""
      : online
        ? button("online", "Play online", "vote on each game", thumb("random"))
        : button("random", "Random", "", thumb("random"));
    // Online: a private lobby of your own (to invite friends to), or a friend's by its code.
    const rooms = document.getElementById("rooms");
    rooms.hidden = !this.selectOnline;
    if (this.invite) rooms.innerHTML = button("join", `Join ${this.invite}`, "your friend's lobby") + button("private", "Private lobby", "invite friends");
    else if (this.codeEntry) rooms.innerHTML = `<input id="code" maxlength="5" placeholder="Code" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Lobby code" />${button("join", "Join", "their lobby")}`;
    else rooms.innerHTML = button("private", "Private lobby", "invite friends") + button("code", "Join with code", "a friend's lobby");
    if (this.codeEntry && this.selectOnline) document.getElementById("code").focus();
    if (multi && !online) document.querySelector(`#games [data-game="${this.pick}"]`)?.classList.add("last");
    if (this.state === "select") return;
    this.state = "select";
    document.body.classList.remove("titlescreen");
    document.body.classList.add("selecting");
    this.logoIn = null;
    this.logoOut = 0;
  }

  // Back from the choice of game to the title, the logo fading back in.
  _closeSelect() {
    if (this.soloLoading) return;
    if (this.online && !this.online.view) {
      // (Still connecting: never mind.)
      this.online.net.close();
      this.online = null;
    }
    this.codeEntry = false;
    this.state = "title";
    document.body.classList.remove("selecting");
    document.body.classList.add("titlescreen");
    this.logo.show(true);
    this.logoIn = this.logoOut === null ? 0 : 1 - this.logoOut;
    this.logoOut = null;
  }

  // The game picked (`id`, or "random", from its button `btn`) begins: one
  // in the tree falls from the sky into its lobby; a 3D one (built the
  // first time, the button busy meanwhile) fades in, its own lobby first.
  async _pickGame(id, btn) {
    if (this.soloLoading) return;
    // Tilting: the tap that got here is iOS's leave to ask for it.
    if (Tilt.on) Tilt.ask().then((ok) => ok || this._applyTilt(false));
    if (this.selectOnline) return this._pickOnline(id, btn);
    this.pick = id;
    store.set(MODE_KEY, id);
    const game = this._chooseGame();
    if (!this._party3d(game)) return this._play(game);
    if (!this.solos[game]) {
      this.soloLoading = true;
      btn.classList.add("busy");
      await this._buildSolo(game);
      btn.classList.remove("busy");
      this.soloLoading = false;
      if (this.state !== "select") return;
    }
    this.fader.from(this.scene, this.camera, [this.logo.root]);
    document.body.classList.remove("selecting");
    this.logo.show(false);
    this.logoOut = null;
    this.clouds.show(false);
    this._enter3d(game);
  }

  // Into the tree with `game` (of games()), vs bots: its lobby.
  _play(game) {
    this.mode = game;
    document.body.classList.remove("selecting");
    this.logoOut = null;
    this.input.sample(); // drop taps made on the title
    document.body.classList.add("royale");
    const fromY = this.camera.position.y;
    this._startLobby();
    this._beginDescent(fromY);
  }

  // Apple Toss, Apple Run, Apple Ninja or Apple Maze (`kind`), from the single player button `btn`: built
  // the first time (the logo idles on meanwhile), then the logo's apple
  // falls into it as the title's sky fades away.
  async _playSolo(kind, btn) {
    if (this.soloLoading) return;
    if (kind === "maze") Tilt.ask(); // steered by tilting: the tap that got here is iOS's leave to ask
    if (kind === "flight" && Tilt.on) Tilt.ask().then((ok) => ok || this._applyTilt(false)); // (as _pickGame)
    if (!this.solos[kind]) {
      this.soloLoading = true;
      btn.classList.add("busy");
      await this._buildSolo(kind);
      btn.classList.remove("busy");
      this.soloLoading = false;
      if (this.state !== "select") return;
    }
    const band = this._logoBand();
    this.fader.from(this.scene, this.camera, [this.logo.root]);
    document.body.classList.remove("selecting");
    this.logoOut = null;
    this._hideTitle();
    this.clouds.show(false);
    this.state = "solo";
    this.solo = this.solos[kind];
    document.body.classList.add("solo", `solo-${kind}`);
    if (this._party3d(kind)) document.body.classList.add("solo-3d"); // (from the console: the title has no 3D games)
    this.solo.enter(band);
    this._updateBar();
  }

  // A solo game or a 3D party game, built the first time it's wanted (into
  // this.solos).
  _buildSolo(kind) {
    this.soloBuilds = this.soloBuilds || {};
    if (!this.soloBuilds[kind]) {
      const Mode = { toss: Toss, run: Run, ninja: Ninja, maze: Maze, copter: Copter, flight: Flight }[kind] || this._party3d(kind).Mode;
      this.soloBuilds[kind] = Mode.create(this.engine, this.engine.getRenderingCanvas()).then((s) => (this.solos[kind] = s));
    }
    return this.soloBuilds[kind];
  }

  // One of the 3D party games (arena3d.js, modes/*.js), by its id.
  _party3d(id) {
    return PARTY3D.list.find((m) => m.id === id);
  }

  // Into the 3D party game `kind` (built): its lobby, then its round.
  // Played out, it's on to the next game (_again).
  _enter3d(kind) {
    if (this.round) {
      this._clearRound();
      this.round = null;
    }
    this.setBanner("");
    document.body.classList.remove("royale");
    this.mode = kind;
    this.state = "solo";
    this.solo = this.solos[kind];
    this.solo.onAgain = () => this._again();
    document.body.classList.add("solo", `solo-${kind}`, "solo-3d");
    this.solo.enter();
    this._updateBar();
    this._queueNext();
  }

  // The game after this one: the same, or (picked at random) another; a 3D
  // one is built meanwhile.
  _queueNext() {
    this.next = this._chooseGame();
    if (this._party3d(this.next)) this._buildSolo(this.next);
  }

  // A game's played out (offline): on to the next, from the tree's or a 3D
  // game's last picture.
  async _again() {
    if (this.againing) return;
    const game = this.next;
    if (this._party3d(game)) {
      const wait = (this.againing = {});
      await this._buildSolo(game);
      if (this.againing !== wait) return; // gone back to the title meanwhile (_menu)
      this.againing = null;
    }
    if (this.solo) {
      this.fader.from(this.solo.scene, this.solo.camera);
      this._endSolo();
    } else this.fader.from(this.scene, this.camera);
    if (this._party3d(game)) return this._enter3d(game);
    document.body.classList.add("royale");
    this.mode = game;
    this._startLobby();
  }

  _endSolo() {
    this.solo.leave();
    this.solo.onAgain = null;
    this.solo.online = null;
    if (this.online) this.online.d3 = null;
    this.solo = null;
    document.body.classList.remove("solo", ...[...document.body.classList].filter((c) => c.startsWith("solo-")));
  }

  // Out of a solo game, back up to the title (_beginAscent), with a message.
  _leaveSolo(message) {
    const solo = this.solo;
    this._endSolo();
    this._beginAscent(message, solo);
  }

  // Back to the title (from a lobby, the end of an offline round, or a solo game).
  _menu() {
    this.againing = null; // the next game, if it's still being built, isn't wanted
    if (this.online) this._goOffline();
    else if (this.solo) this._leaveSolo();
    else if (this.state === "lobby" || this.state === "over") this._beginAscent();
  }

  _updateOrtho() {
    if (!this.camera) return;
    const aspect = this.engine.getAspectRatio(this.camera);
    if (this.state === "clouds") return this._skyOrtho(aspect);
    // Narrow (portrait) screens zoom out until the whole play width fits, so
    // mobile players see every rival. The bottom edge (kill floor / lobby
    // ground) stays anchored at camera.y - CAMERA_HALF_HEIGHT; the extra
    // height opens upward. The screen's bottom edge is the floor on every
    // device (fall completely past it and you're out).
    const halfW = Math.max(CAMERA_HALF_HEIGHT * aspect, CAM_FOLLOW_EDGE);
    const halfH = halfW / aspect;
    this.camera.orthoTop = 2 * halfH - CAMERA_HALF_HEIGHT;
    this.camera.orthoBottom = -CAMERA_HALF_HEIGHT;
    this.camera.orthoLeft = -halfW;
    this.camera.orthoRight = halfW;
    if (this.round) {
      this.round.fillAhead = this._fillAhead();
      this.round.ceiling = this._ceiling();
    }
  }

  // A local round's solid top: the top of the screen, however tall the view
  // (a portrait phone sees twice as far up). Online it's the server's, the
  // same for everyone.
  _ceiling() {
    return Math.max(VIEW_HEIGHT, CAMERA_HALF_HEIGHT + this.camera.orthoTop);
  }

  // Build branches far enough ahead to fill this screen's view (taller on
  // portrait phones). The layout is the same; it's only revealed further up.
  _fillAhead() {
    return Math.max(VIEW_HEIGHT, CAMERA_HALF_HEIGHT + this.camera.orthoTop) + 6;
  }

  async _init() {
    const scene = this.scene;

    this.camera = new BABYLON.FreeCamera("cam", new V3(0, 0, -18), scene);
    this.camera.setTarget(new V3(0, 0, 0));
    this.camera.minZ = 0.1;
    this.camera.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
    this._updateOrtho();

    // The bark picture on the platforms (the tree's own, once it's loaded:
    // _buildColumn).
    const bark = new BABYLON.StandardMaterial("barkWood", scene);
    bark.diffuseTexture = new BABYLON.Texture("./assets/bark.png", scene);
    bark.specularColor = BABYLON.Color3.Black();
    this.branchMats = { platform: bark };
    // Load the apple once; instantiate per competitor.
    this.appleContainer = await BABYLON.SceneLoader.LoadAssetContainerAsync(
      "./assets/",
      "apple.glb",
      scene,
    );
    const titleWords = await BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "title.glb", scene);
    await this._buildColumn();
    this.faceTextures = loadFaces(scene);
    if (typeof window.AppleSliceBurstEffect === "function") {
      this.sliceBurst = new window.AppleSliceBurstEffect(scene);
      await this.sliceBurst.preload();
    }

    // Eyes follow travel direction — applied after animations evaluate.
    scene.onAfterAnimationsObservable.add(() => {
      const dt = this.engine.getDeltaTime() / 1000;
      for (const v of this.views) v.updateEyes(dt);
      if (this.trophy) this.trophy.update(dt, this.state === "over" && this.youWon);
      if (this.lobbyClouds) this.lobbyClouds.update(dt);
      this._updateCharge();
      this._updateColumn(dt);
      if (this.lobbyGrass) {
        this.lobbyGrass.update(dt, 1.2 + 0.8 * Math.sin(0.3 * this.t)); // a breeze, rising and falling
        // The grass gives way round the feet of the apples standing in it.
        const near = (v) => v.core && v.core.alive && v.y - APPLE_FOOT < LOBBY_GROUND_Y + 0.4;
        this.lobbyGrass.press(this.views.map((v) => near(v) && { x: v.x, y: LOBBY_GROUND_Y, z: 0, r: 0.9 }), true);
      }
    });

    this.logo = new Logo(scene, this.camera, titleWords, this.appleContainer, this.faceTextures, () => this._logoBand());
    paintApple(this.logo.apple.node, this.colour);
    this.trophy = new Trophy(this, titleWords);
    this._buildCrown();
    // Clouds over the treetop (the title, and the fall from it): the view's
    // sides, and from the treetop (at z 20; they pass just in front) to the
    // top of the title's view, fixed to the treetop so the fall carries it
    // away. And clouds in the lobby's sky, between the grass and the tree's
    // leaves, behind the trunk.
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
    this._showTitle();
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
    for (const el of this.labels) el.remove();
    this.labels = [];
  }

  // A local lobby, for Royale.
  _startLobby() {
    this._hideTitle();
    this.crown.setEnabled(false); // the tree goes on up for ever (the fall from the title puts its top back: _beginDescent)
    this._clearRound();
    this._queueNext();

    this.round = new Round({ seed: (Math.random() * 2 ** 32) >>> 0, fillAhead: this._fillAhead(), ceiling: this._ceiling() });
    this.state = "lobby";
    this.lobbyTimer = LOBBY_TIME;
    this.goTimer = 0;
    this.acc = 0;

    // The tree background stays on — on load only its bottom shows at the top
    // of the screen (blue sky fills the middle, green ground the bottom).
    this._buildLobby();

    // Apples milling about on the ground.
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

    // Green ground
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
    this.lobbyGroundMat = gmat;

    // Grass as in Apple Toss (grass.js), seen side on. In front of the
    // apples, no higher than the ground they stand on: blades of its full
    // height rooted from the bottom of the lobby's view up, the topmost
    // with their tips just at the top of the green; lower ones are nearer,
    // so they overlap as a lawn does. And behind the apples a row standing
    // on the top of the green, two thirds of the way up them, so the
    // ground reads as having depth.
    const cam = this.camera;
    const depth = LOBBY_GROUND_Y - (LOBBY_CAM_Y + cam.orthoBottom); // of ground in view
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
    this.lobbyGroundMat = this.lobbyGrass = null;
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
      this._placeCrown(); // the view's size may have changed
      this.clouds.update(dt);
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

    // In the lobby, what to do, in a few words (as the 3D games' lobbies).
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

    // The lobby's countdown waits for the fall from the title to land, and
    // you can't move till then.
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
      this.input.consumeRestart(); // drop a stale press/tap from mid-round
      const w = this.views[this.round.winner];
      this.youWon = !!w && w.isHuman; // the trophy comes out
      const msg = w ? `${this._nameOf(w.index)} wins` : "Draw";
      this.setBanner(this.youWon ? "" : wonWords(msg)); // the trophy says it
    }
  }

  // Keep one bark mesh per core branch (the lobby ground is drawn as grass).
  // Online, a match's carry up is drawn as a fall (_fallIn): the start branch
  // there from the first, nothing carrying anyone.
  _syncBranches(alpha) {
    const live = new Set();
    const r = this.round;
    const fall = this.online && r.phase === "transition";
    for (const b of fall ? [...r.branches, FALL_START] : r.branches) {
      if (b.ground || (fall && r.apples.some((a) => a.carrier === b))) continue;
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

  // Horizontally follow the human so they stay on screen. On wide screens the
  // whole field fits (bound = 0) so the camera stays centered; on narrow mobile
  // screens it pans to keep the player in view, clamped to the play area.
  _updateCameraX(dt) {
    const halfW = this.camera.orthoRight;
    const bound = Math.max(0, CAM_FOLLOW_EDGE - halfW);
    const you = this.views[this.humanIdx];
    const targetX =
      you && you.core.alive ? Math.max(-bound, Math.min(bound, you.x)) : 0;
    this.camera.position.x +=
      (targetX - this.camera.position.x) * (1 - Math.exp(-CAM_FOLLOW_LERP * dt));
  }

  // ── Online (net.js) ──────────────────────────────────────────────
  // The server runs the round; we mirror it in a core Round (same branches,
  // same phases), predict our own apple with the core, and draw everyone
  // else INTERP_STEPS behind the newest snapshot, blended between two.
  // Between matches we're in our room's clouds (below: the same, with the
  // clouds' rules).

  // A choice on the multiplayer screen, online (`id`, from its button
  // `btn`, busy till we're in): a public room, a private room of our own
  // (its game the one last picked, if that's played online), or a friend's
  // by its code.
  _pickOnline(id, btn) {
    if (this.online) return; // (already on the way)
    if (id === "code") {
      this.codeEntry = true;
      return this._openSelect("multi", true);
    }
    let entry;
    if (id === "private") entry = { t: "mk", g: ONLINE_GAMES.includes(this.pick) ? this.pick : "royale" };
    else if (id === "join") {
      const code = (this.invite || document.getElementById("code").value).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!code) return;
      entry = { t: "jn", r: code };
    } else entry = { t: "q" };
    if (btn.tagName === "BUTTON") btn.classList.add("busy");
    const at = this._pictureAt();
    if (at) entry.at = at.at;
    this._goOnline(entry, btn);
  }

  // Connect, and into a room (entry: net.js's). We stay on the menu till the
  // server says what we're in (_onlineView).
  _goOnline(entry, btn) {
    const name = this.playerName || "Apple";
    // Each online game's rules fingerprint, in GAME_ORDER, the clouds', then
    // the protocol's version: the server's `hi` must say the same.
    // (Worked out once: each plays a headless round.)
    const digest = (id) => (RULES_DIGESTS[id] ??= id === "royale" ? APPLE_CORE.rulesDigest() : modeDigest(id, this._party3d(id).Rules));
    const o = (this.online = {
      net: null,
      view: null, // what's shown: "clouds", "royale", or a 3D game's id
      btn,
      room: null, // the server's `rm`
      phase: null, // the match's, as the newest snapshot has it
      d3: null, // a 3D game's Online3D (online3d.js)
      mirror: null, // the core Round mirroring our match (Royale)
      rules: [...ONLINE_GAMES.map(digest), (RULES_DIGESTS.clouds ??= modeDigest("clouds", CLOUDS)), NET_PROTOCOL].join("."),
      snaps: [], // recent snapshots, oldest first
      renderK: 0, // the (fractional) server step others are drawn at
      events: [], // not yet shown: [id, step, type, ...]
      lastEvent: 0,
      pending: [], // our inputs the server hasn't applied yet
      seq: 0,
      acc: 0,
    });
    const live = (fn) => (...args) => this.online === o && fn(...args);
    o.net = new AppleNet(
      name,
      this.colour,
      {
        onHello: live((rules) => rules !== o.rules && this._goOffline("This page is out of date — reload it to play online.")),
        onRoom: live((rm) => this._onRoom(rm)),
        onNoRoom: live((why, rejoining) => this._goOffline(rejoining ? "Your lobby's gone." : NO_ROOM[why])),
        onSnapshot: live((s) => this._onSnapshot(s)),
        onReconnecting: live(() => (o.reconnecting = true)),
        onClose: live((reason) => this._goOffline(`Offline: ${reason}.`)),
      },
      entry,
    );
  }

  _goOffline(message) {
    const o = this.online;
    if (!o) return;
    this.online = null;
    o.net.close();
    if (o.btn && o.btn.classList) o.btn.classList.remove("busy");
    if (!o.view || o.room) this.invite = null; // (tried, or in: not again)
    this._renderRoom();
    this.input.consumeRestart(); // a press from online doesn't restart offline
    if (!o.view) {
      // Still on the menu: back to the title, with why.
      this._closeSelect();
      document.getElementById("titlemsg").textContent = message || "";
    } else if (this.solo) this._leaveSolo(message);
    else this._beginAscent(message);
    this.humanIdx = Math.floor(NUM_APPLES / 2);
  }

  // Our room, as it changes (who's in it, its vote or game).
  _onRoom(rm) {
    const o = this.online;
    if (rm.vo && (!o.room || String(o.room.vo) !== String(rm.vo))) o.myVote = -1; // a new vote
    o.room = rm;
    o.reconnecting = false;
    if (rm.r === this.invite) {
      this.invite = null;
      const url = new URL(location.href);
      url.searchParams.delete("room");
      history.replaceState(null, "", url); // (a reload isn't another join)
    }
    this._renderRoom();
  }

  // The server's snapshot of our room's clouds or our match: to the
  // clouds', to Royale's mirror, or to the 3D game's Online3D; a new one
  // first shown (_onlineView).
  _onSnapshot(s) {
    const o = this.online;
    if (!o || s.k === undefined) return; // not in a room yet
    o.latest = s;
    o.phase = s.ph;
    o.lobbyLeft = s.lt; // (seconds left to vote)
    if (s.n) {
      // Sent with a match's (or the clouds') first snapshot and when they change.
      o.names = s.n;
      o.colours = s.c;
    }
    const g = s.g || "royale";
    if (o.view !== g) this._onlineView(g, s);
    else if (g === "clouds") this._onSkySnapshot(s);
    else if (g === "royale") this._onRoyaleSnapshot(s);
    else o.d3.snapshot(s);
  }

  // Show `g` (the clouds, or a game): from the menu, the clouds (your
  // apple dropping into them: _enterSky); then each match fades in over
  // them as it begins, and they over it as it ends. A 3D game is built the
  // first time (snapshots meanwhile dropped: it starts from the newest).
  async _onlineView(g, s) {
    const o = this.online;
    if (o.switching) return;
    if (this._party3d(g) && !this.solos[g]) {
      o.switching = true;
      await this._buildSolo(g);
      o.switching = false;
      if (this.online === o) this._onSnapshot(o.latest);
      return;
    }
    const from = o.view;
    o.view = g;
    if (o.btn && o.btn.classList) o.btn.classList.remove("busy");
    if (g === "clouds") return this._enterSky(from, s);
    // A match: whatever was shown (the clouds, or the last match) fades away over it.
    if (this.solo) {
      this.fader.from(this.solo.scene, this.solo.camera);
      this._endSolo();
    } else this.fader.from(this.scene, this.camera);
    document.body.classList.remove("selecting");
    this.logo.show(false);
    this.logoOut = null;
    this.clouds.show(false);
    this.crown.setEnabled(false);
    this._clearRound();
    this.round = null;
    if (this._party3d(g)) return this._enterOnline3d(g, s);
    document.body.classList.add("royale");
    this.mode = "royale";
    this.state = "transition";
    this.column.setEnabled(true);
    this._updateOrtho();
    o.mirror = null;
    this._onRoyaleSnapshot(s);
  }

  // Into the 3D game `g` (built), online: its drawing shows the server's
  // round (online3d.js), and play again is the server's next round.
  _enterOnline3d(g, s) {
    const o = this.online;
    o.mirror = null;
    this.setBanner("");
    document.body.classList.remove("royale");
    this.mode = g;
    this.state = "solo";
    this.solo = this.solos[g];
    this.solo.onAgain = () => {};
    o.d3 = this.solo.online = new Online3D(this.solo, this._party3d(g), this);
    document.body.classList.add("solo", `solo-${g}`, "solo-3d");
    this.solo.enter();
    o.d3.snapshot(s);
    this._updateBar();
  }

  // Each frame in a 3D game online (online3d.js): the bar and the room's panel.
  _onlineTick() {
    this._updateBar();
    this._renderRoom();
  }

  // In the clouds, a room's panels: a private room's (top middle, index.html
  // #room): its code, who's in it, its game (the host's to pick, and to
  // start), and the invite; a public room's vote (#vote, _renderVote).
  _renderRoom() {
    const o = this.online;
    const room = o && o.room;
    let html = "";
    if (room && !room.pub && o.view === "clouds") {
      const esc = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
      const picks = games().filter((m) => ONLINE_GAMES.includes(m.id)).map((m) => [m.id, m.name]);
      const who = room.p.map((x) => `<li${x.a ? ' class="away"' : ""}><i style="background:${cssColour(x.c)}"></i>${esc(x.n)}${x.h ? " ★" : ""}</li>`).join("");
      const name = (picks.find(([id]) => id === room.pick) || ["", ""])[1];
      const pick = room.host && !room.on
        ? `<div class="radio picks">${picks.map(([id, n]) => `<button data-pick="${id}" role="radio" aria-checked="${id === room.pick}">${n}</button>`).join("")}</div>`
        : `<p class="game">${esc(name)}</p>`;
      const text = `Come play Apple Royale with me: ${this._inviteUrl(room.r)}`;
      const invite = navigator.share
        ? `<button data-room="share">Invite</button>`
        : `<a class="button" href="sms:?&body=${encodeURIComponent(text)}">Text</a>`;
      const go = room.host && !room.on ? `<button data-room="go" class="on">Start</button>` : "";
      const now = room.wait ? "a match is on: you're in the next one" : room.on ? "starting…" : room.host ? "" : "waiting for the host to start";
      html =
        `<p>Lobby <b>${esc(room.r)}</b></p><ul>${who}</ul>${pick}` +
        `<div class="acts">${invite}<button data-room="copy">${this.copied === room.r ? "Copied" : "Copy link"}</button>${go}</div>` +
        (now ? `<p>${now}</p>` : "");
    }
    if (html !== this.roomHtml) {
      this.roomHtml = html;
      const el = document.getElementById("room");
      el.innerHTML = html;
      el.hidden = !html;
    }
    this._renderVote();
  }

  // A public room's vote, in the clouds (index.html #vote): its three
  // games as cards, each with its picture and who's voted for it, yours
  // marked; the seconds left; then the one chosen, the others faded. Or,
  // a match on without us, that we're in the next.
  _renderVote() {
    const o = this.online;
    const room = o && o.room;
    let html = "";
    if (room && room.pub && o.view === "clouds" && !this.sky?.drop) {
      if (room.wait) html = `<p class="head">a match is on: you're in the next one</p>`;
      else if (room.vo) {
        const won = room.won ?? -1;
        const mine = won < 0 && o.myVote >= 0 ? o.myVote : room.p[room.i]?.v ?? -1;
        const name = (id) => games().find((m) => m.id === id).name;
        const cards = room.vo
          .map((id, i) => {
            const dots = room.p.filter((x) => x.v === i && !x.a).map((x) => `<i style="background:${cssColour(x.c)}"></i>`).join("");
            const cls = won < 0 ? (i === mine ? "mine" : "") : i === won ? "won" : "out";
            return `<button data-vote="${i}" class="${cls}"${won >= 0 ? " disabled" : ""}><img src="assets/thumbs/${id}.webp" alt=""><span>${name(id)}</span><b>${dots}</b></button>`;
          })
          .join("");
        const head = won >= 0 ? `${name(room.vo[won])}!` : `vote for the next game${o.lobbyLeft !== undefined ? ` · ${o.lobbyLeft}` : ""}`;
        html = `<p class="head">${head}</p><div class="cards">${cards}</div>`;
      }
    }
    if (html === this.voteHtml) return;
    this.voteHtml = html;
    const el = document.getElementById("vote");
    el.innerHTML = html;
    el.hidden = !html;
  }

  // Our vote: the card at i (shown at once; the server's word follows).
  _vote(i) {
    const o = this.online;
    const room = o && o.room;
    if (!room || !room.pub || !room.vo || room.won !== undefined || room.wait || o.view !== "clouds") return;
    o.myVote = i;
    o.net.vote(i);
    this._renderVote();
  }

  // The link to our private lobby (keeping ?server and ?lag, for testing).
  _inviteUrl(code) {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set("room", code);
    const here = new URLSearchParams(location.search);
    for (const k of ["server", "lag"]) if (here.get(k)) url.searchParams.set(k, here.get(k));
    return url.toString();
  }

  // Invite friends to our lobby: the share sheet (`share`: text it, or
  // whatever they like), else the link copied.
  _invite(share) {
    const code = this.online.room.r;
    const url = this._inviteUrl(code);
    if (share && navigator.share) return navigator.share({ title: "Apple Royale", text: "Come play Apple Royale with me", url }).catch(() => {});
    const done = () => {
      this.copied = code;
      this._renderRoom();
    };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => prompt("Copy this link:", url));
    else prompt("Copy this link:", url);
  }

  // ── The clouds (modes/clouds.js) ──
  // Our room's clouds, between matches: on the title's sky, the clouds'
  // rules (the core's, with the clouds for branches) mirrored as a match's
  // are (_onRoyaleSnapshot, _updateOnline), our apple predicted on them.
  // Every screen sees CLOUDS.HALF_W either side (a wide one more, to see
  // MIN_HALF_H up and down), the bottom of the sky at the bottom of the
  // screen (skyView).

  // Into the clouds: from the multiplayer screen (from null), our apple
  // dropping from its place there; or from a match, which fades away over
  // them.
  _enterSky(from, s) {
    const o = this.online;
    if (this.solo) {
      this.fader.from(this.solo.scene, this.solo.camera);
      this._endSolo();
    } else if (from) this.fader.from(this.scene, this.camera);
    // (From the multiplayer screen: where our apple's picture is on it, and the view then.)
    const cam = this.camera;
    const pic = !from && this._pictureAt();
    const was = { l: cam.orthoLeft, r: cam.orthoRight, t: cam.orthoTop, b: cam.orthoBottom, x: cam.position.x, y: cam.position.y };
    document.body.classList.remove("selecting", "titlescreen");
    document.body.classList.add("royale");
    this.logo.show(false);
    this.logoOut = null;
    this.descent = null;
    this.input.sample(); // drop taps made on the menu
    this._clearRound();
    this.mode = "royale";
    this.state = "clouds";
    this.setBanner("");
    // The title's sky, and its clouds (from the menu, as they are on the
    // screen: _dropFrom).
    this._updateOrtho();
    this.column.setEnabled(false);
    this.crown.setEnabled(true);
    this.crown.position.y = cam.position.y + cam.orthoBottom - 1; // (the sky's clouds keep above it)
    if (from) this.clouds.scatter();
    this.clouds.show(true);
    // Our room's clouds, and every apple on them.
    const lobby = new CLOUDS.Lobby(s.seed);
    o.mirror = this.round = lobby.round;
    this.sky = { lobby, seed: s.seed, row: new CLOUDS.Row(this.scene, lobby), t: 0, drop: null };
    o.snaps = [];
    o.events = [];
    o.lastEvent = 0;
    o.pending = [];
    o.renderK = s.k - INTERP_STEPS;
    this.humanIdx = s.you;
    for (let i = 0; i < CLOUDS.N; i++) {
      const v = new AppleView(this, i, i === s.you);
      v.attachModel(this.appleContainer);
      v.mesh.setEnabled(false);
      this.views.push(v);
    }
    this._onSkySnapshot(s);
    const me = lobby.apples[s.you];
    if (pic && me.alive) this.sky.drop = this._dropFrom(pic, was, me);
    this._updateOrtho();
    this._updateBar();
  }

  // Our apple's picture on the multiplayer screen (between the arrows):
  // where on the screen its feet are (fx, fy: shares of the way across and
  // down), and how tall it is (h, a share of the screen's height); and
  // `at`, where that is in the clouds (where the server's to drop our apple
  // in from: _goOnline).
  _pictureAt() {
    const img = document.getElementById("meApple");
    const box = img && img.getBoundingClientRect();
    const canvas = this.engine.getRenderingCanvas().getBoundingClientRect();
    if (!box || !box.width || !canvas.width) return null;
    const fx = (box.left + box.width / 2 - canvas.left) / canvas.width;
    const fy = (box.top + 0.86 * box.height - canvas.top) / canvas.height; // (its apple stands low in it)
    const { halfW, halfH } = skyView(canvas.width / canvas.height);
    const round2 = (v) => Math.round(v * 100) / 100;
    return { fx, fy, h: (0.7 * box.height) / canvas.height, at: [round2(halfW * (2 * fx - 1)), round2(2 * halfH * (1 - fy) + APPLE_FOOT)] };
  }

  // The drop from the multiplayer screen (as the clouds' view comes in):
  // the view as it was there, moved to have our apple (me, just in) where
  // its picture was, and how big it's to be drawn at first to be the
  // picture's size; easing from there into the clouds' own (_skyOrtho).
  // The sky's clouds are moved with it, so the screen doesn't change.
  _dropFrom(pic, was, me) {
    const cam = this.camera;
    const [w, h] = [was.r - was.l, was.t - was.b];
    const l = me.x - pic.fx * w;
    const t = me.y - APPLE_FOOT - cam.position.y + pic.fy * h;
    const dx = l - was.l - was.x;
    const dy = cam.position.y + t - was.t - was.y;
    for (const c of this.clouds.clouds) c.mesh.position.x += dx, c.mesh.position.y += dy;
    return { ortho: { l, r: l + w, t, b: t - h }, k: (pic.h * h) / APPLE_BODY };
  }

  // The clouds' view (_updateOrtho): HALF_W either side, the bottom of the
  // sky at the bottom of the screen. Coming from the multiplayer screen,
  // its own view (moved: _dropFrom) eases into this.
  _skyOrtho(aspect) {
    const cam = this.camera;
    const { halfW, halfH } = skyView(aspect);
    let [l, r, t, b] = [-halfW, halfW, halfH, -halfH];
    const d = this.sky && this.sky.drop;
    if (d) {
      const e = fallEase(Math.min(1, this.sky.t / SKY_DROP_TIME));
      [l, r, t, b] = [d.ortho.l + (l - d.ortho.l) * e, d.ortho.r + (r - d.ortho.r) * e, d.ortho.t + (t - d.ortho.t) * e, d.ortho.b + (b - d.ortho.b) * e];
    }
    Object.assign(cam, { orthoLeft: l, orthoRight: r, orthoTop: t, orthoBottom: b });
    cam.position.set(0, halfH, -18);
  }

  _disposeSky() {
    if (!this.sky) return;
    this.sky.row.dispose();
    this.sky = null;
  }

  // A snapshot of the clouds: as a match's (_onRoyaleSnapshot), ours
  // played on from the server's word of it with the clouds where they'll
  // be at each step (the inputs not yet taken: the steps after this one).
  _onSkySnapshot(s) {
    const o = this.online;
    const sky = this.sky;
    if (!sky) return;
    const lobby = sky.lobby;
    o.snaps.push(s);
    if (o.snaps.length > 40) o.snaps.shift();
    if (s.n) for (const v of this.views) v.paint();
    for (const e of s.ev || []) {
      if (e[0] > o.lastEvent) o.events.push(e);
      o.lastEvent = Math.max(o.lastEvent, e[0]);
    }
    o.pending = o.pending.filter((p) => p.s > s.ack);
    const me = lobby.apples[s.you];
    if (!s.me) return;
    const [bx, by] = [me.x, me.y];
    applyFullState(me, s.me, lobby.round);
    o.pending.forEach((p, j) => this._skyStep(me, p.input, s.k + 1 + j));
    const v = this.views[s.you];
    // (In again from above, or new: there at once, nothing to ease from.)
    if (Math.abs(bx - me.x) < 3 && Math.abs(by - me.y) < 3) {
      v.errX += bx - me.x;
      v.errY += by - me.y;
    } else v.savePrev();
  }

  // Our apple, one step on (step k's) by the clouds' rules.
  _skyStep(me, input, k) {
    const lobby = this.sky.lobby;
    lobby.carry(me, k);
    lobby.place(k);
    me.step(DT, input, lobby.round);
    lobby.fall(me);
  }

  // A frame in the clouds.
  _updateSky(dt) {
    const o = this.online;
    const sky = this.sky;
    if (!sky || !o.snaps.length) return;
    const lobby = sky.lobby;
    sky.t += dt;
    this.clouds.update(dt);
    if (sky.drop && sky.t >= SKY_DROP_TIME) {
      sky.drop = null;
      this._renderVote();
    }
    if (sky.drop || sky.t < SKY_DROP_TIME + 0.1) this._updateOrtho();
    const newest = o.snaps[o.snaps.length - 1];
    const me = lobby.apples[this.humanIdx];
    const mine = this.views[this.humanIdx];

    // Our inputs: one per step, sent and predicted.
    o.acc = Math.min(o.acc + dt, 0.25);
    while (o.acc >= DT) {
      o.acc -= DT;
      const input = this.input.sample();
      o.seq++;
      o.net.input(o.seq, input);
      if (!me.alive) continue;
      o.pending.push({ s: o.seq, input });
      if (o.pending.length > 120) o.pending.shift();
      mine.savePrev();
      const y = me.y;
      this._skyStep(me, input, newest.k + o.pending.length);
      if (me.y > y + 10) mine.savePrev(); // (in again from above: no streak down the sky)
    }

    // Everyone else, blended between the two snapshots round renderK.
    const target = newest.k - INTERP_STEPS;
    o.renderK += dt / DT;
    if (Math.abs(target - o.renderK) > 30) o.renderK = target;
    else o.renderK += (target - o.renderK) * 0.05;
    let s0 = o.snaps[0];
    let s1 = newest;
    for (let i = o.snaps.length - 1; i > 0; i--) {
      if (o.snaps[i - 1].k <= o.renderK) {
        s0 = o.snaps[i - 1];
        s1 = o.snaps[i];
        break;
      }
    }
    const f = s1.k > s0.k ? Math.max(0, Math.min(1, (o.renderK - s0.k) / (s1.k - s0.k))) : 1;
    for (const a of lobby.apples) {
      if (a.index === this.humanIdx) continue;
      const q = s1.a[a.index];
      const p = s0.a[a.index] || q;
      a.alive = !!q;
      if (!q) continue;
      this.views[a.index].savePrev();
      setFromSnapshot(a, q, p, Math.abs(q[1] - p[1]) > 10 ? 1 : f); // (in again from above: no streak)
    }
    while (o.events.length && o.events[0][1] <= o.renderK) this._onlineEvent(o.events.shift());
    lobby.place(o.renderK); // (the clouds as the others are drawn)

    // The clouds rise into the view as it comes in; our apple comes from
    // the multiplayer screen to where it's falling, shrinking to its size.
    const rise = Math.min(1, sky.t / SKY_RISE_TIME);
    const low = sky.t < SKY_RISE_TIME + 0.1 ? -SKY_RISE * (1 - rise) ** 2 : 0;
    sky.row.update(low);
    const alpha = o.acc / DT;
    for (const v of this.views) {
      v.mesh.setEnabled(v.core.alive);
      v.render(dt, v.index === this.humanIdx ? alpha : 1);
      if (v.index !== this.humanIdx) v.mesh.position.y += low;
    }
    // Ours, the size of its picture at first, shrinking to its own (on its feet).
    const d = sky.drop;
    const k = d ? d.k + (1 - d.k) * fallEase(Math.min(1, sky.t / SKY_DROP_TIME)) : 1;
    mine.mesh.scaling.setAll(k);
    mine.mesh.position.y += APPLE_FOOT * (k - 1);

    this._updateShake(dt);
    this._updateLabels();
    this._updateHUD();
  }

  // A fresh match: a mirror round (built as the server's began, from its
  // core lobby, unseen), the view up in the tree where it's played.
  _newMirror(s) {
    const o = this.online;
    this._clearRound();
    o.mirror = new Round({ seed: s.seed, fillAhead: this._fillAhead() });
    o.mirror.startLobby();
    o.snaps = [];
    o.events = [];
    o.lastEvent = 0; // event ids start again with each match
    o.pending = [];
    o.renderK = s.k - INTERP_STEPS;
    o.fallT = 0;
    this.round = o.mirror;
    this.humanIdx = s.you;
    this.camera.position.set(0, C.GAME_CAM_Y, -18);
    this.prevCamY = C.GAME_CAM_Y;
    this.setBanner("");
  }

  _onRoyaleSnapshot(s) {
    const o = this.online;
    // What a snapshot leaves out: values that only matter in another phase.
    s.tt ??= s.ph === "lobby" ? 0 : 1;
    s.cd ??= 0;
    s.w ??= -1;
    if (!o.mirror || s.seed !== o.mirror.seed) this._newMirror(s);
    const m = o.mirror;
    // New seats (humans arriving, bots at the start) join while it's a lobby.
    while (m.apples.length < s.a.length && m.phase === "lobby") {
      const a = m.addApple(s.a[m.apples.length][0]);
      setFromSnapshot(a, s.a[a.index]);
      const v = new AppleView(this, a.index, a.index === s.you);
      v.attachModel(this.appleContainer);
      this.views.push(v);
    }
    const phase = m.phase;
    m.mirror({ phase: s.ph, scrollY: s.sy, scrollSpeed: s.ss, roundTime: s.rt, countdown: s.cd, transT: s.tt, winner: s.w });
    if (m.phase !== phase) this._onOnlinePhase(m.phase);

    o.snaps.push(s);
    if (o.snaps.length > 40) o.snaps.shift();
    if (s.n) for (const v of this.views) v.paint(); // (o.names: _onSnapshot)
    for (const e of s.ev || []) {
      if (e[0] > o.lastEvent) o.events.push(e);
      o.lastEvent = Math.max(o.lastEvent, e[0]);
    }

    // Reconcile: take the server's state of our apple at the last input it
    // applied, then replay the inputs it hasn't seen yet.
    o.pending = o.pending.filter((p) => p.s > s.ack);
    const me = m.apples[s.you];
    if (me && s.a[s.you] === 0) me.alive = false; // we're out: no more `me` to say so
    if (me && s.me && this._predicting()) {
      const bx = me.x;
      const by = me.y;
      applyFullState(me, s.me, m);
      for (const p of o.pending) me.step(DT, p.input, m);
      const v = this.views[s.you];
      v.errX += bx - me.x;
      v.errY += by - me.y;
    }
  }

  // Our apple is predicted while we can move it: in play.
  _predicting() {
    const o = this.online;
    const me = o.mirror && o.mirror.apples[this.humanIdx];
    return !!me && me.alive && o.mirror.phase === "playing";
  }

  _onOnlinePhase(phase) {
    this.state = phase;
    if (phase === "playing") this.goTimer = GO_BANNER_TIME;
    else if (phase === "over") {
      const w = this.online.mirror.winner;
      this.youWon = w === this.humanIdx;
      const msg = w >= 0 ? `${this._nameOf(w)} wins` : "Draw";
      this.setBanner(this.youWon ? "" : `${msg}  —  next round soon`);
    }
  }

  _updateOnline(dt, fallY) {
    const o = this.online;
    if (!o.mirror) return;
    const m = o.mirror;
    const me = m.apples[this.humanIdx];
    const myView = this.views[this.humanIdx];

    // Our inputs: one per step, sent and (while we can move) predicted.
    o.acc = Math.min(o.acc + dt, 0.25);
    while (o.acc >= DT) {
      o.acc -= DT;
      const input = this.input.sample();
      o.seq++;
      o.net.input(o.seq, input);
      if (this._predicting()) {
        o.pending.push({ s: o.seq, input });
        if (o.pending.length > 120) o.pending.shift();
        myView.savePrev();
        me.step(DT, input, m);
      }
    }

    // Everyone else (and us, when not predicting): blended between the two
    // snapshots around renderK, which runs at real time a little behind.
    const newest = o.snaps[o.snaps.length - 1];
    const target = newest.k - INTERP_STEPS;
    o.renderK += dt / DT;
    if (Math.abs(target - o.renderK) > 30) o.renderK = target;
    else o.renderK += (target - o.renderK) * 0.05;
    let s0 = o.snaps[0];
    let s1 = newest;
    for (let i = o.snaps.length - 1; i > 0; i--) {
      if (o.snaps[i - 1].k <= o.renderK) {
        s0 = o.snaps[i - 1];
        s1 = o.snaps[i];
        break;
      }
    }
    const f = s1.k > s0.k ? Math.max(0, Math.min(1, (o.renderK - s0.k) / (s1.k - s0.k))) : 1;
    const predicting = this._predicting();
    for (const a of m.apples) {
      if (a.index === this.humanIdx && predicting) continue;
      const q = s1.a[a.index];
      if (q === 0) a.alive = false; // out: the server stops sending it
      if (!q) continue;
      const p = s0.a[a.index] || q;
      this.views[a.index].savePrev();
      setFromSnapshot(a, q, p, f);
    }
    if (s1.ph === "transition") this._fallIn(dt);

    // Stomps and knockouts, as the apples drawn reach them.
    while (o.events.length && o.events[0][1] <= o.renderK) this._onlineEvent(o.events.shift());

    // Camera: from the blended snapshots too (where play starts, as they fall in).
    const lerp = (x, y) => x + (y - x) * f;
    this.camera.position.y = s1.ph === "transition" ? C.GAME_CAM_Y : lerp(s0.sy, s1.sy) + CAMERA_HALF_HEIGHT;
    this.ceilingY = m.scrollY + VIEW_HEIGHT;

    const alpha = o.acc / DT;
    for (const v of this.views) v.render(dt, v.index === this.humanIdx && predicting ? alpha : 1);
    this._syncBranches(1);
    this._updateCameraX(dt);

    if (m.phase === "transition") {
      const how = `${MODES[0].name}\n${HOW_TO()}`;
      if (how !== this.howShown) this.setBanner(how, true);
    } else if (m.phase === "countdown") this.setBanner(String(Math.max(1, Math.ceil(m.countdown))));
    else if (this.goTimer > 0) {
      this.goTimer -= dt;
      this.setBanner(this.goTimer > 0 ? "GO!" : "");
    }

    this._updateShake(dt);
    this._updateBgScroll();
    this._updateLabels();
    this._updateHUD();
  }

  // A Branch Climber match beginning (the core's carry up, the server's
  // transition): drawn as everyone falling from the sky to their places
  // on the start branch, one after another left to right, landing with a
  // squash. (Each apple's x is its place already: sims/royale.ts.)
  _fallIn(dt) {
    const o = this.online;
    const m = o.mirror;
    o.fallT += dt;
    const top = C.GAME_CAM_Y + this.camera.orthoTop + 2;
    const order = m.apples.filter((a) => a.alive).sort((a, b) => a.x - b.x);
    order.forEach((a, k) => {
      const t = Math.max(0, o.fallT - FALL_GAP * k);
      const h = top - C.SPAWN_REST_Y;
      const down = Math.sqrt((2 * h) / FALL_G); // seconds to fall
      const v = this.views[a.index];
      v.savePrev();
      if (t < down) {
        a.y = C.SPAWN_REST_Y + h - 0.5 * FALL_G * t * t;
        a.vy = -FALL_G * t;
        a.squish = -Math.min(0.3, 0.01 * FALL_G * t); // stretched as it falls
        a.grounded = false;
      } else {
        a.y = C.SPAWN_REST_Y;
        a.vy = 0;
        a.squish = 0.4 * Math.exp(-(t - down) * 9); // the landing
        a.grounded = true;
      }
    });
  }

  _onlineEvent(e) {
    const v = (i) => this.views[i];
    if (e[2] === "s") {
      if (v(e[3])) v(e[3]).onStomper(!!e[5]);
      if (v(e[4])) v(e[4]).onStomped(!!e[5]);
    } else if (e[2] === "o" && v(e[3])) {
      v(e[3]).eliminate();
    }
  }

  // The status line online, in any game: `alive` is the game's own (how
  // many are left) while a round's played.
  _onlineStatus(alive) {
    const o = this.online;
    const room = o.room;
    if (o.reconnecting) return "Online · reconnecting…";
    if (!o.view) return "Online · finding a room…";
    if (o.view === "clouds") {
      const n = room ? room.p.filter((x) => !x.a).length : 1;
      return `Online · ${n} player${n > 1 ? "s" : ""}`;
    }
    if (o.phase !== "playing") return "Online";
    return alive ? `Online · ${alive}` : "Online";
  }

  // Start a shake unless a stronger one is still running.
  shake(amount, kind = "hit") {
    if (amount < this.shakeAmp) return;
    this.shakeAmp = amount;
    this.shakeT = 0;
    this.shakeKind = kind;
    navigator.vibrate?.(Math.round(amount * 150)); // and the phone with it, as hard
  }

  _updateShake(dt) {
    if (this.shakeAmp < 0.005) return;
    const t = this.shakeT;
    this.shakeT += dt;
    if (this.shakeKind === "bounce") {
      // Dip down, then spring back up past rest and settle.
      this.shakeAmp *= Math.exp(-SHAKE_BOUNCE_DECAY * dt);
      this.shakeOff.y = -this.shakeAmp * Math.cos(t * SHAKE_BOUNCE_FREQ);
    } else {
      // Two out-of-step sines: jittery without looking like random noise.
      this.shakeAmp *= Math.exp(-SHAKE_DECAY * dt);
      this.shakeOff.x = this.shakeAmp * Math.sin(t * 61);
      this.shakeOff.y = this.shakeAmp * Math.cos(t * 47);
    }
    this.camera.position.x += this.shakeOff.x;
    this.camera.position.y += this.shakeOff.y;
  }

  // ── UI ───────────────────────────────────────────────────────────

  // A charge jump's charge, drawn round your apple in the world (index.html
  // #charge): a ring filling up, gold once full (and the phone ticks).
  _updateCharge() {
    const el = document.getElementById("charge");
    const v = this.views[this.humanIdx];
    const a = v && v.core.alive ? v.core : null;
    const f = a && a.charging ? Math.max(0, (a.charge - C.CHARGE_TAP) / (C.CHARGE_TIME - C.CHARGE_TAP)) : 0;
    if (f === 1 && !this.chargeFull) navigator.vibrate?.(15);
    this.chargeFull = f === 1;
    el.style.display = f > 0 ? "block" : "none";
    if (!f) return;
    const canvas = this.engine.getRenderingCanvas();
    const vp = this.camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
    const vpm = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true));
    const p = BABYLON.Vector3.Project(new V3(v.x, v.y - APPLE_FOOT + APPLE_BODY / 2, 0), BABYLON.Matrix.IdentityReadOnly, vpm, vp);
    const size = Math.max(56, (1.5 * APPLE_BODY * canvas.clientHeight) / (this.camera.orthoTop - this.camera.orthoBottom)); // never lost under a thumb
    el.style.width = el.style.height = `${size.toFixed(1)}px`;
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
    el.style.setProperty("--charge", f.toFixed(2));
    el.classList.toggle("full", f === 1);
  }

  // Your apple in colour i (round the end of APPLE_COLOURS), from now on.
  _setColour(i) {
    this.colour = (i + APPLE_COLOURS.length) % APPLE_COLOURS.length;
    store.set(COLOUR_KEY, this.colour);
    paintApple(this.logo.apple.node, this.colour);
    this._showColour();
  }

  // Your apple, between its arrows on the multiplayer screen: a picture in
  // each colour (assets/thumbs, made by tools/thumbs.js).
  _showColour() {
    document.getElementById("meApple").src = `assets/thumbs/apple-${this.colour}.webp`;
  }

  // Apple i's colour: yours your own; online, each player's (bots red);
  // offline, the bots take the other colours in turn, never yours.
  _colourOf(i) {
    if (i === this.humanIdx) return this.colour;
    if (this.online) return (this.online.colours && this.online.colours[i]) || 0;
    return otherColour(i - (i > this.humanIdx ? 1 : 0), this.colour);
  }

  _setPlayerName(raw) {
    this.playerName = raw.trim().slice(0, 16);
    store.set(NAME_KEY, this.playerName);
    // Online, tell the server once typing pauses.
    clearTimeout(this.renameTimer);
    this.renameTimer = setTimeout(() => {
      if (this.online) this.online.net.rename(this.playerName || "Apple");
    }, 400);
  }

  _nameOf(i) {
    if (i === this.humanIdx) return this.playerName || "You";
    const online = this.online && this.online.names && this.online.names[i];
    if (online) return online;
    if (i < BOT_NAMES.length) return BOT_NAMES[i];
    for (let seat = 0; seat < BOT_NAMES.length; seat++) if (!this._isBot(seat)) return BOT_NAMES[seat];
    return BOT_NAMES[0];
  }

  // Everyone but you offline; online, the seats without a player's name.
  _isBot(i) {
    return i !== this.humanIdx && !(this.online && this.online.names && this.online.names[i]);
  }

  // Each apple's name, centered just under it (HTML over the canvas).
  _updateLabels() {
    if (!this.namesEl) return;
    while (this.labels.length < this.views.length) {
      const el = document.createElement("div");
      this.namesEl.appendChild(el);
      this.labels.push(el);
    }
    while (this.labels.length > this.views.length) this.labels.pop().remove();
    const canvas = this.engine.getRenderingCanvas();
    const vp = this.camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
    const vpm = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true));
    // Yours first; a bot's name that would overlap one already shown isn't.
    const placed = [];
    const order = [...this.views].sort((a, b) => (b.index === this.humanIdx) - (a.index === this.humanIdx));
    for (const v of order) {
      const el = this.labels[v.index];
      let show = v.core.alive;
      if (!show) {
        el.style.display = "none";
        continue;
      }
      const name = this._nameOf(v.index);
      if (el.textContent !== name) {
        el.textContent = name;
        el.size = null;
      }
      el.classList.toggle("me", v.index === this.humanIdx);
      el.classList.toggle("bot", this._isBot(v.index));
      const p = BABYLON.Vector3.Project(new V3(v.x, v.y - APPLE_FOOT - 0.1, 0), BABYLON.Matrix.IdentityReadOnly, vpm, vp);
      const y = Math.min(p.y, canvas.clientHeight - 24); // keep it on screen (the lobby ground is at the very bottom)
      // Its size, measured once per name and screen width.
      if (!el.size || el.size.vw !== innerWidth) {
        el.style.display = "";
        el.size = el.offsetWidth ? { vw: innerWidth, w: el.offsetWidth, h: el.offsetHeight } : null;
      }
      const { w, h } = el.size || { w: 0, h: 0 };
      if (this._isBot(v.index)) show = !placed.some((q) => Math.abs(q.x - p.x) < (q.w + w) / 2 && Math.abs(q.y - y) < (q.h + h) / 2);
      el.style.display = show ? "" : "none";
      if (!show) continue;
      placed.push({ x: p.x, y, w, h });
      el.style.transform = `translate(${p.x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 0)`;
    }
  }

  // One short status line, top left.
  _updateHUD() {
    if (!this.hud) return;
    this._updateBar();
    let text = "";
    if (this.online) {
      text = this._onlineStatus(this.online.mirror && this.state !== "over" ? this._aliveStatus() : "");
      this._renderRoom();
    }
    else if (this.state === "lobby") text = `Round starts in ${Math.max(0, Math.ceil(this.lobbyTimer))}`;
    else if (this.state !== "transition" && this.state !== "title" && this.state !== "ascent") text = this._aliveStatus();
    if (text !== this.hud.textContent) this.hud.textContent = text;
  }

  _aliveStatus() {
    const left = this.round.apples.filter((a) => a.alive).length;
    const you = this.round.apples[this.humanIdx];
    if (this.state === "over") return "";
    return you && !you.alive ? `You're out · ${left} left` : `${left} apples left`;
  }

  // "Menu" (back to the title), top left: in a lobby, the clouds, a round
  // over, a solo game.
  _updateBar() {
    const menu = !!this.solo || this.state === "lobby" || this.state === "clouds" || (!this.online && this.state === "over");
    if (this.menuBtn.hidden === menu) this.menuBtn.hidden = !menu;
  }

  // Big words mid-screen (arena3d.js showBanner, as the 3D games'); `how`
  // for the lobby's what-to-do.
  setBanner(text, how = false) {
    showBanner(text, how);
    this.howShown = how ? text : ""; // (_update)
  }

  // The tree: its foot standing on the lobby's ground, and
  // copies of its repeating piece, kept round the view by _updateBgScroll.
  async _buildColumn() {
    const scene = this.scene;
    const c = await BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "treecolumn.glb", scene);
    c.addAllToScene();
    const column = new BABYLON.TransformNode("column", scene);
    column.position.set(0, LOBBY_GROUND_Y, COLUMN_Z);
    column.rotation.y = Math.PI; // its open side to the camera
    const root = c.rootNodes[0];
    root.parent = column;
    for (const m of c.materials) {
      m.backFaceCulling = false; // the leaves are seen from both sides
      m.twoSidedLighting = true;
    }
    const parts = (node, name) => node.getChildren().filter((n) => n.name.endsWith(name)); // a copy's are "<copy>.name"
    const tile = parts(root, "column_tile")[0];
    for (let i = 1; i < COLUMN_TILES; i++) tile.clone("column_tile", tile.parent);
    this.column = column;

    // The near half, making the tree whole until a round begins, when it
    // fades away to show the inside: the tree's outside (the model's
    // column_front_* pieces: the same shapes, leaves on the outer side with
    // their faces out), mirrored through the cut to the near side, on
    // materials of their own to fade.
    const front = new BABYLON.TransformNode("columnFront", scene);
    front.parent = column;
    front.scaling.z = -1;
    const frontRoot = new BABYLON.TransformNode("columnFrontRoot", scene); // placed as the model's root is
    frontRoot.parent = front;
    frontRoot.scaling.copyFrom(root.scaling);
    frontRoot.rotationQuaternion = root.rotationQuaternion && root.rotationQuaternion.clone();
    for (const n of root.getChildren().filter((n) => n.name.startsWith("column_front_"))) n.parent = frontRoot;
    const frontTile = parts(frontRoot, "column_front_tile")[0];
    for (let i = 1; i < COLUMN_TILES; i++) frontTile.clone("column_front_tile", frontRoot);
    this.columnFront = front;
    this.columnFrontMats = new Map();
    for (const m of frontRoot.getChildMeshes(false)) {
      if (!m.material) continue;
      if (!this.columnFrontMats.has(m.material)) {
        const mat = m.material.clone(`${m.material.name}_front`);
        mat.needDepthPrePass = false; // on while it fades (_updateColumn): then it fades as one skin, not leaf through leaf
        mat.forceDepthWrite = true; // whole, it's drawn once, nearest leaves in front
        mat.transparencyMode = BABYLON.Material.MATERIAL_ALPHABLEND;
        this.columnFrontMats.set(m.material, mat);
      }
      m.material = this.columnFrontMats.get(m.material);
      m.renderingGroupId = 1; // over the branches, trunk and far half, under the apples
    }
    this.columnOpen = 0; // 0 whole … 1 the near half gone
    // The inside's leaves, not drawn while the near half covers them (its
    // dark skin, trunk and apples stay: they show through the near leaves).
    // Once they're drawn the skin goes instead, so it's the sky that shows
    // between them.
    this.columnBack = root.getChildMeshes(false).filter((m) => m.material && /leaf/.test(m.material.name));
    for (const m of this.columnBack) m.setEnabled(false);
    this.columnSkin = root.getChildMeshes(false).filter((m) => m.material && /canopy/.test(m.material.name));

    // The platforms are its trunk's wood.
    this.branchMats.platform = c.materials.find((m) => /bark/.test(m.name)) || this.branchMats.platform;

    // Inside, the leaves darken with how deep into the tree they are (how
    // far behind the cut), to none at its edges.
    for (const m of c.materials) new ColumnDepth(m, this);
    // Readied now, while hidden, so a round's start doesn't stall on it.
    for (const m of this.columnBack) m.material.forceCompilation(m);

    // The pieces of each half: the wall's repeats, and the treetop (seen on
    // the fall from the title: a dome the shape of the canopy's rounded
    // bottom, standing on the last whole piece of wall under the crown).
    this.columnHalves = [[root, "column"], [frontRoot, "column_front"]].map(([r, name]) => ({
      tiles: parts(r, `${name}_tile`),
      top: parts(r, `${name}_top`)[0],
    }));
    for (const m of column.getChildMeshes(false)) m.isPickable = false;
  }

  // The near half is there in the title and the lobbies, and fades out as a
  // round begins (and back for the next lobby).
  _updateColumn(dt) {
    if (!this.columnFront) return;
    const whole = this.state === "lobby" || this.state === "title" || this.state === "loading" || this.state === "ascent";
    const to = whole ? 0 : 1;
    if (this.columnOpen === to) return;
    this.columnOpen = Math.max(0, Math.min(1, this.columnOpen + ((to ? 1 : -1) * dt) / COLUMN_OPEN_TIME));
    this.columnFront.setEnabled(this.columnOpen < 1);
    for (const m of this.columnBack) m.setEnabled(this.columnOpen > 0);
    for (const m of this.columnSkin) m.setEnabled(this.columnOpen === 0);
    for (const mat of this.columnFrontMats.values()) {
      mat.alpha = 1 - this.columnOpen;
      mat.needDepthPrePass = this.columnOpen > 0; // whole, it needn't be drawn twice
    }
  }

  // Hop the tree's repeats up by whole pieces so the stretch below the view
  // always starts under the camera: the picture is unchanged, but it never
  // ends.
  _updateBgScroll() {
    if (this.columnHalves) {
      // Wide enough for the view, whatever its shape, with room to spare.
      const scale = Math.max(COLUMN_SCALE_MIN, (this.camera.orthoRight + 3) / COLUMN_R);
      this.column.scaling.setAll(scale);
      const wall = LOBBY_GROUND_Y + COLUMN_BASE_H * scale; // where the repeats start
      let first = Math.max(0, Math.floor((this.camera.position.y + this.camera.orthoBottom - wall) / (COLUMN_H * scale)));
      // While the treetop is there (the title, and the fall from it), only
      // as many pieces as fit under it; in a round, on up for ever.
      const top = !!this.crown && this.crown.isEnabled();
      const fit = top ? Math.max(0, Math.floor((this.crown.position.y - 1 - COLUMN_TOP_H * scale - wall) / (COLUMN_H * scale))) : Infinity;
      first = Math.min(first, Math.max(0, fit - COLUMN_TILES));
      for (const half of this.columnHalves) {
        half.tiles.forEach((t, i) => {
          t.setEnabled(first + i < fit);
          t.position.y = COLUMN_BASE_H + (first + i) * COLUMN_H;
        });
        half.top.setEnabled(top);
        if (top) half.top.position.y = COLUMN_BASE_H + fit * COLUMN_H; // its lowest leaves hang over the wall's top ones
      }
    }
  }
}

// The tree's leaves, darker the deeper into the tree they are: added
// to its materials' shaders (the far half's; the near half's are copies made
// before this is).
class ColumnDepth extends BABYLON.MaterialPluginBase {
  constructor(material, game) {
    super(material, "ColumnDepth", 200, { COLUMNDEPTH: false });
    this.game = game;
    this._enable(true);
  }

  getClassName() {
    return "ColumnDepth";
  }

  prepareDefines(defines) {
    defines.COLUMNDEPTH = true;
  }

  getUniforms() {
    return { ubo: [{ name: "columnDepth", size: 2, type: "vec2" }], fragment: "uniform vec2 columnDepth;" };
  }

  // Where the cut is, and how deep the tree goes behind it.
  bindForSubMesh(uniformBuffer) {
    uniformBuffer.updateFloat2("columnDepth", COLUMN_Z, COLUMN_R * this.game.column.scaling.x);
  }

  getCustomCode(shaderType) {
    if (shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
#ifdef COLUMNDEPTH
        float columnIn = smoothstep(0.0, 1.0, (vPositionW.z - columnDepth.x) / columnDepth.y);
        finalColor.rgb *= mix(1.0, ${COLUMN_DEEP}, columnIn);
#endif
      `,
    };
  }
}

// ─── Bootstrap ───────────────────────────────────────────────────────

function startGame() {
  new Game(document.getElementById("renderCanvas"));
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", startGame);
} else {
  startGame();
}
