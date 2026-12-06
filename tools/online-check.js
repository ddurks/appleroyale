// Plays a game online end to end: two pages in
// headless Chrome (a throwaway profile, so nobody's saved scores or name are
// touched) in one private room of a server you've started, through its
// lobby, a round to its winner, and on into the next round; what each page
// showed is printed and checked. No packages (Chrome's DevTools protocol
// over node's own WebSocket, as tools/thumbs.js).
//
//   SERVER=ws://localhost:7782 node tools/online-check.js <game|public> [lag]
//
//   game   its id (royale, stump, timber …), or "public" to check voting
//   lag    ms of delay each way (the page's ?lag=), default 0
//   SERVER the world server (README, "Putting a game online", says how to
//          start one on a port of your own); default ws://localhost:7781
//   SHOTS  a folder for pictures of the first page: the lobby, twice in the
//          round, the end
//   SMOKE=1 stops a private check after both clients enter the match;
//   SMOKE=select once the server has started it (no 3D game drawn: CI).
//   RENDER_SCALE draws at 1/n resolution (Babylon's hardware scaling), and
//   SLOW multiplies every wait: for slow machines such as CI runners.
//   THROTTLE=n slows both pages' CPU n times (as a slow phone; the server's
//   log then shows the inputs it found missing: "late").
//   CHROME_FLAGS adds Chrome switches (e.g. --disable-gpu, as a GPU-less CI runner).
//
// Checked for any game: both in the same lobby, each other's names, your
// hold and release to jump and the other page seeing it, "go!", the same
// winner on both and its words, the next round, no errors in the console.
// A game's own (its words, its counts; what moving is, in a game that isn't
// walked about in) go in CHECKS below.
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { tie } = require("./browser"); // (its Chrome gone with it, however it ends)

const ROOT = path.join(__dirname, "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SERVER = process.env.SERVER || "ws://localhost:7781";
const SHOTS = process.env.SHOTS;
const SMOKE_SELECT = process.env.SMOKE === "select";
const SMOKE = process.env.SMOKE === "1" || SMOKE_SELECT;
const RENDER_SCALE = +process.env.RENDER_SCALE || 0;
const SLOW = +process.env.SLOW || 1;
const THROTTLE = +process.env.THROTTLE || 0;
const [GAME, LAG = "0"] = process.argv.slice(2);
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(5)}]`, ...a);

// Per game. steer: run in the page each 50 ms with (r, me, t) (the round,
// your apple, a count), to give { x, z, tap } in place of wandering about.
// checks(seen, check): of what the first page showed through the round
// (seen.banners, seen.status, seen.mine: the words, numbers as N;
// seen.alive: how many were left, as it changed; seen.looks: every look,
// and seen.looksB the second page's at the same moments). For a game whose
// round isn't ten apples by seat, run in the page too: left (r) → how
// many are left;
// look (s, r, d) → more of the game (s) to keep in each look, as its `own`.
// status: what its status line says (in place of counting who is left).
// watch: run in both pages as the round starts, to keep what it likes in
// window.__watch (given to checks as seen.watched: A's, then B's).
// screen: the window's size, if not 900 by 700.
const CHECKS = {
  vine: {
    screen: [600, 900], // (upright, as a phone: on a wide screen its camera's turned, and right isn't x)
    // Round and round the middle, in from the edge; a hop now and then.
    steer: `(r, me, t) => {
      const [x, z] = [me.x / 21, me.z / 34];
      const out = Math.hypot(x, z) - 0.45;
      const [gx, gz] = [21 * (-z - 2 * out * x), 34 * (x - 2 * out * z)];
      return { x: gx / Math.hypot(gx, gz), z: gz / Math.hypot(gx, gz), tap: t % 60 === 10 };
    }`,
    // Each vine: the pieces laid, and how many of them are drawn (not withered away).
    look: `(s, r) => s.vines.map((v, i) => ({ laid: r.apples[i].segs.length, drawn: v.n - v.from }))`,
    checks(seen, check) {
      const vines = seen.looks[seen.looks.length - 1].own;
      check(seen.alive[0] === 10 && seen.alive[seen.alive.length - 1] === 1 && seen.alive.every((n, k) => !k || n < seen.alive[k - 1]), `apples out one by one: ${seen.alive.join(" → ")}`);
      check(seen.looks.some((l) => l.round.apples[0].y > 0), "your apple hops");
      check(vines.every((v) => v.drawn <= v.laid) && vines.some((v) => v.drawn > 20), `the vines at the end: ${vines.map((v) => `${v.drawn} of ${v.laid}`).join(", ")} pieces drawn`);
    },
  },
  balance: {
    // Round a ring in the middle, a step up the slope from it.
    steer: `(r, me, t) => {
      if (!me || !me.alive) return null;
      const gx = 2.5 * Math.cos(t / 40) - 6 * r.tilt.x, gz = 2.5 * Math.sin(t / 40) - 6 * r.tilt.z;
      return { x: gx - me.x, z: gz - me.z };
    }`,
    look: `(s, r) => {
      const w = r.over && r.winner >= 0 ? r.apples[r.winner] : null;
      return { tilt: Math.hypot(r.tilt.x, r.tilt.z), rim: r.radius, won: w && { d: Math.hypot(w.x, w.z), drawn: s.apples[r.winner].node.isEnabled() } };
    }`,
    checks(seen, check) {
      const tilts = seen.looks.filter((l) => l.own).map((l) => l.own.tilt);
      check(Math.max(...tilts) > 0.1, `the slice tips (to a slope of ${Math.max(...tilts).toFixed(2)})`);
      for (const [who, looks] of [["A", seen.looks], ["B", seen.looksB]]) {
        const won = looks.filter((l) => l.own && l.own.won);
        const end = won[won.length - 1];
        check(won.length && won.every((l) => l.own.won.drawn && l.own.won.d <= l.own.rim), `${who}: the winner stays on the slice after winning (${won.map((l) => `${l.own.won.d.toFixed(2)} of ${l.own.rim.toFixed(2)}`).join(", ")}; slope ${end ? end.own.tilt.toFixed(3) : "?"} at the end)`);
      }
      check(seen.alive[seen.alive.length - 1] === 1 && seen.alive.every((n, k) => !k || n < seen.alive[k - 1]), `apples out one by one: ${seen.alive.join(" → ")}`);
    },
  },
  copterclash: {
    // For the middle of the next gap, a beat whenever it's under it; the
    // middle of the screen along.
    steer: `(r, me, t) => {
      if (!me || !me.alive) return null;
      const next = r.posts.filter((p) => p.x > me.x - 1).sort((p, q) => p.x - q.x)[0];
      const goal = next ? next.gapY : 6.5;
      return { x: Math.max(-1, Math.min(1, -(me.x - r.x) * 0.4)), z: 0, tap: me.y < goal - 1.2 && me.vy < 1 && t % 2 === 0 };
    }`,
    look: `(s, r, d) => ({ posts: r.posts.length, x: r.x, drawn: s.posts.filter((p) => p.on).length, err: Math.hypot(d.err.x, d.err.y) })`,
    checks(seen, check) {
      const own = seen.looks.filter((l) => l.own && l.ph === "playing").map((l) => l.own);
      check(own.some((o) => o.posts > 2 && o.drawn > 2), `the orchard's trees laid and drawn (up to ${Math.max(...own.map((o) => o.drawn))})`);
      check(own.length > 1 && own[own.length - 1].x > own[0].x + 10, `the screen goes on (${own[0]?.x.toFixed(1)} → ${own[own.length - 1]?.x.toFixed(1)})`);
      const ys = seen.looks.filter((l) => l.ph === "playing" && l.me && l.me.alive).map((l) => l.me.y);
      check(ys.length > 20 && Math.max(...ys) - Math.min(...ys) > 1.5, `your apple flies up and down (${Math.min(...ys).toFixed(1)} to ${Math.max(...ys).toFixed(1)}, for ${ys.length} looks)`);
      check(seen.alive[0] === 10 && seen.alive[seen.alive.length - 1] === 1 && seen.alive.every((n, k) => !k || n < seen.alive[k - 1]), `apples out till one's left: ${seen.alive.join(" → ")}`);
      // (Yours, flown ahead, is put right when the server's bumps and shoves come.)
      const errs = own.filter((o) => o.err > 0);
      const small = errs.filter((o) => o.err < 0.5).length;
      check(small >= 0.7 * errs.length, `yours, flown ahead, mostly where the server has it (${small} of ${errs.length} looks under 0.5 off; the most ${Math.max(0, ...errs.map((o) => o.err)).toFixed(2)})`);
    },
  },
  juggle: {
    // The keyboard's bumper (Space holds it, WASD move it) kept under your
    // ball, low; held, and pushed up, as it comes down onto it.
    steer: `(r, me, t) => {
      const s = royale.solo;
      if (!me || !me.alive) return null;
      const dx = me.x - s.kx;
      const near = me.vy < 0 && me.y - s.ky < 3 && me.y > s.ky && Math.abs(dx) < 1;
      return { x: Math.abs(dx) > 0.15 ? Math.sign(dx) : 0, z: near ? 1 : s.ky > 3.3 ? -1 : s.ky < 2.7 ? 1 : 0, tap: near };
    }`,
    look: `(s, r, d) => ({ hits: r.apples[0].hits, on: r.apples.filter((a) => a.on).length, err: Math.hypot(d.err.x, d.err.y) })`,
    checks(seen, check) {
      const own = seen.looks.filter((l) => l.own && l.ph === "playing").map((l) => l.own);
      check(Math.max(...own.map((o) => o.hits)) > 0, `your bumper hits your ball (${Math.max(...own.map((o) => o.hits))} times)`);
      check(own.some((o) => o.on > 1), `the others' bumpers pressed (up to ${Math.max(...own.map((o) => o.on))} at once)`);
      check(seen.alive[0] === 10 && seen.alive[seen.alive.length - 1] === 1 && seen.alive.every((n, k) => !k || n < seen.alive[k - 1]), `balls out till one's left: ${seen.alive.join(" → ")}`);
      // (Yours, played ahead, is put right when another ball knocks it.)
      const errs = own.filter((o) => o.err > 0);
      const small = errs.filter((o) => o.err < 0.5).length;
      check(small >= 0.7 * errs.length, `yours, played ahead, mostly where the server has it (${small} of ${errs.length} looks under 0.5 off; the most ${Math.max(0, ...errs.map((o) => o.err)).toFixed(2)})`);
    },
  },
};

// ─── The page, served; Chrome ─────────────────────────────────────────

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".glb": "model/gltf-binary", ".woff2": "font/woff2", ".json": "application/json", ".wasm": "application/wasm" };

const REWRITES = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(ROOT, "serve.json"), "utf8")).rewrites.map((r) => [r.source, r.destination]));

function serve() {
  const server = http.createServer((req, res) => {
    const at = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = path.join(ROOT, REWRITES[at] || at); // (the page's own addresses, as serve.json has them)
    fs.readFile(file.endsWith("/") ? path.join(file, "index.html") : file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" }).end(data);
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error) => reject(new Error(`Cannot start the local page server: ${error.message}`)));
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function chrome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "online-check-"));
  // (Two windows, both to keep drawing: neither is to be slowed as hidden.)
  const flags = ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"];
  const proc = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--hide-scrollbars", "--enable-unsafe-swiftshader", ...flags, ...(process.env.CHROME_FLAGS || "").split(" ").filter(Boolean), "about:blank"], { stdio: "ignore" });
  tie(proc, dir);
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
  const listeners = new Map(); // a tab's session → what it does with Chrome's events
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (!m.id) return listeners.get(m.sessionId)?.(m.method, m.params);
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
    listeners,
    close() {
      ws.close();
      proc.kill();
      setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 500);
    },
  };
}

// A tab, its errors kept (exceptions, console.error, failed loads).
async function tab(browser, name) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", newWindow: true, background: false });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const errors = [];
  browser.listeners.set(sessionId, (method, p) => {
    if (method === "Runtime.exceptionThrown") errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
    else if (method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "assert")) errors.push(p.args.map((a) => a.value ?? a.description).join(" "));
    // (But for Chrome's own about a buzz asked for without a real tap.)
    else if (method === "Log.entryAdded" && p.entry.level === "error" && !/navigator\.vibrate/.test(p.entry.text)) errors.push(`${p.entry.text} ${p.entry.url || ""}`);
  });
  for (const domain of ["Runtime", "Log", "Page"]) await send(`${domain}.enable`);
  const [width, height] = (CHECKS[GAME] || {}).screen || [900, 700];
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  if (THROTTLE) await send("Emulation.setCPUThrottlingRate", { rate: THROTTLE }); // (a slow phone)
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(`${name}: ${expression.slice(0, 160)}: ${exceptionDetails.exception?.description || exceptionDetails.text}`);
    return result.value;
  };
  return {
    name,
    errors,
    run,
    async open(url) {
      await send("Page.navigate", { url });
      for (let i = 0; !(await run("document.readyState === 'complete'").catch(() => false)); i++) {
        if (i > 300) throw new Error(`${url} didn't load`);
        await sleep(100);
      }
    },
    async until(expression, what, seconds = 60) {
      for (let i = 0; !(await run(expression)); i++) {
        if (i > seconds * 10 * SLOW) throw new Error(`${name}: waited too long for ${what}`);
        await sleep(100);
      }
    },
    async shot(file) {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, `${GAME}-${LAG}-${file}.png`), Buffer.from(data, "base64"));
    },
  };
}

// ─── In the page ──────────────────────────────────────────────────────

// What's on the screen and in the game's round, in one look.
const OWN = CHECKS[GAME] || {};
const LOOK = `(() => {
  const o = royale.online, s = royale.solo, r = s ? s.round : royale.round, d = s?.online, L = o && o.latest;
  const me = d ? d.me() : r?.apples[L?.you];
  const text = (id) => document.getElementById(id).textContent;
  const plain = (a) => Object.fromEntries(Object.entries(a).filter(([, v]) => v === null || typeof v !== "object"));
  return {
    view: o && o.view, ph: o && o.phase, seed: L && L.seed, w: L && L.w, you: L && L.you,
    trophy: !s && royale.state === "over" && royale.youWon,
    state: s ? s.state : royale.state, hud: text("hud"), mine: text("soloHud"),
    banner: document.getElementById("banner").style.display === "none" ? "" : text("banner"),
    round: r ? { apples: r.apples.map(plain) } : null,
    me: me ? plain(me) : null,
    alive: r ? (${OWN.left || "(r) => r.apples.filter((a) => a.alive).length"})(r) : 0,
    own: r && d ? (${OWN.look || "() => null"})(s, r, d) : null,
    err: (d && d.err && Math.hypot(d.err.x, d.err.z)) || 0,
  };
})()`;

// Plays by the keys till window.__stop: wandering in loops, a tap now and
// then, or as the game's `steer` says.
const play = (steer, swipe) => `(() => {
  const steer = ${steer || "() => null"};
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code }));
  const held = new Set();
  const set = (code, on) => {
    if (on === held.has(code)) return;
    key(on ? "keydown" : "keyup", code);
    on ? held.add(code) : held.delete(code);
  };
  window.__stop = false;
  window.__taps = 0;
  let t = 0;
  const tick = () => {
    const r = royale.solo?.round || royale.round;
    if (window.__stop || !r) return [...held].forEach((c) => set(c, false));
    t++;
    const go = steer(r, royale.online.d3?.me(), t) || { x: Math.cos(t / 23), z: Math.sin(t / 31), tap: t % 45 === 0 };
    set("KeyD", go.x > 0.3), set("KeyA", go.x < -0.3);
    if (royale.solo) set("KeyW", go.z > 0.3), set("KeyS", go.z < -0.3);
    if (go.tap) {
      if (${swipe}) {
        const canvas = royale.solo.stick.canvas;
        const rect = canvas.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        const length = Math.hypot(go.x, go.z) || 1;
        const pointer = (type, clientX, clientY) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY }));
        pointer("pointerdown", x, y);
        pointer("pointerup", x + go.x / length * 100, y - go.z / length * 100);
      } else {
        key("keydown", "Space");
        setTimeout(() => key("keyup", "Space"), 60);
      }
      window.__taps++;
    }
    setTimeout(tick, 50);
  };
  tick();
})()`;

// ─── The check ────────────────────────────────────────────────────────

(async () => {
  if (!GAME) throw new Error("which game? node tools/online-check.js <game|public> [lag]");
  const server = await serve();
  const browser = await chrome();
  const failed = [];
  const check = (ok, what) => {
    log(ok ? "ok  " : "FAIL", what);
    if (!ok) failed.push(what);
  };
  try {
    const page = `http://127.0.0.1:${server.address().port}/index.html?server=${encodeURIComponent(SERVER)}${+LAG ? `&lag=${LAG}` : ""}`;
    const a = await tab(browser, "A");
    const b = await tab(browser, "B");
    const look = (t) => t.run(LOOK);
    const start = () => a.run(`document.querySelector('#room [data-room="go"]').click()`);
    const enter = async (t, url, name, action) => {
      await t.open(url);
      await t.until("window.royale && ['title', 'select'].includes(royale.state)", "the title or the multiplayer screen");
      if (RENDER_SCALE) await t.run(`royale.engine.setHardwareScalingLevel(${RENDER_SCALE})`);
      if ((await t.run("royale.state")) === "title") await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await t.run(`(() => {
        const input = document.getElementById("name");
        input.value = ${JSON.stringify(name)};
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector('#games [data-game="${action}"]').click();
      })()`);
    };

    const pub = GAME === "public";
    await enter(a, page, "Ada", pub ? "online" : "private");
    // (Turned away, the page is back on its title saying why: no server
    // there, other rules than the page's, or its limit of six private rooms
    // from one address in ten minutes: start the dev server again.)
    await a.until(
      `(() => {
        const why = document.getElementById("titlemsg").textContent;
        if (!royale.online && why) throw new Error("no room: " + why);
        return royale.online && royale.online.room && royale.online.view;
      })()`,
      "A's room",
      30,
    );
    const link = pub ? page : await a.run("royale._inviteUrl(royale.online.room.r)");
    log("the room:", link);
    if (pub) await enter(b, link, "Bea", "online");
    else {
      await b.open(page);
      await b.run('localStorage.setItem("appleRoyale.name", "Bea")');
      await b.open(link); // opening the invite alone should seat B
      await b.until("royale.online?.room && !new URLSearchParams(location.search).has('room')", "automatic invite join");
      if (RENDER_SCALE) await b.run(`royale.engine.setHardwareScalingLevel(${RENDER_SCALE})`);
    }
    const inClouds = `royale.online?.view === "clouds" && royale.online.phase === "clouds"`;
    for (const t of [a, b]) await t.until(inClouds, `${t.name} in the clouds`);
    await a.until("royale.online.room.p.length === 2", "A hearing of B");
    const namesReady = (name) => `royale.online.names?.includes("${name}")`;
    await a.until(namesReady("Bea"), "A seeing B’s name");
    await b.until(namesReady("Ada"), "B seeing A’s name");
    let la = await look(a);
    let lb = await look(b);
    check(la.seed === lb.seed && la.you !== lb.you, "both seated in the same clouds");
    let match = GAME;
    if (pub) {
      for (const t of [a, b]) await t.until(`document.querySelectorAll("#vote [data-vote]").length === 3`, "three vote cards");
      const options = await a.run("royale.online.room.vo");
      check(new Set(options).size === 3, "three distinct games to vote on");
      match = options[1];
      await a.shot("vote");
      for (const t of [a, b]) await t.run(`document.querySelector('#vote [data-vote="1"]').click()`);
      await a.until("royale.online.room.won === 1", "the vote winner");
    } else {
      const picks = await a.run(`[...document.querySelectorAll('#room [data-pick]')].map((el) => el.dataset.pick)`);
      check(picks.length === (await a.run("ONLINE_GAMES.length")) && picks.includes(GAME), `the host's picks: ${picks.join(", ")}`);
      check(await b.run(`!document.querySelector('#room [data-room="go"], #room [data-pick]')`), "only the host can pick or start");
      check(await a.run(`document.querySelector('#vote').hidden`), "private rooms have no vote");
      await a.run(`document.querySelector('#room [data-pick="${GAME}"]').click()`);
      await b.until(`royale.online.room.pick === "${GAME}"`, "B seeing the host's pick");
      const me = `royale.round.apples[royale.online.latest.you]`;
      // Both pages drop in from the same spot, so B can land on A and knock
      // it through its cloud: let B land first.
      await b.until(`royale.round.apples[royale.online.latest.you].grounded`, "B landing");
      await a.until(`${me}.grounded`, "A landing on a cloud");
      await a.shot("lobby");
      const key = (type) => a.run(`window.dispatchEvent(new KeyboardEvent("${type}", { code: "Space" }))`);
      await key("keydown");
      await a.until(`${me}.charge > 0.2 && ${me}.grounded`, "hold Space to charge");
      await b.until(`royale.views[${la.you}].face === "steam"`, "B seeing A's fully charged face");
      await key("keyup");
      await a.until(`${me}.vy > 0 && !${me}.grounded`, "release Space to jump");
      await b.until(`royale.round.apples[${la.you}].vy > 0`, "B seeing A's jump");
      await start();
    }

    if (SMOKE_SELECT) {
      // Only as far as the server starting the selected match (its snapshots
      // name it), not the 3D game itself: for runners with no GPU.
      for (const t of [a, b]) await t.until(`royale.online.latest && royale.online.latest.g === "${match}"`, "the server starting the selected match");
      const [sa, sb] = await Promise.all([a, b].map((t) => t.run("({ seed: royale.online.latest.seed, you: royale.online.latest.you })")));
      check(sa.seed === sb.seed && sa.you !== sb.you, `both placed in the same ${match} match by the server`);
    } else {
      for (const t of [a, b]) await t.until(`royale.online.view === "${match}" && ["lobby", "countdown"].includes(royale.online.phase)`, "the selected match beginning");
      await a.shot("countdown");
      if (pub || SMOKE) {
        for (const t of [a, b]) await t.until(`royale.online.view === "${match}" && royale.online.phase === "playing"`, "playing the selected game");
        [la, lb] = await Promise.all([look(a), look(b)]);
        check(la.seed === lb.seed && la.you !== lb.you, `both seated in the same ${match} match`);
      } else {
        const game = CHECKS[match] || {};
        for (const t of [a, b]) {
          await t.run(`${game.watch ? `(${game.watch})()` : "0"}, ${play(game.steer, match === "stump")}`);
        }
        const seen = { banners: new Set(), bannersB: new Set(), status: new Set(), statusB: new Set(), mine: new Set(), alive: [], looks: [], looksB: [] };
        const words = (s) => s.replace(/\d+/g, "N");
        let correction = 0;
        for (let i = 0; ; i++) {
          [la, lb] = [await look(a), await look(b)];
          seen.looks.push(la);
          seen.looksB.push(lb);
          if (la.banner) seen.banners.add(words(la.banner));
          if (lb.banner) seen.bannersB.add(words(lb.banner));
          seen.status.add(words(la.hud));
          seen.statusB.add(words(lb.hud));
          if (la.mine) seen.mine.add(words(la.mine));
          if (seen.alive[seen.alive.length - 1] !== la.alive) seen.alive.push(la.alive);
          correction = Math.max(correction, la.err);
          if (i === 60 || i === 125) await a.shot(`round${i}`);
          if (la.ph === "over" && lb.ph === "over") break;
          if (i > 3000) throw new Error("the round never ended");
          await sleep(100);
        }
        await sleep(700);
        [la, lb] = [await look(a), await look(b)];
        seen.looks.push(la);
        seen.looksB.push(lb);
        if (seen.alive[seen.alive.length - 1] !== la.alive) seen.alive.push(la.alive);
        await a.shot("over");
        log("A's words:", [...seen.banners].map((s) => s.replace(/\n/g, " / ")).join(" | "));
        log("B's words:", [...seen.bannersB].map((s) => s.replace(/\n/g, " / ")).join(" | "));
        log("A's status line:", [...seen.status].join(" | "));
        if (seen.mine.size) log("A's top right:", [...seen.mine].join(" | "));
        log(`apples left, as A saw: ${seen.alive.join(" → ")}; A tapped ${await a.run("window.__taps")} times; its largest correction ${correction.toFixed(2)}`);
        check([seen.banners, seen.bannersB].every((banners) => [...banners].some((text) => /^go!$/i.test(text))), `"go!" on both`);
        check(la.w === lb.w && la.w >= 0, `the same winner on both (seat ${la.w})`);
        const won = (l) => l.trophy || (l.w === l.you ? /you win/i : /wins\s+—\s+next round soon/i).test(l.banner);
        check(won(la) && won(lb), `the winner's words: "${la.banner}", "${lb.banner}"`);
        if (game.status) check([...seen.status].some((h) => game.status.test(h)), `the status line: ${game.status}`);
        else check([...seen.status].some((h) => /left/i.test(h)), "the status line counts who's left");
        if (game.watch) Object.assign(seen, { watched: [await a.run("window.__watch"), await b.run("window.__watch")], you: { A: la.you, B: lb.you } });
        if (game.checks) game.checks(seen, check);

        // On into the same clouds, then another match.
        for (const t of [a, b]) await t.run("window.__stop = true");
        for (const t of [a, b]) await t.until(inClouds, "back in the clouds", 30);
        check((await look(a)).seed === (await look(b)).seed, "both returned to the same lobby");
        await start();
        await b.until(`royale.online.view === "${GAME}" && royale.online.phase === "playing"`, "the next match playing");
      }
      const menu = await b.run(`(() => {
        const button = document.getElementById("menuBtn");
        const { x, y, width, height } = button.getBoundingClientRect();
        return !button.hidden && document.elementFromPoint(x + width / 2, y + height / 2) === button;
      })()`);
      check(menu, "Menu is visible and clickable during online play");
      if (menu) {
        await b.run('document.getElementById("menuBtn").click()');
        await b.until("!royale.online", "Menu leaving the match");
      }
    }
    for (const t of [a, b]) check(!t.errors.length, `${t.name}: no errors in the console${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
  } catch (e) {
    failed.push(e.message);
    log("FAIL", e.message);
  } finally {
    browser.close();
    server.close();
  }
  log(failed.length ? `${failed.length} FAILED` : "all ok", `(${GAME}, ${LAG} ms of lag, ${GAME === "public" ? "public" : "private"} room, ${SERVER})`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
