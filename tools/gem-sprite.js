// Makes assets/thumbs/gem-spin.webp, the multiplayer screen's colour
// arrows: the game's own gem (common.js youCone, the one over yours) in
// grey, lying on its side, point to the right, turned about its length
// through FRAMES angles on a clear background, cropped alike and laid side
// by side. The page plays it with CSS steps() (index.css #me button i), the
// left arrow mirrored.
//
//   node tools/gem-sprite.js
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.

const fs = require("fs");
const path = require("path");
const { ROOT, log, serve, chrome, tab } = require("./browser");

const FRAMES = 24;
const HEIGHT = 96; // px, each frame (shown at under half that, for sharp screens)

(async () => {
  const server = await serve();
  const browser = await chrome();
  try {
    const t = await tab(browser, "gem");
    await t.screen({ width: 600, height: 600, scale: 2 });
    await t.open(`http://127.0.0.1:${server.address().port}/index.html`);
    await t.until("window.royale && royale.state === 'title'", "the title", 60);
    const url = await t.run(`(async () => {
      royale.engine.stopRenderLoop();
      // A scene of its own: the gem, lit as in the games.
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [600, 600];
      const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: true, premultipliedAlpha: false });
      const scene = new BABYLON.Scene(engine);
      scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
      const cam = new BABYLON.ArcRotateCamera("cam", -Math.PI / 2, Math.PI / 2, 4, BABYLON.Vector3.Zero(), scene);
      cam.fov = 0.5;
      new BABYLON.HemisphericLight("sky", new BABYLON.Vector3(0.3, 1, -0.4), scene).intensity = 0.7;
      new BABYLON.DirectionalLight("sun", new BABYLON.Vector3(-0.4, -0.8, 0.6), scene).intensity = 0.6;
      const gem = youCone(scene, null, 0.9, 0.8);
      gem.renderingGroupId = 0;
      // Grey: each facet's shade kept, its yellow taken out.
      const kind = BABYLON.VertexBuffer.ColorKind;
      const cols = gem.getVerticesData(kind);
      for (let i = 0; i < cols.length; i += 4) {
        const v = Math.min(1, Math.max(0.55, 0.88 + 1.2 * (0.3 * cols[i] + 0.55 * cols[i + 1] + 0.15 * cols[i + 2] - 0.8))); // (light grey, each facet its own)
        cols[i] = cols[i + 1] = cols[i + 2] = v;
      }
      gem.setVerticesData(kind, cols);
      gem.material.emissiveColor = new BABYLON.Color3(0.5, 0.5, 0.5); // (more of its shading from the light than the gem over yours: it's grey)
      gem.material.diffuseColor = new BABYLON.Color3(0.85, 0.85, 0.85);
      gem.material.specularColor = new BABYLON.Color3(1, 1, 1);
      const side = BABYLON.Quaternion.RotationAxis(BABYLON.Axis.Z, Math.PI / 2); // (its point to the right)
      for (let i = 0; i < 60 && !scene.isReady(); i++) {
        scene.render();
        await new Promise((r) => setTimeout(r, 50));
      }
      const frames = [];
      for (let i = 0; i < ${FRAMES}; i++) {
        gem.rotationQuaternion = side.multiply(BABYLON.Quaternion.RotationAxis(BABYLON.Axis.Y, (i * 2 * Math.PI) / ${FRAMES}));
        scene.render();
        const img = new Image();
        await new Promise((r) => ((img.onload = r), (img.src = canvas.toDataURL("image/png"))));
        frames.push(img);
      }
      // One crop for every frame: round all of them, a little margin.
      const c = document.createElement("canvas");
      [c.width, c.height] = [canvas.width, canvas.height];
      const x = c.getContext("2d", { willReadFrequently: true });
      let [l, tp, r, b] = [c.width, c.height, 0, 0];
      for (const img of frames) {
        x.clearRect(0, 0, c.width, c.height);
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data;
        for (let y = 0; y < c.height; y++)
          for (let k = 0; k < c.width; k++)
            if (d[(y * c.width + k) * 4 + 3] > 8) [l, tp, r, b] = [Math.min(l, k), Math.min(tp, y), Math.max(r, k), Math.max(b, y)];
      }
      const pad = 3;
      [l, tp, r, b] = [l - pad, tp - pad, r + pad, b + pad];
      const sq = Math.max(r - l, b - tp); // square frames, the gem centred
      const [cx, cy] = [(l + r) / 2, (tp + b) / 2];
      const out = document.createElement("canvas");
      [out.width, out.height] = [${HEIGHT} * ${FRAMES}, ${HEIGHT}];
      const o = out.getContext("2d");
      frames.forEach((img, i) => o.drawImage(img, cx - sq / 2, cy - sq / 2, sq, sq, i * ${HEIGHT}, 0, ${HEIGHT}, ${HEIGHT}));
      return out.toDataURL("image/webp", 0.9);
    })()`);
    const file = path.join(ROOT, "assets/thumbs/gem-spin.webp");
    fs.writeFileSync(file, Buffer.from(url.split(",")[1], "base64"));
    log(`wrote ${path.relative(ROOT, file)} (${FRAMES} frames of ${HEIGHT}px)`);
    if (t.errors.length) log("console:", t.errors.join(" ; "));
  } finally {
    browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
