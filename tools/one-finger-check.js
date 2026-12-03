// One finger, no second thumb: the games that run and act at once, played
// in offline practice with a single touch point sent through Chrome (its
// Input domain, as tools/gesture-check.js), each checked against what your
// apple then did in the game's rules:
//
//   timber   run (a drag), lift, tap: a hop, and you run on through it
//            (the Stick's sticky carry), landing near full speed; then,
//            left alone, you stop
//   timber   tilt steering (Tilt on, leaning right): a tap hops and the
//            run never stops (a still finger leaves the tilt be)
//   royale   run, and flick up without lifting: a jump, the run going on
//            as it was
//   royale   run, lift, tap: a jump on the run
//   royale   run, lift, come back down and hold, let go: a charged jump
//            that goes on the way you ran
//   bunch    shuffle, lift, tap: a lunge the way you went
//   royale   run, stop (back to the middle) and hold, let go: a charged jump
//   royale   run, pull down and hold, back up a little: a high jump on the run
//   royale   tilt live: a drag doesn't steer; a flick up still jumps
//   royale   flick up, then a tap in the air just before landing: no
//            pound, a jump as it lands
//   bigapple as royale's (its rules are Branch Climber's), and a flick
//            down in the air pounds
//
// No server needed. Each game's round is held before it starts (the
// others out of the way), your apple put back in its place before each.
//
//   node tools/one-finger-check.js [timber|royale|bunch …]
//   SHOTS=dir  a picture of each game at the end

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const GAMES = process.argv.slice(2).length ? process.argv.slice(2) : ["timber", "royale", "bunch", "bigapple"];
const SHOTS = process.env.SHOTS;

// A single finger's strokes in legs ({ dx, dy, ms, steps }, or { up: ms }
// lifted that long, or { down: true } put back down where it was),
// each event sent at its time (as tools/browser.js's stroke).
async function finger(t, { x, y }, list) {
  const sent = [];
  const start = Date.now();
  let ms = 0;
  const when = async (fn) => {
    await sleep(Math.max(0, start + ms - Date.now()));
    sent.push(fn());
  };
  const touch = (type, p) => () => t.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] : [] });
  let p = { x, y };
  await when(touch("touchStart", p));
  for (const leg of list) {
    if (leg.up !== undefined) {
      await when(touch("touchEnd"));
      ms += leg.up;
      await when(touch("touchStart", p));
      continue;
    }
    if (leg.hold) {
      ms += leg.hold;
      continue;
    }
    const from = p, t0 = ms;
    for (let i = 1; i <= leg.steps; i++) {
      p = { x: from.x + (leg.dx * i) / leg.steps, y: from.y + (leg.dy * i) / leg.steps };
      ms = t0 + (leg.ms * i) / leg.steps;
      await when(touch("touchMove", p));
    }
  }
  await when(touch("touchEnd"));
  await Promise.all(sent);
}

// Per game: how to get to it, hold it, find your apple, and its trace
// (your apple each rules step: { x, z, y, v (across the ground), ... }).
const PARTY = (id, hold) => ({
  open: async (t) => {
    await t.run(`document.querySelector('#games [data-game="${id}"]').click()`);
    await t.until(`royale.solo && royale.solo.round && royale.solo.stick.on`, `${id} practice, your apple down`, 60);
  },
  hold,
  trace: `(() => {
    const r = royale.solo.round;
    window.__trace = [];
    const step = r.step, lobby = r.lobby;
    const rec = () => { const a = r.apples.find((a) => a.who === 0) || r.apples[0]; __trace.push({ x: a.x, z: a.z, y: a.y || 0, v: Math.hypot(a.vx, a.vz), state: a.state, fx: a.fx, fz: a.fz, jump: !a.grounded && a.y > 0 }); };
    r.step = function (...a) { const out = step.apply(this, a); rec(); return out; };
    if (lobby) r.lobby = function (...a) { const out = lobby.apply(this, a); rec(); return out; };
    return true;
  })()`,
});

const GAME = {
  timber: PARTY(
    "timber",
    `(() => {
      const r = royale.solo.round;
      r.count = Infinity; // (the round never starting: no trees)
      for (const a of r.apples.slice(1)) a.alive = false;
      return true;
    })()`,
  ),
  bunch: PARTY(
    "bunch",
    `(() => {
      const s = royale.solo, r = s.round;
      Object.defineProperty(s, "lobbyT", { get: () => 4, set() {}, configurable: true });
      return true;
    })()`,
  ),
  royale: {
    open: async (t) => {
      await t.run(`document.querySelector('#games [data-game="royale"]').click()`);
      await t.until(`royale.state === "lobby" && !royale.descent && royale.input.stick.on`, "Branch Climber practice, your apple down", 60);
    },
    hold: `(() => {
      Object.defineProperty(royale, "lobbyTimer", { get: () => 4, set() {}, configurable: true });
      royale.brains = royale.brains.map((b) => b && (() => ({ move: 0, button: false })));
      royale.views.forEach((v, i) => i !== royale.humanIdx && (v.core.x = 16 + 1.5 * i)); // (the others off to the right, out of the way)
      return true;
    })()`,
    trace: `(() => {
      const r = royale.round;
      window.__trace = [];
      const step = r.step;
      r.step = function (...a) { const out = step.apply(this, a); const c = royale.views[royale.humanIdx].core; __trace.push({ x: c.x, y: c.y, vy: c.vy, v: Math.abs(c.vx), vx: c.vx, grounded: c.grounded, charge: c.charge, pounding: c.pounding, jump: !c.grounded }); return out; };
      return true;
    })()`,
  },
  bigapple: {
    open: async (t) => {
      await t.run(`document.querySelector('#games [data-game="bigapple"]').click()`);
      await t.until(`window.bigApple && bigApple.state === "play" && bigApple.stick.on`, "Big Apple practice, the round on", 60);
    },
    // The Big Apple resting where it is, the others idle off to the right
    // on the ground.
    hold: `(() => {
      const r = bigApple.round;
      r._nextAttack = function () { this.attack = { ...this.attack, kind: "rest", t0: this.t, x0: this.attack.x1, f0: this.attack.f1, n: 0, tele: 0, rest: 1e9, v: 0 }; };
      r._nextAttack();
      r.apples.slice(1).forEach((a, i) => Object.assign(a, { bot: false, x: 9 + 0.2 * i, y: 5, vx: 0, vy: 0, grounded: false }));
      return true;
    })()`,
    trace: `(() => {
      const r = bigApple.round;
      window.__trace = [];
      const step = r.step;
      r.step = function (...a) { const out = step.apply(this, a); const c = r.apples[0]; __trace.push({ x: c.x, y: c.y, vy: c.vy, v: Math.abs(c.vx), vx: c.vx, grounded: c.grounded, pounding: c.pounding, jump: !c.grounded }); return out; };
      return true;
    })()`,
  },
};

const HOME = {
  timber: `(() => { const a = royale.solo.round.apples[0]; Object.assign(a, { x: -12, z: 0, vx: 0, vz: 0, y: 0, vy: 0, grounded: true, want: Infinity }); return true; })()`,
  bunch: `(() => { const a = royale.solo.round.apples.find((a) => a.who === 0); Object.assign(a, { x: -4, z: 0, vx: 0, vz: 0 }); return true; })()`,
  royale: `(() => { const c = royale.views[royale.humanIdx].core; c.x = -12; return c.grounded; })()`,
  bigapple: `(() => { const a = bigApple.round.apples[0]; if (a.y > 1.2) Object.assign(a, { y: 1.2, vy: 0, grounded: false, standingBranch: null }); a.x = -10; return a.grounded && a.y < 1; })()`,
};

(async () => {
  const server = await serve();
  const browser = await chrome();
  const { failed, check } = checker();
  const page = `http://127.0.0.1:${server.address().port}/index.html`;
  try {
    for (const game of GAMES) {
      const G = GAME[game];
      const t = await tab(browser, `${game} touch`, { width: 400, height: 640, touch: true, mobile: true }); // (a phone's, and quick to draw: each touch waits on a frame)
      await t.open(page);
      await t.until("window.royale && royale.state === 'title'", "the title");
      await t.run(`document.querySelector('#title [data-act="multi"]').click()`);
      await t.run(`document.querySelector('#games [data-game="practice"]').click()`);
      await G.open(t);
      await t.run(G.hold);
      await t.run(G.trace);
      const mid = await t.middle("#renderCanvas");
      // A gesture from rest, and your apple's trace through it.
      const play = async (what, act, wait = 900) => {
        await sleep(900); // (past any carry on from the last)
        await t.until(HOME[game], "your apple home, on the ground", 10);
        await sleep(300);
        await t.run("__trace.length = 0");
        await act();
        await sleep(wait);
        const tr = await t.run("__trace.slice()");
        log(`${game}, ${what}: ${tr.length} steps, ${tr.filter((s) => s.jump).length} in the air, max speed ${Math.max(...tr.map((s) => s.v)).toFixed(1)}, end speed ${tr[tr.length - 1].v.toFixed(1)}`);
        return tr;
      };
      // Speed across the ground as it comes down from its first jump; and
      // how far it went in the air.
      const landing = (tr) => {
        const i0 = tr.findIndex((s) => s.jump);
        const i1 = i0 < 0 ? -1 : tr.findIndex((s, i) => i > i0 && !s.jump);
        return i1 < 0 ? null : { v: tr[i1 - 1].v, air: Math.hypot(tr[i1].x - tr[i0].x, (tr[i1].z || 0) - (tr[i0].z || 0)), at: i0, vAt: tr[Math.max(0, i0 - 1)].v };
      };
      const run = { dx: 70, dy: 0, ms: 150, steps: 5 };

      if (game === "timber") {
        const SPEED = 15;
        const hop = await play("run, lift, tap", () => finger(t, mid, [run, { hold: 450 }, { up: 70 }, { hold: 80 }]), 1600);
        const l = landing(hop);
        check(!!l, `timber: one finger run, lift and tap hops`);
        if (l) {
          check(l.v > 0.75 * SPEED, `timber: …and lands still running (${l.v.toFixed(1)} of ${SPEED} u/s; took off at ${l.vAt.toFixed(1)})`);
          check(l.air > 8, `timber: …a long hop on the run (${l.air.toFixed(1)} u in the air)`);
        }
        check(hop[hop.length - 1].v < 0.5, `timber: left alone after, it stops (${hop[hop.length - 1].v.toFixed(2)} u/s)`);
        // Tilt: steered by leaning right, a finger only taps.
        await t.run("Tilt.on = true, Tilt.x = 1, Tilt.y = 0");
        const tilt = await play("tilt right, tap", async () => {
          await sleep(600);
          await finger(t, mid, [{ hold: 80 }]);
          await sleep(800);
          await t.run("Tilt.on = false, Tilt.x = 0");
        }, 300);
        const tl = landing(tilt);
        const run0 = tilt.findIndex((s) => s.v > 0.95 * SPEED);
        const tl1 = tl ? tl.at + tilt.slice(tl.at).findIndex((s) => !s.jump) : 0;
        const slowest = Math.min(...tilt.slice(run0, tl1 + 1).map((s) => s.v));
        check(!!tl && run0 >= 0 && slowest > 0.9 * SPEED, `timber: tilting, a tap hops and the run never slows (slowest ${slowest.toFixed(1)} u/s once running)`);
      }

      if (game === "royale" || game === "bigapple") {
        const flick = await play("run, flick up without lifting", () => finger(t, mid, [run, { hold: 300 }, { dx: 0, dy: -60, ms: 50, steps: 3 }, { hold: 1000 }]), 300);
        const lf = landing(flick);
        check(!!lf, `${game}: a flick up mid-drag jumps`);
        if (lf) check(flick.slice(lf.at - 5, lf.at + 40).every((s) => s.vx > 6), `${game}: …and runs on as it was, through the jump (slowest ${Math.min(...flick.slice(lf.at - 5, lf.at + 40).map((s) => s.vx)).toFixed(1)} u/s)`);
        const tap = await play("run, lift, tap", () => finger(t, mid, [run, { hold: 300 }, { up: 70 }, { hold: 80 }]), 1700);
        const lt = landing(tap);
        check(!!lt, `${game}: run, lift and tap jumps`);
        if (lt) check(tap.slice(lt.at + 2, lt.at + 25).every((s) => s.vx > 5), `${game}: …and runs on in the air (slowest ${Math.min(...tap.slice(lt.at + 2, lt.at + 25).map((s) => s.vx)).toFixed(1)} u/s)`);
        const charge = await play("run, lift, hold, let go", () => finger(t, mid, [run, { hold: 300 }, { up: 70 }, { hold: 700 }]), 2000);
        const lc = landing(charge);
        const top = Math.max(...charge.map((s) => s.vy));
        check(!!lc && top > 12 * 1.3, `${game}: a hold charges and launches higher (${top.toFixed(1)} up, a plain jump's 12)`);
        if (lc) check(charge.slice(lc.at + 2, lc.at + 25).every((s) => s.vx > 5), `${game}: …and goes on the way you ran (slowest ${Math.min(...charge.slice(lc.at + 2, lc.at + 25).map((s) => s.vx)).toFixed(1)} u/s in the air)`);
        const stop = await play("run, stop, hold, let go", () => finger(t, mid, [run, { hold: 300 }, { dx: -56, dy: 0, ms: 150, steps: 5 }, { hold: 1000 }]), 2000); // (back STICK_R: the stick followed the finger past it)
        const ts = Math.max(...stop.map((s) => s.vy));
        check(!!landing(stop) && ts > 12 * 1.3, `${game}: a drag stopped and held charges (${ts.toFixed(1)} up, a plain jump's 12)`);
        const pull = await play("run, pull down, hold, back up", () => finger(t, mid, [run, { hold: 200 }, { dx: 0, dy: 60, ms: 100, steps: 4 }, { hold: 700 }, { dx: 0, dy: -20, ms: 40, steps: 2 }, { hold: 900 }]), 1500);
        const lp = landing(pull);
        const pt = Math.max(...pull.map((s) => s.vy));
        check(!!lp && pt > 12 * 1.4, `${game}: a pull down mid-run, held, let go, launches high (${pt.toFixed(1)} up, a plain jump's 12)`);
        if (lp) check(pull.slice(lp.at - 20, lp.at).every((s) => Math.abs(s.vx) < 0.05), `${game}: …standing still while it charges`);
        if (lp) check(pull.slice(lp.at + 2, lp.at + 25).every((s) => s.vx > 5), `${game}: …and on the way it ran, in the air`);
        const regrip = await play("flick up, tap in the air", () => finger(t, mid, [{ dx: 0, dy: -60, ms: 50, steps: 3 }, { hold: 1000 }, { up: 60 }, { hold: 60 }]), 1800);
        const hops = regrip.filter((s, i) => i && s.jump && !regrip[i - 1].jump).length;
        check(!regrip.some((s) => s.pounding), `${game}: a tap in the air doesn't pound`);
        check(hops === 2, `${game}: …it jumps again as it lands (${hops} jumps)`);
        // Tilt live (and level): a drag doesn't steer, a flick up still jumps.
        await t.run("Tilt.on = true, Tilt.x = Tilt.y = 0, Tilt.heard = 1e15");
        const tilted = await play("tilt live: drag, flick up", () => finger(t, mid, [run, { hold: 300 }, { dx: 0, dy: -60, ms: 50, steps: 3 }, { hold: 300 }]), 1500);
        await t.run("Tilt.on = false, Tilt.heard = -Infinity");
        check(Math.max(...tilted.map((s) => s.v)) < 0.1, `${game}: with tilt live a drag doesn't steer (fastest ${Math.max(...tilted.map((s) => s.v)).toFixed(1)} u/s)`);
        check(!!landing(tilted), `${game}: …and a flick up still jumps`);
        if (game === "bigapple") {
          const pound = await play("flick up, then down in the air", () => finger(t, mid, [{ dx: 0, dy: -60, ms: 50, steps: 3 }, { hold: 250 }, { dx: 0, dy: 120, ms: 60, steps: 3 }]), 1200);
          check(pound.some((s) => s.pounding), `bigapple: a flick down in the air pounds`);
        }
      }

      if (game === "bunch") {
        const lunge = await play("shuffle, lift, tap", () => finger(t, mid, [run, { hold: 300 }, { up: 70 }, { hold: 80 }]), 600);
        const d = lunge.find((s) => s.state === "dash");
        check(!!d, `bunch: shuffle, lift and tap lunges`);
        if (d) check(d.fx > 0.8, `bunch: …the way you went (facing x ${d.fx.toFixed(2)})`);
      }

      if (SHOTS) await t.shot(path.join(SHOTS, `one-finger-${game}.png`));
      check(!t.errors.length, `${game}: no errors in the console${t.errors.length ? `: ${t.errors.join(" ; ")}` : ""}`);
      await t.send("Page.close").catch(() => {});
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
