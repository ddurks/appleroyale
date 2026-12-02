// Balance's one-finger controls, with real mouse and touch input sent
// through Chrome (as tools/gesture-check.js does for the swipe games), in
// offline practice, each checked against what your apple then did in the
// rules:
//
//   a drag right, held    your apple rolls right (x)
//   a drag up, held       …away from the camera (z)
//   let go                it rolls on a while (momentum), then slows
//   a quick flick         just a short push that way: nothing more
//   a tap                 nothing at all
//
// Each with the mouse, then with a finger (touch emulation, a fresh page).
// No server needed. The practice lobby's clock is held, so it all happens
// in the lobby (the slice level, its edge holding, the bots stood still),
// your apple put back in the middle, at rest, before each.
//
//   node tools/balance-touch-check.js
//   SHOTS=dir  a picture at the end of each run

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const SHOTS = process.env.SHOTS;

const HOLD = `(() => {
  const s = royale.solo, r = s.round;
  Object.defineProperty(s, "lobbyT", { get: () => 4, set() {}, configurable: true });
  for (const a of r.apples.slice(1)) a.bot.stroll = { x: a.x, z: a.z, wait: 1e9 };
  const c = s.stick.canvas;
  c.addEventListener("pointerdown", (e) => (window.__type = e.pointerType));
  return true;
})()`;
const HOME = `(() => { const a = royale.solo.round.apples[0]; Object.assign(a, { x: 0, z: 0, vx: 0, vz: 0 }); return true; })()`;
const ME = `(() => { const a = royale.solo.round.apples[0]; return { x: a.x, z: a.z, v: Math.hypot(a.vx, a.vz), state: a.state }; })()`;

(async () => {
  const server = await serve();
  const browser = await chrome();
  const { failed, check } = checker();
  const page = `http://127.0.0.1:${server.address().port}/index.html`;
  try {
    for (const kind of ["mouse", "touch"]) {
      const t = await tab(browser, `balance ${kind}`, kind === "touch" ? { width: 900, height: 700, touch: true, mobile: true } : {});
      await t.open(page);
      await t.until("window.royale && royale.state === 'title'", "the title");
      await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
      await t.run(`document.querySelector('#games [data-game="balance"]').click()`);
      await t.until(`royale.solo && royale.solo.round && royale.solo.stick.on`, "balance practice, your apple down", 60);
      await t.run(HOLD);
      const mid = await t.middle("#renderCanvas");
      const gesture = async (what, act, wait) => {
        await sleep(400); // (past the Stick's carry: a finger down sooner carries on the last drag)
        await t.run(HOME);
        await sleep(100);
        const before = await t.run(ME);
        await act();
        const end = await t.run(ME); // as the finger lifts
        await sleep(wait);
        const after = await t.run(ME);
        const r = { dx: after.x - before.x, dz: after.z - before.z, endV: end.v, after };
        log(`${kind}, ${what}: moved (${r.dx.toFixed(2)}, ${r.dz.toFixed(2)}), ${end.v.toFixed(2)} u/s as it lifted, ${after.v.toFixed(2)} after ${wait} ms`);
        return r;
      };
      const tag = `balance, ${kind}`;
      const right = await gesture("drag right, held", () => t.stroke(kind, mid, 90, 0, 400, { steps: 10, hold: 800 }), 0);
      check((await t.run("window.__type")) === kind, `${tag}: the page saw a ${kind} pointer`);
      check(right.dx > 1.5 && Math.abs(right.dz) < 0.35 * right.dx, `${tag}: a drag right rolls it right (${right.dx.toFixed(2)}, ${right.dz.toFixed(2)})`);
      const up = await gesture("drag up, held", () => t.stroke(kind, mid, 0, -90, 400, { steps: 10, hold: 800 }), 0);
      check(up.dz > 1.5 && Math.abs(up.dx) < 0.35 * up.dz, `${tag}: a drag up rolls it away (${up.dx.toFixed(2)}, ${up.dz.toFixed(2)})`);
      const coast = await gesture("drag left, let go", () => t.stroke(kind, mid, -90, 0, 400, { steps: 10, hold: 600 }), 500);
      check(coast.endV > 2 && coast.after.v > 0.4 * coast.endV && coast.after.v < coast.endV, `${tag}: let go, it rolls on and slows (${coast.endV.toFixed(2)} → ${coast.after.v.toFixed(2)} u/s)`);
      const flick = await gesture("quick flick", () => t.stroke(kind, mid, 0, 60, 60, { steps: 3 }), 300);
      check(flick.dz < -0.02 && flick.after.v < 2 && flick.after.state === "roll", `${tag}: a flick is a short push, nothing more (${flick.dz.toFixed(2)}, ${flick.after.v.toFixed(2)} u/s)`);
      const tap = await gesture("tap", () => t.stroke(kind, mid, 0, 0, 60, { steps: 1 }), 300);
      check(Math.hypot(tap.dx, tap.dz) < 0.05 && tap.after.v < 0.05, `${tag}: a tap does nothing (moved ${Math.hypot(tap.dx, tap.dz).toFixed(3)})`);
      if (SHOTS) await t.shot(path.join(SHOTS, `balance-${kind}.png`));
      check(!t.errors.length, `${tag}: no errors in the console${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
      await t.send("Page.close").catch(() => {});
    }
  } catch (e) {
    failed.push(e.message);
    log("FAIL", e.message);
  } finally {
    browser.close();
    server.close();
  }
  log(failed.length ? `${failed.length} FAILED` : "all ok", "(balance)");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
