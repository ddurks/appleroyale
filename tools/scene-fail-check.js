// A 3D game's scene failing to load, offline, and the page getting over
// it. Chrome fails the asset's request (its Fetch domain) while it's
// blocked, and lets it through after:
//
//   the menu    Stump Sumo picked to practice while stump.glb fails: the
//               menu isn't left hanging (the button not stuck busy, Back
//               and the other games still answer, or an error shown), and
//               picking it again once stump.glb loads plays it
//   preload     in Stump Sumo, the next game (Vine Line) built ahead
//               while leaf.glb fails, as royale.js _queueNext does as a 3D
//               game begins
//   rematch     then the round's over and on to that next game (the
//               game's onAgain, royale.js _again) while leaf.glb still
//               fails, and again once it loads: it goes on into Vine Line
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
      await t.run("royale._watch = () => {}"); // this check uses the offline practice path
      return t;
    };
    let t = await open("menu");
    const { blocked, asked } = t;
    const shot = (name) => SHOTS && t.shot(path.join(SHOTS, `scene-fail-${name}.png`));
    const resources = async (tab) => {
      const { result } = await tab.send("Runtime.evaluate", {
        expression: `JSON.stringify([
          royale.engine.scenes.length,
          document.querySelectorAll(".stick, .tapDot, .arrows").length,
          ...[window, document.getElementById("renderCanvas"), document.getElementById("dist"), document.documentElement].map((target) =>
            Object.values(getEventListeners(target)).reduce((count, list) => count + list.length, 0)),
        ])`,
        includeCommandLineAPI: true,
        returnByValue: true,
      });
      if (!result.value) throw new Error("Could not count scene and input resources");
      return result.value;
    };

    // ── The menu ──
    blocked.add("stump.glb");
    const baseline = await resources(t);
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
    check((await resources(t)) === baseline, "the menu failure releases the scene and input resources");
    for (let attempt = 2; attempt <= 5; attempt++) {
      await t.run("royale._buildSolo('stump').catch(() => null)");
      check((await resources(t)) === baseline, `failed build ${attempt} releases the scene and input resources`);
    }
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
    await t.run("royale._leaveSolo()");
    await t.until("royale.state === 'select' && !royale.fader.rtt", "the completed Stump Sumo exit to practice");
    const withSumo = JSON.parse(await resources(t));
    const released = await t.run(`(() => {
      const sumo = royale.solos.stump;
      delete royale.solos.stump;
      delete royale.soloBuilds.stump;
      sumo.dispose();
      sumo.dispose();
      return sumo.scene.isDisposed && window.sumo !== sumo;
    })()`);
    const afterDispose = JSON.parse(await resources(t));
    check(released && afterDispose.every((n, i) => n === withSumo[i] - [1, 2, 4, 5, 0, 0][i]),
      "permanent Stump Sumo disposal releases the scene, controls, replay listeners and debug reference");

    const transitions = await t.run(`(async () => {
      const run = async (disconnect, fresh) => {
        const game = Object.create(Game.prototype);
        let handlers, finish;
        const shown = [];
        game.conn = { hello: true, net: { enter(h) { handlers = h; } } }; // (watching: royale-online.js newConn)
        game._onlineError = () => {};
        game._rules = () => "";
        game._party3d = () => true;
        game.solos = {};
        game._buildSolo = () => new Promise((resolve) => (finish = resolve));
        game._onSnapshot = (snapshot) => shown.push(snapshot.k);
        game._goOnline({ t: "q" });
        game.online.latest = { k: 10, g: "stump" };
        const loading = game._onlineView("stump", game.online.latest);
        if (disconnect) game.conn = null;
        else {
          handlers.onReconnecting();
          if (fresh) game.online.latest = { k: 12, g: "stump" };
        }
        finish();
        await loading;
        return shown;
      };
      return [await run(true, false), await run(false, false), await run(false, true)];
    })()`);
    check(JSON.stringify(transitions) === "[[],[],[12]]",
      "pending online builds respect leaving and only resume from a fresh reconnect snapshot");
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
      const baseline = await resources(t);
      await t.run(`royale.pick = "vine", royale._queueNext()`);
      for (let i = 0; i < 100 && !asked["leaf.glb"]; i++) await sleep(100);
      await t.until("!(royale.soloBuilds || {}).vine", "the build ahead to fail", 30).catch(() => {});
      await sleep(500);
      const pre = await t.run(`({ next: royale.next, built: !!royale.solos.vine, pending: !!(royale.soloBuilds || {}).vine, state: royale.state, playing: royale.solo === royale.solos.stump })`);
      log(`the next game built ahead while leaf.glb fails (asked ${asked["leaf.glb"] || 0} times): ${JSON.stringify(pre)}; console: ${t.errors.join(" ; ") || "nothing"}`);
      check(!pre.built && !pre.pending && pre.playing, "the failed build ahead is let go, and Stump Sumo plays on");
      check((await resources(t)) === baseline, "the preload failure releases the scene and input resources");
      const preErrors = t.errors.splice(0);

      // ── Rematch ──
      const asked0 = asked["leaf.glb"] || 0;
      await t.run("royale.solo.onAgain(), true"); // (as the game calls it: its promise not waited on)
      await t.until("!(royale.soloBuilds || {}).vine", "the rematch's build to fail", 30).catch(() => {});
      await sleep(1000);
      const r1 = await t.run(`({ state: royale.state, mode: royale.mode, solo: royale.solo ? Object.keys(royale.solos).find((k) => royale.solos[k] === royale.solo) : null, againing: !!royale.againing })`);
      log(`on to it while leaf.glb still fails (asked ${(asked["leaf.glb"] || 0) - asked0} more times): ${JSON.stringify(r1)}; console: ${t.errors.join(" ; ") || "nothing"}`);
      await shot("rematch-failed");
      check((asked["leaf.glb"] || 0) > asked0, "the rematch tries the build again, not the failed one kept");
      check((await resources(t)) === baseline, "the rematch failure releases the scene and input resources");
      // A rematch that can't load goes back to the title, saying why; from
      // there the game can be picked again once it loads.
      await t.until("royale.state === 'title'", "the title after the failed rematch", 30).catch(() => {});
      const said = await t.run(`document.getElementById("titlemsg").textContent`);
      check(!r1.againing && /load/i.test(said), `a rematch that can't load goes back to the title, saying so ("${said}")`);
      check(await t.run("!royale.fader.rtt"), "the completed ascent releases its fade target");
      blocked.delete("leaf.glb");
      await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await sleep(300);
      await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
      await t.run(`document.querySelector('#games [data-game="vine"]').click()`);
      const went = await t.until("royale.state === 'solo' && royale.solo === royale.solos.vine", "Vine Line picked again", 30).then(
        () => true,
        () => false,
      );
      const r2 = await t.run(`({ state: royale.state, mode: royale.mode, againing: !!royale.againing, built: !!royale.solos.vine })`);
      log(`picked again once leaf.glb loads: ${JSON.stringify(r2)}`);
      await shot("rematch-again");
      check(went, "once leaf.glb loads, Vine Line can be picked and plays");
      const rematchErrors = t.errors.splice(0);
      // What the console said should be only the failed loads themselves.
      const unexpected = [...menuErrors, ...preErrors, ...rematchErrors].filter((e) => !/stump\.glb|leaf\.glb|net::ERR_FAILED|Unable to load from/.test(e));
      check(!unexpected.length, `no other errors in the console${unexpected.length ? `: ${unexpected.join(" ; ")}` : ""}`);
      const uncaught = [...menuErrors, ...preErrors, ...rematchErrors].filter((e) => /Uncaught|in promise/i.test(e));
      check(!uncaught.length, `no uncaught failures${uncaught.length ? `: ${uncaught.length}, e.g. ${uncaught[0].split("\n")[0]}` : ""}`);
    }

    t = await open("mode disposal");
    const disposalBaseline = await resources(t);
    const ids = await t.run(`[
      ...PARTY3D.list.map(({ id }) => id).filter((id) => id !== "stump"),
      "toss", "run", "ninja", "maze", "copter", "flight",
    ]`);
    for (const id of ids) {
      const disposed = await t.run(`(async () => {
        const id = ${JSON.stringify(id)};
        const Mode = PARTY3D.list.find((entry) => entry.id === id)?.Mode ||
          { toss: Toss, run: Run, ninja: Ninja, maze: Maze, copter: Copter, flight: Flight }[id];
        const mode = await Mode.create(royale.engine, royale.engine.getRenderingCanvas());
        if (id === "ninja") {
          const { style } = document.getElementById("soloHud");
          mode.enter(royale._logoBand());
          const hasArt = !!style.getPropertyValue("--strike") && !!style.getPropertyValue("--bomb");
          mode.leave();
          mode.scene.dispose();
          return hasArt && !style.getPropertyValue("--strike") && !style.getPropertyValue("--bomb") &&
            mode.scene.isDisposed && window[id] !== mode;
        }
        if (id !== "juggle") {
          mode.scene.dispose();
          return mode.scene.isDisposed && window[id] !== mode;
        }
        // An in-flight slice effect has a timer outside the scene.
        const schedule = window.setTimeout;
        const cancel = window.clearTimeout;
        let timer, cancelled = false;
        try {
          window.setTimeout = (fn, ms) => {
            const handle = schedule(fn, ms);
            if (ms === 12345) timer = handle;
            return handle;
          };
          window.clearTimeout = (handle) => {
            if (handle === timer) cancelled = true;
            cancel(handle);
          };
          const burst = mode.burst.burst({ lifetimeMs: 12345 });
          mode.scene.dispose();
          return mode.scene.isDisposed && window[id] !== mode && !!burst && !!timer && cancelled;
        } finally {
          window.setTimeout = schedule;
          window.clearTimeout = cancel;
          if (timer) cancel(timer);
        }
      })()`);
      check(disposed && (await resources(t)) === disposalBaseline, `${id} returns scene and input resources to baseline after disposal`);
    }
    const introRejected = await t.run(`(async () => {
      const loader = BABYLON.SceneLoader;
      const load = loader.LoadAssetContainerAsync;
      loader.LoadAssetContainerAsync = function (root, name, ...args) {
        if (name === "title.glb") return Promise.reject(new Error("injected Intro failure"));
        return load.call(this, root, name, ...args);
      };
      try {
        await Flight.create(royale.engine, royale.engine.getRenderingCanvas());
        return false;
      } catch (error) {
        return error.message === "injected Intro failure";
      } finally {
        loader.LoadAssetContainerAsync = load;
      }
    })()`);
    check(introRejected && (await resources(t)) === disposalBaseline, "a rejected solo intro releases both scenes");
    check(!t.errors.length, `mode disposal produces no browser errors${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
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
