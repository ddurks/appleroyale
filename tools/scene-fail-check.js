// A 3D game's scene failing to load, offline, and the page getting over
// it. Chrome fails the asset's request (its Fetch domain) while it's
// blocked, and lets it through after:
//
//   the menu    Stump Sumo picked to practice while stump.glb fails: the
//               menu isn't left hanging (the button not stuck busy, Back
//               and the other games still answer, or an error shown), and
//               picking it again once stump.glb loads plays it
//   preload     in Stump Sumo, the next game (Leaf Snatch) built ahead
//               while leaf.glb fails, as royale.js _queueNext does as a 3D
//               game begins
//   rematch     then the round's over and on to that next game (the
//               game's onAgain, royale.js _again) while leaf.glb still
//               fails, and again once it loads: it goes on into Leaf Snatch
//
// No server needed.
//
//   node tools/scene-fail-check.js
//   SHOTS=dir  pictures along the way

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const SHOTS = process.env.SHOTS;

(async () => {
  const server = await serve();
  const browser = await chrome();
  const { failed, check } = checker();
  const page = `http://127.0.0.1:${server.address().port}/index.html`;
  try {
    // A fresh page whose .glb requests all ask Chrome; those named in
    // its `blocked` fail.
    const open = async (name) => {
      const t = await tab(browser, name);
      t.blocked = new Set();
      t.asked = {};
      t.on((method, p) => {
        if (method !== "Fetch.requestPaused") return;
        const file = path.basename(new URL(p.request.url).pathname);
        t.asked[file] = (t.asked[file] || 0) + 1;
        if (t.blocked.has(file)) t.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "Failed" }).catch(() => {});
        else t.send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
      });
      await t.send("Fetch.enable", { patterns: [{ urlPattern: "*.glb*", requestStage: "Request" }] });
      await t.open(page);
      await t.until("window.royale && royale.state === 'title'", "the title");
      return t;
    };
    let t = await open("menu");
    const { blocked, asked } = t;
    const shot = (name) => SHOTS && t.shot(path.join(SHOTS, `scene-fail-${name}.png`));

    // ── The menu ──
    blocked.add("stump.glb");
    await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
    await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
    await t.run(`document.querySelector('#games [data-game="stump"]').click()`);
    for (let i = 0; i < 100 && !asked["stump.glb"]; i++) await sleep(100);
    check(asked["stump.glb"] >= 1, `stump.glb asked for, and failed (${asked["stump.glb"] || 0} times)`);
    // (Babylon tries a file again three times before it gives up.)
    await t.until("!(royale.soloBuilds || {}).stump", "the build to fail", 30).catch(() => {});
    await sleep(500);
    const after = await t.run(`({
      state: royale.state,
      loading: !!royale.soloLoading,
      busy: !!document.querySelector('#games [data-game="stump"].busy'),
      shown: [document.getElementById("titlemsg").textContent, document.getElementById("msg").textContent, document.getElementById("banner").textContent].filter(Boolean),
    })`);
    log(`once the build failed (stump.glb asked for ${asked["stump.glb"]} times): state ${after.state}, loading ${after.loading}, its button ${after.busy ? "busy" : "not busy"}, words shown: ${JSON.stringify(after.shown)}; console: ${t.errors.join(" ; ") || "nothing"}`);
    await shot("menu-failed");
    check(!after.busy && !after.loading, "the game's button isn't left busy, the menu not left loading");
    await t.run(`document.querySelector('#games [data-game="back"]').click()`);
    await sleep(300);
    check((await t.run("royale.state")) === "title", `Back still goes back to the title (${await t.run("royale.state")})`);
    // Again, with stump.glb there now.
    blocked.delete("stump.glb");
    await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
    await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
    await t.run(`document.querySelector('#games [data-game="stump"]').click()`);
    const played = await t.until("royale.state === 'solo' && royale.solo === royale.solos.stump && royale.solo.stick.on", "Stump Sumo, picked again", 30).then(
      () => true,
      () => false,
    );
    log(`stump.glb asked for ${asked["stump.glb"]} times in all`);
    check(played, "picked again once stump.glb loads, Stump Sumo plays");
    await shot("menu-again");
    const menuErrors = t.errors.splice(0);
    log(`console through the menu's failure: ${menuErrors.join(" ; ") || "nothing"}`);

    // ── Preload ── (on a fresh page, should the menu be stuck)
    {
      t = await open("preload");
      await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
      await t.run(`document.querySelector('#games [data-game="stump"]').click()`);
      await t.until("royale.state === 'solo' && royale.solo === royale.solos.stump && royale.solo.stick.on", "Stump Sumo", 60);
      const { blocked, asked } = t;
      blocked.add("leaf.glb");
      await t.run(`royale.pick = "snatch", royale._queueNext()`);
      for (let i = 0; i < 100 && !asked["leaf.glb"]; i++) await sleep(100);
      await t.until("!(royale.soloBuilds || {}).snatch", "the build ahead to fail", 30).catch(() => {});
      await sleep(500);
      const pre = await t.run(`({ next: royale.next, built: !!royale.solos.snatch, pending: !!(royale.soloBuilds || {}).snatch, state: royale.state, playing: royale.solo === royale.solos.stump })`);
      log(`the next game built ahead while leaf.glb fails (asked ${asked["leaf.glb"] || 0} times): ${JSON.stringify(pre)}; console: ${t.errors.join(" ; ") || "nothing"}`);
      check(!pre.built && !pre.pending && pre.playing, "the failed build ahead is let go, and Stump Sumo plays on");
      const preErrors = t.errors.splice(0);

      // ── Rematch ──
      const asked0 = asked["leaf.glb"] || 0;
      await t.run("royale.solo.onAgain(), true"); // (as the game calls it: its promise not waited on)
      await t.until("!(royale.soloBuilds || {}).snatch", "the rematch's build to fail", 30).catch(() => {});
      await sleep(1000);
      const r1 = await t.run(`({ state: royale.state, mode: royale.mode, solo: royale.solo ? Object.keys(royale.solos).find((k) => royale.solos[k] === royale.solo) : null, againing: !!royale.againing })`);
      log(`on to it while leaf.glb still fails (asked ${(asked["leaf.glb"] || 0) - asked0} more times): ${JSON.stringify(r1)}; console: ${t.errors.join(" ; ") || "nothing"}`);
      await shot("rematch-failed");
      check((asked["leaf.glb"] || 0) > asked0, "the rematch tries the build again, not the failed one kept");
      // A rematch that can't load goes back to the title, saying why; from
      // there the game can be picked again once it loads.
      await t.until("royale.state === 'title'", "the title after the failed rematch", 30).catch(() => {});
      const said = await t.run(`document.getElementById("titlemsg").textContent`);
      check(!r1.againing && /load/i.test(said), `a rematch that can't load goes back to the title, saying so ("${said}")`);
      blocked.delete("leaf.glb");
      await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await sleep(300);
      await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
      await t.run(`document.querySelector('#games [data-game="snatch"]').click()`);
      const went = await t.until("royale.state === 'solo' && royale.solo === royale.solos.snatch", "Leaf Snatch picked again", 30).then(
        () => true,
        () => false,
      );
      const r2 = await t.run(`({ state: royale.state, mode: royale.mode, againing: !!royale.againing, built: !!royale.solos.snatch })`);
      log(`picked again once leaf.glb loads: ${JSON.stringify(r2)}`);
      await shot("rematch-again");
      check(went, "once leaf.glb loads, Leaf Snatch can be picked and plays");
      const rematchErrors = t.errors.splice(0);
      // What the console said should be only the failed loads themselves.
      const unexpected = [...menuErrors, ...preErrors, ...rematchErrors].filter((e) => !/stump\.glb|leaf\.glb|net::ERR_FAILED|Unable to load from/.test(e));
      check(!unexpected.length, `no other errors in the console${unexpected.length ? `: ${unexpected.join(" ; ")}` : ""}`);
      const uncaught = [...menuErrors, ...preErrors, ...rematchErrors].filter((e) => /Uncaught|in promise/i.test(e));
      check(!uncaught.length, `no uncaught failures${uncaught.length ? `: ${uncaught.length}, e.g. ${uncaught[0].split("\n")[0]}` : ""}`);
    }
  } catch (e) {
    failed.push(e.message);
    log("FAIL", e.message);
  } finally {
    browser.close();
    server.close();
  }
  log(failed.length ? `${failed.length} FAILED` : "all ok");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
