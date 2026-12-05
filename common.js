// What every game on the page shares. Everything here is global:
//
//   V3, SKY, APPLE_R, FACES      the engine's vector; the sky; the apple's size; its faces
//   makeScene, addLights         a scene on the page's engine, lit as the others
//   Overlay                      a scene drawn over the others, in render pixels
//   flatMaterial, blobShadow     plain colour; the shadow under an apple
//   meshSources                  a model's meshes, hidden, to draw as instances
//   lightLeaves                  a tree model's leaves drawn in a few triangles each
//   loadFaces, Face              the face pictures; one apple's face, swapped
//   APPLE_COLOURS, appleColour,  the colours an apple comes in; yours;
//   otherColour,                 the bots' (each other apple's) against you;
//   appleSkin, paintApple        a skin in one of them; a model given one
//   rigApple, youCone, youGlow   a party game's apple, rigged; the gem over yours, the glow behind it
//   paintOffline                 a party game's apples, yours and the bots'
//   DROP_FROM, DropIn            a new apple dropping onto its spot (Toss, Run)
//   Jolt                         the shake when you lose what you'd built up (Toss, Run, Ninja)
//   Clouds                       clouds drifting across a band of sky
//   Fader                        one scene's picture fading away over the next
//   Quality                      stepping down on a device that can't keep up
//   setStyle                     a style set each frame, written only when it changes
//   store                        localStorage, never throwing

const V3 = BABYLON.Vector3;
const SKY = new BABYLON.Color3(0.3, 0.47, 0.74);
const APPLE_R = 0.85; // the apple's body radius; the model's origin is its feet
const FACES = ["elated", "o", "frown", "grimace", "woah"];

// ─── Scenes ──────────────────────────────────────────────────────────

// A scene on the page's one engine: the sky behind, and the same light in
// every game (soft all round, a little sun from the upper right).
function makeScene(engine) {
  const scene = new BABYLON.Scene(engine);
  scene.clearColor = new BABYLON.Color4(SKY.r, SKY.g, SKY.b, 1);
  const hemi = addLights(scene);
  return { scene, hemi };
}

function sceneInputOptions(scene) {
  const listeners = new AbortController();
  scene.onDisposeObservable.addOnce(() => listeners.abort());
  return { signal: listeners.signal };
}

async function initMode(mode, debugName) {
  if (mode.stick) mode.scene.onDisposeObservable.addOnce(() => mode.stick.dispose());
  try {
    await mode._init();
    if (debugName) {
      window[debugName] = mode;
      mode.scene.onDisposeObservable.addOnce(() => {
        if (window[debugName] === mode) delete window[debugName];
      });
    }
    return mode;
  } catch (error) {
    mode.scene.dispose();
    throw error;
  }
}

function addLights(scene) {
  const hemi = new BABYLON.HemisphericLight("hemi", new V3(0.2, 1, -0.4), scene);
  hemi.intensity = 0.95;
  const dir = new BABYLON.DirectionalLight("dir", new V3(-0.5, -1, 0.3), scene);
  dir.intensity = 0.4;
  return hemi;
}

// A scene of its own drawn over what's drawn before it, seen straight on in
// render pixels, the origin mid-screen (fit() after a resize).
class Overlay {
  constructor(engine, name) {
    this.engine = engine;
    this.scene = new BABYLON.Scene(engine);
    this.scene.autoClear = false;
    // Far back: in pixels a model is hundreds deep.
    const cam = new BABYLON.FreeCamera(`${name}Cam`, new V3(0, 0, -5000), this.scene);
    cam.setTarget(V3.Zero());
    cam.maxZ = 10000;
    cam.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
    this.camera = cam;
    this.fit();
  }

  fit() {
    const w = this.engine.getRenderWidth() / 2;
    const h = this.engine.getRenderHeight() / 2;
    Object.assign(this.camera, { orthoLeft: -w, orthoRight: w, orthoTop: h, orthoBottom: -h });
  }
}

// ─── Materials ───────────────────────────────────────────────────────

function flatMaterial(scene, name, hex) {
  const m = new BABYLON.StandardMaterial(name, scene);
  m.diffuseColor = BABYLON.Color3.FromHexString(hex);
  m.specularColor = BABYLON.Color3.Black();
  return m;
}

// A model's meshes, added to the scene to be drawn only as instances.
function meshSources(container) {
  container.addAllToScene();
  const meshes = container.meshes.filter((m) => m.getTotalVertices() > 0);
  for (const m of meshes) {
    m.isVisible = false;
    m.isPickable = false;
  }
  return meshes;
}

// A tree model's leaves (tosstree: many copies of leaf.glb's, a puffed
// shell of 158 triangles, in one "leaf_painted" mesh) remade as one sheet
// of 8 × LEAF_AT.length triangles each (the material is two-sided, lit
// either side). Its points are taken
// off the shell's front where the leaf's picture lies flat on it (uv), so
// each lies on the leaf as modelled, with its normal, paint and picture
// there: stalk and tip, and across it at each of LEAF_AT (shares of the
// way from stalk to tip, placed where its outline bends: 98% of its area)
// its edges, its blade either side (the paint's light, between the dark
// edges and crease) and its midrib. The copies share their uv, so where
// the points lie (leafPlan) is worked out once for each kind of leaf. A
// leaf is 5–15 px on screen; drawing all the shells' triangles was most of
// a phone's time a frame. Only for trees seen from afar: close up (Branch
// Climber's column, Run, Flight) the shell's puff shows round its edges.
const LEAF_AT = [0.28, 0.5, 0.68, 0.84, 0.96];
const LEAF_SPREAD = 0.04; // its edges this much farther from its midrib (the other 2%, and the shell's rim)
const uvKey = (x, y) => Math.round(x * 8192) * 8192 + Math.round(y * 8192);

// Where a leaf's new points lie: each as a mix of three of its corners
// (by their uv key), and its triangles (wound for a leaf as `front`'s).
// `front`: its shell's front triangles, [a, b, c] corners; u, v of a corner.
function leafPlan(front, u, v) {
  const lowest = front.flat().reduce((a, b) => (v(b) < v(a) ? b : a));
  const highest = front.flat().reduce((a, b) => (v(b) > v(a) ? b : a));
  // The leaf's width at height y in its picture: where the front's edges cross it.
  const across = (y) => {
    let lo = Infinity, hi = -Infinity;
    for (const [a, b, c] of front)
      for (const [i, j] of [[a, b], [b, c], [c, a]]) {
        if ((v(i) - y) * (v(j) - y) > 0 || v(i) === v(j)) continue;
        const x = u(i) + ((y - v(i)) / (v(j) - v(i))) * (u(j) - u(i));
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
      }
    return [lo, hi];
  };
  // A point at (x, y) in the picture: the triangle it's in (or nearest), and how much of each corner.
  const points = [];
  const point = (x, y) => {
    let best = null;
    for (const [a, b, c] of front) {
      const area = (u(b) - u(a)) * (v(c) - v(a)) - (u(c) - u(a)) * (v(b) - v(a));
      const wb = ((x - u(a)) * (v(c) - v(a)) - (u(c) - u(a)) * (y - v(a))) / area;
      const wc = ((u(b) - u(a)) * (y - v(a)) - (x - u(a)) * (v(b) - v(a))) / area;
      const w = [1 - wb - wc, wb, wc];
      const out = -Math.min(...w);
      if (!best || out < best.out) best = { out, cs: [a, b, c], w };
      if (out <= 0) break;
    }
    const w = best.w.map((k) => Math.max(0, k));
    const sum = w[0] + w[1] + w[2];
    points.push({ keys: best.cs.map((c) => uvKey(u(c), v(c))), w: w.map((k) => k / sum) });
    return points.length - 1;
  };
  const [y0, y1] = [v(lowest), v(highest)];
  const stalk = point(u(lowest), y0);
  const tip = point(u(highest), y1);
  const mid = [stalk];
  const sides = [[], [], [], []]; // left edge, left blade, right blade, right edge
  const spread = []; // [edge, its midrib] (LEAF_SPREAD)
  for (const share of LEAF_AT) {
    const y = y0 + (y1 - y0) * share;
    const [lo, hi] = across(y);
    const middle = (lo + hi) / 2;
    sides[0].push(point(lo, y));
    sides[1].push(point((lo + middle) / 2, y));
    mid.push(point(middle, y));
    sides[2].push(point((hi + middle) / 2, y));
    sides[3].push(point(hi, y));
    spread.push([sides[0].at(-1), mid.at(-1)], [sides[3].at(-1), mid.at(-1)]);
  }
  mid.push(tip);
  // Two rows of points from stalk to tip, and the triangles between them,
  // all wound alike (a mirror as the right side's).
  const tris = [];
  const strip = (inner, outer, flip) => {
    const tri = (a, b, c) => tris.push(...(flip ? [a, c, b] : [a, b, c]));
    tri(inner[0], outer[0], inner[1]);
    for (let k = 0; k < outer.length - 1; k++) {
      tri(inner[k + 1], outer[k], outer[k + 1]);
      tri(inner[k + 1], outer[k + 1], inner[k + 2]);
    }
    tri(inner[outer.length], outer[outer.length - 1], inner[outer.length + 1]);
  };
  strip(mid, sides[1], false);
  strip([stalk, ...sides[1], tip], sides[0], false);
  strip(mid, sides[2], true);
  strip([stalk, ...sides[2], tip], sides[3], true);
  return { points, tris, spread, keys: [...new Set(points.flatMap((pt) => pt.keys))] };
}

function lightLeaves(container) {
  for (const m of container.meshes) {
    if (m.material?.name !== "leaf_painted" || m.metadata?.lightLeaves) continue;
    const corners = m.getIndices();
    const [at, normal, uv, colour] = ["position", "normal", "uv", "color"].map((kind) => m.getVerticesData(kind));
    const nv = at.length / 3;
    const cn = colour.length / nv; // (3 or 4 a colour)
    // The leaves: the mesh's connected pieces, each a run of its corners
    // (in `order`, from `start`) and of its triangles (`triOrder`, `triStart`).
    const root = new Int32Array(nv);
    for (let c = 0; c < nv; c++) root[c] = c;
    const find = (x) => {
      while (root[x] !== x) x = root[x] = root[root[x]];
      return x;
    };
    for (let t = 0; t < corners.length; t += 3) {
      const a = find(corners[t]);
      root[find(corners[t + 1])] = a;
      root[find(corners[t + 2])] = a;
    }
    const leafId = new Int32Array(nv).fill(-1);
    let leaves = 0;
    for (let c = 0; c < nv; c++) {
      const r = find(c);
      if (leafId[r] < 0) leafId[r] = leaves++;
      leafId[c] = leafId[r];
    }
    if (leaves < 2) continue; // (a lone leaf, as leaf.glb, keeps its shape)
    // (`ids[i * step]` the leaf of item i.)
    const runs = (ids, step) => {
      const count = ids.length / step;
      const start = new Int32Array(leaves + 1);
      for (let i = 0; i < count; i++) start[leafId[ids[i * step]] + 1]++;
      for (let l = 0; l < leaves; l++) start[l + 1] += start[l];
      const order = new Int32Array(count);
      const fill = start.slice(0, leaves);
      for (let i = 0; i < count; i++) order[fill[leafId[ids[i * step]]]++] = i;
      return [start, order];
    };
    const [start, order] = runs(root.map((_, c) => c), 1);
    const [triStart, triOrder] = runs(corners, 3);

    const u = (c) => uv[2 * c];
    const v = (c) => uv[2 * c + 1];
    const plans = [];
    const per = 2 + 5 * LEAF_AT.length; // points a leaf
    const made = {
      positions: new Float32Array(3 * per * leaves),
      normals: new Float32Array(3 * per * leaves),
      uvs: new Float32Array(2 * per * leaves),
      colors: new Float32Array(4 * per * leaves),
      indices: new Uint32Array(3 * 8 * LEAF_AT.length * leaves),
    };
    let count = 0; // points made
    let tri = 0; // and corners of triangles
    const byKey = new Map();
    for (let l = 0; l < leaves; l++) {
      // The way the leaf faces (up its picture × across it); its shell's
      // front, the corners facing that way, by their uv key.
      let lo = order[start[l]], hi = lo, left = lo, right = lo;
      for (let i = start[l]; i < start[l + 1]; i++) {
        const c = order[i];
        if (v(c) < v(lo)) lo = c;
        if (v(c) > v(hi)) hi = c;
        if (u(c) < u(left)) left = c;
        if (u(c) > u(right)) right = c;
      }
      const d = (a, b, k) => at[3 * b + k] - at[3 * a + k];
      const fx = d(lo, hi, 1) * d(left, right, 2) - d(lo, hi, 2) * d(left, right, 1);
      const fy = d(lo, hi, 2) * d(left, right, 0) - d(lo, hi, 0) * d(left, right, 2);
      const fz = d(lo, hi, 0) * d(left, right, 1) - d(lo, hi, 1) * d(left, right, 0);
      const facing = (c) => normal[3 * c] * fx + normal[3 * c + 1] * fy + normal[3 * c + 2] * fz;
      byKey.clear();
      for (let i = start[l]; i < start[l + 1]; i++) {
        const c = order[i];
        const k = uvKey(u(c), v(c));
        const had = byKey.get(k);
        if (had === undefined || facing(c) > facing(had)) byKey.set(k, c);
      }
      let plan = plans.find((pl) => pl.keys.every((k) => byKey.has(k)));
      if (!plan) {
        // (A new kind of leaf: its front triangles, those round the rim, flat in uv, left out.)
        const front = [];
        for (let i = triStart[l]; i < triStart[l + 1]; i++) {
          const [a, b, c] = corners.slice(3 * triOrder[i], 3 * triOrder[i] + 3);
          const area = (u(b) - u(a)) * (v(c) - v(a)) - (u(c) - u(a)) * (v(b) - v(a));
          if (Math.abs(area) > 1e-7 && [a, b, c].every((x) => byKey.get(uvKey(u(x), v(x))) === x)) front.push([a, b, c]);
        }
        if (!front.length) continue;
        plans.push((plan = leafPlan(front, u, v)));
      }
      const first = count;
      for (const { keys, w } of plan.points) {
        const a = byKey.get(keys[0]), b = byKey.get(keys[1]), c = byKey.get(keys[2]);
        const [wa, wb, wc] = w;
        for (let k = 0; k < 3; k++) {
          made.positions[3 * count + k] = wa * at[3 * a + k] + wb * at[3 * b + k] + wc * at[3 * c + k];
          made.normals[3 * count + k] = wa * normal[3 * a + k] + wb * normal[3 * b + k] + wc * normal[3 * c + k];
        }
        const len = Math.hypot(made.normals[3 * count], made.normals[3 * count + 1], made.normals[3 * count + 2]) || 1;
        for (let k = 0; k < 3; k++) made.normals[3 * count + k] /= len;
        for (let k = 0; k < 2; k++) made.uvs[2 * count + k] = wa * uv[2 * a + k] + wb * uv[2 * b + k] + wc * uv[2 * c + k];
        for (let k = 0; k < cn; k++) made.colors[4 * count + k] = wa * colour[cn * a + k] + wb * colour[cn * b + k] + wc * colour[cn * c + k];
        if (cn === 3) made.colors[4 * count + 3] = 1;
        count++;
      }
      for (const [edge, rib] of plan.spread)
        for (let k = 0; k < 3; k++) made.positions[3 * (first + edge) + k] += LEAF_SPREAD * (made.positions[3 * (first + edge) + k] - made.positions[3 * (first + rib) + k]);
      // Wound as its points' normals face (a leaf mirrored has them the other way).
      const [a, b, c] = plan.tris.map((i) => 3 * (first + i));
      const e = (i, k) => made.positions[i + k] - made.positions[a + k];
      const flip =
        (e(b, 1) * e(c, 2) - e(b, 2) * e(c, 1)) * made.normals[a] +
          (e(b, 2) * e(c, 0) - e(b, 0) * e(c, 2)) * made.normals[a + 1] +
          (e(b, 0) * e(c, 1) - e(b, 1) * e(c, 0)) * made.normals[a + 2] <
        0;
      for (let t = 0; t < plan.tris.length; t += 3) {
        made.indices[tri++] = first + plan.tris[t];
        made.indices[tri++] = first + plan.tris[t + (flip ? 2 : 1)];
        made.indices[tri++] = first + plan.tris[t + (flip ? 1 : 2)];
      }
    }
    for (const kind of ["positions", "normals", "uvs", "colors"]) made[kind] = made[kind].subarray(0, (made[kind].length / (per * leaves)) * count);
    made.indices = made.indices.subarray(0, tri);
    Object.assign(new BABYLON.VertexData(), made).applyToMesh(m);
    m.metadata = { ...m.metadata, lightLeaves: true };
  }
  return container;
}

// A soft dark disc lying flat, for under an apple.
function blobShadow(scene) {
  const disc = BABYLON.MeshBuilder.CreateDisc("shadow", { radius: APPLE_R, tessellation: 24 }, scene);
  disc.rotation.x = Math.PI / 2;
  disc.material = flatMaterial(scene, "shadowMat", "#000000");
  disc.material.alpha = 0.3;
  disc.material.disableLighting = true;
  disc.isPickable = false;
  return disc;
}

// ─── Faces ───────────────────────────────────────────────────────────

// The face pictures (assets/faces/*.png), by name.
function loadFaces(scene) {
  const textures = {};
  for (const name of FACES) {
    const tex = new BABYLON.Texture(`./assets/faces/${name}.png`, scene, false, false);
    tex.hasAlpha = true;
    textures[name] = tex;
  }
  return textures;
}

// An apple model's face (its "_face" mesh), on a material of its own when
// `own` names one (apples sharing a material would all pull the same face).
// set(name) pulls a face; set(null) is the model's own.
class Face {
  constructor(node, textures, own) {
    const mesh = node.getChildMeshes(false).find((m) => /_face$/.test(m.name));
    this.mat = own ? mesh.material.clone(own) : mesh.material;
    mesh.material = this.mat;
    this.textures = textures;
    this.own = this.mat.albedoTexture || this.mat.diffuseTexture;
    this.name = null;
  }

  set(name) {
    if (name === this.name) return;
    this.name = name;
    const tex = name ? this.textures[name] : this.own;
    if (this.mat.albedoTexture !== undefined) this.mat.albedoTexture = tex;
    else this.mat.diffuseTexture = tex;
  }
}

// ─── Colours ─────────────────────────────────────────────────────────
// The colours an apple's body comes in (null: the model's own red). A new
// one wants its picture for the chooser: `node tools/thumbs.js apples`.

const APPLE_COLOURS = [
  null,
  [0.42, 0.0, 0.03], // deep red
  [0.9, 0.2, 0.02], // orange red
  [0.9, 0.6, 0.04], // yellow
  [0.33, 0.58, 0.05], // green
];
const COLOUR_KEY = "appleRoyale.colour";

// The one you've chosen (its place in APPLE_COLOURS).
function appleColour() {
  const i = +store.get(COLOUR_KEY, 0);
  return APPLE_COLOURS[i] ? i : 0;
}

// The colour of the k-th other apple (from 0) in a game against bots: the
// colours you didn't choose, in turn.
function otherColour(k, yours = appleColour()) {
  const others = APPLE_COLOURS.map((_, c) => c).filter((c) => c !== yours);
  return others[k % others.length];
}

// Keep a bot's colour tied to its seat so everyone sees the same palette.
function onlineAppleColour(seat, names, colours) {
  return names?.[seat] ? colours?.[seat] || 0 : seat % APPLE_COLOURS.length;
}

// A model's red skin in colour i: itself for red (or a colour we don't
// have), else a copy, made once.
function appleSkin(red, i) {
  if (!APPLE_COLOURS[i]) return red;
  const made = (red.painted = red.painted || []);
  if (!made[i]) {
    made[i] = red.clone(`${red.name}_${i}`);
    made[i].albedoColor = BABYLON.Color3.FromArray(APPLE_COLOURS[i]);
  }
  return made[i];
}

// An apple model (under `node`) given colour i.
function paintApple(node, i) {
  const body = node.getChildMeshes(false).find((m) => /body$/.test(m.name));
  body.red = body.red || body.material;
  body.material = appleSkin(body.red, i);
}

// A node squashed and stretched (an apple): everything under it shaded as
// though always squashed (Babylon's NONUNIFORMSCALING: the same picture
// while it isn't), so each squash and its spring back don't swap the
// meshes' shaders to and fro, every frame they bounce.
function keepSquashShading(node) {
  node._nonUniformScaling = true;
  node._updateNonUniformScalingState = () => false;
  return node;
}

// An apple for a party game, as Royale's: the model under a node placed
// (`${name}${i}`), turned (yaw, unless `yaw` is false), leaned and squashed
// (from its feet), its animations stopped and, with `idle`, its idle
// playing from somewhere in it. → { node, yaw, lean, squash, root, body, red, inst }.
function rigApple(scene, container, name, i, { yaw = true, idle = true } = {}) {
  const node = keepSquashShading(new BABYLON.TransformNode(`${name}${i}`, scene));
  const turn = yaw ? new BABYLON.TransformNode(`${name}Yaw${i}`, scene) : null;
  const lean = new BABYLON.TransformNode(`${name}Lean${i}`, scene);
  const squash = new BABYLON.TransformNode(`${name}Squash${i}`, scene);
  if (turn) turn.parent = node;
  lean.parent = turn || node;
  squash.parent = lean;
  const inst = container.instantiateModelsToScene((n) => `${name}${i}_${n}`, false);
  const root = inst.rootNodes[0];
  root.parent = squash;
  for (const ag of inst.animationGroups) ag.stop();
  const playing = idle && inst.animationGroups.find((ag) => /idle/i.test(ag.name));
  if (playing) {
    playing.start(true, 1.8 + 0.5 * Math.random());
    playing.goToFrame(playing.from + Math.random() * (playing.to - playing.from));
  }
  const body = root.getChildMeshes(false).find((m) => /body$/.test(m.name));
  return { node, yaw: turn, lean, squash, root, body, red: body.material, inst };
}

// How Branch Climber's apples go (royale-views.js, Big Apple's too), from
// a core.js apple: facing the camera, the hop clips while it goes along a
// branch (left or right as it faces), else idle; its eyes the way it faces,
// up as it rises and down as it falls. `inst`, its instantiated model.
// walk(a) after each step's pose; eyes(dt, a) after the animations (they
// override the animated eye bones).
const GAIT_BLEND = 0.15; // per-frame blend weight step between clips (~0.1s)
const EYE_MAX_YAW = 0.32;
const EYE_MAX_PITCH = 0.22;
const EYE_LERP = 7;

class AppleGait {
  constructor(inst) {
    this.anims = {};
    this.current = "";
    for (const ag of inst.animationGroups) {
      ag.stop();
      // Ease between clips instead of cutting: the jump clip ends with the
      // body raised, so a hard switch to idle on landing snapped it down.
      for (const ta of ag.targetedAnimations) {
        ta.animation.enableBlending = true;
        ta.animation.blendingSpeed = GAIT_BLEND;
      }
      const n = ag.name.toLowerCase();
      if (n.includes("jump")) this.anims.jump = ag;
      else if (n.includes("idle")) this.anims.idle = ag;
      else if (n.includes("001") || n.includes("right")) this.anims.moveR = ag;
      else if (n.includes("move") || n.includes("left") || n.includes("walk") || n.includes("run")) this.anims.moveL = ag;
    }
    // Each apple's idle its own, so they don't all breathe in unison.
    this.idlePhase = Math.random();
    this.idleSpeed = 1.8 + Math.random() * 0.5;
    this.play("idle");
    const bones = inst.skeletons.length ? inst.skeletons[0].bones : [];
    const eye = (name) => bones.find((b) => b.name === name)?.getTransformNode() || null;
    this.eyeL = eye("eyeball.l");
    this.eyeR = eye("eyeball.r");
    this.eyeLRest = this.eyeL?.rotationQuaternion?.clone() ?? null;
    this.eyeRRest = this.eyeR?.rotationQuaternion?.clone() ?? null;
    this.yaw = this.pitch = 0;
  }

  play(key) {
    if (this.current === key) return;
    const ag = this.anims[key];
    if (!ag) return;
    for (const k in this.anims) this.anims[k] && this.anims[k].stop();
    ag.start(true);
    if (key === "moveL" || key === "moveR") ag.speedRatio = 4;
    else if (key === "idle") {
      ag.speedRatio = this.idleSpeed;
      ag.goToFrame(ag.from + this.idlePhase * (ag.to - ag.from));
    } else ag.speedRatio = 2;
    this.current = key;
  }

  // The clip for now: hopping as it goes (its own way, knockback aside); in
  // the air the squash spring does the jump pose.
  walk(a) {
    const vx = a.vx - (a.bounceVx || 0);
    if (!a.grounded) this.play("idle");
    else if (!(a.jumpWindup > 0)) this.play(Math.abs(vx) > 0.1 ? (a.facing > 0 ? "moveR" : "moveL") : "idle");
  }

  eyes(dt, a) {
    if (!this.eyeL && !this.eyeR) return;
    let pitch = 0;
    if (a.vy < -1) pitch = EYE_MAX_PITCH * Math.min(1, Math.abs(a.vy) / 8);
    else if (a.vy > 1) pitch = -EYE_MAX_PITCH * 0.6;
    const f = 1 - Math.exp(-EYE_LERP * dt);
    this.yaw += (a.facing * EYE_MAX_YAW - this.yaw) * f;
    this.pitch += (pitch - this.pitch) * f;
    // (Into quaternions of its own, the same each frame: the animation puts
    // its own back on the bones, never these, so they're only ever ours.)
    const gaze = BABYLON.Quaternion.FromEulerAnglesToRef(this.pitch, this.yaw, 0, (this.gaze ||= new BABYLON.Quaternion()));
    if (this.eyeL && this.eyeLRest) this.eyeL.rotationQuaternion = gaze.multiplyToRef(this.eyeLRest, (this.eyeLAt ||= new BABYLON.Quaternion()));
    if (this.eyeR && this.eyeRRest) this.eyeR.rotationQuaternion = gaze.multiplyToRef(this.eyeRRest, (this.eyeRAt ||= new BABYLON.Quaternion()));
  }
}

// The yellow gem over yours, point down, spinning about its own upright,
// drawn over everything so it's never lost; under `parent` if given (the
// caller bobs it). A short faceted crown on a long point, each facet its
// own shade: pale at the top, a deeper yellow at the tip, lit mostly by itself.
const YOU_FACETS = 8;
const YOU_SPIN = 1.8; // radians a second
function youCone(scene, parent, height = 0.9, width = 0.8) {
  const r = width / 2, top = height / 2, girdle = top - 0.3 * height, tip = -top;
  const ring = (rad, y, turn) => Array.from({ length: YOU_FACETS }, (_, i) => {
    const a = ((i + turn) / YOU_FACETS) * Math.PI * 2;
    return [rad * Math.cos(a), y, rad * Math.sin(a)];
  });
  const g = ring(r, girdle, 0), t = ring(0.55 * r, top, 0.5);
  const pale = [1, 0.97, 0.35], gold = [1, 0.88, 0.1], deep = [1, 0.74, 0];
  const at = (y) => { // the colour by height: pale over the girdle, a deeper yellow at the tip
    if (y >= girdle) return [1, 0.97, 0.5 - 0.2 * (top - y) / (top - girdle)];
    const f = (girdle - y) / (girdle - tip);
    return f < 0.5 ? pale.map((c, k) => c + (gold[k] - c) * f * 2) : gold.map((c, k) => c + (deep[k] - c) * (f - 0.5) * 2);
  };
  const positions = [], colors = [], indices = [];
  const tri = (shade, ...ps) => { // a facet, flat: its own corners (wound for Babylon's normals out)
    for (const p of ps.reverse()) {
      indices.push(positions.length / 3);
      positions.push(...p);
      colors.push(...at(p[1]).map((c) => Math.min(1, c * shade)), 1);
    }
  };
  const c = [0, top, 0], culet = [0, tip, 0];
  for (let i = 0; i < YOU_FACETS; i++) {
    const j = (i + 1) % YOU_FACETS, h = (i + YOU_FACETS - 1) % YOU_FACETS;
    const s = i % 2 ? 0.76 : 1; // every other facet a shade deeper, so it glints as it turns
    const mid = g[i].map((v, k) => (v + g[j][k]) / 2);
    tri(1, c, t[j], t[i]); // the table
    tri(s * 1.05, t[i], g[j], g[i]); // the crown's star and kite facets
    tri(1.12 - s * 0.2, t[h], t[i], g[i]);
    tri(s, g[i], mid, culet); // the point, two facets to a side
    tri(s * 0.9 + 0.05, mid, g[j], culet);
  }
  const gem = new BABYLON.Mesh("you", scene);
  const vd = new BABYLON.VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.colors = colors;
  vd.normals = [];
  BABYLON.VertexData.ComputeNormals(positions, indices, vd.normals);
  vd.applyToMesh(gem);
  const m = new BABYLON.StandardMaterial("youMat", scene);
  m.emissiveColor = new BABYLON.Color3(0.62, 0.62, 0.62); // its own light, times its colours…
  m.diffuseColor = new BABYLON.Color3(0.4, 0.4, 0.4); // …and a little of the sun's on each facet
  m.specularColor = new BABYLON.Color3(0.6, 0.55, 0.3);
  m.specularPower = 32; // a facet flashing as it turns to the sun
  m.backFaceCulling = false;
  gem.material = m;
  gem.isPickable = false;
  if (parent) gem.parent = parent;
  gem.renderingGroupId = 1;
  // Upright, turning about its own axis.
  const spin = scene.onBeforeRenderObservable.add(() => {
    gem.rotation.y = (performance.now() / 1000) * YOU_SPIN;
  });
  gem.onDisposeObservable.add(() => scene.onBeforeRenderObservable.remove(spin));
  // Under a parent, upright all the same as the apple rolls or tips: at its
  // place above the parent's middle (its `position` in the parent's units,
  // straight up), at the parent's size, never turned with it.
  if (parent) {
    const size = new V3(), at = new V3(), turn = new BABYLON.Quaternion();
    gem.alwaysSelectAsActiveMesh = true; // (drawn where the parent's turn would not have put it)
    gem.onAfterWorldMatrixUpdateObservable.add(() => {
      gem.parent.getWorldMatrix().decompose(size, undefined, at);
      size.set(Math.abs(size.x), Math.abs(size.y), Math.abs(size.z)); // (a model's mirrored axis no matter)
      at.addInPlaceFromFloats(gem.position.x * size.x, gem.position.y * size.y, gem.position.z * size.z);
      size.setAll((size.x + size.y + size.z) / 3);
      BABYLON.Quaternion.RotationYawPitchRollToRef(gem.rotation.y, 0, 0, turn);
      BABYLON.Matrix.ComposeToRef(size, turn, at, gem.getWorldMatrix());
    });
  }
  return gem;
}

// A soft yellow glow behind yours (the gem's yellow), so it's found in a
// crowd: a disc `size` across (in `node`'s units) following `node`'s point
// (0, y, 0): the apple's middle, the disc facing the camera, set back from
// it a little so the apple's always in front; or, `flat` (a camera looking
// down on the ground), its feet, the disc lying on the ground round it, a
// pool of light. It goes and hides with `node`, and is never fogged.
function youGlow(scene, node, size, y = 0, flat = false) {
  const tex = new BABYLON.DynamicTexture("youGlowTex", 128, scene, true);
  const g = tex.getContext();
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0.3, "rgba(255, 230, 25, 0)"); // (clear in the middle, where the apple is: never over it)
  grad.addColorStop(0.45, "rgba(255, 230, 25, 0.9)");
  grad.addColorStop(0.6, "rgba(255, 230, 25, 0.5)");
  grad.addColorStop(1, "rgba(255, 230, 25, 0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  tex.update();
  tex.hasAlpha = true;
  const mat = new BABYLON.StandardMaterial("youGlowMat", scene);
  mat.emissiveColor = new BABYLON.Color3(1, 0.9, 0.1);
  mat.opacityTexture = tex;
  mat.disableLighting = true;
  mat.disableDepthWrite = true;
  mat.fogEnabled = false;
  const disc = BABYLON.MeshBuilder.CreatePlane("youGlow", { size: 1 }, scene);
  disc.material = mat;
  if (flat) disc.rotation.x = Math.PI / 2;
  else disc.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
  disc.isPickable = false;
  const at = new BABYLON.Vector3(0, y, 0);
  const follow = scene.onBeforeRenderObservable.add(() => {
    const on = node.isEnabled();
    disc.setEnabled(on);
    const cam = scene.activeCamera;
    if (!on || !cam) return;
    const m = node.computeWorldMatrix(true);
    const k = size * Math.abs(node.absoluteScaling.y);
    BABYLON.Vector3.TransformCoordinatesToRef(at, m, disc.position);
    if (flat) disc.position.y += 0.03;
    else disc.position.addInPlace(cam.getDirection(BABYLON.Axis.Z).scaleInPlace(0.5 * k)); // (well behind even a stretched apple)
    disc.scaling.setAll(k);
  });
  disc.onDisposeObservable.add(() => scene.onBeforeRenderObservable.remove(follow));
  return disc;
}

// A party game's apples offline ({ body, red }, yours first): yours as
// picked on the title, the bots' as in Royale. Sets each one's `colour`.
function paintOffline(views) {
  const yours = appleColour();
  views.forEach((v, i) => {
    v.colour = i === 0 ? yours : otherColour(i - 1, yours);
    v.body.material = appleSkin(v.red, v.colour);
  });
}

// ─── Dropping in ─────────────────────────────────────────────────────
// A new apple drops onto its spot from DROP_FROM above, stretched as it
// falls, and squashes once as it lands before it's ready.

const DROP_FROM = 7;
const SQUASH = 0.4;
const SQUASH_T = 0.2; // seconds back to round

class DropIn {
  constructor(gravity) {
    this.gravity = gravity;
    this.start(DROP_FROM);
  }

  // From `from` above the spot (0: already down, just the landing squash).
  start(from) {
    this.y = from; // its feet above the spot
    this.v = 0;
    this.t = 0;
    this.landed = from <= 0;
    this.tall = 1; // its height, against its own
  }

  // A step; what happened: "fall", "land" (just touched down), "squash",
  // or "ready" (done).
  update(dt) {
    if (!this.landed) {
      this.v -= this.gravity * dt;
      this.y += this.v * dt;
      this.tall = 1 + Math.min(0.35, -0.018 * this.v);
      if (this.y > 0) return "fall";
      this.y = 0;
      this.landed = true;
      return "land";
    }
    this.t += dt;
    this.tall = 1 - SQUASH * (1 - Math.min(1, this.t / SQUASH_T)) ** 2;
    if (this.t <= SQUASH_T) return "squash";
    this.tall = 1;
    return "ready";
  }
}

// ─── Jolt ────────────────────────────────────────────────────────────
// What you'd built up, lost: the camera shaken, the score flashed red and
// rattled, and the phone buzzes.

const JOLT = 0.02; // the camera's first swing, radians
const JOLT_DECAY = 9; // 1/s, as Royale's shake

class Jolt {
  constructor() {
    this.amp = 0;
    this.t = 0;
  }

  start() {
    this.amp = JOLT;
    this.t = 0;
    document.getElementById("soloHud").animate(
      {
        color: ["#ff3b30", "#ff3b30", "#fff"],
        transform: ["translateX(-7px)", "translateX(7px)", "translateX(-5px)", "translateX(4px)", "translateX(-2px)", "none"],
      },
      500,
    );
    navigator.vibrate?.(80);
  }

  // Once a frame, the camera already aimed for it: turned by what's left of
  // the shake (two out-of-step sines, as Royale's).
  update(dt, camera) {
    if (this.amp < 0.0005) return;
    this.t += dt;
    this.amp *= Math.exp(-JOLT_DECAY * dt);
    camera.rotation.x += this.amp * Math.cos(47 * this.t);
    camera.rotation.y += this.amp * Math.sin(61 * this.t);
  }
}

// ─── Clouds ──────────────────────────────────────────────────────────
// Clouds drifting across a band of sky. Lower ones are farther away
// (smaller, slower, behind); higher ones nearer (bigger, faster, in front).
// One that leaves one side comes back in at the other, upwind, at a new
// height, shape and facing.

const CLOUD_RECTS = [
  [0, 0, 212, 136], [214, 0, 241, 117], [457, 0, 191, 115], [650, 0, 158, 114], [810, 0, 199, 105],
  [0, 138, 284, 102], [286, 138, 174, 100], [462, 138, 304, 70], [768, 138, 105, 51], [875, 138, 102, 51],
]; // in assets/clouds.png (1024×240)
const CLOUD_COUNT = 10;

class Clouds {
  // band(): the sky they keep to, { left, right, bottom, top, unit }, unit
  // (default 1) scaling their widths and speeds. widths, speeds: farthest
  // (lowest) to nearest (highest). z: how far back. margin: kept clear of
  // the band's bottom and top.
  constructor(scene, { band, z, widths, speeds, margin = 0 }) {
    this._band = band;
    this.z = z;
    this.widths = widths;
    this.speeds = speeds;
    this.margin = margin;
    const tex = new BABYLON.Texture("./assets/clouds.png", scene);
    tex.getAlphaFromRGB = true;
    tex.wrapU = tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    const mat = new BABYLON.StandardMaterial("cloudMat", scene);
    mat.emissiveColor = new BABYLON.Color3(1, 1, 1);
    mat.disableLighting = true;
    mat.opacityTexture = tex;
    mat.backFaceCulling = false; // a mirrored cloud is a flipped plane
    this.clouds = [];
    for (let i = 0; i < CLOUD_COUNT; i++) {
      const mesh = BABYLON.MeshBuilder.CreatePlane(`cloud${i}`, { size: 1, updatable: true }, scene);
      mesh.material = mat;
      mesh.isPickable = false;
      this.clouds.push({ mesh, w: 0, speed: 0 });
    }
  }

  show(on) {
    for (const c of this.clouds) c.mesh.setEnabled(on);
  }

  // A fresh sky, clouds anywhere across it.
  scatter() {
    const { left, right } = this._band();
    for (const c of this.clouds) this._spawn(c, left + Math.random() * (right - left));
  }

  // Drifting with the wind (+ to the right, − to the left).
  update(dt, wind = 1) {
    const { left, right } = this._band();
    for (const c of this.clouds) {
      const v = c.speed * wind;
      c.mesh.position.x += v * dt;
      // Gone off the side it's going to: in again from the other. (Only that
      // side: one just come in from the other is still off it.)
      if (v > 0 && c.mesh.position.x - c.w / 2 > right) this._spawn(c, null, left, 1);
      else if (v < 0 && c.mesh.position.x + c.w / 2 < left) this._spawn(c, null, right, -1);
    }
  }

  // A new cloud at x (or just off the `edge` it comes in from, `side` −1
  // the left, 1 the right): random nearness, which sets its height, size,
  // speed and depth; random shape and facing.
  _spawn(c, x, edge, side = 1) {
    const band = this._band();
    const unit = band.unit || 1;
    const near = Math.random();
    const [rx, ry, rw, rh] = CLOUD_RECTS[Math.floor(Math.random() * CLOUD_RECTS.length)];
    const w = (this.widths[0] + (this.widths[1] - this.widths[0]) * near) * unit;
    const h = (w * rh) / rw;
    const u0 = rx / 1024, u1 = (rx + rw) / 1024;
    const vTop = 1 - ry / 240, vBot = 1 - (ry + rh) / 240;
    c.mesh.updateVerticesData(BABYLON.VertexBuffer.UVKind, [u0, vBot, u1, vBot, u1, vTop, u0, vTop]);
    c.mesh.scaling.set(Math.random() < 0.5 ? -w : w, h, 1);
    c.w = w;
    c.speed = (this.speeds[0] + (this.speeds[1] - this.speeds[0]) * near) * unit * (0.9 + 0.2 * Math.random());
    const lo = band.bottom + h / 2 + this.margin;
    const hi = Math.max(lo, band.top - h / 2 - this.margin);
    c.mesh.position.set(x ?? edge - side * (w / 2 + Math.random() * 0.4 * w), lo + (hi - lo) * near, this.z - near);
  }
}

// ─── Fader ───────────────────────────────────────────────────────────
// A picture of the scene being left (from()), drawn over the new one and
// fading away.

const FADE_TIME = 0.7;

class Fader extends Overlay {
  constructor(engine) {
    super(engine, "fade");
    this.plane = BABYLON.MeshBuilder.CreatePlane("fade", { size: 1 }, this.scene);
    this.mat = new BABYLON.StandardMaterial("fadeMat", this.scene);
    this.mat.disableLighting = true;
    this.mat.diffuseColor = BABYLON.Color3.Black();
    this.mat.specularColor = BABYLON.Color3.Black();
    this.plane.material = this.mat;
    this.alpha = 0;
    // Its shader made now, on a stand-in picture, so the first fade isn't
    // over before it's ready.
    this.blank = BABYLON.RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, this.scene);
    this.mat.emissiveTexture = this.blank;
    this.mat.alpha = 0.5;
    this.mat.forceCompilation(this.plane);
  }

  // A picture of `scene` as `camera` sees it now, `hide` (nodes) left out.
  from(scene, camera, hide = []) {
    const shown = hide.filter((n) => n.isEnabled());
    for (const n of shown) n.setEnabled(false);
    this.fit();
    const w = this.engine.getRenderWidth();
    const h = this.engine.getRenderHeight();
    if (this.rtt) this.rtt.dispose();
    const rtt = new BABYLON.RenderTargetTexture("fadePicture", { width: w, height: h }, scene, false);
    rtt.activeCamera = camera;
    rtt.clearColor = scene.clearColor;
    rtt.renderList = scene.meshes.filter((m) => m.isEnabled() && m.isVisible);
    rtt.render();
    for (const n of shown) n.setEnabled(true);
    this.rtt = rtt;
    this.mat.emissiveTexture = rtt;
    this.plane.scaling.set(w, h, 1);
    this.alpha = 1;
  }

  // The same picture taken again (its scene has moved on), shown this much.
  again(alpha) {
    if (alpha > 0) this.rtt.render();
    this.alpha = alpha;
  }

  update(dt) {
    this.alpha = Math.max(0, this.alpha - dt / FADE_TIME);
  }

  render() {
    if (this.alpha <= 0) {
      if (this.rtt) {
        this.mat.emissiveTexture = this.blank;
        this.rtt.dispose();
        this.rtt = null;
      }
      return;
    }
    this.mat.alpha = this.alpha;
    this.scene.render();
  }
}

// ─── Quality ─────────────────────────────────────────────────────────
// When the frame rate stays under MIN_FPS for a couple of seconds, take the
// next step down (each game says what its steps are), one at a time, and
// never back up.

class Quality {
  static MIN_FPS = 40;

  // `steps`: functions, each making the game cheaper to draw, mildest first.
  constructor(steps) {
    this.steps = steps;
    this.settle = 3; // seconds to let loading and shader building pass first
    this.frames = 0;
    this.time = 0;
  }

  // Once a frame, with the frame's seconds.
  update(dt) {
    if (!this.steps.length || dt > 0.25) return; // a long frame is the tab away, not slowness
    if ((this.settle -= dt) > 0) return;
    this.frames++;
    this.time += dt;
    if (this.time < 2) return;
    const fps = this.frames / this.time;
    this.frames = 0;
    this.time = 0;
    if (fps < Quality.MIN_FPS) {
      this.steps.shift()();
      this.settle = 1;
    }
  }
}

// ─── Styles ──────────────────────────────────────────────────────────
// An element's style set only when it isn't that already (what it was last
// set to kept on it), for what's set each frame: the same again is nothing
// for the page to redo. (So set that style only through here.)

function setStyle(el, key, value) {
  const had = (el._styled ||= {});
  if (had[key] === value) return;
  had[key] = value;
  el.style[key] = value;
}

// ─── Storage ─────────────────────────────────────────────────────────
// localStorage, which can throw (private windows, blocked site data): then
// nothing is kept.

const store = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (e) {}
  },
};
