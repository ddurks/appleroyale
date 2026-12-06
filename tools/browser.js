// What the browser checks share (gesture-check, stall-check,
// scene-fail-check, mobile-check): the page served from this folder,
// headless Chrome on a throwaway profile driven over its DevTools protocol
// (node's own WebSocket, no packages, as online-check.js), a tab with its
// errors kept, and real mouse and touch input sent through Chrome.
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.
// chrome({ flags }) adds Chrome switches; tab(browser, name, screen) sizes
// the tab (screen() below), and its `targetId` closes it.

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(5)}]`, ...a);

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".glb": "model/gltf-binary", ".woff2": "font/woff2", ".json": "application/json", ".wasm": "application/wasm" };

const REWRITES = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(ROOT, "serve.json"), "utf8")).rewrites.map((r) => [r.source, r.destination]));

function serve() {
  const server = http.createServer((req, res) => {
    const at = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = path.join(ROOT, REWRITES[at] || at); // (the page's own addresses, as serve.json has them)
    const asset = file.endsWith("/") ? path.join(file, "index.html") : file;
    fs.readFile(asset, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": TYPES[path.extname(asset)] || "application/octet-stream" }).end(data);
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error) => reject(new Error(`Cannot start the local page server: ${error.message}`)));
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

// Every Chrome this check started, ended as it exits: on an error, a
// process.exit, Ctrl-C or a kill.
const live = new Set();
process.on("exit", () => live.forEach((p) => p.kill("SIGKILL")));
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));

// A Chrome (on its own profile `dir`) gone with this process, however it
// ends: even killed outright (a timeout's SIGKILL can't be caught), a
// watcher ends Chrome and its helpers once this process is gone.
function tie(proc, dir) {
  live.add(proc);
  proc.once("exit", () => live.delete(proc));
  spawn("sh", ["-c", `while kill -0 ${process.pid} 2>/dev/null; do sleep 2; done; pkill -f -- '--user-data-dir=${dir}'`], { stdio: "ignore", detached: true }).unref();
}

async function chrome({ flags: extra = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-check-"));
  // (Every window to keep drawing: none is to be slowed as hidden.)
  const flags = ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", ...extra];
  const proc = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--hide-scrollbars", "--enable-unsafe-swiftshader", ...flags, "about:blank"], { stdio: "ignore" });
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
  const listeners = new Map(); // a tab's session → its handlers of Chrome's events
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (!m.id) return (listeners.get(m.sessionId) || []).forEach((fn) => fn(m.method, m.params));
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.j(new Error(`${w.method}: ${m.error.message}`));
    else w.r(m.result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((r, j) => {
      const id = ++next;
      waiting.set(id, { r, j, method });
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
// screen: { width, height, scale, mobile, touch }.
async function tab(browser, name, screen = {}) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", newWindow: true, background: false });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const errors = [];
  const handlers = [];
  browser.listeners.set(sessionId, handlers);
  handlers.push((method, p) => {
    if (method === "Runtime.exceptionThrown") errors.push(`${p.exceptionDetails.text} ${p.exceptionDetails.exception?.description || ""}`); // ("Uncaught (in promise) Error: …")
    else if (method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "assert")) errors.push(p.args.map((a) => a.value ?? a.description).join(" "));
    // (But for Chrome's own about a buzz asked for without a real tap.)
    else if (method === "Log.entryAdded" && p.entry.level === "error" && !/navigator\.vibrate/.test(p.entry.text)) errors.push(`${p.entry.text} ${p.entry.url || ""}`);
  });
  for (const domain of ["Runtime", "Log", "Page"]) await send(`${domain}.enable`);
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(`${name}: ${expression.slice(0, 160)}: ${exceptionDetails.exception?.description || exceptionDetails.text}`);
    return result.value;
  };
  const t = {
    name,
    targetId,
    errors,
    send,
    run,
    on: (fn) => handlers.push(fn),
    async screen({ width = 900, height = 700, scale = 1, mobile = false, touch = false } = {}) {
      // (An orientation only for a phone: a desktop window that has one reads
      // as a phone turned sideways.)
      const screenOrientation = mobile ? { type: width > height ? "landscapePrimary" : "portraitPrimary", angle: width > height ? 90 : 0 } : undefined;
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile, screenOrientation });
      await send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
    },
    async open(url) {
      await send("Page.navigate", { url });
      for (let i = 0; !(await run("document.readyState === 'complete'").catch(() => false)); i++) {
        if (i > 300) throw new Error(`${url} didn't load`);
        await sleep(100);
      }
    },
    async until(expression, what, seconds = 60) {
      for (let i = 0; !(await run(expression)); i++) {
        if (i > seconds * 10) throw new Error(`${name}: waited too long for ${what}`);
        await sleep(100);
      }
    },
    async shot(file) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(file, Buffer.from(data, "base64"));
    },
    // The middle of an element, in CSS pixels.
    async middle(selector) {
      return run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    },
    // A stroke from (x, y) by (dx, dy) CSS pixels over `ms`, in `steps`
    // moves, then held `hold` ms before lifting: with the mouse's left
    // button, or a finger (touch emulation on). Each event is sent at its
    // time without waiting on the one before: Chrome answers a touch only
    // once a frame's drawn, which in a headless software-drawn 3D page
    // can take a few hundred ms, and would stretch a quick swipe into a
    // drag.
    async stroke(kind, { x, y }, dx, dy, ms, { steps = 6, hold = 0 } = {}) {
      const at = (f) => ({ x: x + dx * f, y: y + dy * f });
      const sent = [];
      const start = Date.now();
      const when = async (t, fn) => {
        await sleep(Math.max(0, start + t - Date.now()));
        sent.push(fn());
      };
      if (kind === "mouse") {
        const mouse = (type, p, buttons) => () => send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse" });
        await when(0, mouse("mouseMoved", at(0), 0));
        await when(0, mouse("mousePressed", at(0), 1));
        for (let i = 1; i <= steps; i++) await when((ms * i) / steps, mouse("mouseMoved", at(i / steps), 1));
        await when(ms + hold, mouse("mouseReleased", at(1), 0));
      } else {
        const touch = (type, p) => () => send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] : [] });
        await when(0, touch("touchStart", at(0)));
        for (let i = 1; i <= steps; i++) await when((ms * i) / steps, touch("touchMove", at(i / steps)));
        await when(ms + hold, touch("touchEnd"));
      }
      await Promise.all(sent);
    },
    async key(code, type) {
      const key = code === "Space" ? " " : code.replace(/^Key/, "").toLowerCase();
      await send("Input.dispatchKeyEvent", { type, code, key, windowsVirtualKeyCode: code === "Space" ? 32 : key.toUpperCase().charCodeAt(0), text: type === "keyDown" && code === "Space" ? " " : undefined });
    },
  };
  await t.screen(screen);
  return t;
}

// Checks counted as they go; done() prints the tally and exits.
function checker() {
  const failed = [];
  return {
    failed,
    check(ok, what) {
      log(ok ? "ok  " : "FAIL", what);
      if (!ok) failed.push(what);
      return ok;
    },
  };
}

module.exports = { ROOT, sleep, log, serve, chrome, tab, checker, tie };
