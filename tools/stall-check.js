// A one-shot action (a swipe's lunge, in Stump Sumo) through a stalled
// connection and a reconnect, online: two pages in one private room of a
// server you've started (as online-check.js), A's connection played with.
//
//   1. A swipes: one lunge, on the server (as both pages hear of it).
//   2. A's connection stalls: its WebSocket's messages held both ways
//      (as a link that's stopped, then delivers late), past net.js's
//      STALL_MS. A swipes meanwhile. net.js doesn't send it (input() is
//      false) and online3d.js doesn't predict it. The messages then go
//      through. That swipe is never a lunge: not shown on A as it's
//      made, not applied by the server, not replayed after.
//   3. A, standing still after: its apple where the server has it.
//   4. A's socket closed: net.js reconnects and rejoins. A swipes again:
//      one lunge, shown on A at once and applied by the server.
//   And no errors in either console.
//
//   SERVER=ws://localhost:7816 node tools/stall-check.js
//   SHOTS=dir  pictures of A along the way

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const SERVER = process.env.SERVER || "ws://localhost:7781";
const SHOTS = process.env.SHOTS;
const STALL_MS = 500; // net.js's

// In each page: the server's lunges, by seat (each event once), and how
// far your apple shown is from the server's. A's socket can be stalled
// (window.__stall.on), and flushed.
const WATCH = `(() => {
  const net = royale.online.net;
  window.__lunges = {};
  const seen = new Set();
  const on = net.h.onSnapshot;
  net.h.onSnapshot = (s) => {
    for (const e of s.ev || []) {
      const key = s.seed + ":" + e[0];
      if (e[2] !== "lunge" || seen.has(key)) continue;
      seen.add(key);
      __lunges[e[3]] = (__lunges[e[3]] || 0) + 1;
    }
    window.__last = s;
    return on(s);
  };
  // A's swipes (inputs with the button) sent or refused, and its socket held.
  const S = (window.__stall = { on: false, inQ: [], outQ: [], sent: 0, refused: 0 });
  const input = net.input.bind(net);
  net.input = (seq, i) => {
    const ok = input(seq, i);
    if (i.button) ok ? S.sent++ : S.refused++;
    return ok;
  };
  S.hook = () => {
    const ws = net.ws;
    if (ws.__held) return;
    ws.__held = true;
    const take = ws.onmessage;
    ws.onmessage = (e) => (S.on && ws === net.ws ? S.inQ.push(e) : take(e));
    const send = ws.send.bind(ws);
    ws.send = (d) => (S.on ? S.outQ.push(d) : send(d));
    S.flush = () => {
      S.on = false;
      for (const d of S.outQ.splice(0)) ws.readyState === 1 && send(d);
      for (const e of S.inQ.splice(0)) take(e);
    };
  };
  S.hook();
  return true;
})()`;
// Yours: as shown, and as the server has it (its newest snapshot), and the state.
const ME = `(() => {
  const d = royale.solo.online, me = d.me(), s = window.__last, q = s && s.sa[s.you];
  return { you: s.you, ph: s.ph, alive: me.alive, state: me.state, cool: me.cool, x: me.x, z: me.z, sx: q ? q[0] : null, sz: q ? q[1] : null, err: Math.hypot(d.err.x, d.err.z), heard: performance.now() - royale.online.net.heardAt, pending: d.pending.length };
})()`;

(async () => {
  const server = await serve();
  const browser = await chrome();
  const { failed, check } = checker();
  try {
    const page = `http://127.0.0.1:${server.address().port}/index.html?server=${encodeURIComponent(SERVER)}`;
    const a = await tab(browser, "A");
    const b = await tab(browser, "B");
    const shot = (name) => SHOTS && a.shot(path.join(SHOTS, `stall-${name}.png`));
    const enter = async (t, url, name, action) => {
      await t.open(url);
      await t.until("window.royale && royale.state === 'title'", "the title");
      await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await t.run(`(() => {
        const input = document.getElementById("name");
        input.value = ${JSON.stringify(name)};
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector('#games [data-game="${action}"]').click();
      })()`);
    };
    await enter(a, page, "Ada", "private");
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
    await enter(b, link, "Bea", "join");
    for (const t of [a, b]) await t.until(`royale.online?.view === "clouds"`, `${t.name} in the clouds`);
    await a.until("royale.online.room.p.length === 2", "A hearing of B");
    await a.run(`document.querySelector('#room [data-pick="stump"]').click()`);
    await b.until(`royale.online.room.pick === "stump"`, "B seeing the pick");
    await a.run(`document.querySelector('#room [data-room="go"]').click()`);
    for (const t of [a, b]) await t.until(`royale.online.view === "stump" && royale.online.phase === "playing"`, `${t.name} playing Stump Sumo`, 60);
    await a.until("royale.solo.stick.on", "A's stick on");
    for (const t of [a, b]) await t.run(WATCH);
    await a.until("!!window.__last", "A's next snapshot", 5);
    const you = (await a.run(ME)).you;
    log(`A is seat ${you}`);
    const lunges = async () => [await a.run(`__lunges[${you}] || 0`), await b.run(`__lunges[${you}] || 0`)];
    const mid = await a.middle("#renderCanvas");
    const ready = async () => {
      await a.until(`(() => { const m = ${ME}; if (!m.alive) throw new Error("A's apple is out"); return m.state === "free" && m.cool <= 0; })()`, "A's apple ready", 10);
      await sleep(300);
    };
    // A short swipe (a gentle lunge, so as not to leave the stump), `dy` up the screen.
    const swipe = (dy) => a.stroke("mouse", mid, 0, -dy, 40, { steps: 2 });
    // The states A's own apple shows meanwhile (sampled every 30 ms).
    const watchStates = (ms) => a.run(`new Promise((r) => { const seen = new Set(); const id = setInterval(() => seen.add(royale.solo.online.me().state), 30); setTimeout(() => (clearInterval(id), r([...seen])), ${ms}); })`);

    // 1. A swipe, connected.
    await ready();
    let [a0, b0] = await lunges();
    const shown1 = watchStates(1200);
    await swipe(30);
    const states1 = await shown1;
    await sleep(800);
    let [a1, b1] = await lunges();
    log(`a swipe, connected: A showed ${states1.join(", ")}; the server's lunges for A, as A heard: ${a0} → ${a1}, as B heard: ${b0} → ${b1}`);
    check(states1.includes("lunge") && a1 === a0 + 1 && b1 === b0 + 1, "a swipe, connected: one lunge, shown on A and on the server");

    // 2. Stalled.
    await ready();
    [a0, b0] = await lunges();
    const sent0 = await a.run("[__stall.sent, __stall.refused]");
    await a.run("__stall.on = true");
    await sleep(STALL_MS + 500);
    const stalled = await a.run(ME);
    const shown2 = watchStates(1000);
    await swipe(30);
    const states2 = await shown2;
    const during = await a.run(`({ swipe: royale.solo.stick.swipe, held: [__stall.inQ.length, __stall.outQ.length], sr: [__stall.sent, __stall.refused] })`);
    log(`stalled ${stalled.heard.toFixed(0)} ms (nothing heard), A swiped: A showed ${states2.join(", ")}; its swipes sent ${during.sr[0] - sent0[0]}, refused ${during.sr[1] - sent0[1]}; ${during.held[0]} messages held coming in, ${during.held[1]} going out`);
    check(stalled.heard > STALL_MS, `A heard nothing for ${stalled.heard.toFixed(0)} ms, past STALL_MS`);
    check(during.sr[0] === sent0[0] && during.sr[1] > sent0[1] && !during.swipe, "the stalled swipe was read, refused for sending (net.js input() false), and not kept");
    check(!states2.includes("swipe") && !states2.includes("lunge"), "…and not predicted: A's apple didn't wind up or lunge");
    await shot("stalled");
    await a.run("__stall.flush()");
    await sleep(2500);
    [a1, b1] = await lunges();
    const shown3 = await watchStates(300);
    log(`2.5 s after the stall: the server's lunges for A, as A heard: ${a0} → ${a1}, as B heard: ${b0} → ${b1}; A showing ${shown3.join(", ")}`);
    check(a1 === a0 && b1 === b0, "the stalled swipe never reached the server, nor was replayed after");

    // 3. Caught up, standing still.
    await sleep(1000);
    const still = await a.run(ME);
    const apart = Math.hypot(still.x - still.sx, still.z - still.sz);
    log(`A standing still after: shown at ${still.x.toFixed(2)}, ${still.z.toFixed(2)}, the server's ${still.sx.toFixed(2)}, ${still.sz.toFixed(2)} (${apart.toFixed(3)} apart); correction left ${still.err.toFixed(3)}; last heard ${still.heard.toFixed(0)} ms ago; ${still.pending} inputs pending`);
    check(still.alive && still.ph === "playing" && still.heard < 200, "A back in the match, hearing the server");
    check(apart < 0.05 && still.err < 0.05, "A's apple where the server has it");

    // 4. Reconnected.
    await a.run("(window.__ws0 = royale.online.net.ws), true");
    await a.run("__ws0.onclose({ code: 1006 }), __ws0.close(), true"); // (as a link that drops: DrawvidNet doesn't reconnect after a close of the page's own)
    await a.until("royale.online && royale.online.reconnecting", "A reconnecting", 5);
    const status = await a.run(`document.getElementById("hud").textContent`);
    await a.until("royale.online.net.ws !== __ws0 && royale.online.net.joined && !royale.online.reconnecting && performance.now() - royale.online.net.heardAt < 200", "A back in", 20);
    log(`A's socket closed: "${status}", then back in`);
    await a.until(`royale.online.view === "stump" && royale.online.phase === "playing"`, "A in the match again", 10);
    await shot("reconnected");
    await ready();
    [a0, b0] = await lunges();
    const shown4 = watchStates(1200);
    await swipe(-30);
    const states4 = await shown4;
    await sleep(800);
    [a1, b1] = await lunges();
    log(`a swipe after reconnecting: A showed ${states4.join(", ")}; the server's lunges for A, as A heard: ${a0} → ${a1}, as B heard: ${b0} → ${b1}`);
    check(states4.includes("lunge") && a1 === a0 + 1 && b1 === b0 + 1, "a swipe after reconnecting: one lunge, shown on A and on the server");
    for (const t of [a, b]) check(!t.errors.length, `${t.name}: no errors in the console${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
  } catch (e) {
    failed.push(e.message);
    log("FAIL", e.message);
  } finally {
    browser.close();
    server.close();
  }
  log(failed.length ? `${failed.length} FAILED` : "all ok", `(${SERVER})`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
