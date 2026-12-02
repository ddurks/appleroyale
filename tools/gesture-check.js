// Real mouse and touch gestures in offline practice of the swipe games,
// Stump Sumo and Leaf Snatch, sent through Chrome (its Input domain, so
// they come to the page as the browser's own pointer events), each checked
// against what your apple then did in the game's rules:
//
//   a short swipe (30 px, quick)  an attack, at low power
//   a long swipe (110 px, quick)  an attack at higher power, wound up longer
//   a slow drag, held             your apple steered, and no attack
//   a drag, then a flick up off the end of it (one thumb, never lifted
//                                 between)  an attack, up the screen
//   a quick nudge that slows to lift (40 px, lifted at 0.23 s: a re-grip)
//                                 no attack
//   Space, held                   no attack
//
// Each with the mouse, then with a finger (touch emulation, a fresh page).
// No server needed. The practice lobby's clock is held, so it all happens
// in the lobby (where the rules move, wind up and lunge as in the round,
// but the stump's edge holds and nothing cracks).
//
//   node tools/gesture-check.js [stump|snatch …]
//   SHOTS=dir  a picture of each game, at the end of each run

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const GAMES = process.argv.slice(2).length ? process.argv.slice(2) : ["stump", "snatch"];
const SHOTS = process.env.SHOTS;

// Per game: its attack's states (the wind-up, then the attack), and the
// attack's power from what's logged as it launches (sumo keeps its charge;
// snatch's dash speed is DASH_V * (0.45 + 0.55 * power)).
const GAME = {
  stump: { wind: "swipe", attack: "lunge", power: (e) => e.charge },
  snatch: { wind: "wind", attack: "dash", power: (e) => (e.speed / 13 - 0.45) / 0.55 },
};

// In the page: every change of your apple's state, with its wind-up time,
// charge and speed as it changes; and the lobby held.
const WATCH = `(() => {
  const s = royale.solo, r = s.round;
  window.__log = [];
  const set = r._set;
  r._set = function (a, state) {
    if (a === r.apples[0]) __log.push({ to: state, from: a.state, st: a.st, charge: a.charge, speed: Math.hypot(a.vx, a.vz), fz: a.fz });
    return set.call(this, a, state);
  };
  // (Its clock held at 4 s to go: everyone dropped in, as the drawing
  // goes by it, and the round never starting.)
  Object.defineProperty(s, "lobbyT", { get: () => 4, set() {}, configurable: true });
  // (And the others out of the shoving, so a bot strolling by doesn't
  // stop yours: the gestures are what's checked.)
  for (const a of r.apples.slice(1)) a.alive = false;
  // The stroke as the page got it: its pointer, length and time.
  const c = s.stick.canvas;
  c.addEventListener("pointerdown", (e) => (window.__down = { type: e.pointerType, x: e.clientX, y: e.clientY, t: performance.now() }));
  c.addEventListener("pointerup", (e) => (window.__stroke = { type: __down.type, px: Math.hypot(e.clientX - __down.x, e.clientY - __down.y), ms: performance.now() - __down.t }));
  return true;
})()`;
const ME = `(() => { const a = royale.solo.round.apples[0]; return { x: a.x, z: a.z, state: a.state, cool: a.cool }; })()`;
const READY = `(() => { const a = royale.solo.round.apples[0]; return a.state === "free" && a.cool <= 0; })()`;

// A stroke in legs ({ dx, dy, ms }, each from the one before,
// moved through in `steps`), lifted at the last: as the tools/browser.js
// tab's stroke, each event sent at its time.
async function legs(t, kind, { x, y }, list) {
  const sent = [];
  const start = Date.now();
  const when = async (ms, fn) => {
    await sleep(Math.max(0, start + ms - Date.now()));
    sent.push(fn());
  };
  const mouse = (type, p, buttons) => () => t.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse" });
  const touch = (type, p) => () => t.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] : [] });
  const move = (p) => (kind === "mouse" ? mouse("mouseMoved", p, 1) : touch("touchMove", p));
  if (kind === "mouse") await when(0, mouse("mouseMoved", { x, y }, 0));
  await when(0, kind === "mouse" ? mouse("mousePressed", { x, y }, 1) : touch("touchStart", { x, y }));
  let p = { x, y }, ms = 0;
  for (const leg of list) {
    const from = p, t0 = ms;
    for (let i = 1; i <= leg.steps; i++) {
      p = { x: from.x + (leg.dx * i) / leg.steps, y: from.y + (leg.dy * i) / leg.steps };
      ms = t0 + (leg.ms * i) / leg.steps;
      await when(ms, move(p));
    }
  }
  await when(ms, kind === "mouse" ? mouse("mouseReleased", p, 0) : touch("touchEnd"));
  await Promise.all(sent);
}

(async () => {
  const server = await serve();
  const browser = await chrome();
  const { failed, check } = checker();
  const page = `http://127.0.0.1:${server.address().port}/index.html`;
  try {
    for (const game of GAMES) {
      const G = GAME[game];
      for (const kind of ["mouse", "touch"]) {
        const t = await tab(browser, `${game} ${kind}`, kind === "touch" ? { width: 900, height: 700, touch: true, mobile: true } : {});
        await t.open(page);
        await t.until("window.royale && royale.state === 'title'", "the title");
        await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
        await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
        await t.run(`document.querySelector('#games [data-game="${game}"]').click()`);
        await t.until(`royale.solo && royale.solo.round && royale.solo.stick.on`, `${game} practice, your apple down`, 60);
        await t.run(WATCH);
        const mid = await t.middle("#renderCanvas");
        // Each gesture from rest, its log on its own.
        const gesture = async (what, act, wait = 1500) => {
          await t.until(READY, "your apple ready", 10);
          await sleep(200);
          await t.run("__log.length = 0, (window.__stroke = null)");
          const before = await t.run(ME);
          await act();
          await sleep(wait);
          const after = await t.run(ME);
          const logged = await t.run("__log.slice()");
          const stroke = await t.run("window.__stroke");
          const launch = logged.find((e) => e.to === G.attack);
          const wound = logged.find((e) => e.from === G.wind && e.to === G.attack);
          const moved = Math.hypot(after.x - before.x, after.z - before.z);
          const r = { logged, attacked: !!launch, power: launch ? G.power(launch) : 0, windT: wound ? wound.st : 0, speed: launch ? launch.speed : 0, moved, wound: logged.some((e) => e.to === G.wind), stroke };
          log(`${game}, ${kind}, ${what}${stroke ? ` (${stroke.type}, ${stroke.px.toFixed(0)} px in ${stroke.ms.toFixed(0)} ms)` : ""}: ${logged.map((e) => e.to).join(" → ") || "no change of state"}${launch ? `; power ${r.power.toFixed(2)}, wound up ${r.windT.toFixed(2)} s, off at ${r.speed.toFixed(1)}` : ""}; moved ${moved.toFixed(2)}`);
          return r;
        };
        const tag = `${game}, ${kind}`;
        const short = await gesture("short swipe", () => t.stroke(kind, mid, 0, -30, 50, { steps: 3 }));
        check(short.stroke && short.stroke.type === kind, `${tag}: the page saw a ${kind} pointer (${short.stroke && short.stroke.type})`);
        check(short.attacked && short.power >= 0.2 && short.power <= 0.4, `${tag}: a short swipe attacks at low power (${short.power.toFixed(2)})`);
        const long = await gesture("long swipe", () => t.stroke(kind, mid, 0, -110, 90, { steps: 5 }));
        check(long.attacked && long.power >= 0.8, `${tag}: a long swipe attacks at high power (${long.power.toFixed(2)})`);
        check(long.attacked && short.attacked && long.windT > short.windT + 0.1 && long.speed > short.speed, `${tag}: the long swipe winds up longer (${long.windT.toFixed(2)} s vs ${short.windT.toFixed(2)} s) and goes faster (${long.speed.toFixed(1)} vs ${short.speed.toFixed(1)})`);
        const drag = await gesture("slow drag", () => t.stroke(kind, mid, 90, 0, 700, { steps: 14, hold: 600 }), 600);
        check(!drag.wound && !drag.attacked && drag.moved > 1, `${tag}: a slow drag steers (moved ${drag.moved.toFixed(2)}) and doesn't attack`);
        const flick = await gesture("drag, then flick up off its end", () => legs(t, kind, mid, [{ dx: 60, dy: 0, ms: 600, steps: 12 }, { dx: 0, dy: -80, ms: 60, steps: 3 }]));
        const up = flick.logged.find((e) => e.to === G.attack);
        check(flick.attacked && up.fz > 0.9, `${tag}: a flick off the end of a drag attacks, up the screen (facing z ${up ? up.fz.toFixed(2) : "-"})`);
        const nudge = await gesture("quick nudge, slowing to lift", () => t.stroke(kind, mid, 40, 0, 150, { steps: 6, hold: 80 }), 800);
        check(!nudge.wound && !nudge.attacked, `${tag}: a quick nudge that slows to lift (a re-grip) doesn't attack`);
        const space = await gesture("Space", async () => {
          await t.key("Space", "keyDown");
          await sleep(700);
          await t.key("Space", "keyUp");
        });
        check(!space.wound && !space.attacked, `${tag}: Space doesn't attack`);
        if (SHOTS) await t.shot(path.join(SHOTS, `gesture-${game}-${kind}.png`));
        check(!t.errors.length, `${tag}: no errors in the console${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
        await t.send("Page.close").catch(() => {});
      }
    }
  } catch (e) {
    failed.push(e.message);
    log("FAIL", e.message);
  } finally {
    browser.close();
    server.close();
  }
  log(failed.length ? `${failed.length} FAILED` : "all ok", `(${GAMES.join(", ")})`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
