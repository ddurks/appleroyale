// ═══════════════════════════════════════════════════════════════════════
// Branch Climber's tree (royale.js): the column the rounds climb, its
// leaves' depth shading, and a tall screen's fog and grass over and under
// the play.
// ═══════════════════════════════════════════════════════════════════════

// Methods of royale.js's Game, loaded after it and sharing its top-level
// scope.
"use strict";

// The tree: the Apple Toss tree cut down its middle, seen from the front
// (assets/treecolumn.glb, appletree.blend's RoyaleColumn scene): trunk, the
// far half of the canopy's bottom, then a leafy wall piece that repeats
// upward for ever. Scaled so its sides are past the screen's
// (_updateBgScroll). Sizes are the model's.
const COLUMN_R = 10; // its wall's radius
const COLUMN_SCALE_MIN = 1.6;
const COLUMN_Z = 60; // all of it (the near half too) behind the apples and grass, and in front of the lobby's clouds
const COLUMN_BASE_H = 16.1; // ground to where the wall starts
const COLUMN_H = 3 * 2 * Math.PI * 1.3; // one repeat of the wall
const COLUMN_TILES = 3; // enough to fill the tallest view at its smallest
const COLUMN_TOP_H = 9.7; // the dome at its top, scallops and all
const COLUMN_DEEP = 0.34; // how dark its leaves get, deepest inside
const COLUMN_OPEN_TIME = 1.4; // seconds for the near half to fade away as a round begins
const COLUMN_IN_TIME = 0.6; // seconds for the tree to fade in as it arrives, after the title's up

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

Object.assign(Game.prototype, {
  // The tree, fetched and built once (begun by _init once the title's up;
  // what needs it waits for it: _pickGame). Failed, the next ask tries
  // again. The frame rate isn't measured meanwhile (columnBuilding).
  _columnReady() {
    if (!this.columnBuild) {
      this.columnBuilding = true;
      this.columnBuild = this._buildColumn(BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "treecolumn.glb", this.scene)).then(
        () => {
          this.columnBuilding = false;
          const quality = (this.solo || this).quality;
          if (quality) quality.settle = Math.max(quality.settle, 1); // (and its shaders' building)
        },
        (error) => {
          this.columnBuilding = false;
          this.columnBuild = null;
          throw error;
        },
      );
    }
    return this.columnBuild;
  },

  // The tree, standing on the lobby's ground, with copies of its repeating
  // piece kept round the view by _updateBgScroll. `load`: treecolumn.glb's
  // container, being fetched.
  async _buildColumn(load) {
    const scene = this.scene;
    const c = await load;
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
    // fades away: the model's column_front_* pieces (leaves facing out),
    // mirrored through the cut, on materials of their own to fade.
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
    // The inside's leaves, not drawn while the near half covers them (the
    // dark skin shows through the near leaves instead); once they're drawn
    // the skin goes, so the sky shows between them.
    this.columnBack = root.getChildMeshes(false).filter((m) => m.material && /leaf/.test(m.material.name));
    for (const m of this.columnBack) m.setEnabled(false);
    this.columnSkin = root.getChildMeshes(false).filter((m) => m.material && /canopy/.test(m.material.name));

    this.branchMats.platform = c.materials.find((m) => /bark/.test(m.name)) || this.branchMats.platform;

    // Inside, the leaves darken with how deep into the tree they are (how
    // far behind the cut), to none at its edges.
    for (const m of c.materials) new ColumnDepth(m, this);
    // Readied now, while hidden, so a round's start doesn't stall on it.
    for (const m of this.columnBack) m.material.forceCompilation(m);

    // The pieces of each half: the wall's repeats, and the treetop dome
    // (seen on the title and the fall from it).
    this.columnHalves = [[root, "column"], [frontRoot, "column_front"]].map(([r, name]) => ({
      tiles: parts(r, `${name}_tile`),
      top: parts(r, `${name}_top`)[0],
    }));
    for (const m of column.getChildMeshes(false)) m.isPickable = false;
    this._updateBgScroll(); // (placed for the view it arrives in)
    // Faded in (_updateColumn), not snapped.
    this.columnMeshes = column.getChildMeshes(false);
    this.columnIn = 0;
    for (const m of this.columnMeshes) m.visibility = 0;
    if (this.sky) column.setEnabled(false); // (arriving behind the clouds watched: no tree there)
  },

  // The near half is there in the title and the lobbies, and fades out as a
  // round begins (and back for the next lobby).
  _updateColumn(dt) {
    if (!this.columnFront) return;
    if (this.columnIn < 1) {
      this.columnIn = Math.min(1, this.columnIn + dt / COLUMN_IN_TIME);
      for (const m of this.columnMeshes) m.visibility = this.columnIn;
    }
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
  },

  // Hop the tree's repeats up by whole pieces to keep them round the view:
  // the picture is unchanged, but it never ends.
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
  },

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
  },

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
  },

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
  },
});
