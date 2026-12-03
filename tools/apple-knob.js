// Makes assets/thumbs/apple-knob.webp, the stick's knob (index.css .stick
// i): the game's own apple (assets/apple.glb), red, without its face or
// eyes, from the front in the title's light, on a clear background,
// cropped square round it.
//
//   node tools/apple-knob.js
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.

const fs = require("fs");
const path = require("path");
const { ROOT, log, serve, chrome, tab } = require("./browser");

const SIZE = 120; // px (shown at 40, for sharp screens)

(async () => {
  const server = await serve();
  const browser = await chrome();
  try {
    const t = await tab(browser, "knob");
    await t.screen({ width: 600, height: 600, scale: 1 });
    await t.open(`http://127.0.0.1:${server.address().port}/index.html`);
    await t.until("window.royale && royale.state === 'title'", "the title", 60);
    const out = await t.run(`(async () => {
      const g = royale, scene = g.scene, engine = g.engine;
      engine.stopRenderLoop();
      for (const m of scene.meshes) m.setEnabled(false);
      for (const l of scene.layers) l.isEnabled = false;
      scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
      const c = await BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "apple.glb", scene);
      const inst = c.instantiateModelsToScene((n) => "knob_" + n, false);
      for (const ag of inst.animationGroups) ag.stop();
      const root = inst.rootNodes[0];
      const names = [];
      for (const m of root.getChildMeshes(false)) {
        names.push(m.name);
        const face = /face|eye|pupil|iris/i.test(m.name);
        m.setEnabled(!face);
        m.renderingGroupId = 0;
      }
      const { min, max } = root.getHierarchyBoundingVectors(true, (m) => m.isEnabled());
      const mid = min.add(max).scale(0.5);
      const cam = new BABYLON.ArcRotateCamera("knobCam", -Math.PI / 2, Math.PI / 2 - 0.12, 1, mid, scene);
      cam.fov = 0.3;
      cam.radius = (Math.max(max.x - min.x, max.y - min.y) / 2 / Math.tan(cam.fov / 2)) * 1.15;
      scene.activeCamera = cam;
      for (let i = 0; i < 60 && !scene.isReady(); i++) {
        scene.render();
        await new Promise((r) => setTimeout(r, 50));
      }
      scene.render();
      const src = engine.getRenderingCanvas().toDataURL("image/png");
      const img = new Image();
      await new Promise((r) => ((img.onload = r), (img.src = src)));
      const cv = document.createElement("canvas");
      [cv.width, cv.height] = [img.width, img.height];
      const x = cv.getContext("2d", { willReadFrequently: true });
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, cv.width, cv.height).data;
      let [l, tp, r, b] = [cv.width, cv.height, 0, 0];
      for (let y = 0; y < cv.height; y++)
        for (let k = 0; k < cv.width; k++)
          if (d[(y * cv.width + k) * 4 + 3] > 8) [l, tp, r, b] = [Math.min(l, k), Math.min(tp, y), Math.max(r, k), Math.max(b, y)];
      const side = Math.max(r - l, b - tp) + 4;
      const [cx, cy] = [(l + r) / 2, (tp + b) / 2];
      const o = document.createElement("canvas");
      [o.width, o.height] = [${SIZE}, ${SIZE}];
      o.getContext("2d").drawImage(cv, cx - side / 2, cy - side / 2, side, side, 0, 0, ${SIZE}, ${SIZE});
      return { names, url: o.toDataURL("image/webp", 0.92) };
    })()`);
    log("meshes:", out.names.join(", "));
    const file = path.join(ROOT, "assets/thumbs/apple-knob.webp");
    fs.writeFileSync(file, Buffer.from(out.url.split(",")[1], "base64"));
    log(`wrote ${path.relative(ROOT, file)}`);
    if (t.errors.length) log("console:", t.errors.join(" ; "));
  } finally {
    browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
