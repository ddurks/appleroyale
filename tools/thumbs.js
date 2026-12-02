// Makes the menus' pictures (assets/thumbs/*.webp) from the game itself,
// in headless Chrome (no packages: it speaks Chrome's DevTools protocol
// over node's own WebSocket):
//
//   node tools/thumbs.js              every picture
//   node tools/thumbs.js stump toss   just these (ids, as below)
//
// - <game>.webp, one for each game on the multiplayer screen (games() in
//   royale.js) and the single player screen (SOLOS): the real page, the
//   game picked from its menu as a player would, photographed a few seconds
//   in, the page's words hidden. LOOK below says when and which part, per
//   game; a game not in LOOK gets LOOK_DEFAULT.
// - random.webp: the multiplayer games' pictures in slanted strips, a "?"
//   over them (tools/thumbs.html mix), so make it after them (it is, in a
//   full run).
// - single.webp, multi.webp: the title's buttons, one apple, and three in
//   different colours (POSES), apple.glb on a clear background
//   (tools/thumbs.html pose).
// - apple-<i>.webp: your apple in each of APPLE_COLOURS (common.js), for the
//   multiplayer screen's colour picker.
//
// A new game: add it to the game as usual (SOLOS, or PARTY3D.add in its
// modes/ file), run `node tools/thumbs.js <its id>` (and `random` for a
// multiplayer one), look at assets/thumbs/<id>.webp, and if it's caught at a
// poor moment or too far off, give it a LOOK entry and run it again.
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "assets/thumbs");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const QUALITY = 80; // webp
// The games' pictures: THUMB_W × THUMB_H (twice their size in the menus),
// taken from a SHOT_W × SHOT_H window.
const THUMB_W = 240;
const THUMB_H = 180;
const SHOT_W = 960;
const SHOT_H = 720;
// Per game: seconds after it's begun (it falls or fades in first), then
// `stage` if it has one (run in the page, awaited: to set up a moment), and
// the part of the window kept ([left, top, width] as fractions; the height
// follows from the picture's shape).
const LOOK_DEFAULT = { wait: 7, crop: [0, 0, 1] };
const LOOK = {
  royale: { wait: 7, crop: [0.31, 0.58, 0.38] },
  stump: { wait: 6, crop: [0.27, 0.22, 0.5] },
  balance: { wait: 6, crop: [0.2, 0.24, 0.6] },
  // Some way into a round, the vines grown (the lobby's eight seconds first).
  vine: { wait: 20, crop: [0.1, 0.12, 0.8] },
  // Seen closer, as a tree comes down.
  timber: {
    wait: 9,
    crop: [0, 0, 1],
    stage: `(async () => {
      const s = royale.solo;
      const cam = s.scene.activeCamera;
      const fov = 0.65 * cam.fov;
      s.scene.onBeforeRenderObservable.add(() => (cam.fov = fov));
      while (!s.round.trees.some((t) => t.state === "fall" && t.t > 0.45)) await new Promise((r) => setTimeout(r, 30));
    })()`,
  },
  toss: { wait: 6, crop: [0.2, 0.3, 0.6] },
  run: { wait: 6, crop: [0.22, 0.3, 0.56] },
  // Mid-chase, the leaves on the stems.
  snatch: {
    wait: 2,
    crop: [0.1, 0.12, 0.8],
    stage: `(async () => {
      const later = (ms) => new Promise((r) => setTimeout(r, ms));
      while (!royale.solo.round || royale.solo.round.phase !== "chase") await later(100);
      await later(2500);
    })()`,
  },
  // A few seconds in, one of the players shown among the rest.
  bunch: {
    wait: 2,
    crop: [0.26, 0.24, 0.48],
    stage: `(async () => {
      const later = (ms) => new Promise((r) => setTimeout(r, ms));
      const s = royale.solo;
      while (s.state !== "play" || s.round.t < 3) await later(100);
      Object.assign(s.round.apples[s.round.players[4].slot], { x: 0, z: 0, shown: 9 });
      await later(500);
    })()`,
  },
  // Half-way through a round: apples on the boards, one on its way down to them.
  sling: {
    wait: 2,
    crop: [0.3, 0.17, 0.68],
    stage: `(async () => {
      const s = royale.solo;
      while (!(s.state === "play" && s.round.turn >= 5 && s.round.apples.some((a) => a.state === "fly" && !a.touched && a.vy < 0))) await new Promise((r) => setTimeout(r, 30));
    })()`,
  },
  // The Big Apple on the ground among them, winding up its first stomp.
  bigapple: {
    wait: 1,
    crop: [0, 0, 1],
    stage: `(async () => {
      const s = royale.solo;
      while (!(s.state === "play" && s.bossPose && s.bossPose.kind === "stomp" && s.bossPose.wind > 0.6)) await new Promise((r) => setTimeout(r, 30));
    })()`,
  },
  // Rolling, once it's dropped into the box.
  maze: {
    wait: 1,
    crop: [0, 0, 1],
    stage: `(async () => {
      const later = (ms) => new Promise((r) => setTimeout(r, ms));
      while (royale.solo.state !== "play") await later(100);
      await later(1500);
    })()`,
  },
  // Flying on through the orchard: a beat of the rotor whenever it's
  // below the next gap.
  copter: {
    wait: 4,
    crop: [0.05, 0.12, 0.72],
    stage: `(async () => {
      const s = royale.solo;
      const later = (ms) => new Promise((r) => setTimeout(r, ms));
      s._tap();
      for (let i = 0; i < 200; i++) {
        const next = s.posts.filter((p) => p.on && p.x > s.x - 1).sort((a, b) => a.x - b.x)[0];
        if (s.y < (next ? next.gapY - 0.4 : 0) && s.vy < 0) s._tap();
        await later(20);
      }
    })()`,
  },
  // Looking back at you, 250 along: steered round whichever tree of the
  // next row it's lined up with till then.
  flight: {
    wait: 4,
    crop: [0.14, 0.1, 0.72],
    stage: `(async () => {
      const s = royale.solo;
      const later = (ms) => new Promise((r) => setTimeout(r, ms));
      while (!(s.happy && s.glance > 0 && s.glance < 0.45)) {
        if (s.state !== "fly") s._tap();
        const c = s.course;
        const row = c.rows.find((r) => r.x > s.x - 3);
        const trees = row ? [-1, 0, 1].map((d) => c.tree(row, c.cell(row, s.z) + d)).filter(Boolean) : [];
        const t = trees.sort((a, b) => Math.abs(a.z - s.z) - Math.abs(b.z - s.z))[0];
        s.keys.clear();
        if (t && Math.abs(t.z - s.z) < t.hit + 1.8) s.keys.add(t.z > s.z ? "ArrowRight" : "ArrowLeft");
        await later(20);
      }
    })()`,
  },
  // A handful tossed at once, the first sliced as they peak.
  ninja: {
    wait: 5,
    crop: [0.25, 0.2, 0.5],
    stage: `(async () => {
      const s = royale.solo;
      const later = (ms) => new Promise((r) => setTimeout(r, ms));
      s.next = 99; // no waves of its own meanwhile
      for (const [x, y] of [[-2.4, 1.1], [0, 1.9], [2.4, 0.7]]) {
        s._toss(false);
        const o = s.things[s.things.length - 1];
        o.node.position.set(x, y, 0);
        o.node.rotationQuaternion = BABYLON.Quaternion.RotationAxis(BABYLON.Axis.Z, 0.3 * x);
        o.vel.set(0, 2, 0);
        o.spin = 0.3;
      }
      const a = s.things[s.things.length - 2].node.position;
      s._swipe({ x: a.x - 0.6, y: a.y + 0.4 }, { x: a.x + 0.6, y: a.y - 0.4 });
      await later(220);
    })()`,
  },
};
// The title's buttons (the apples posed in tools/thumbs.html): name, size,
// apples ({ colour of APPLE_COLOURS, face of FACES, x, y, z, ry, rz, s }).
const POSES = {
  single: { w: 200, h: 200, apples: [{ colour: 0, face: "elated", ry: -0.3 }] },
  multi: {
    w: 280,
    h: 200,
    apples: [
      { colour: 3, face: "woah", x: -1.0, y: 0.35, z: 1, ry: 0.6, rz: 0.22, s: 0.85 },
      { colour: 4, face: "grimace", x: 1.05, y: 0.2, z: 1, ry: -0.6, rz: -0.18, s: 0.85 },
      { colour: 0, face: "elated", x: 0, y: -0.25, z: 0, ry: 0, s: 1 },
    ],
  },
};
const PICKER = 160; // the colour picker's apples, square

// ─── A static server for the game ─────────────────────────────────────

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".glb": "model/gltf-binary", ".woff2": "font/woff2", ".json": "application/json", ".wasm": "application/wasm" };

function serve() {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    fs.readFile(file.endsWith("/") ? path.join(file, "index.html") : file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" }).end(data);
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

// ─── Chrome ───────────────────────────────────────────────────────────

async function chrome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thumbs-"));
  const proc = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--hide-scrollbars", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
  const portFile = path.join(dir, "DevToolsActivePort");
  for (let i = 0; !fs.existsSync(portFile) || !fs.readFileSync(portFile, "utf8").includes("\n"); i++) {
    if (i > 100) throw new Error(`Chrome didn't start (${CHROME})`);
    await sleep(100);
  }
  const [port, wsPath] = fs.readFileSync(portFile, "utf8").split("\n");
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let next = 0;
  const waiting = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.j(new Error(m.error.message));
    else w.r(m.result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((r, j) => {
      const id = ++next;
      waiting.set(id, { r, j });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return {
    send,
    close() {
      ws.close();
      proc.kill();
      setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 500);
    },
  };
}

// A fresh tab (its own storage: your colour red, no name) of w × h.
async function tab(browser, w, h) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", newWindow: true, background: false });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(`${expression}: ${exceptionDetails.exception?.description || exceptionDetails.text}`);
    return result.value;
  };
  return {
    run,
    async open(url) {
      await send("Page.navigate", { url });
      for (let i = 0; !(await run("document.readyState === 'complete'").catch(() => false)); i++) {
        if (i > 300) throw new Error(`${url} didn't load`);
        await sleep(100);
      }
    },
    async until(expression, what) {
      for (let i = 0; !(await run(expression)); i++) {
        if (i > 600) throw new Error(`waited too long for ${what}`);
        await sleep(100);
      }
    },
    // The window's [x, y, width, height] as a webp `width` wide.
    async shot([x, y, cw, ch], width) {
      const { data } = await send("Page.captureScreenshot", { format: "webp", quality: QUALITY, clip: { x, y, width: cw, height: ch, scale: width / cw } });
      return Buffer.from(data, "base64");
    },
    close: () => browser.send("Target.closeTarget", { targetId }),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function save(name, data) {
  fs.writeFileSync(path.join(OUT, `${name}.webp`), data);
  console.log(`assets/thumbs/${name}.webp  ${(data.length / 1024).toFixed(1)} KB`);
}

// ─── The pictures ─────────────────────────────────────────────────────

// A game, played on the page from its menu (`kind` multi or single).
async function gameShot(browser, base, id, kind) {
  const look = { ...LOOK_DEFAULT, ...LOOK[id] };
  const t = await tab(browser, SHOT_W, SHOT_H);
  await t.open(`${base}/index.html`);
  await t.until("window.royale && royale.state === 'title'", "the title");
  await t.run(`royale._openSelect(${JSON.stringify(kind === "multi" ? "practice" : kind)})`); // (the multiplayer games' own buttons: Practice)
  await sleep(800);
  await t.run(`document.querySelector('#games [data-${kind === "multi" ? "game" : "solo"}="${id}"]').click()`);
  // Only the game's own picture: none of the page's words or buttons.
  await t.run("document.body.insertAdjacentHTML('beforeend', '<style>body > :not(canvas) { visibility: hidden !important }</style>')");
  await t.until("royale.state !== 'select'", `${id} to load`);
  await sleep(look.wait * 1000);
  if (look.stage) await t.run(look.stage);
  const [l, top, w] = look.crop;
  const cw = w * SHOT_W;
  save(id, await t.shot([l * SHOT_W, top * SHOT_H, cw, (cw * THUMB_H) / THUMB_W], THUMB_W));
  await t.close();
}

// Apples posed in the studio, `w` × `h`.
async function poseShot(browser, base, name, w, h, apples) {
  const t = await tab(browser, w, h);
  await t.open(`${base}/tools/thumbs.html`);
  await t.until("typeof pose === 'function'", "the studio");
  await t.run(`pose(${JSON.stringify(apples)})`);
  save(name, await t.shot([0, 0, w, h], w));
  await t.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chrome();
  try {
    // What there is to make, from the page itself.
    const t = await tab(browser, SHOT_W, SHOT_H);
    await t.open(`${base}/index.html`);
    await t.until("window.royale && royale.state === 'title'", "the title");
    const { multi, single, colours } = await t.run("({ multi: games().map((m) => m.id), single: SOLOS.map((m) => m.id), colours: APPLE_COLOURS.length })");
    await t.close();
    const asked = process.argv.slice(2);
    const want = (id) => !asked.length || asked.includes(id);

    for (const id of multi) if (want(id)) await gameShot(browser, base, id, "multi");
    for (const id of single) if (want(id)) await gameShot(browser, base, id, "single");
    if (want("random")) {
      const m = await tab(browser, THUMB_W, THUMB_H);
      await m.open(`${base}/tools/thumbs.html`);
      const urls = multi.filter((id) => fs.existsSync(path.join(OUT, `${id}.webp`))).map((id) => `assets/thumbs/${id}.webp?${Date.now()}`);
      await m.run(`mix(${JSON.stringify(urls)})`);
      save("random", await m.shot([0, 0, THUMB_W, THUMB_H], THUMB_W));
      await m.close();
    }
    for (const [name, p] of Object.entries(POSES)) if (want(name)) await poseShot(browser, base, name, p.w, p.h, p.apples);
    for (let i = 0; i < colours; i++) if (want(`apple-${i}`) || want("apples")) await poseShot(browser, base, `apple-${i}`, PICKER, PICKER, [{ colour: i, ry: -0.3 }]);
  } finally {
    browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
