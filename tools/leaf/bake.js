// Bake simpler foliage into a source Draco GLB using Babylon in local Chrome.
// Usage: node tools/leaf/bake.js <source.glb> <output.glb> [strong]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, serve, chrome, tab } = require("../browser");

const [, , source, output, level = "medium"] = process.argv;
if (!source || !output || !["medium", "strong"].includes(level) || path.resolve(source) === path.resolve(output)) {
  throw new Error("Usage: node tools/leaf/bake.js <source.glb> <output.glb> [strong]");
}
const original = fs.readFileSync(source);
const simplify = fs.readFileSync(path.join(__dirname, "light-leaves.js"), "utf8");
const inputName = "__leaf-bake.glb";
const jsonBytes = original.readUInt32LE(12);
const doc = JSON.parse(original.toString("utf8", 20, 20 + jsonBytes));
const binary = original.subarray(28 + jsonBytes);
const kinds = { POSITION: "position", NORMAL: "normal", TEXCOORD_0: "uv", COLOR_0: "color" };

(async () => {
  const server = await serve(), browser = await chrome();
  try {
    const t = await tab(browser, "strong tree export");
    await t.send("Page.addScriptToEvaluateOnNewDocument", {source: simplify});
    t.on((event, request) => {
      if (event !== "Fetch.requestPaused") return;
      const name = path.basename(new URL(request.request.url).pathname);
      const content = name === inputName ? original : fs.readFileSync(path.join(ROOT, "assets", name.replace(".png", ".webp")));
      const contentType = name === inputName ? "model/gltf-binary" : "image/webp";
      t.send("Fetch.fulfillRequest", {requestId: request.requestId, responseCode: 200,
        responseHeaders: [{name: "Content-Type", value: contentType}],
        body: content.toString("base64")});
    });
    await t.send("Fetch.enable", {patterns: [inputName, "leaf.png", "bark.png"].map(name => ({urlPattern: `*/assets/${name}`}))});
    await t.open(`http://127.0.0.1:${server.address().port}/`);
    await t.until("!!window.royale?.engine", "the game engine", 40);
    const leaves = await t.run(`(async () => {
      const scene = new BABYLON.Scene(royale.engine);
      scene.useRightHandedSystem = true;
      const container = await BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", ${JSON.stringify(inputName)}, scene);
      const names = container.meshes.filter(m => m.material?.name === "leaf_painted");
      const originals = names.map(m => {
        const { minimum, maximum } = m.getBoundingInfo().boundingBox;
        return { min: minimum.asArray(), max: maximum.asArray() };
      });
      ${level === "strong" ? "LEAF_AT.splice(0, LEAF_AT.length, 0.33, 0.60, 0.85);" : ""}
      lightLeaves(container);
      const encoder = BABYLON.DracoEncoder.Default;
      const result = [];
      for (const [i, mesh] of names.entries()) {
        const encoded = await encoder.encodeMeshAsync(mesh, {encodeSpeed: 5, decodeSpeed: 4,
          quantizationBits: {POSITION: 14, NORMAL: 10, TEX_COORD: 12, COLOR: 10, GENERIC: 12}});
        const decoded = await BABYLON.DracoDecoder.Default.decodeMeshToMeshDataAsync(encoded.data, encoded.attributeIds);
        const positions = decoded.attributes.find(a => a.kind === "position").data;
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let p = 0; p < positions.length; p++) {
          const axis = p % 3;
          min[axis] = Math.min(min[axis], positions[p]);
          max[axis] = Math.max(max[axis], positions[p]);
        }
        const bytes = new Uint8Array(encoded.data.buffer, encoded.data.byteOffset, encoded.data.byteLength);
        let str = "";
        for (let i = 0; i < bytes.length; i += 8192) str += String.fromCharCode(...bytes.subarray(i, i + 8192));
        result.push({bytes: btoa(str), ids: encoded.attributeIds, original: originals[i], min, max,
          sizes: Object.fromEntries(decoded.attributes.map(a => [a.kind, a.size])),
          vertices: decoded.totalVertices, indices: decoded.indices.length});
      }
      container.dispose();
      scene.dispose();
      return result;
    })()`);
    const leafMeshes = doc.meshes.filter(m => m.primitives.some(p => doc.materials[p.material].name === "leaf_painted"));
    assert.ok(leafMeshes.length > 0, "the source model has no leaf_painted meshes");
    assert.equal(leaves.length, leafMeshes.length);
    const replacements = new Map();
    for (const [i, mesh] of leafMeshes.entries()) {
      const p = mesh.primitives.find(p => doc.materials[p.material].name === "leaf_painted");
      const next = leaves[i], draco = p.extensions.KHR_draco_mesh_compression;
      for (const [semantic, accessor] of Object.entries(p.attributes)) {
        const attr = doc.accessors[accessor], kind = kinds[semantic];
        attr.count = next.vertices;
        attr.type = `VEC${next.sizes[kind]}`;
        assert.equal(typeof next.ids[kind], "number", kind);
        draco.attributes[semantic] = next.ids[kind];
        if (semantic === "POSITION") {
          for (const key of ["min", "max"]) {
            assert.ok(attr[key].every((v, axis) => Math.abs(v - next.original[key][axis]) < 0.01),
              `coordinate conversion in ${mesh.name} ${key}`);
            attr[key] = next[key];
          }
        }
      }
      const indices = doc.accessors[p.indices];
      indices.count = next.indices;
      indices.componentType = next.vertices > 65535 ? 5125 : 5123;
      replacements.set(draco.bufferView, Buffer.from(next.bytes, "base64"));
      console.log(mesh.name, next.indices / 3, "leaf triangles");
    }
    const chunks = [];
    let offset = 0;
    for (const [i, view] of doc.bufferViews.entries()) {
      const start = view.byteOffset || 0;
      const buffer = replacements.get(i) || binary.subarray(start, start + view.byteLength);
      view.byteOffset = offset;
      view.byteLength = buffer.length;
      const pad = (4 - buffer.length % 4) % 4;
      chunks.push(buffer, Buffer.alloc(pad));
      offset += buffer.length + pad;
    }
    doc.buffers[0].byteLength = offset;
    const upgradedImages = new Set();
    for (const [i, image] of (doc.images || []).entries()) {
      if (image.uri !== "leaf.png" && image.uri !== "bark.png") continue;
      image.uri = image.uri.replace(".png", ".webp");
      image.mimeType = "image/webp";
      upgradedImages.add(i);
    }
    if (upgradedImages.size) {
      for (const texture of doc.textures) {
        if (!upgradedImages.has(texture.source)) continue;
        texture.extensions = {...texture.extensions, EXT_texture_webp: {source: texture.source}};
        delete texture.source;
      }
      for (const list of ["extensionsUsed", "extensionsRequired"]) {
        doc[list] = [...new Set([...(doc[list] || []), "EXT_texture_webp"])];
      }
    }
    const json = Buffer.from(JSON.stringify(doc));
    const jsonPad = Buffer.alloc((4 - json.length % 4) % 4, 0x20);
    const header = Buffer.from(original.subarray(0, 20));
    const binHeader = Buffer.from(original.subarray(20 + jsonBytes, 28 + jsonBytes));
    header.writeUInt32LE(28 + json.length + jsonPad.length + offset, 8);
    header.writeUInt32LE(json.length + jsonPad.length, 12);
    binHeader.writeUInt32LE(offset, 0);
    fs.writeFileSync(output, Buffer.concat([header, json, jsonPad, binHeader, ...chunks]));
    console.log("GLB bytes", original.length, "→", fs.statSync(output).size);
  } finally {
    browser.close();
    server.close();
  }
})().catch(err => { console.error(err); process.exit(1); });
