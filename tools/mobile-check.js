// The lobby and its screens on a phone, as Chrome emulates one (390 by 844
// CSS pixels at 3x, mobile, touch), upright and turned on its side at each
// screen: the title, the multiplayer screen, a private room's clouds (with
// a server you've started), and a Stump Sumo match. Each screen is moved
// on by tapping (touch events at the button's middle). At each, both ways
// up: a picture, nothing wider than the screen (no sideways scrolling),
// and its key buttons all on screen and not covered.
//
// Emulation isn't a phone: its browser bars, safe areas, real touch and
// speed are still to be checked on one.
//
//   SERVER=ws://localhost:7816 SHOTS=dir node tools/mobile-check.js

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const SERVER = process.env.SERVER || "ws://localhost:7781";
const SHOTS = process.env.SHOTS;
const PHONE = { width: 390, height: 844, scale: 3, mobile: true, touch: true };
const WAYS = [
  ["portrait", PHONE],
  ["landscape", { ...PHONE, width: PHONE.height, height: PHONE.width }],
];

// In the page: the widest thing against the screen, and for each of the
// selectors, whether it's there, all on screen and the topmost thing at
// its middle.
const LOOK = (selectors) => `(() => {
  const W = innerWidth, H = innerHeight;
  const wide = [...document.querySelectorAll("body *")].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width && getComputedStyle(el).visibility !== "hidden" && (r.right > W + 0.5 || r.left < -0.5);
  }).map((el) => el.id || el.className || el.tagName).slice(0, 5);
  const keys = ${JSON.stringify(selectors)}.map((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { sel, missing: true };
    const r = el.getBoundingClientRect();
    // (Words that let taps through, as the status line, are looked for as if they didn't.)
    const pe = el.style.pointerEvents;
    el.style.pointerEvents = "auto";
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    el.style.pointerEvents = pe;
    return { sel, on: r.width > 0 && r.height > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= W + 0.5 && r.bottom <= H + 0.5, hit: !!top && (top === el || el.contains(top)), r: [r.left, r.top, r.right, r.bottom].map(Math.round) };
  });
  return { W, H, scrollW: document.documentElement.scrollWidth, bodyW: document.body.scrollWidth, wide, keys };
})()`;

(async () => {
  const server = await serve();
  const browser = await chrome();
  const { failed, check } = checker();
  try {
    const page = `http://127.0.0.1:${server.address().port}/index.html?server=${encodeURIComponent(SERVER)}`;
    const t = await tab(browser, "phone", PHONE);
    // A tap on the button: a finger down and up at its middle.
    const tap = async (selector) => {
      const p = await t.middle(selector);
      await t.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
      await t.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    // This screen, both ways up (ending upright).
    const screen = async (name, selectors) => {
      for (const [way, metrics] of WAYS) {
        await t.screen(metrics);
        await sleep(700);
        const l = await t.run(LOOK(selectors));
        if (SHOTS) await t.shot(path.join(SHOTS, `mobile-${name}-${way}.png`));
        check(l.scrollW <= l.W && l.bodyW <= l.W, `${name}, ${way} (${l.W}x${l.H}): nothing wider than the screen (${l.scrollW} wide${l.wide.length ? `; over its edge: ${l.wide.join(", ")}` : ""})`);
        const bad = l.keys.filter((k) => k.missing || !k.on || !k.hit);
        check(!bad.length, `${name}, ${way}: ${selectors.length} key controls on screen and not covered${bad.length ? `; not: ${bad.map((k) => `${k.sel} ${k.missing ? "missing" : `${k.on ? "" : "off screen "}${k.hit ? "" : "covered "}at ${k.r}`}`).join("; ")}` : ""}`);
        if (name === "multiplayer") {
          const [back, pill] = l.keys.slice(-2);
          check(back.on && pill.on && back.r[1] === pill.r[1] && back.r[3] === pill.r[3],
            `${name}, ${way}: Back and online pill have the same top and height`);
        }
        if (name === "clouds" || name === "match") {
          const pill = l.keys.find((k) => k.sel === "#netState");
          const hud = l.keys.find((k) => k.sel === "#hud");
          check(hud.on && pill.on && hud.r[1] >= pill.r[3] && hud.r[2] === pill.r[2],
            `${name}, ${way}: status is below the online pill and right-aligned`);
        }
      }
      await t.screen(PHONE);
      await sleep(400);
    };

    await t.open(page);
    await t.until("window.royale && royale.state === 'title'", "the title");
    await screen("title", ['#title [data-act="multi"]', '#title [data-act="single"]']);

    await tap('#title [data-act="multi"]');
    await t.until("royale.state === 'select'", "the multiplayer screen", 5);
    await t.run(`(() => { const input = document.getElementById("name"); input.value = "Phone"; input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await screen("multiplayer", ['#online [data-game="online"]', '#rooms [data-game="private"]', '#rooms [data-game="code"]', '#toPractice [data-game="practice"]', "#name", '#games [data-game="back"]', "#netState"]);
    // Practice, its own screen: each game can be scrolled to, then Back to Multiplayer.
    await t.run(`document.querySelector('#toPractice [data-game="practice"]').scrollIntoView({ block: "center" })`);
    await tap('#toPractice [data-game="practice"]');
    await t.until("royale.selectKind === 'practice'", "the practice screen", 5);
    await screen("practice", ['#random [data-game="random"]', "#tiers"]);
    const list = await t.run(`[...document.querySelectorAll("#gamelist [data-game]")].map((el) => el.dataset.game)`);
    const reach = await t.run(`[...document.querySelectorAll("#gamelist [data-game], #games [data-game='back']")].filter((el) => { el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return !(r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight); }).map((el) => el.dataset.game)`);
    check(list.length >= 6 && !reach.length, `practice, portrait: each of ${list.length} games to practice, and Back, scrolls fully into view${reach.length ? `; not: ${reach.join(", ")}` : ""}`);
    await t.run(`document.querySelector("#games [data-game='back']").scrollIntoView({ block: "center" })`);
    await tap("#games [data-game='back']");
    await t.until("royale.state === 'select' && royale.selectKind === 'multi'", "Back to multiplayer", 5);
    await t.run(`document.querySelector('#rooms [data-game="private"]').scrollIntoView({ block: "center" })`);

    await tap('#rooms [data-game="private"]');
    await t.until(
      `(() => {
        const why = document.getElementById("titlemsg").textContent;
        if (!royale.online && why) throw new Error("no room: " + why);
        return royale.online?.view === "clouds" && !!document.querySelector('#room [data-room="go"]');
      })()`,
      "the private room's clouds",
      30,
    );
    await sleep(1500); // (the apples dropping in)
    await screen("clouds", ["#menuBtn", "#netState", "#hud", '#room [data-room="go"]', '#room [data-room="copy"]', '#room [data-pick="stump"]', '#room [data-pick="timber"]']);
    const picks = await t.run(`[...document.querySelectorAll("#room [data-pick]")].map((el) => el.dataset.pick)`);
    await screen("clouds picks", picks.map((id) => `#room [data-pick="${id}"]`));

    await tap('#room [data-pick="stump"]');
    await t.until(`royale.online.room.pick === "stump"`, "Stump Sumo picked", 10);
    await tap('#room [data-room="go"]');
    await t.until(`royale.online.view === "stump" && royale.online.phase === "playing"`, "the match playing", 60);
    await t.until("royale.solo.stick.on", "your stick on", 10);
    await screen("match", ["#menuBtn", "#netState", "#hud"]);
    // A drag on the phone steers yours.
    const me = `(() => { const a = royale.solo.online.me(); return [a.x, a.z]; })()`;
    const p0 = await t.run(me);
    await t.stroke("touch", await t.middle("#renderCanvas"), 0, -60, 600, { steps: 10, hold: 500 });
    const p1 = await t.run(me);
    check(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 0.5, `match: a drag steers your apple (moved ${Math.hypot(p1[0] - p0[0], p1[1] - p0[1]).toFixed(2)})`);
    await tap("#menuBtn");
    await t.until("royale.state === 'select' && !royale.online", "back to the multiplayer screen from the match", 15);
    await screen("multiplayer again", ['#games [data-game="back"]']);
    await tap('#games [data-game="back"]');
    await t.until("royale.state === 'title'", "back to the title", 15);
    await sleep(1000);
    await screen("title again", ['#title [data-act="multi"]', '#title [data-act="single"]']);
    check(!t.errors.length, `no errors in the console${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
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
