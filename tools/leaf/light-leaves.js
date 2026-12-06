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
// a phone's time a frame. Bake the simpler sheets offline with bake.js.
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
