// Plays a 3D game online for real, to check it end to end: two pages in
// headless Chrome (a throwaway profile, so nobody's saved scores or name are
// touched) in one private room of a server you've started, through its
// lobby, a round to its winner, and on into the next round; what each page
// showed is printed and checked. No packages (Chrome's DevTools protocol
// over node's own WebSocket, as tools/thumbs.js).
//
//   SERVER=ws://localhost:7782 node tools/online-check.js <game> [lag] [pick]
//
//   game   its id (stump, timber, snatch …)
//   lag    ms of delay each way (the page's ?lag=), default 0
//   pick   what the room plays: the game (default), or "random": rounds are
//          started and left to play out till <game> comes up, so the other
//          games are seen loading on the way
//   SERVER the world server (README, "Putting a game online", says how to
//          start one on a port of your own); default ws://localhost:7781
//   SHOTS  a folder for pictures of the first page: the lobby, twice in the
//          round, the end
//
// Checked for any game: both in the same lobby, each other's names, your
// own apple moving at once and the other page seeing it, "go!", the same
// winner on both and its words, the next round, no errors in the console.
// A game's own (its words, its counts) go in CHECKS below.
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SERVER = process.env.SERVER || "ws://localhost:7781";
const SHOTS = process.env.SHOTS;
const [GAME, LAG = "0", PICK = GAME] = process.argv.slice(2);
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(5)}]`, ...a);

// Per game. steer: run in the page each 50 ms with (r, me, t) (the round,
// your apple, a count), to give { x, z, tap } in place of wandering about.
// checks(seen, check): of what the first page showed through the round
// (seen.banners, seen.status, seen.mine: the words, numbers as N;
// seen.alive: how many were left, as it changed; seen.looks: every look,
// and seen.looksB the second page's at the same moments). For a game whose
// round isn't ten apples by seat, run in the page too: apple (r, L) → the
// apple of the player the page numbers L; left (r) → how many are left;
// look (s, r, d) → more of the game (s) to keep in each look, as its `own`.
const CHECKS = {
  bunch: {
    apple: `(r, L) => r.apples[r.players[L].slot]`,
    left: `(r) => r.left`,
    look: `(s, r, d) => ({
      t: r.t,
      hx: r.hx,
      yaw: s.yaw,
      slot: d.me() ? d.me().s : -1,
      stars: Array.from(s.stars, (star) => star.node.isEnabled()),
      tags: Array.from(s.tags.els, (el) => (el.style.display === "none" ? "" : el.textContent)),
      out: Array.from({ length: 10 }, (_, k) => !!s.outTags[k]),
    })`,
    // Pushed right as the round starts (which one is you?); then at the
    // nearest apple, whoever's it is, and a lunge once it's near. (The keys
    // are the screen's: the camera may be turned.)
    steer: `(r, me, t) => {
      if (!me) return null;
      if (r.t < 1.5) return { x: 1, z: 0 };
      const near = r.apples.filter((a) => a !== me && a.here).sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
      if (!near) return null;
      const x = near.x - me.x, z = near.z - me.z, c = Math.cos(royale.solo.yaw), s = Math.sin(royale.solo.yaw);
      return { x: x * c - z * s, z: x * s + z * c, tap: Math.hypot(x, z) < 3 && t % 6 === 0 };
    }`,
    // Nobody's told whose an apple is, but its own page; and, when the
    // rules show it, everyone.
    checks(seen, check) {
      const playing = (l) => l.ph === "playing" && l.state === "play";
      const pairs = seen.looks.map((a, n) => [a, seen.looksB[n]]).filter((p) => p.every(playing));
      const seats = (l, on) => on.flatMap((yes, k) => (yes ? [(k + l.you) % 10] : [])).sort(); // the players page l numbers k, by seat
      const here = pairs.map(([a]) => a.round.apples.filter((x) => x.here).length);
      check(seen.banners.has("which one is you?"), `"which one is you?" as the bunch tumbles in`);
      check(Math.max(...here) === 46 && Math.min(...here) < 30, `46 apples in the pen, and the pickers take the windfalls away (down to ${Math.min(...here)})`);
      check(Math.min(...pairs.map(([a]) => a.own.hx)) < 8, "the logs roll in");
      check([...seen.mine].some((m) => /lunge (ready|in N)/.test(m)), "whether you can lunge, at the top right");
      for (const [name, i, j] of [["A", 0, 1], ["B", 1, 0]]) {
        const mine = pairs.filter((p) => p[i].own.slot >= 0);
        const slot = mine.length ? mine[0][i].own.slot : -1;
        // Which apple is yours: the one your stick moves, on the other page too.
        const push = mine.filter((p) => p[i].own.t > 0 && p[i].own.t < 1.5);
        const went = (k) => {
          const [a, b] = [push[0][k], push[push.length - 1][k]].map((l) => l.round.apples[slot]);
          return (b.x - a.x) * Math.cos(push[0][k].own.yaw) - (b.z - a.z) * Math.sin(push[0][k].own.yaw);
        };
        const [own, others] = push.length > 1 ? [went(i), went(j)] : [0, 0];
        log(`${name}'s apple is slot ${slot}: pushed right as the round began, it went ${own.toFixed(2)} that way on ${name}'s page, ${others.toFixed(2)} on the other`);
        check(own > 1 && others > 1, `${name}'s own apple is the one its stick moves, on both pages`);
        // On the other page it's nobody's (no name, no colour), but while its own page has it shown (a look either side).
        const k = (p) => (p[i].you - p[j].you + 10) % 10; // this page's player, as the other page numbers them
        const told = mine.filter((p) => p[j].round.apples[slot].who >= 0 || p[j].own.stars[k(p)] || p[j].own.tags[k(p)]);
        const looks = i ? seen.looksB : seen.looks;
        const shown = (l) => !!l && l.round.apples.some((a) => a.who === 0 && a.shown > 0);
        const ok = told.every((p) => [-2, -1, 0, 1, 2].some((n) => shown(looks[looks.indexOf(p[i]) + n])));
        log(`${name}'s apple on the other page: nobody's in ${mine.length - told.length} looks, ${name}'s in ${told.length}`);
        check(mine.length - told.length > 10 && ok, `the other page isn't told which is ${name}'s till the rules show it`);
      }
      const reveal = pairs.find(([a, b]) => seats(a, a.own.stars).some((s) => seats(b, b.own.stars).includes(s)));
      check(!!reveal, `a player shown on both pages at once${reveal ? ` (seat ${seats(reveal[0], reveal[0].own.stars)}: "${reveal[0].own.tags.filter(Boolean)}" on A's, "${reveal[1].own.tags.filter(Boolean)}" on B's)` : ""}`);
      const [la, lb] = [seen.looks, seen.looksB].map((looks) => looks[looks.length - 1]);
      const [oa, ob] = [seats(la, la.own.out), seats(lb, lb.own.out)];
      check(oa.length === 9 && !oa.includes(la.w) && oa.join() === ob.join(), `every knock-out on both pages (seats ${oa} on A's, ${ob} on B's; ${la.w} won)`);
      for (const looks of [seen.looks, seen.looksB]) {
        const left = looks.filter((l) => l.ph !== "lobby").map((l) => l.alive);
        check(left[0] === 10 && left[left.length - 1] === 1 && left.every((n, at) => !at || n <= left[at - 1]), `the players left counted down, 10 to 1, on ${looks === seen.looks ? "A's" : "B's"}`);
      }
    },
  },
  snatch: {
    // After the nearest apple with a leaf, a dash once it's near.
    steer: `(r, me, t) => {
      const prey = r.apples.filter((a) => a !== me && a.alive && a.leaf);
      if (!me.alive || me.leaf || !prey.length) return null;
      prey.sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z));
      const x = prey[0].x - me.x, z = prey[0].z - me.z;
      return { x, z, tap: Math.hypot(x, z) < 3.6 && t % 6 === 0 };
    }`,
    checks(seen, check) {
      const leaves = new Set(seen.looks.map((l) => l.round.apples.filter((a) => a.leaf).length));
      check(seen.banners.has("wind!"), `"wind!" as it blows`);
      check(seen.banners.has("N"), "the last seconds before the wind counted down");
      check([...seen.mine].some((m) => /wind in N/.test(m)), `"wind in N" at the top right`);
      check(seen.alive.join(",") === "10,5,3,2,1", "10 → 5 → 3 → 2 → 1 apples");
      check([5, 3, 2, 1].every((n) => leaves.has(n)), "leaves given out wave by wave");
    },
  },
};

// ─── The page, served; Chrome ─────────────────────────────────────────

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

async function chrome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "online-check-"));
  // (Two windows, both to keep drawing: neither is to be slowed as hidden.)
  const flags = ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"];
  const proc = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--hide-scrollbars", "--enable-unsafe-swiftshader", ...flags, "about:blank"], { stdio: "ignore" });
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
  await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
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
        if (i > seconds * 10) throw new Error(`${name}: waited too long for ${what}`);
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
  const o = royale.online, s = royale.solo, r = s && s.round, d = o && o.d3, L = o && o.latest;
  const me = d && d.me();
  const text = (id) => document.getElementById(id).textContent;
  const plain = (a) => Object.fromEntries(Object.entries(a).filter(([, v]) => v === null || typeof v !== "object"));
  return {
    view: o && o.view, ph: o && o.phase, seed: L && L.seed, w: L && L.w, you: L && L.you,
    state: s && s.state, hud: text("hud"), mine: text("soloHud"),
    banner: document.getElementById("banner").style.display === "none" ? "" : text("banner"),
    round: r ? { apples: r.apples.map(plain) } : null,
    me: me ? plain(me) : null,
    alive: r ? (${OWN.left || "(r) => r.apples.filter((a) => a.alive).length"})(r) : 0,
    names: d ? Array.from({ length: d.N }, (_, i) => d.nameOf(i)) : null,
    own: r && d ? (${OWN.look || "() => null"})(s, r, d) : null,
    stick: !!(s && s.stick && s.stick.on),
    err: d && d.err ? Math.hypot(d.err.x, d.err.z) : 0,
  };
})()`;

// Plays by the keys till window.__stop: wandering in loops, a tap now and
// then, or as the game's `steer` says.
const play = (steer) => `(() => {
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
    const r = royale.solo && royale.solo.round;
    if (window.__stop || !r) return [...held].forEach((c) => set(c, false));
    t++;
    const go = steer(r, royale.online.d3.me(), t) || { x: Math.cos(t / 23), z: Math.sin(t / 31), tap: t % 45 === 0 };
    set("KeyD", go.x > 0.3), set("KeyA", go.x < -0.3), set("KeyW", go.z > 0.3), set("KeyS", go.z < -0.3);
    if (go.tap) {
      key("keydown", "Space");
      window.__taps++;
      setTimeout(() => key("keyup", "Space"), 60);
    }
    setTimeout(tick, 50);
  };
  tick();
})()`;

// ─── The check ────────────────────────────────────────────────────────

(async () => {
  if (!GAME) throw new Error("which game? node tools/online-check.js <game> [lag] [pick]");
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

    // A makes a private room; B comes in by its invitation.
    await a.open(page);
    await a.until("window.royale && royale.state === 'title'", "the title");
    await a.run(`(royale.playerName = "Ada", royale.pick = ${JSON.stringify(PICK)}, royale._openSelect("multi", true))`);
    await sleep(500);
    const offered = await a.run(`[...document.querySelectorAll('#gamelist [data-game]')].map((el) => el.dataset.game + (el.disabled ? " (vs bots only)" : ""))`);
    log("the online menu:", offered.join(", "));
    check(offered.includes(GAME), `${GAME} is offered online`);
    await a.run(`document.querySelector('#games [data-game="private"]').click()`);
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
    const link = await a.run("royale._inviteUrl(royale.online.room.r)");
    log("the room:", link);
    await b.open(link);
    await b.until("window.royale && royale.state === 'title'", "the title");
    await b.run(`(royale.playerName = "Bea", royale._openSelect("multi"))`);
    await sleep(500);
    await b.run(`document.querySelector('#games [data-game="join"]').click()`);
    await b.until("royale.online && royale.online.room && royale.online.view", "B in the room");
    await a.until("royale.online.room.p.length === 2", "A hearing of B");
    await a.until(`!!document.querySelector('#room [data-pick]')`, "the room's panel", 20); // (once Royale's lobby has fallen in)
    const picks = await a.run(`[...document.querySelectorAll('#room [data-pick]')].map((el) => el.dataset.pick)`);
    check(picks.includes(GAME) && picks.every((id) => id === "random" || offered.includes(id)), `the host's picks: ${picks.join(", ")}`);

    // Its lobby (in a random room, whichever games come first are started
    // and left to play out, nobody steering).
    const went = [];
    for (;;) {
      await a.until(`royale.online.phase === "lobby" && royale.online.view === (royale.online.latest.g || "royale") && !royale.online.switching`, "a lobby", 90);
      const g = await a.run("royale.online.view");
      await b.until(`royale.online.view === ${JSON.stringify(g)} && royale.online.phase === "lobby"`, `B in ${g}'s lobby`, 90);
      went.push(g);
      if (g === GAME) break;
      if (went.length > 12) throw new Error(`${GAME} never came up: ${went.join(", ")}`);
      await sleep(2500);
      await start();
      await a.until(`royale.online.phase !== "lobby"`, `${g} starting`);
      await a.until(`royale.online.phase === "lobby" && (royale.online.latest.g || "royale") !== ${JSON.stringify(g)}`, `${g} playing out`, 300);
    }
    if (went.length > 1) log("the room went through:", went.join(" → "));

    await sleep(2500); // (everyone dropped in)
    await a.shot("lobby");
    let la = await look(a);
    let lb = await look(b);
    log("A's lobby:", la.hud, "|", la.banner.replace(/\n/g, " / "), "|", la.names.join(", "));
    check(la.view === GAME && lb.view === GAME && la.seed === lb.seed, `both in the same lobby of ${GAME}`);
    check(la.names.includes("Bea") && lb.names.includes("Ada"), "each sees the other's name on an apple");
    check(/waiting for the host|start when you're ready/i.test(la.hud) && /waiting for the host|start when you're ready/i.test(lb.hud), "the status line says who starts");
    check(la.stick && lb.stick, "both can move in the lobby");

    // A's apple, steered right (whichever way that is, the way the game's
    // camera looks): at once on A's screen, the same on B's.
    const mine = `(${OWN.apple || "(r, L) => r.apples[L]"})(royale.solo.round, (${la.you} - ${lb.you} + 10) % 10)`; // A's, as B numbers them
    const where = async () => [(await look(a)).me, await b.run(`(({ x, z }) => ({ x, z }))(${mine})`)];
    const [a0, b0] = await where();
    const ms = await a.run(`new Promise((done) => {
      const t0 = performance.now(), me = royale.online.d3.me(), x0 = me.x, z0 = me.z;
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD" }));
      const poll = () => (me.x !== x0 || me.z !== z0 ? done(performance.now() - t0) : performance.now() - t0 > 3000 ? done(-1) : requestAnimationFrame(poll));
      requestAnimationFrame(poll);
    })`);
    await sleep(700);
    await a.run(`window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyD" }))`);
    await sleep(900);
    const [a1, b1] = await where();
    const place = (p) => `(${p.x.toFixed(2)}, ${p.z.toFixed(2)})`;
    log(`A's apple: moving ${ms.toFixed(0)} ms after the key (${LAG} ms of lag each way); ${place(a0)} → ${place(a1)} on A's screen, ${place(b0)} → ${place(b1)} on B's`);
    check(ms >= 0 && ms < 70, "your own apple moves at once (predicted)");
    check(Math.hypot(a1.x - a0.x, a1.z - a0.z) > 0.5 && Math.hypot(b1.x - b0.x - (a1.x - a0.x), b1.z - b0.z - (a1.z - a0.z)) < 0.6, "and the other page sees the same move");

    // The round: the host starts it, both play, to a winner.
    await start();
    await a.until(`royale.online.phase === "playing"`, "the round starting");
    const game = CHECKS[GAME] || {};
    await a.run(play(game.steer));
    await b.run(play(game.steer));
    const seen = { banners: new Set(), bannersB: new Set(), status: new Set(), mine: new Set(), alive: [], looks: [], looksB: [] };
    const words = (s) => s.replace(/\d+/g, "N");
    let correction = 0;
    for (let i = 0; ; i++) {
      [la, lb] = [await look(a), await look(b)];
      seen.looks.push(la);
      seen.looksB.push(lb);
      if (la.banner) seen.banners.add(words(la.banner));
      if (lb.banner) seen.bannersB.add(words(lb.banner));
      seen.status.add(words(la.hud));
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
    check(seen.banners.has("go!") && seen.bannersB.has("go!"), `"go!" on both`);
    check(la.w === lb.w && la.w >= 0, `the same winner on both (seat ${la.w})`);
    const won = (l) => (l.w === l.you ? /you win/i : /wins\s+—\s+next round soon/i).test(l.banner);
    check(won(la) && won(lb), `the winner's words: "${la.banner}", "${lb.banner}"`);
    check([...seen.status].some((h) => /left/i.test(h)), "the status line counts who's left");
    if (game.checks) game.checks(seen, check);

    // On into the next round.
    await a.run("window.__stop = true");
    await b.run("window.__stop = true");
    for (const t of [a, b]) await t.until(`royale.online.phase === "lobby" && royale.online.latest.seed !== ${la.seed}`, "the next lobby", 30);
    if (PICK === GAME) {
      await sleep(2500);
      [la, lb] = [await look(a), await look(b)];
      check(la.view === GAME && lb.view === GAME && la.alive === 10 && lb.alive === 10, "the next round's lobby, everyone back");
      await start();
      await b.until(`royale.online.phase === "playing"`, "the next round starting");
      await sleep(1500);
      check((await look(b)).ph === "playing", "and the next round plays");
    } else check(true, "on into the next lobby");
    for (const t of [a, b]) check(!t.errors.length, `${t.name}: no errors in the console${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
  } catch (e) {
    failed.push(e.message);
    log("FAIL", e.message);
  } finally {
    browser.close();
    server.close();
  }
  log(failed.length ? `${failed.length} FAILED` : "all ok", `(${GAME}, ${LAG} ms of lag, a ${PICK} room, ${SERVER})`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
