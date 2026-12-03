// Copterthon in practice against bots, in headless Chrome, as a player
// would: on a desktop (mouse and keys) and a phone (one finger, ◀ ▶):
//
//   a click, Space and a tap each beat your rotor (your apple rises); D and
//   ▶ move it on along the screen; the bots fly, and are knocked out; the
//   round ends with a winner; nothing in the console.
//
// No server needed.
//
//   node tools/copterthon-check.js
//   SHOTS=dir  pictures as it goes

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const SHOTS = process.env.SHOTS;

(async () => {
  const server = await serve();
  const browser = await chrome();
  const { failed, check } = checker();
  const page = `http://127.0.0.1:${server.address().port}/index.html`;
  const you = `copterthon.round.apples[0]`;
  try {
    for (const kind of ["desktop", "phone"]) {
      const phone = kind === "phone";
      const t = await tab(browser, `copterthon ${kind}`, phone ? { width: 400, height: 760, touch: true, mobile: true } : { width: 960, height: 640 });
      await t.open(page);
      await t.until("window.royale && royale.state === 'title'", "the title");
      await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
      await t.run(`document.querySelector('#games [data-game="copterthon"]').click()`);
      await t.until(`window.copterthon && royale.solo === copterthon && copterthon.stick.on && copterthon.apples[0].enterT >= 0.6`, "copterthon practice, your apple in", 60);
      await t.run(`(() => {
        window.__ev = [];
        const r = copterthon.round, ev = r.events;
        r.events = new Proxy(ev, { get: (o, k) => (k === "push" ? (e) => (__ev.push({ ...e, t: r.t }), o.push(e)) : o[k]) });
        Object.defineProperty(copterthon, "lobbyT", { get: () => 5, set() {}, configurable: true }); // (the lobby held while we try things)
        return true;
      })()`);
      const mid = await t.middle("#renderCanvas");
      // A beat: your apple's rise, from falling.
      const beat = async (what, act) => {
        await t.run(`Object.assign(${you}, { y: 7, vy: -4 }), true`); // (falling, from up in the air)
        const y0 = await t.run(`${you}.y`);
        await t.run("__ev.length = 0");
        await act();
        await sleep(250);
        const flaps = await t.run(`__ev.filter((e) => e.type === "flap" && e.i === 0).length`);
        const rose = await t.run(`${you}.y`) - y0;
        check(flaps >= 1, `${kind}: ${what} beats the rotor (${flaps} beat${flaps === 1 ? "" : "s"}, risen ${rose.toFixed(2)})`);
      };
      if (phone) {
        await beat("a tap", () => t.stroke("touch", mid, 0, 0, 40, { steps: 1 }));
        await t.until(`document.querySelector(".arrows.on") !== null`, "◀ ▶ shown without tilt", 5);
        const right = await t.middle(".arrows.on b + b");
        await t.run(`copterthon.round.apples.forEach((a, i) => i && Object.assign(a, { y: 2 })), Object.assign(${you}, { x: copterthon.round.x - 3, vx: 0, y: 8, vy: 0 }), true`); // (up out of the crowd: nobody in the way)
        const x0 = await t.run(`${you}.x - copterthon.round.x`);
        await t.stroke("touch", right, 0, 0, 600, { steps: 1 });
        const x1 = await t.run(`${you}.x - copterthon.round.x`);
        check(x1 > x0 + 0.5, `phone: ▶ moves it on (${x0.toFixed(1)} → ${x1.toFixed(1)} along the screen)`);
      } else {
        await beat("a click", () => t.stroke("mouse", mid, 0, 0, 40, { steps: 1 }));
        await beat("Space", async () => {
          await t.key("Space", "keyDown");
          await sleep(40);
          await t.key("Space", "keyUp");
        });
        await t.run(`copterthon.round.apples.forEach((a, i) => i && Object.assign(a, { y: 2 })), Object.assign(${you}, { x: copterthon.round.x - 3, vx: 0, y: 8, vy: 0 }), true`); // (up out of the crowd: nobody in the way)
        const x0 = await t.run(`${you}.x - copterthon.round.x`);
        await t.key("KeyD", "keyDown");
        await sleep(600);
        await t.key("KeyD", "keyUp");
        const x1 = await t.run(`${you}.x - copterthon.round.x`);
        check(x1 > x0 + 0.5, `desktop: D moves it on (${x0.toFixed(1)} → ${x1.toFixed(1)} along the screen)`);
      }
      if (SHOTS) await t.shot(path.join(SHOTS, `copterthon-${kind}-lobby.png`));

      // The round (yours left to fall): on to the end.
      await t.run(`(() => { delete copterthon.lobbyT; copterthon.lobbyT = 0; __ev.length = 0; return true; })()`);
      await t.until(`copterthon.state === "play" && copterthon.round.t > 9`, "nine seconds of the round", 60);
      if (SHOTS) await t.shot(path.join(SHOTS, `copterthon-${kind}-play.png`));
      const flying = await t.run(`copterthon.round.apples.filter((a) => a.i > 0 && a.y !== copterthon.apples[a.i].py).length`);
      check(flying >= 5, `${kind}: the bots fly (${flying} of 9 moving)`);
      // Then on to where it's hard, so it ends soon.
      await t.run(`copterthon.round.t = Math.max(copterthon.round.t, 60), true`);
      await t.until(`copterthon.state === "over"`, "the round's end", 120);
      const ev = await t.run(`__ev.filter((e) => e.type !== "flap").map((e) => e.type + e.i + (e.how ? ":" + e.how : ""))`);
      const outs = ev.filter((e) => e.startsWith("out")).length;
      const winner = await t.run(`copterthon.round.winner`);
      check(outs === 9 && winner >= 0, `${kind}: 9 knocked out (${ev.filter((e) => e.startsWith("out")).join(" ")}), apple ${winner} wins`);
      check(ev.some((e) => e.startsWith("bump")), `${kind}: apples bump (${ev.filter((e) => e.startsWith("bump")).length})`);
      const banner = await t.run(`document.getElementById("banner").textContent`);
      check(/wins/.test(banner), `${kind}: the winner's words ("${banner}")`);
      await sleep(1200);
      if (SHOTS) await t.shot(path.join(SHOTS, `copterthon-${kind}-over.png`));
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
  log(failed.length ? `${failed.length} FAILED` : "all ok", "(copterthon)");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
