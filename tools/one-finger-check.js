// One finger, no second thumb: the games that run and act at once, played
// in offline practice with a single touch point sent through Chrome (its
// Input domain, as tools/gesture-check.js), each checked against what your
// apple then did in the game's rules:
//
//   timber   run (a drag), lift, tap: a hop, and you run on through it
//            (the Stick's sticky carry), landing near full speed; then,
//            left alone, you stop
//   timber   tilt live, leaning right: it doesn't steer (a drag does)
//   royale   tilting right: a tap jumps on the run, a hold charges
//            higher; a drag never steers; a tap in the air pounds; no
//            tilt: ◀ ▶ shown, ▶ runs right
//   bigapple as royale's (its rules are Branch Climber's)
//
// No server needed. Each game's round is held before it starts (the
// others out of the way), your apple put back in its place before each.
//
//   node tools/one-finger-check.js [timber|royale|bigapple …]
//   SHOTS=dir  a picture of each game at the end

const path = require("path");
const { sleep, log, serve, chrome, tab, checker } = require("./browser");

const GAMES = process.argv.slice(2).length ? process.argv.slice(2) : ["timber", "royale", "bigapple"];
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
    await t.until(`royale.mode === "${id}" && royale.solo?.state === "play" && royale.solo.stick.on`, `${id} practice, your apple down`, 60);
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
      await t.until(`royale.mode === "bigapple" && royale.solo?.state === "play" && royale.solo.stick.on`, "Big Apple practice, the round on", 60);
    },
    // The Big Apple resting where it is, the others idle off to the right
    // on the ground.
    hold: `(() => {
      const r = royale.solo.round;
      r._nextAttack = function () { this.attack = { ...this.attack, kind: "rest", t0: this.t, x0: this.attack.x1, f0: this.attack.f1, n: 0, tele: 0, rest: 1e9, v: 0 }; };
      r._nextAttack();
      r.apples.slice(1).forEach((a, i) => Object.assign(a, { bot: false, x: 9 + 0.2 * i, y: 5, vx: 0, vy: 0, grounded: false }));
      return true;
    })()`,
    trace: `(() => {
      const r = royale.solo.round;
      window.__trace = [];
      const step = r.step;
      r.step = function (...a) { const out = step.apply(this, a); const c = r.apples[0]; __trace.push({ x: c.x, y: c.y, vy: c.vy, v: Math.abs(c.vx), vx: c.vx, grounded: c.grounded, pounding: c.pounding, jump: !c.grounded }); return out; };
      return true;
    })()`,
  },
};

const HOME = {
  timber: `(() => { const a = royale.solo.round.apples[0]; Object.assign(a, { x: -12, z: 0, vx: 0, vz: 0, y: 0, vy: 0, grounded: true, want: Infinity }); return true; })()`,
  royale: `(() => { const c = royale.views[royale.humanIdx].core; c.x = -12; return c.grounded; })()`,
  bigapple: `(() => { const a = royale.solo.round.apples[0]; if (a.y > 1.2) Object.assign(a, { y: 1.2, vy: 0, grounded: false, standingBranch: null }); a.x = -10; return a.grounded && a.y < 1; })()`,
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
      try {
        await G.open(t);
      } catch (error) {
        throw new Error(`${error.message}${t.errors.length ? `; browser errors: ${t.errors.join(" ; ")}` : ""}`);
      }
      await t.run(G.hold);
      if (game === "royale") {
        check(await t.run(`(() => {
          const pill = document.getElementById("netState");
          pill.focus();
          return pill.disabled && document.activeElement !== pill;
        })()`), "royale: the practice status is disabled and cannot receive focus");
      }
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
        // Tilt never steers it (steered every way: a drag does).
        await t.run("Tilt.on = true, Tilt.x = 1, Tilt.y = 0, Tilt.heard = 1e15");
        const tilt = await play("tilt right, tap", () => finger(t, mid, [{ hold: 80 }]), 900);
        await t.run("Tilt.on = false, Tilt.x = 0, Tilt.heard = -Infinity");
        check(Math.max(...tilt.map((s) => s.v)) < 0.5, `timber: tilting doesn't steer (fastest ${Math.max(...tilt.map((s) => s.v)).toFixed(1)} u/s)`);
      }

      if (game === "royale" || game === "bigapple") {
        // Tilt live, leaning right: it runs; a finger anywhere is Space.
        await t.run("Tilt.on = true, Tilt.x = 1, Tilt.y = 0, Tilt.heard = 1e15");
        const tap = await play("tilt right, tap", async () => {
          await sleep(400);
          await finger(t, mid, [{ hold: 60 }]);
        }, 1400);
        const lt = landing(tap);
        check(!!lt, `${game}: tilting, a tap jumps`);
        if (lt) check(tap.slice(lt.at + 2, lt.at + 25).every((s) => s.vx > 5), `${game}: …and runs on in the air (slowest ${Math.min(...tap.slice(lt.at + 2, lt.at + 25).map((s) => s.vx)).toFixed(1)} u/s)`);
        const charge = await play("tilt right, hold, let go", async () => {
          await sleep(400);
          await finger(t, mid, [{ hold: 700 }]);
        }, 2400);
        const top = Math.max(...charge.map((s) => s.vy));
        check(top > 12 * 1.3, `${game}: a hold charges and launches higher (${top.toFixed(1)} up, a plain jump's 12)`);
        await t.run("Tilt.x = 0");
        const drag = await play("tilt level: drag", () => finger(t, mid, [run, { hold: 400 }]), 300);
        check(Math.max(...drag.map((s) => s.v)) < 0.5, `${game}: a drag never steers (fastest ${Math.max(...drag.map((s) => s.v)).toFixed(1)} u/s)`);
        check(!(await t.run(`document.querySelector(".arrows.on") !== null`)), `${game}: no ◀ ▶ with tilt live`);
        const pound = await play("tap, tap in the air", () => finger(t, mid, [{ hold: 60 }, { up: 250 }, { hold: 60 }]), 1200);
        check(pound.some((s) => s.pounding), `${game}: a tap in the air pounds`);
        // No tilt: ◀ ▶ steer.
        await t.run("Tilt.on = false, Tilt.heard = -Infinity");
        await t.until(`document.querySelector(".arrows.on") !== null`, "◀ ▶ shown without tilt", 5);
        const right = await t.middle(".arrows.on b + b");
        const arrow = await play("hold ▶", () => finger(t, right, [{ hold: 600 }]), 200);
        check(Math.max(...arrow.map((s) => s.vx)) > 5 && !arrow.some((s) => s.jump), `${game}: ▶ runs right, and isn't the button (fastest ${Math.max(...arrow.map((s) => s.vx)).toFixed(1)} u/s)`);
      }

      if (SHOTS) await t.shot(path.join(SHOTS, `one-finger-${game}.png`));
      if (game === "royale") {
        await t.run(`(() => {
          Tilt.on = true;
          Tilt.heard = 1e15;
          Tilt.x = 1;
          Tilt.y = 1;
        })()`);
        await t.until("!document.getElementById('tiltReset').hidden", "Reset tilt shown with live tilt");
        await finger(t, await t.middle("#tiltReset"), [{ hold: 60 }]);
        check(await t.run("Tilt.x === 0 && Tilt.y === 0"), "royale: Reset tilt centres both axes");
        await t.run(`void Object.defineProperty(royale, "lobbyTimer", { value: 0, writable: true })`);
        await t.until("royale.state === 'playing'", "Branch Climber active match");
        check(await t.run("!royale.menuBtn.hidden"), "royale: Menu stays visible during play");
        await finger(t, await t.middle("#menuBtn"), [{ hold: 60 }]);
        await t.until("royale.state === 'select'", "Menu returns to the game picker during play");
      }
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
