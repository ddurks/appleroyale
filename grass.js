// Grass, for Apple Toss's field, Apple Royale's lobby and the 3D party
// games: blades (one mesh, drawn once per blade, or per tuft of blades),
// bent in the vertex shader: a steady lean downwind, gusts rolling across
// the way the wind blows, each blade's own flutter, and blades pushed aside
// and trodden down round the apples' feet (Grass.press), springing back
// when they've gone. Brushed with the leaves' picture (assets/leaf.webp),
// dark at the roots (the shade down in the lawn) and paler at the tips, in
// broad patches of yellower and bluer green. Seen from above (a camera
// looking steeply down), blades lie back and broaden, so their length
// shows and the lawn reads as a lawn, not as a scatter of upright shards.
//
// Whoever uses it sows the blades (Grass.blade), or has a field sown
// (Grass.field). What looks good, for an apple 1.7 tall (APPLE_BODY):
// - From a low camera (Apple Toss, the lobby): single blades (the
//   default), 0.14 to 0.24 wide, 0.6 to 1.2 tall, as thick as you can
//   afford near (Toss: ~100 to a unit of ground near the camera).
// - From a high, steep camera (the party games): tufts, `{ tuft: 3 }`
//   (Grass.field's default), 0.14 to 0.22 wide and a quarter to a half an
//   apple tall (0.45 to 0.85), about 4 tufts to a unit of ground near the
//   middle (Grass.field's `per`); out past where the play is, a second,
//   sparser field with `levels: 1` and blades a little wider, to fill in.
//   Shorter in a clearing where feet and shadows must show (0.25 to 0.45).
//   Blades scale with the apples: for apples k times as big, k times as
//   tall and wide and 1/k² as many to a unit.
// - The ground under them: GRASS_SOIL (lit by common.js's lights, as
//   flatMaterial does), or better Grass.soil(scene), which is unlit and
//   mottled in the same patches as the blades. Either matches the blades'
//   roots, so the ground between reads as the shade down in the lawn.
// - A patch of bare earth (a game's floor, the grass round it its edge):
//   bare({ x, z, rx, rz, oval }, soil), with the ground's Grass.soil: no
//   blades in it, short ones at its ragged edge, earth showing there.
// - Each frame: update(dt, wind) (wind about 0.3 to 2; its sign is which
//   way along x it blows), and, for apples standing in it,
//   press([{ x, y, z, r }, …]) with r about an apple's width (1 to 1.2).
//
// Cost: the vertex shader does a little per vertex (the wind, and a loop
// over the GRASS_PRESS_MOST apples, cheap when they're not set); the
// fragment shader one texture read. A tuft of 3 in 3 pieces is 18
// triangles; a field of 20000 tufts ~360k triangles, fine for a phone's
// GPU at half its pixels. Drop to thin(0.5) on a slow device.

(function () {
  "use strict";

  const GRASS_SOIL = "#29581a"; // the ground between the blades (lit by common.js's lights, it shows as GRASS_SOIL_SEEN)
  const GRASS_SOIL_SEEN = [0.2, 0.43, 0.1]; // what that shows as on flat ground, and Grass.soil's colour

  const GRASS_PRESS_MOST = 12; // apples a field of grass gives way to at once
  // Which ways a press is measured (press()'s sideOn, or all round): kept,
  // never changed, so none is made each frame.
  const GRASS_SIDE_ON = new BABYLON.Vector2(1, 0);
  const GRASS_ALL_ROUND = new BABYLON.Vector2(1, 1);

  // Broad patches across the lawn, 0 to 1, by where on the ground (xz).
  const GRASS_PATCH_GLSL = `
float grassPatch(vec2 at) {
  return 0.5 + 0.25 * sin(0.41 * at.x + 1.3 * sin(0.23 * at.y)) + 0.25 * sin(0.33 * at.y + 1.1 * sin(0.27 * at.x));
}`;

  // How far a spot on the ground is outside the patch of bare earth (below 0,
  // in it): an oval or a rectangle, bare.xy its middle and bare.zw its
  // half-sizes, none if those are 0.
  const GRASS_BARE_GLSL = `
float grassBare(vec2 at, vec4 bare, float oval) {
  if (bare.z <= 0.0) return 1000.0;
  vec2 d = abs(at - bare.xy);
  float box = max(d.x - bare.z, d.y - bare.w);
  float ring = (length(d / bare.zw) - 1.0) * min(bare.z, bare.w);
  return mix(box, ring, oval);
}`;

  BABYLON.Effect.ShadersStore.grassVertexShader = `
precision highp float;
attribute vec3 position; // across (x), up (y) and curled forward (z), a unit wide and tall
attribute vec2 uv;
attribute vec3 tuft; // which blade of a tuft: turned (cos, sin) round the root, and how tall (a share)
#include<instancesDeclaration>
uniform mat4 viewProjection;
uniform float time;
uniform float wind;
uniform vec2 gustAt; // how far the wide gusts and the ripples have travelled
uniform vec3 eye; // the camera (for a flat one, far back along where it looks)
uniform vec4 press[PRESS_MOST]; // the apples' feet (xyz) and how far round them blades give way (w, 0 for none)
uniform float pressGive[PRESS_MOST]; // how far they've given way there: 1 trodden, 0 upright, below 0 springing back past
uniform vec2 pressAxes; // (1, 1) round them on the ground, or (1, 0) by x alone (side on, Royale's lobby)
uniform vec4 bare; // a patch of bare earth (grassBare)
uniform float bareOval;
varying float vUp;
varying float vTint;
varying float vGust;
varying float vMottle;
varying float vAcross;
varying vec2 vPicture;
GRASS_PATCH
GRASS_BARE
void main() {
#include<instancesVertex>
  vec3 root = finalWorld[3].xyz;
  float tall = length(finalWorld[1].xyz);
  vec3 upward = finalWorld[1].xyz / tall;
  float wide = length(finalWorld[0].xyz);
  vec3 side = finalWorld[0].xyz / wide;
  vec3 ahead = normalize(finalWorld[2].xyz);
  // This blade of the tuft, turned its own way round the root.
  vec3 across = tuft.x * side + tuft.y * ahead;
  ahead = tuft.x * ahead - tuft.y * side;
  float rnd = fract(sin(dot(root.xz, vec2(12.9898, 78.233))) * 43758.5453);
  float mottle = grassPatch(root.xz);
  float up = uv.y; // 0 at the root, 1 at the tip
  float h = tall * tuft.z * (0.85 + 0.3 * mottle); // taller in some patches: the lawn rolls
  // Nothing grows on the bare earth, and the blades at its edge are short, each as it likes: a ragged fringe.
  h *= smoothstep(0.0, 0.7, grassBare(root.xz, bare, bareOval) + 0.4 * rnd - 0.1);
  // Seen from above, blades lie back further and broaden, so they show.
  float above = smoothstep(0.35, 0.9, normalize(eye - root).y);
  float curl = position.z + above * 0.5 * up * up;
  float rise = position.y * (1.0 - above * 0.25 * up * up);
  vec3 p = root + across * position.x * wide * (1.0 + 0.5 * above) + upward * rise * h + ahead * curl * h;
  float hard = abs(wind);
  // Gusts: two bands of waves travelling downwind, a wide one and a ripple.
  float gust = 0.6 * sin(0.22 * root.x + 0.13 * root.z - gustAt.x)
             + 0.4 * sin(0.7 * root.x - 0.45 * root.z - gustAt.y + 6.28 * rnd * 0.15);
  gust = 0.5 + 0.5 * gust;
  float lean = wind * (0.07 + 0.11 * gust) + 0.05 * sin(time * (2.5 + 3.0 * rnd) + 6.28 * rnd) * (0.6 + 0.25 * hard);
  float sway = 0.04 * sin(time * (1.7 + 2.0 * rnd) + 4.0 * rnd + 2.0 * tuft.y);
  float bend = up * up * h;
  p.x += lean * bend;
  p.z += sway * bend;
  p.y -= (1.0 - cos(min(abs(lean), 1.3))) * bend; // a bent blade is lower
  // Round an apple's feet: blades lean out away from it, the nearest
  // trodden almost flat, and when it's gone they spring back up, a little
  // past upright and back.
  vec2 shove = vec2(0.0);
  float trod = 0.0;
  for (int i = 0; i < PRESS_MOST; i++) {
    vec4 a = press[i];
    if (a.w <= 0.0) continue;
    vec2 d = (root.xz - a.xz) * pressAxes;
    float k = 1.0 - length(d) / a.w;
    if (k <= 0.0) continue;
    k = k * k * (3.0 - 2.0 * k);
    shove += normalize(d + vec2(0.001, 0.0)) * k * pressGive[i];
    trod = max(trod, k * pressGive[i]);
  }
  p.xz += shove * 0.8 * bend;
  p.y -= trod * 0.55 * bend;
  vUp = up;
  vTint = rnd;
  vGust = gust * min(hard / 3.0, 1.0);
  vMottle = mottle;
  vAcross = uv.x;
  vPicture = vec2(7.0 * rnd + 0.06 * uv.x + 0.5 * tuft.y, fract(3.0 * rnd) + 0.35 * up); // each blade its own strip of the brushwork
  gl_Position = viewProjection * vec4(p, 1.0);
}`
    .replace(/PRESS_MOST/g, String(GRASS_PRESS_MOST))
    .replace("GRASS_PATCH", GRASS_PATCH_GLSL)
    .replace("GRASS_BARE", GRASS_BARE_GLSL);

  BABYLON.Effect.ShadersStore.grassFragmentShader = `
precision highp float;
uniform sampler2D picture;
uniform vec3 soil;
varying float vUp;
varying float vTint;
varying float vGust;
varying float vMottle;
varying float vAcross;
varying vec2 vPicture;
void main() {
  // From the soil's own shade at the root (a little darker: down in the
  // lawn) to the tip's green, yellower or bluer by the patch.
  vec3 low = soil * (0.75 + 0.2 * vMottle);
  vec3 high = mix(vec3(0.27, 0.58, 0.16), vec3(0.55, 0.8, 0.22), 0.65 * vMottle + 0.35 * vTint);
  vec3 c = mix(low, high, smoothstep(0.0, 1.0, vUp));
  c *= 1.0 - 0.16 * abs(2.0 * vAcross - 1.0); // a rounded blade: paler down its middle
  c += vec3(0.10, 0.11, 0.04) * vGust * vUp; // gusts show as paler bands
  c *= 1.2 * texture2D(picture, vPicture).rgb; // the leaves' brushwork (assets/leaf.webp: about 1 / 1.2 on average)
  gl_FragColor = vec4(c, 1.0);
}`;

  // The ground under the grass (Grass.soil): unlit, mottled in the blades'
  // patches, with the brushwork; brown earth where it's bare (its edge wavy).
  BABYLON.Effect.ShadersStore.grassSoilVertexShader = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vAt;
void main() {
  vec4 p = world * vec4(position, 1.0);
  vAt = p.xyz;
  gl_Position = viewProjection * p;
}`;
  BABYLON.Effect.ShadersStore.grassSoilFragmentShader = `
precision highp float;
uniform sampler2D picture;
uniform vec3 soil;
uniform vec4 bare;
uniform float bareOval;
varying vec3 vAt;
GRASS_PATCH
GRASS_BARE
void main() {
  vec3 c = soil * (0.85 + 0.3 * grassPatch(vAt.xz));
  vec3 earth = vec3(0.47, 0.33, 0.2) * (0.9 + 0.2 * grassPatch(0.8 * vAt.zx + 5.0));
  float past = grassBare(vAt.xz, bare, bareOval) + 0.16 * sin(1.9 * vAt.x + 1.3 * sin(1.1 * vAt.z)) + 0.1 * sin(2.9 * vAt.z + 1.7 * sin(2.3 * vAt.x));
  c = mix(earth, c, smoothstep(-0.2, 0.3, past));
  c *= 1.2 * texture2D(picture, 0.12 * vAt.xz).rgb;
  gl_FragColor = vec4(c, 1.0);
}`
    .replace("GRASS_PATCH", GRASS_PATCH_GLSL)
    .replace("GRASS_BARE", GRASS_BARE_GLSL);

  class Grass {
    // `matrices`: 16 numbers a blade (a Float32Array filled by Grass.blade).
    // `tuft`: blades to each (1, or 3 for a lawn seen from above); `levels`:
    // pieces up a blade.
    constructor(scene, matrices, { tuft = 1, levels = 4 } = {}) {
      this.scene = scene;
      this.tuft = tuft;
      this.mesh = this._blades(matrices, levels);
      this.meshes = [this.mesh];
      this.mat = new BABYLON.ShaderMaterial("grassMat", scene, "grass", {
        attributes: ["position", "uv", "tuft"],
        uniforms: ["world", "viewProjection", "time", "wind", "gustAt", "eye", "press", "pressGive", "pressAxes", "soil", "bare", "bareOval"],
        samplers: ["picture"],
      });
      this.picture = new BABYLON.Texture("./assets/leaf.webp", scene);
      this.mat.setTexture("picture", this.picture);
      this.mat.setColor3("soil", BABYLON.Color3.FromArray(GRASS_SOIL_SEEN));
      this.mat.backFaceCulling = false;
      this.mesh.material = this.mat;
      this.time = 0;
      this.wind = 0;
      this.windV = 0; // how fast the wind is changing
      this.gustAt = new BABYLON.Vector2(0, 0);
      this.eye = new BABYLON.Vector3(0, 0, 0);
      this.pressed = new Float32Array(4 * GRASS_PRESS_MOST);
      this.give = new Float32Array(GRASS_PRESS_MOST); // how far each spot's blades have given way
      this.giveV = new Float32Array(GRASS_PRESS_MOST);
      this.wanted = new Float32Array(GRASS_PRESS_MOST); // 1 while an apple's there
      this.mat.setArray4("press", this.pressed);
      this.mat.setFloats("pressGive", this.give);
      this.mat.setVector2("pressAxes", new BABYLON.Vector2(1, 1));
      this.bare(null);
    }

    // A patch of bare earth, where nothing grows: its middle (x, z) and
    // half-sizes (rx, rz), an `oval` or else a rectangle; null for none.
    // `soil`: the ground's material (Grass.soil), to show earth there.
    bare(patch, soil) {
      const v = patch ? new BABYLON.Vector4(patch.x, patch.z, patch.rx, patch.rz) : BABYLON.Vector4.Zero();
      for (const mat of soil ? [this.mat, soil] : [this.mat]) {
        mat.setVector4("bare", v);
        mat.setFloat("bareOval", patch && patch.oval ? 1 : 0);
      }
    }

    // The apples standing in the grass, each frame: spots[i] = { x, y, z, r }
    // (its feet, and how far round them blades give way: about an apple's
    // width; 0 or leave it out when it's in the air or gone). Keep each
    // apple at its own index, so its blades spring back where it stood when
    // it's gone. Side on (Royale's lobby: blades in front of and behind the
    // apples), `sideOn` measures by x alone.
    press(spots, sideOn = false) {
      for (let i = 0; i < GRASS_PRESS_MOST; i++) {
        const s = spots[i];
        this.wanted[i] = s && s.r > 0 ? 1 : 0;
        if (this.wanted[i]) {
          const p = this.pressed;
          p[4 * i] = s.x;
          p[4 * i + 1] = s.y;
          p[4 * i + 2] = s.z;
          p[4 * i + 3] = s.r;
        } else if (Math.abs(this.give[i]) < 0.01 && Math.abs(this.giveV[i]) < 0.05) this.pressed[4 * i + 3] = 0; // sprung back: none
      }
      this.mat.setArray4("press", this.pressed);
      this.mat.setVector2("pressAxes", sideOn ? GRASS_SIDE_ON : GRASS_ALL_ROUND);
    }

    // The wind comes round to its new strength smoothly, gathering and then
    // easing off (a critically damped spring), never overshooting. The gusts
    // travel on from wherever they'd got to, only faster or slower (or, as the
    // wind passes through still, gently turning round), so a change never
    // sends the waves racing.
    update(dt, wind) {
      dt = Math.min(dt, 0.05); // a long frame (the tab was away) mustn't fling the wind about
      this.time += dt;
      this.windV += (4 * (wind - this.wind) - 4 * this.windV) * dt;
      this.wind += this.windV * dt;
      const w = this.wind;
      const way = Math.tanh(2 * w); // ±1, passing smoothly through 0
      this.gustAt.x += (0.9 * way + 0.5 * w) * dt;
      this.gustAt.y += (1.6 * way + 0.8 * w) * dt;
      this.mat.setFloat("time", this.time);
      this.mat.setFloat("wind", w);
      this.mat.setVector2("gustAt", this.gustAt);
      // Trodden down quickly (critically damped); let go, they spring back up
      // a little past upright and settle (underdamped).
      for (let i = 0; i < GRASS_PRESS_MOST; i++) {
        const k = this.wanted[i] ? 256 : 100;
        const d = this.wanted[i] ? 32 : 9;
        this.giveV[i] += (k * (this.wanted[i] - this.give[i]) - d * this.giveV[i]) * dt;
        this.give[i] += this.giveV[i] * dt;
      }
      this.mat.setFloats("pressGive", this.give);
      // Where it's seen from (a flat camera: from far back along its look).
      const cam = this.scene.activeCamera;
      if (cam) {
        if (cam.mode === BABYLON.Camera.ORTHOGRAPHIC_CAMERA) {
          cam.getDirectionToRef(BABYLON.Axis.Z, this.eye); // (the look, then the eye that far back along it)
          this.eye.scaleInPlace(-1e4).addInPlace(cam.globalPosition);
        } else this.eye.copyFrom(cam.globalPosition);
        this.mat.setVector3("eye", this.eye);
      }
    }

    // More blades, far off, in fewer pieces (a far blade is a few pixels:
    // its curve can't be seen, only what it costs).
    addLayer(matrices, levels) {
      const mesh = this._blades(matrices, levels);
      mesh.material = this.mat;
      this.meshes.push(mesh);
      return mesh;
    }

    // A ring of blades round the middle from r0 out to r1, `per` to a unit of
    // ground, tall and wide as Grass.field's, as a layer of its own.
    ring(r0, r1, per, tall, wide, levels) {
      const n = Math.round(per * Math.PI * (r1 * r1 - r0 * r0));
      const m = new Float32Array(16 * n);
      for (let i = 0; i < n; i++) {
        const r = Math.sqrt(r0 * r0 + Math.random() * (r1 * r1 - r0 * r0));
        const a = 2 * Math.PI * Math.random();
        Grass.blade(m, i, r * Math.cos(a), 0, r * Math.sin(a), wide[0] + (wide[1] - wide[0]) * Math.random(), tall[0] + (tall[1] - tall[0]) * Math.random());
      }
      return this.addLayer(m, levels);
    }

    // One blade, a strip tapering to a blunt tip and curved forward a
    // little, a unit tall and wide, in `levels` pieces up its length; or a
    // tuft of them splayed out round the root, of different heights. Drawn
    // once per matrix.
    _blades(matrices, levels) {
      const positions = [];
      const uvs = [];
      const tufts = [];
      const indices = [];
      const n = this.tuft;
      const curl = n > 1 ? 0.45 : 0.25;
      for (let b = 0; b < n; b++) {
        const a = n > 1 ? (6.283 * (b + 0.2 * Math.sin(7.1 * b))) / n : 0;
        const share = n > 1 ? 1 - 0.35 * ((0.618 * b) % 1) : 1;
        const first = positions.length / 3;
        for (let i = 0; i <= levels; i++) {
          const t = i / levels;
          const half = 0.5 * (1 - 0.7 * Math.pow(t, 1.5));
          const z = curl * t * t + (n > 1 ? 0.08 * t : 0);
          positions.push(-half, t, z, half, t, z);
          uvs.push(0, t, 1, t);
          tufts.push(Math.cos(a), Math.sin(a), share, Math.cos(a), Math.sin(a), share);
          const v = first + 2 * i;
          if (i < levels) indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
        }
      }
      const blade = new BABYLON.Mesh("grass", this.scene);
      const vd = new BABYLON.VertexData();
      vd.positions = positions;
      vd.uvs = uvs;
      vd.indices = indices;
      vd.applyToMesh(blade);
      blade.setVerticesData("tuft", tufts, false, 3);
      blade.thinInstanceSetBuffer("matrix", matrices, 16, true);
      blade.allBlades = matrices.length / 16;
      blade.alwaysSelectAsActiveMesh = true;
      blade.isPickable = false;
      return blade;
    }

    // Draw only this share of the blades (they're sown in no order, so any
    // share of them is an even spread).
    thin(share) {
      for (const m of this.meshes) m.thinInstanceCount = Math.floor(share * m.allBlades);
    }

    dispose() {
      for (const m of this.meshes) m.dispose();
      this.mat.dispose();
      this.picture.dispose();
    }

    // Blade i of `matrices`: rooted at x, y, z, turned any way round.
    static blade(matrices, i, x, y, z, wide, tall) {
      const yaw = 6.28 * Math.random();
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      matrices.set([c * wide, 0, -s * wide, 0, 0, tall, 0, 0, s * tall, 0, c * tall, 0, x, y, z, 1], 16 * i);
    }

    // A field of tufts sown evenly over a ring round (x, z) on ground at y,
    // from r0 out to r1, `per` to a unit of ground (at most `most`), each
    // between tall[0] and tall[1] tall and wide[0] and wide[1] wide; `skip(x,
    // z)` true where none should grow. Returns the Grass. For a second,
    // sparser ring farther out, ring() on what it returns.
    static field(scene, { x = 0, y = 0, z = 0, r0 = 0, r1 = 20, per = 4, tall = [0.45, 0.85], wide = [0.14, 0.22], skip = null, most = 40000, tuft = 3, levels = 3 } = {}) {
      const n = Math.min(most, Math.round(per * Math.PI * (r1 * r1 - r0 * r0)));
      const m = new Float32Array(16 * n);
      let sown = 0;
      for (let tries = 0; sown < n && tries < 4 * n; tries++) {
        const r = Math.sqrt(r0 * r0 + Math.random() * (r1 * r1 - r0 * r0));
        const a = 6.283 * Math.random();
        const bx = x + r * Math.cos(a);
        const bz = z + r * Math.sin(a);
        if (skip && skip(bx, bz)) continue;
        Grass.blade(m, sown++, bx, y, bz, wide[0] + (wide[1] - wide[0]) * Math.random(), tall[0] + (tall[1] - tall[0]) * Math.random());
      }
      return new Grass(scene, m.slice(0, 16 * sown), { tuft, levels });
    }

    // A material for the ground under the grass: GRASS_SOIL_SEEN, unlit,
    // mottled in the blades' patches, with the brushwork.
    static soil(scene, name = "soil") {
      const mat = new BABYLON.ShaderMaterial(name, scene, "grassSoil", {
        attributes: ["position"],
        uniforms: ["world", "viewProjection", "soil", "bare", "bareOval"],
        samplers: ["picture"],
      });
      const picture = new BABYLON.Texture("./assets/leaf.webp", scene);
      mat.setTexture("picture", picture);
      mat.setColor3("soil", BABYLON.Color3.FromArray(GRASS_SOIL_SEEN));
      mat.setVector4("bare", BABYLON.Vector4.Zero());
      mat.setFloat("bareOval", 0);
      mat.onDisposeObservable.add(() => picture.dispose());
      return mat;
    }
  }

  window.GRASS_SOIL = GRASS_SOIL;
  window.Grass = Grass;
})();
