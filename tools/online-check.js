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
  bunch: {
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
    look: `(s, r) => ({ tilt: Math.hypot(r.tilt.x, r.tilt.z), rim: r.radius })`,
    checks(seen, check) {
      const tilts = seen.looks.filter((l) => l.own).map((l) => l.own.tilt);
      check(Math.max(...tilts) > 0.1, `the slice tips (to a slope of ${Math.max(...tilts).toFixed(2)})`);
      check(seen.alive[seen.alive.length - 1] === 1 && seen.alive.every((n, k) => !k || n < seen.alive[k - 1]), `apples out one by one: ${seen.alive.join(" → ")}`);
    },
  },
  // Apple Bowls: turns and points, nobody out, and nothing to walk about
  // in: what's yours is the pull. (By the keys: the arrows aim, Space lets go.)
  sling: {
    status: /round N of N/,
    // Aimed at the flag, at an angle of its own for each page and round
    // (so they come down differently; higher till it may throw, so the aim's
    // seen coming down), and let go once it's there; but B's last, held
    // till its three seconds are up.
    steer: `(r, me, t) => {
      const s = royale.solo, k = s.key;
      const ang = 0.6 + 0.15 * ((royale.online.latest.you + r.end) % 4) + (s.online.open ? 0 : 0.3);
      const power = s.online.Rules.powerTo(r.flag, ang) || 0.6;
      if (!k.on) return { x: 1, z: 0 };
      const x = Math.abs(k.power - power) < 0.025 ? 0 : Math.sign(k.power - power);
      const z = Math.abs(ang - k.ang) < 0.04 ? 0 : Math.sign(ang - k.ang);
      return { x, z, tap: !x && !z && s.online.open && me.pulled && t % 6 === 0 && !(r.end === 3 && royale.playerName === "Bea") };
    }`,
    watch: `() => {
      const W = (window.__watch = { rows: {}, held: {}, throws: [], pulls: {} });
      let cur = null;
      const frame = () => {
        const s = royale.solo, d = s && s.online, r = s ? s.round : royale.round;
        if (window.__stop || !d || !r) return;
        requestAnimationFrame(frame);
        const s0 = d.snaps.filter((x) => x.k <= d.renderK).pop(), s1 = d.snaps[d.snaps.length - 1];
        if (!s0 || s0.ph !== "playing") return;
        const up = r.phase === "throw" && r.turn < 10 ? d.seat(r.order[r.turn]) : -1;
        W.rows[s0.k] = [r.end, r.turn, up, r.flag, r.order.map((L) => d.seat(L)).join(""), ...r.apples.map((_, S) => r.apples[d.local(S)].score)].join(" ");
        W.held[s0.k] = s.flag.held < 0 ? -1 : d.seat(s.flag.held);
        const a = up >= 0 && r.apples[d.local(up)];
        if (a && up !== d.you && d.names[up] && a.state === "seat" && a.pulled) {
          const p = ((W.pulls[up] ||= {})[r.end] ||= { frames: 0, last: null, aims: [] });
          p.frames++;
          p.last = [a.ax, a.ay];
          const aim = a.ax.toFixed(2) + "," + a.ay.toFixed(2);
          if (!p.aims.includes(aim)) p.aims.push(aim);
        }
        if (d.flight && !cur) W.throws.push((cur = { end: r.end, k: s1.k, clock: d.own.clock, pull: [d.own.ax, d.own.ay], v: [d.flight.vx, d.flight.vy], rate: d.flight.rate, t0: performance.now() }));
        const mine = s1.wa[d.you];
        if (cur && !cur.server && mine[0] === 3) cur.server = [mine[3][2], mine[3][3]];
        if (cur && !d.flight) {
          cur.ms = performance.now() - cur.t0;
          cur.apart = Math.hypot(s.apples[0].lagX, s.apples[0].lagY);
          cur.shown = r.apples[0].state;
          cur = null;
          if (royale.playerName === "Bea" && W.throws.length === 2) (W.lost = s1.k), royale.online.net.ws.close();
        }
        if (W.lost && !W.back && s1.k > W.lost + 30) W.back = s1.k;
      };
      requestAnimationFrame(frame);
    }`,
    checks(seen, check) {
      const [A, B] = seen.watched;
      const last = seen.looks[seen.looks.length - 1];
      check(seen.banners.has("round N") && seen.banners.has("last round: points count double"), "each round's words");
      check([...seen.mine].some((m) => /N points?/.test(m)), "your points at the top right");
      check(/you came \d/.test(last.mine), `where you came, at the end: "${last.mine}"`);
      // The same on both pages, step for step.
      const steps = Object.keys(A.rows).filter((k) => k in B.rows);
      const differ = steps.filter((k) => A.rows[k] !== B.rows[k]);
      const flags = steps.filter((k) => A.held[k] !== B.held[k]);
      const rounds = new Set(steps.map((k) => A.rows[k].split(" ")[0]));
      const final = (W) => W.rows[Math.max(...Object.keys(W.rows))].split(" ").slice(5).join(",");
      log(`both pages, at ${steps.length} of the server's steps shown by both: ${differ.length} where the round, the thrower, the flag, the order or the points differ; ${flags.length} where the flag's holder does`);
      log(`the points at the end: ${final(A)} (A), ${final(B)} (B)`);
      check(steps.length > 300 && rounds.size === 4, "both pages kept through all four rounds");
      check(!differ.length, `the same round, thrower, flag, order and points on both throughout${differ.length ? `: step ${differ[0]}: ${A.rows[differ[0]]} | ${B.rows[differ[0]]}` : ""}`);
      check(flags.length <= steps.length / 200, "the same apple holding the flag (but for a frame as it changes hands)");
      check(final(A) === final(B) && final(A).split(",").some((n) => +n > 0), "the same points at the end");
      // B's last throw, never let go: the clock counted down, and at its end thrown as pulled.
      const held = B.throws[3];
      check(seen.bannersB.has("N") && !seen.banners.has("N"), "the last two seconds counted down for whoever's left it that late (B), and nobody else");
      check(!!held && Math.abs(held.clock - 3) < 0.02 && B.throws.slice(0, 3).every((x) => x.clock < 2.5), `B's last throw went as its three seconds ran out (at ${held && held.clock.toFixed(2)} s), the others when let go`);
      // B, back from its lost connection: the game as it stands (above), and its seat.
      const after = steps.filter((k) => k > B.back).length;
      log(`B lost its connection at step ${B.lost} and was back by ${B.back}: ${after} steps shown by both since`);
      check(B.back > B.lost && after > 300 && [...seen.statusB].some((h) => /reconnecting/.test(h)), "B, its connection lost mid-game, came back into the same game");
      // Each page's own throws: off at once as aimed, and that's what the server threw.
      for (const [name, W, other] of [["A", A, B], ["B", B, A]]) {
        const you = seen.you[name];
        const t = W.throws;
        log(`${name}'s throws: ${t.map((x) => `round ${x.end + 1}: aimed ${x.v.map((n) => n.toFixed(1))}, the server's ${x.server ? x.server[0].toFixed(1) : "?"} across; caught up after ${x.ms.toFixed(0)} ms (shown at ${(100 * x.rate).toFixed(0)}% speed), ${x.apart.toFixed(2)} apart`).join(" | ")}`);
        check(t.length === 4 && t.every((x) => x.server && x.shown !== "seat"), `${name}: four throws, each off as it was let go and then the server's`);
        check(t.every((x) => x.server && Math.abs(x.server[0] - x.v[0]) < 0.06), `${name}: each thrown by the server as it was aimed`);
        check(t.every((x) => x.apart < 0.6), `${name}: the server's apple met where yours was shown`);
        // …and the other page saw the pull as it was aimed (but while its connection was lost).
        const saw = other.pulls[you] || {};
        const aimed = t.filter((x) => !(x.k > other.lost - 60 && x.k < other.back + 240));
        log(`${name}'s pulls as the other page saw them: ${t.map((x) => (saw[x.end] ? `round ${x.end + 1}: ${saw[x.end].frames} frames, ${saw[x.end].aims.length} aims, last ${saw[x.end].last.map((n) => n.toFixed(2))} (let go at ${x.pull.map((n) => n.toFixed(2))})` : `round ${x.end + 1}: unseen`)).join(" | ")}`);
        check(aimed.length >= 3 && aimed.every((x) => saw[x.end] && saw[x.end].frames > 2 && Math.hypot(saw[x.end].last[0] - x.pull[0], saw[x.end].last[1] - x.pull[1]) < 0.05), `${name}'s pull seen on the other page while it aimed, to where it was let go`);
        check(aimed.every((x) => saw[x.end] && saw[x.end].aims.length > 3), `${name}'s aim seen moving`);
      }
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
      // (An invite opens at /multiplayer: straight to that screen, no title.)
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
    await enter(b, link, "Bea", pub ? "online" : "join");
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
      for (const t of [a, b]) await t.until(`royale.online.view === "${match}" && ["countdown", "transition"].includes(royale.online.phase)`, "the selected match counting down");
      await a.shot("countdown");
      if (pub || SMOKE) {
        for (const t of [a, b]) await t.until(`royale.online.view === "${match}" && royale.online.phase === "playing"`, "playing the selected game");
        [la, lb] = await Promise.all([look(a), look(b)]);
        check(la.seed === lb.seed && la.you !== lb.you, `both seated in the same ${match} match`);
      } else {
        const game = CHECKS[match] || {};
        for (const t of [a, b]) {
          if (match === "sling") await t.until("royale.online.phase === 'playing' && royale.solo.stick.on", "Apple Bowls input enabled");
          await t.run(`${game.watch ? `(${game.watch})()` : "0"}, ${play(game.steer, match === "stump" || match === "snatch")}`);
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
