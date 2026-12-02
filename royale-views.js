// ═══════════════════════════════════════════════════════════════════════
// Branch Climber's views (royale.js): a branch's bark, an apple's model and
// face, the lobby bots' wander, the winner's trophy and the tree column's
// depth shading.
// ═══════════════════════════════════════════════════════════════════════

// Loaded before royale.js; shares its top-level scope (the constants these
// read run only once the page is up). Needs common.js and core.js.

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

const INDICATOR_Y = 2.2; // "you" arrow rest height (well above the stem)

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

    this.face = "default";
    this.faceHeld = 0;
    this.hurt = 0;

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

    // Eye bones (updateEyes).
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

    // "You" marker: a bobbing chevron.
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

  // Everything it made (clips, skeleton, face material and pictures,
  // marker), or each round would leak them.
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

// ─── Trophy ──────────────────────────────────────────────────────────
// Shown mid-screen when you win, in place of words: a gold apple on a
// turning wooden block with engraved gold plaques, in a gold glow, the
// title's words over it. Drawn in front of everything.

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

// The tree's leaves, darker the deeper into the tree they are: a plugin on
// the far half's materials (the near half's are copies made before it).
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
