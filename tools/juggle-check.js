// Keepy Uppy in practice against bots, in headless Chrome, as a player
// would: on a desktop (the mouse), a phone held up and a phone held
// sideways (one finger):
//
//   pressed under your ball and dragged up, your bumper hits it up; Space
//   holds a bumper too (desktop); a ball not touched falls and puts you
//   out; the bots juggle, and go out; the round ends with a winner;
//   nothing in the console.
//
// No server needed.
//
//   node tools/juggle-check.js
//   SHOTS=dir  pictures as it goes

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const SHOTS = process.env.SHOTS;
const SCREENS = {
  desktop: { width: 960, height: 640 },
  phone: { width: 400, height: 760, touch: true, mobile: true },
  sideways: { width: 760, height: 400, touch: true, mobile: true },
};

(async () => {
  const server = await serve();
  const browser = await chrome();
  const { failed, check } = checker();
  const page = `http://127.0.0.1:${server.address().port}/index.html`;
  const you = `juggle.round.apples[0]`;
  try {
    for (const [kind, screen] of Object.entries(SCREENS)) {
      const touch = !!screen.touch;
      const t = await tab(browser, `juggle ${kind}`, screen);
      await t.open(page);
      await t.until("window.royale && royale.state === 'title'", "the title");
      await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
      await t.run(`document.querySelector('#games [data-game="juggle"]').click()`);
      await t.until(`window.juggle && royale.solo === juggle && juggle.active && juggle.state === "lobby"`, "keepy uppy practice", 60);
      await t.run(`(() => {
        window.__ev = [];
        const r = juggle.round, ev = r.events;
        r.events = new Proxy(ev, { get: (o, k) => (k === "push" ? (e) => (__ev.push({ ...e, t: r.t, vy: r.apples[e.i].vy }), o.push(e)) : o[k]) });
        Object.defineProperty(juggle, "lobbyT", { get: () => 5, set() {}, configurable: true }); // (the lobby held while we try things)
        return true;
      })()`);
      // A world point (the bumper's place) on the screen: for a finger, LIFT under it.
      const screenOf = (x, y) =>
        t.run(`(() => {
          const j = juggle, box = j.canvas.getBoundingClientRect(), y = ${y} - (${touch} ? Juggle.Rules.LIFT : 0);
          return { x: box.left + (((${x}) - j.camX) / j.halfW + 1) / 2 * box.width, y: box.top + (1 - (y - j.camY) / (j.viewH / 2)) / 2 * box.height };
        })()`);
      const home = await t.run(`${you}.home`);
      // A hit: your ball dropped from up high, a press under it dragged up to meet it.
      const hit = async (what, act) => {
        await t.run(`juggle.round.apples.forEach((a, i) => i && Object.assign(a, { y: 20, vy: 0 })), Object.assign(${you}, { x: ${home}, y: 9, vx: 0, vy: 0, w: 0 }), __ev.length = 0, true`); // (the others up out of the way)
        await act();
        const hits = await t.run(`__ev.filter((e) => e.type === "hit" && e.i === 0)`);
        const up = hits.length ? Math.max(...hits.map((e) => e.vy)) : 0;
        check(hits.length >= 1 && up > 4, `${kind}: ${what} hits your ball up (${hits.length} hit${hits.length === 1 ? "" : "s"}, up at ${up.toFixed(1)} u/s)`);
      };
      await hit(touch ? "a finger dragged up" : "the mouse dragged up", async () => {
        const from = await screenOf(home, 2);
        const to = await screenOf(home, 6);
        const going = t.stroke(touch ? "touch" : "mouse", from, 0, to.y - from.y, 450, { steps: 8, hold: 500 });
        await sleep(700);
        if (SHOTS) await t.shot(path.join(SHOTS, `juggle-${kind}-lobby.png`));
        const on = await t.run(`${you}.on && juggle.apples[0].bump.node.isEnabled()`);
        check(on, `${kind}: your bumper's there while you press`);
        await going;
      });
      await sleep(300);
      check(!(await t.run(`${you}.on`)), `${kind}: and gone when you let go`);
      if (!touch) {
        await hit("Space", async () => {
          await t.run(`Object.assign(juggle, { kx: ${home}, ky: 4 }), true`);
          await t.key("Space", "keyDown");
          await sleep(1200);
          await t.key("Space", "keyUp");
        });
      }

      // The round: yours left to fall, then on to the end.
      await t.run(`(() => { delete juggle.lobbyT; juggle.lobbyT = 0; __ev.length = 0; return true; })()`);
      await t.until(`juggle.state === "play" && juggle.round.t > 0.5`, "the round", 30);
      await t.until(`!${you}.alive`, "your ball to fall", 20);
      const yours = await t.run(`__ev.find((e) => e.type === "out" && e.i === 0)`);
      const hud = await t.run(`document.getElementById("hud").textContent`);
      check(!!yours && /you're out/.test(hud), `${kind}: a ball not touched falls, and you're out (place ${yours && yours.place}, "${hud}")`);
      await t.until(`juggle.round.t > 8`, "eight seconds of the round", 60);
      if (SHOTS) await t.shot(path.join(SHOTS, `juggle-${kind}-play.png`));
      const botHits = await t.run(`__ev.filter((e) => e.type === "hit" && e.i > 0).length`);
      check(botHits >= 15, `${kind}: the bots juggle (${botHits} hits)`);
      // On to where gravity's strong, so it ends soon.
      await t.run(`juggle.round.t = Math.max(juggle.round.t, 50), true`);
      await t.until(`juggle.state === "over"`, "the round's end", 150);
      const outs = await t.run(`__ev.filter((e) => e.type === "out").map((e) => e.i)`);
      const winner = await t.run(`juggle.round.winner`);
      check(outs.length === 9 && winner > 0, `${kind}: 9 out (${outs.join(" ")}), apple ${winner} wins`);
      const knocks = await t.run(`__ev.filter((e) => e.type === "knock").length`);
      check(knocks > 0, `${kind}: balls knock each other (${knocks})`);
      const banner = await t.run(`document.getElementById("banner").textContent`);
      check(/wins/.test(banner), `${kind}: the winner's words ("${banner}")`);
      await sleep(1200);
      if (SHOTS) await t.shot(path.join(SHOTS, `juggle-${kind}-over.png`));
      check(!t.errors.length, `${kind}: no errors in the console${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
      await t.send("Page.close").catch(() => {});
    }
  } catch (e) {
    failed.push(e.message);
    log("FAIL", e.message);
  } finally {
    browser.close();
    server.close();
  }
  log(failed.length ? `${failed.length} FAILED` : "all ok", "(juggle)");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
