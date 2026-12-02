// Makes the menus' titles (assets/thumbs/title-<name>.webp) exactly as the
// logo's words: each a .glb made by tools/title_glb.py with its own text,
// drawn where the logo's words are, at their size (not swelling), in the
// title's scene and light, on a clear background, cropped to itself.
//
//   blender -b -P tools/title_glb.py -- hand.ttf multiplayer.glb multiplayer
//   node tools/title-images.js multi=multiplayer.glb single=… practice=…
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.

const fs = require("fs");
const path = require("path");
const { ROOT, log, serve, chrome, tab } = require("./browser");

const jobs = process.argv.slice(2).map((a) => a.split("="));
if (!jobs.length || jobs.some((j) => j.length !== 2)) throw new Error("Usage: node tools/title-images.js <name>=<file.glb> …");

(async () => {
  const server = await serve();
  const browser = await chrome();
  try {
    const t = await tab(browser, "titles");
    await t.screen({ width: 900, height: 700, scale: 2 });
    await t.open(`http://127.0.0.1:${server.address().port}/index.html`);
    await t.until("window.royale && royale.state === 'title' && !!royale.logo && royale.logoIn === null", "the title", 60);
    await t.run(`(() => {
      const g = royale, logo = g.logo;
      g.engine.stopRenderLoop();
      logo.update(0); // placed for this screen
      logo.update = () => {}; // (and held: no swelling, no faces)
      logo.words.node.scaling.setAll(logo.scale);
      g.scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
      for (const l of g.scene.layers) l.isEnabled = false;
      window.titleOnly = new Set();
      for (const m of g.scene.meshes) if (m.isEnabled()) m.setEnabled(false);
    })()`);
    for (const [name, file] of jobs) {
      const b64 = fs.readFileSync(file).toString("base64");
      const url = await t.run(`(async () => {
        const g = royale, scene = g.scene, engine = g.engine, logo = g.logo;
        const c = await BABYLON.SceneLoader.LoadAssetContainerAsync("", "data:;base64,${b64}", scene, null, ".glb");
        const node = new BABYLON.TransformNode("menuTitle", scene);
        node.parent = logo.words.node.parent;
        node.position.copyFrom(logo.words.node.position);
        node.rotation.copyFrom(logo.words.node.rotation);
        node.scaling.copyFrom(logo.words.node.scaling);
        const inst = c.instantiateModelsToScene((n) => "menuTitle_" + n, false);
        inst.rootNodes[0].parent = node;
        // Centred where the logo's words are (theirs, by their bounds).
        for (const m of node.getChildMeshes(false)) {
          m.renderingGroupId = 2;
          m.setEnabled(true);
          m.computeWorldMatrix(true);
        }
        logo.root.setEnabled(true);
        for (const n of [logo.words.node, logo.apple.node]) n.setEnabled(false);
        // Materials compile the first time: warm up, then draw.
        for (let i = 0; i < 60 && !scene.isReady(); i++) {
          scene.render();
          await new Promise((r) => setTimeout(r, 50));
        }
        scene.render();
        const src = engine.getRenderingCanvas().toDataURL("image/png");
        node.dispose();
        c.dispose();
        const img = new Image();
        await new Promise((r) => ((img.onload = r), (img.src = src)));
        const cv = document.createElement("canvas");
        [cv.width, cv.height] = [img.width, img.height];
        const x = cv.getContext("2d", { willReadFrequently: true });
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, cv.width, cv.height).data;
        let [l, t, r, b] = [cv.width, cv.height, 0, 0];
        for (let y = 0; y < cv.height; y++)
          for (let k = 0; k < cv.width; k++)
            if (d[(y * cv.width + k) * 4 + 3] > 8) [l, t, r, b] = [Math.min(l, k), Math.min(t, y), Math.max(r, k), Math.max(b, y)];
        const pad = 4;
        [l, t, r, b] = [Math.max(0, l - pad), Math.max(0, t - pad), Math.min(cv.width, r + pad), Math.min(cv.height, b + pad)];
        const out = document.createElement("canvas");
        [out.width, out.height] = [r - l, b - t];
        out.getContext("2d").drawImage(cv, l, t, r - l, b - t, 0, 0, r - l, b - t);
        return out.toDataURL("image/webp", 0.92);
      })()`);
      const dest = path.join(ROOT, `assets/thumbs/title-${name}.webp`);
      fs.writeFileSync(dest, Buffer.from(url.split(",")[1], "base64"));
      log(`wrote ${path.relative(ROOT, dest)}`);
    }
    if (t.errors.length) log("console:", t.errors.join(" ; "));
  } finally {
    browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
