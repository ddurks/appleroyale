// Makes assets/thumbs/trophy-spin.webp, the multiplayer screen's spinning
// trophy: the game's own Trophy (royale-views.js: the gold apple on its
// block, without the title's words or the glow) turned through FRAMES
// angles on a clear background, cropped alike and laid side by side. The
// page plays it with CSS steps() (index.css .spin).
//
//   node tools/trophy-sprite.js
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.

const fs = require("fs");
const path = require("path");
const { ROOT, log, serve, chrome, tab } = require("./browser");

const FRAMES = 24;
const HEIGHT = 160; // px, each frame (shown at half that, for sharp screens)

(async () => {
  const server = await serve();
  const browser = await chrome();
  try {
    const t = await tab(browser, "trophy");
    await t.screen({ width: 900, height: 700, scale: 2 });
    await t.open(`http://127.0.0.1:${server.address().port}/index.html`);
    await t.until("window.royale && royale.state === 'title' && !!royale.trophy", "the title", 60);
    const url = await t.run(`(async () => {
      const g = royale, tr = g.trophy, scene = tr.scene, engine = g.engine;
      engine.stopRenderLoop();
      await tr.ready;
      await document.fonts.ready;
      scene.autoClear = true;
      tr.render(1, true); // placed and sized as when you win, fully popped in
      tr.glow.setEnabled(false);
      for (const n of tr.root.getChildTransformNodes(false)) if (n.name === "trophyTitle") n.setEnabled(false);
      const mine = new Set(tr.root.getChildMeshes(false));
      for (const m of scene.meshes) if (!mine.has(m)) m.setEnabled(false);
      for (const l of scene.layers) l.isEnabled = false;
      scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
      // Its materials compile the first time it's drawn, and a mesh not ready is left out: warm up.
      for (let i = 0; i < 60 && !scene.isReady(); i++) {
        scene.render();
        await new Promise((r) => setTimeout(r, 50));
      }
      const size = { width: engine.getRenderWidth(), height: engine.getRenderHeight() };
      const frames = [];
      for (let i = 0; i < ${FRAMES}; i++) {
        tr.spin.rotation.y = (i * 2 * Math.PI) / ${FRAMES};
        scene.render();
        const src = engine.getRenderingCanvas().toDataURL("image/png"); // (read in the same task as the render)
        const img = new Image();
        await new Promise((r) => ((img.onload = r), (img.src = src)));
        frames.push(img);
      }
      // One crop for every frame: round all of them, a little margin.
      const c = document.createElement("canvas");
      [c.width, c.height] = [size.width, size.height];
      const x = c.getContext("2d", { willReadFrequently: true });
      let [l, t, r, b] = [size.width, size.height, 0, 0];
      for (const img of frames) {
        x.clearRect(0, 0, c.width, c.height);
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data;
        for (let y = 0; y < c.height; y++)
          for (let k = 0; k < c.width; k++)
            if (d[(y * c.width + k) * 4 + 3] > 8) [l, t, r, b] = [Math.min(l, k), Math.min(t, y), Math.max(r, k), Math.max(b, y)];
      }
      const pad = 4;
      [l, t, r, b] = [l - pad, t - pad, r + pad, b + pad];
      const side = Math.max(r - l, b - t); // square frames, the trophy centred
      const [cx, cy] = [(l + r) / 2, (t + b) / 2];
      const out = document.createElement("canvas");
      [out.width, out.height] = [${HEIGHT} * ${FRAMES}, ${HEIGHT}];
      const o = out.getContext("2d");
      frames.forEach((img, i) => o.drawImage(img, cx - side / 2, cy - side / 2, side, side, i * ${HEIGHT}, 0, ${HEIGHT}, ${HEIGHT}));
      return out.toDataURL("image/webp", 0.9);
    })()`);
    const file = path.join(ROOT, "assets/thumbs/trophy-spin.webp");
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
