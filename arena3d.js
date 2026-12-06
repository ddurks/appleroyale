// What the 3D party games share (modes/*.js): where they sign up for Apple
// Royale's lobby to pick, and their controls.
//
//   PARTY3D.add({ id, name, Mode, Rules, online })   a game for Apple
//       Royale's lobby to pick. Mode is built as the solo games are
//       (royale.js _playSolo): Mode.create(engine, canvas) → { scene, camera,
//       quality, enter(band), leave(), out(dt, f), frame(dt, over),
//       resize?() }. royale.js sets onAgain on it: when a round's over, "play
//       again" calls that instead (on to the next game: royale.js _again).
//       leave() stops play, but out() can still draw the scene during the
//       exit. After that transition, disposing the scene also unbinds its
//       party-game input listeners.
//       Rules: its rules (what it exports in node). online: its part of
//       playing online, for a game the server runs (online3d.js says what's
//       in it; README, "Putting a game online"). Online, royale.js sets
//       `online` on the Mode (an Online3D): its frame then shows the server's
//       round (online.update(dt)), with online.status() for its status line.
//   PARTY3D.list                            the games signed up, in order
//   PARTY3D.T, PARTY3D.BURST                timings and the slice burst they share
//   Stick                                   the controls: one thumb on the whole
//       screen (Royale's too), drag to move, tap, hold, flick
//   Tilt                                    steering by leaning the phone, if chosen
//   NameTags                                each apple's name under it, as in Royale
//   Puffs                                   rings of dust spreading on the ground
//   CamFx                                   the camera coming in from the sky, shaken, jolted
//   fitRadius, fitPoints                    how far back a camera goes to fit the play
//   showBanner(text, how)                   Royale's big words mid-screen (index.html
//       #banner); `how` for a game's what-to-do: its name, then a line or
//       two, on a green card (#howto) a tap hides
//   wonWords(who)                           the end of a round, in every game alike:
//       "<who> wins — tap to play again" (R on a keyboard); "you win"
//       brings out the trophy instead (PARTY3D.won)
//   chargeRing(a, camera, at)               a charge jump's charge round your apple,
//       in every game with one (Branch Climber, its lobby, the clouds, Big Apple)
//
// Needs common.js and logo.js.

function bindPartyReplay(mode) {
  const options = sceneInputOptions(mode.scene);
  mode.canvas.addEventListener("pointerdown", () => mode._again(), options);
  window.addEventListener("keydown", (e) => e.code === "KeyR" && mode._again(), options);
}

(function () {
  "use strict";

  const list = [];
  // The games' timings, alike in each (PARTY3D.T).
  const T = {
    LOBBY_TIME: 8, // seconds as yourselves before the round (royale.js's)
    GO_T: 0.6, // "go!" up this long as it starts (royale.js GO_BANNER_TIME)
    FALL_IN: 1.1, // seconds of the camera tipping down from the sky, coming in
    OVER_WAIT: 1, // before a tap plays again
    HOW_GONE: 1.5, // the what-to-do card put away this long before a round starts
  };

  // ─── Stick ───────────────────────────────────────────────────────────
  // The controls every game in the tree has (Royale's too: royale.js
  // InputManager). The whole game view is the pad: a drag steers; in a
  // game steered only across (`arrows`), tilt does on a phone (Tilt below),
  // or where it can't, ◀ ▶.
  //   drag    a finger down anywhere, then moved: a stick from where it
  //           landed (STICK_R pixels for full speed; dragged on past that,
  //           the stick comes along behind it, so turning back is never a
  //           long way). Lift and come back down within CARRY_T and it
  //           carries on as it was, so a tap between drags doesn't stop you.
  //           Nothing under STICK_DEAD, then up to full on a gentle curve.
  //   tap     quick and still: the button, pressed once (a jump). A tap
  //           that came down carrying a drag on keeps steering that way
  //           STICKY_T after it lifts (or till a finger's down again): one
  //           thumb lifts from a run to tap a jump, and runs on through it.
  //   arrows  with `arrows` on (a game steered only across, one button: the
  //           keyboard's, on glass): a finger anywhere on the view is the
  //           button, held till it lifts, and never steers. Without tilt,
  //           ◀ ▶ in the bottom left corner steer, one pad a thumb slides
  //           across.
  //   swipe  with `swipe` on, a finger lifted while still moving fast (a
  //          flick: from where it landed, or off the end of a drag, so one
  //          thumb steers and lunges) sends the flick's direction and
  //          length as one button step, with a buzz; a finger slowing to
  //          lift (letting go, a re-grip) doesn't, and nothing carries on
  //          after a flick. Space and taps do not act.
  // A second finger taps the same while the first steers. Drawn: a faint
  // ring where a drag's stick is, the knob under the thumb, and a ripple
  // where a tap lands; a charge or wind-up is drawn on the apple, by its
  // game. With tilt steering, a finger only acts, with TILT_SLOP to wander
  // and still be still. On a keyboard, WASD or the arrows, and Space. new Stick(canvas,
  // { swipe, minHold, arrows }): minHold, seconds the button stays down at
  // the least once pressed (a tap's too). read() → { x, y, button }: x
  // right, y up the screen (away from the camera), each -1..1, length at
  // most 1.

  const STICK_R = 56; // CSS pixels from where the finger landed to full tilt
  const STICK_DEAD = 0.12;
  const SLOP = 10; // pixels a finger can wander and still be still (a tap)
  const TILT_SLOP = 24; // …with tilt steering (a finger never steers then)
  const TAP_T = 0.3; // seconds: lifted sooner (and still), a tap
  const SWIPE_MIN = 24; // CSS pixels
  const SWIPE_FULL = 120;
  const SWIPE_T = 0.24; // seconds of a stroke looked back on for a swipe
  const SWIPE_V = 400; // CSS pixels a second, at least, to the finger lifting: a swipe, not steering
  const CARRY_T = 0.25; // seconds after a drag lifts that a finger coming down carries it on
  const STICKY_T = 0.7; // seconds a tap that was steering keeps steering once it lifts (a jump's time in the air)
  const STICK_EXP = 1.3; // the response past the dead zone: finer at a crawl, full at STICK_R
  const now = () => performance.now() / 1000;
  const stamp = (e) => (Math.abs(e.timeStamp / 1000 - now()) < 1 ? e.timeStamp / 1000 : now()); // when the finger got there
  const buzz = (ms) => navigator.vibrate?.(ms); // a tick under the thumb, where a phone can
  const touchQuery = matchMedia("(hover: none) and (pointer: coarse)"); // (it keeps itself up to date: asked once, not each frame)
  const isTouch = () => touchQuery.matches;
  // A finger's offset in pixels → the stick: nothing inside STICK_DEAD, then
  // from 0 (not a jump to STICK_DEAD) up to 1 at STICK_R on a mild curve.
  const shape = (dx, dy) => {
    const len = Math.hypot(dx, dy) / STICK_R;
    if (len < STICK_DEAD) return { x: 0, y: 0 };
    const out = Math.min(1, (len - STICK_DEAD) / (1 - STICK_DEAD)) ** STICK_EXP / len;
    return { x: (dx / STICK_R) * out, y: (-dy / STICK_R) * out };
  };
  const moving = (dx, dy) => Math.hypot(dx, dy) >= STICK_DEAD * STICK_R;

  class Stick {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.opts = opts;
      this.on = false; // only while its game is being played
      this.keys = new Set();
      this.fingers = new Map(); // pointer id → { x0, y0, x, y, t0, kind: "new" | "drag", trail, carried }
      this.move = null; // the finger steering, with its stick's middle (ox, oy)
      this.carry = null; // { x, y, t, keep }: the stick as the last drag let go (keep: a tap's, steering on STICKY_T)
      this.pulse = false; // a tap (or with `arrows`, a press), till it's read
      this.swipe = null;
      this.downAt = -Infinity; // when the button last went down (minHold)
      // The stick, drawn where the finger is: a ring, and a knob in it.
      this.ring = document.createElement("div");
      this.ring.className = "stick";
      this.ring.innerHTML = "<i></i>";
      document.body.appendChild(this.ring);
      // A tap's ripple.
      this.dot = document.createElement("div");
      this.dot.className = "tapDot";
      document.body.appendChild(this.dot);
      this.listeners = new AbortController();
      const options = { signal: this.listeners.signal };
      if (opts.arrows) this._arrows();

      const local = (e) => {
        const r = canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };
      canvas.addEventListener("pointerdown", (e) => {
        if (!this.on || (e.pointerType === "mouse" && e.button !== 0)) return;
        e.preventDefault();
        try {
          canvas.setPointerCapture(e.pointerId); // its moves keep coming here, off the edge too
        } catch {}
        const p = local(e);
        const t = now();
        const f = { x0: p.x, y0: p.y, x: p.x, y: p.y, t0: t, kind: "new", trail: [{ t: stamp(e), x: p.x, y: p.y }] };
        this.fingers.set(e.pointerId, f);
        if (this.opts.arrows) {
          this.pulse = true; // (so a tap shorter than a step still counts)
          buzz(8);
        } else if (!this.move) {
          this.move = f;
          const c = this.carry && t - this.carry.t < (this.carry.keep ? STICKY_T : CARRY_T) ? this.carry : null;
          f.carried = !!c;
          f.ox = p.x - (c ? c.x : 0);
          f.oy = p.y - (c ? c.y : 0);
        }
        this.carry = null;
        this._draw();
      }, options);
      canvas.addEventListener("pointermove", (e) => {
        const f = this.fingers.get(e.pointerId);
        if (!f) return;
        const p = local(e);
        const t = stamp(e);
        f.x = p.x;
        f.y = p.y;
        f.trail.push({ t, x: p.x, y: p.y });
        while (f.trail.length > 2 && f.trail[1].t < t - SWIPE_T) f.trail.shift();
        if (f.kind === "new" && Math.hypot(p.x - f.x0, p.y - f.y0) > (this.tilt ? TILT_SLOP : SLOP)) f.kind = "drag";
        // Past full tilt, the stick follows the finger.
        const len = Math.hypot(p.x - f.ox, p.y - f.oy);
        if (f === this.move && len > STICK_R) {
          f.ox = p.x - ((p.x - f.ox) * STICK_R) / len;
          f.oy = p.y - ((p.y - f.oy) * STICK_R) / len;
        }
        this._draw();
      }, options);
      const up = (e) => {
        const f = this.fingers.get(e.pointerId);
        if (!f) return;
        this.fingers.delete(e.pointerId);
        const t = now();
        let swiped = false;
        if (this.opts.swipe && e.type === "pointerup") {
          // The stroke it was still moving fast in, back from where it
          // lifted (each step at least half SWIPE_V), fast enough to the lift.
          const p = local(e);
          const tr = f.trail;
          let s = tr.length - 1;
          while (s > 0 && Math.hypot(tr[s].x - tr[s - 1].x, tr[s].y - tr[s - 1].y) >= (SWIPE_V / 2) * (tr[s].t - tr[s - 1].t)) s--;
          const dx = p.x - tr[s].x, dy = tr[s].y - p.y;
          const length = Math.hypot(dx, dy);
          if (length >= SWIPE_MIN && length >= SWIPE_V * (stamp(e) - tr[s].t)) {
            const power = Math.min(1, length / SWIPE_FULL);
            this.swipe = { x: dx * power / length, y: dy * power / length, button: true };
            swiped = true;
            buzz(10);
            this._ripple(f);
          }
        }
        const tapped = !this.opts.swipe && !this.opts.arrows && e.type === "pointerup" && f.kind === "new" && t - f.t0 < TAP_T;
        if (tapped) {
          this.pulse = true;
          this.downAt = t;
          buzz(8);
          this._ripple(f);
        }
        if (f === this.move) {
          // A drag let go carries on if a finger's soon back; a tap that was
          // steering steers on (through the jump it made).
          const x = f.x - f.ox, y = f.y - f.oy;
          const keep = tapped && f.carried;
          this.carry = !swiped && moving(x, y) && (keep || f.kind === "drag" || f.carried) ? { x, y, t, keep } : null;
          this.move = null;
        }
        this._draw();
      };
      canvas.addEventListener("pointerup", up, options);
      canvas.addEventListener("pointercancel", up, options);
      window.addEventListener("keydown", (e) => {
        if (this.on && !(e.target && e.target.tagName === "INPUT")) this.keys.add(e.code);
      }, options);
      window.addEventListener("keyup", (e) => this.keys.delete(e.code), options);
      window.addEventListener("blur", () => this.keys.clear(), options);
    }

    // ◀ ▶, bottom left (`arrows`, without tilt): one pad, the side of its
    // middle a thumb is on the way it steers, slid across without lifting.
    _arrows() {
      const options = { signal: this.listeners.signal };
      this.pad = document.createElement("div");
      this.pad.className = "arrows";
      this.pad.innerHTML = '<b aria-label="Move left">◀</b><b aria-label="Move right">▶</b>';
      document.body.appendChild(this.pad);
      this.arrowX = 0;
      const pads = new Map(); // pointer id → -1 | 1
      const set = () => {
        const sides = [...pads.values()];
        this.arrowX = sides.length ? sides[sides.length - 1] : 0; // the latest finger's
        [...this.pad.children].forEach((b, i) => b.classList.toggle("down", sides.includes(i ? 1 : -1)));
      };
      const side = (e) => {
        const r = this.pad.getBoundingClientRect();
        return e.clientX < r.left + r.width / 2 ? -1 : 1;
      };
      this.pad.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        try {
          this.pad.setPointerCapture(e.pointerId);
        } catch {}
        pads.set(e.pointerId, side(e));
        buzz(6);
        set();
      }, options);
      this.pad.addEventListener("pointermove", (e) => {
        if (!pads.has(e.pointerId) || pads.get(e.pointerId) === side(e)) return;
        pads.set(e.pointerId, side(e));
        buzz(6);
        set();
      }, options);
      const off = (e) => pads.delete(e.pointerId) && set();
      this.pad.addEventListener("pointerup", off, options);
      this.pad.addEventListener("pointercancel", off, options);
      this._unpad = () => (pads.clear(), set());
    }

    dispose() {
      this.enable(false);
      this.listeners.abort();
      this.ring.remove();
      this.dot.remove();
      this.pad?.remove();
    }

    // On while its game is played (tilt steering from how the phone's held
    // now); off, it lets go of everything.
    enable(on) {
      if (on && !this.on) Tilt.calibrate();
      this.on = !!on;
      if (!on) {
        this.keys.clear();
        this.fingers.clear();
        this.move = this.carry = null;
        this.pulse = false;
        this.swipe = null;
        this.downAt = -Infinity;
        if (this._unpad) this._unpad();
      }
      this._draw();
    }

    read() {
      if (this.swipe) {
        const swipe = this.swipe;
        this.swipe = null;
        return swipe;
      }
      const k = (...codes) => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
      let x = k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft");
      let y = this.opts.arrows ? 0 : k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown");
      const m = this.move;
      const c = this.carry;
      if (this.pad) {
        this._drawPad();
        if (!x && !this.tilt) x = this.arrowX;
      }
      // The finger steering (a drag, or carrying one on); else a tap's way,
      // kept a while; else the keys (or ◀ ▶); else the tilt.
      const s = this.tilt ? null : m && this._steers(m) ? shape(m.x - m.ox, m.y - m.oy) : !m && c && c.keep && now() - c.t < STICKY_T ? shape(c.x, c.y) : null;
      if (s && (s.x || s.y)) ({ x, y } = s);
      else if (!x && this.tilt && Math.abs(Tilt.x) >= STICK_DEAD) x = Tilt.x;
      const len = Math.hypot(x, y);
      if (len > 1) {
        x /= len;
        y /= len;
      }
      const pressed = this.opts.arrows && this.fingers.size > 0;
      const button = pressed || this.pulse || now() - this.downAt < (this.opts.minHold || 0) || this.keys.has("Space");
      this.pulse = false;
      return { x, y, button: !this.opts.swipe && button };
    }

    // Whether tilt steers: only a game steered across (`arrows`); one
    // steered every way is too fiddly leaned, and drags.
    get tilt() {
      return !!this.opts.arrows && Tilt.live;
    }

    // Whether a finger steers: a drag, or one carrying a drag on (a finger
    // still, fresh down, is a tap to come: tilt steers on).
    _steers(f) {
      return f.kind !== "new" || f.carried;
    }

    // ◀ ▶ while they steer: on a touch screen, playing, tilt not live.
    _drawPad() {
      const show = !!this.on && !this.tilt && isTouch(); // (a boolean: toggle(…, undefined) flips)
      if (this.pad.classList.contains("on") !== show) this.pad.classList.toggle("on", show);
      if (!show && this.arrowX) this._unpad();
    }

    // The ring under a drag, faint.
    _draw() {
      if (this.pad) this._drawPad();
      const m = this.move;
      const at = m && this._steers(m) && (m.kind === "drag" || moving(m.x - m.ox, m.y - m.oy)) ? m : null;
      const show = this.on && !!at && !this.tilt;
      this.ring.style.display = show ? "block" : "none";
      if (!show) return;
      let dx = at.x - at.ox;
      let dy = at.y - at.oy;
      const len = Math.hypot(dx, dy);
      if (len > STICK_R) (dx *= STICK_R / len), (dy *= STICK_R / len); // (past the ring: the knob at its edge)
      this.ring.style.transform = `translate(${at.ox}px, ${at.oy}px)`;
      this.ring.firstChild.style.transform = `translate(${dx}px, ${dy}px)`;
    }

    // A ripple where a tap landed.
    _ripple(f) {
      const d = this.dot;
      d.style.transform = `translate(${f.x}px, ${f.y}px)`;
      d.classList.remove("on");
      void d.offsetWidth; // so it starts over
      d.classList.add("on");
    }
  }

  // ─── Tilt ────────────────────────────────────────────────────────────
  // Steering by leaning the phone: on on a touch screen (royale.js), for the
  // games steered across (Stick's `arrows`, Flight) and the maze. While it's live (on, and the phone telling us how
  // it leans), it alone steers: a finger only acts (Stick). x is leaning left
  // or right, y is tipping the top away or back, both from the calibrated
  // holding position. Each is zero inside TILT_DEAD
  // degrees, then up to full at TILT_FULL, smoothed a little. iOS only lets
  // a page read it after asking, from a tap: ask() → a promise of whether
  // it may.

  const TILT_DEAD = 2;
  const TILT_FULL = 18;
  const TILT_EASE = 0.3; // of the way to each new reading
  const TILT_HEARD = 1000; // ms without a reading: not live (no sensor, or not allowed)

  const Tilt = {
    on: false,
    x: 0,
    y: 0,
    home: null, // the lean and tip taken as level (null: the next reading's)
    heard: -Infinity, // when the phone last said how it leans (ms)
    get live() {
      return this.on && performance.now() - this.heard < TILT_HEARD;
    },
    ask() {
      const D = window.DeviceOrientationEvent;
      if (!D || typeof D.requestPermission !== "function") return Promise.resolve(true);
      return D.requestPermission().then((r) => r === "granted", () => false);
    },
    calibrate() {
      this.home = null;
      this.x = this.y = 0;
    },
  };
  window.addEventListener("deviceorientation", (e) => {
    if (!Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;
    Tilt.heard = performance.now();
    const angle = (screen.orientation ? screen.orientation.angle : window.orientation) || 0;
    // Degrees leaning right, and tipping the top away, whichever way up the screen is.
    const side = angle === 270 || angle === -90;
    const lean = angle === 90 ? e.beta : side ? -e.beta : angle === 180 ? -e.gamma : e.gamma;
    const tip = angle === 90 ? e.gamma : side ? -e.gamma : angle === 180 ? e.beta : -e.beta;
    if (Tilt.home?.angle !== angle) {
      Tilt.calibrate();
      Tilt.home = { lean, tip, angle };
    }
    const f = (deg) => Math.sign(deg) * Math.min(Math.max((Math.abs(deg) - TILT_DEAD) / (TILT_FULL - TILT_DEAD), 0), 1);
    // beta wraps at ±180°, which can happen when holding the phone face-down.
    const fromHome = (deg) => ((deg + 540) % 360) - 180;
    Tilt.x += (f(fromHome(lean - Tilt.home.lean)) - Tilt.x) * TILT_EASE;
    Tilt.y += (f(fromHome(tip - Tilt.home.tip)) - Tilt.y) * TILT_EASE;
  });

  // ─── NameTags ────────────────────────────────────────────────────────
  // Each apple's name just under it, as in Royale: yours (apple 0) in gold,
  // your name or "You"; the bots' Royale names, faded grey. new
  // NameTags(scene, camera, n); update(spots, r) each frame, spots[i] apple
  // i's middle (a BABYLON.Vector3), or null to hide its name (out), r its
  // radius (one for all, or one each); rename(i, text, kind) online;
  // dispose() when done. Or put(i, at, r, text, kind) each (Branch
  // Climber's).
  //
  // Each is under its own apple's outline on the screen at any camera, the
  // same size on the screen however far (names may overlap each other),
  // drawn in the scene over everything but the apples: those (each game's
  // NameTags.above(root)) mark the stencil where they're drawn, and the
  // names come last (the last rendering group, after the rest there), not
  // depth-tested, only where no apple's been drawn.

  const TAG_GAP = 2; // px between an apple and its name
  const TAG_PAD = 6; // px round the words in a name's picture (its shadow)
  const TAG_GROUP = 3; // the last rendering group
  const TAG_NARROW = matchMedia("(max-width: 500px)"); // a narrow phone: smaller words, as the apples are
  const TAG_LOOK = { me: "#ffd23f", bot: "#d0d0d0", "": "#fff" };
  const TAG_MEASURE = document.createElement("canvas").getContext("2d");
  let tagFont = 0; // fonts loaded in so far: names drawn before are drawn again
  if (document.fonts) document.fonts.addEventListener("loadingdone", () => tagFont++);

  // What placing names each frame reuses, so nothing's made new a frame:
  // the viewport in pixels, points projected, a matrix, the camera's up.
  const SCRATCH = { vp: new BABYLON.Viewport(0, 0, 1, 1), at: new BABYLON.Vector3(), up: new BABYLON.Vector3(), vpm: new BABYLON.Matrix(), camUp: new BABYLON.Vector3(), camRight: new BABYLON.Vector3() };
  // The camera's viewport in the canvas's CSS pixels (into SCRATCH.vp).
  const onScreen = (camera, canvas) => {
    camera.viewport.toGlobalToRef(canvas.clientWidth, canvas.clientHeight, SCRATCH.vp);
    return SCRATCH.vp;
  };
  // The camera's view × projection (into SCRATCH.vpm).
  const viewProjection = (camera) => {
    camera.getViewMatrix(true).multiplyToRef(camera.getProjectionMatrix(true), SCRATCH.vpm);
    return SCRATCH.vpm;
  };
  // Names last in their group (yours last of all), the rest as Babylon has them.
  const tagRank = (s) => s.getMesh().nameRank || 0;
  const tagOrder = (a, b) => tagRank(a) - tagRank(b) || BABYLON.RenderingGroup.defaultTransparentSortCompare(a, b);

  class NameTags {
    constructor(scene, camera, n = 0) {
      this.scene = scene;
      this.camera = camera;
      this.n = n;
      this.tags = [];
      this.names = []; // (rename's)
      // The apples' marks kept to the end of the frame (the later groups
      // still clear the depth, not the stencil).
      for (let g = 1; g <= TAG_GROUP; g++) scene.setRenderingAutoClearDepthStencil(g, true, true, false);
      scene.setRenderingOrder(TAG_GROUP, null, null, tagOrder);
    }

    static nameOf(i) {
      if (i === 0) return (window.royale && window.royale.playerName) || "You";
      return typeof BOT_NAMES !== "undefined" ? BOT_NAMES[(i - 1) % BOT_NAMES.length] : `Apple ${i}`;
    }

    // An apple's meshes (under `root`), drawn over the names: each marks
    // the stencil where it's drawn, whatever its material.
    static above(root) {
      for (const m of root.getChildMeshes(false)) {
        if (m.nameCover) continue;
        m.nameCover = true;
        const engine = m.getEngine();
        m.onBeforeRenderObservable.add(() => {
          engine.setStencilBuffer(true);
          engine.setStencilFunction(BABYLON.Constants.ALWAYS);
          engine.setStencilFunctionReference(1);
          engine.setStencilOperationPass(BABYLON.Constants.REPLACE);
        });
        m.onAfterRenderObservable.add(() => {
          engine.setStencilOperationPass(BABYLON.Constants.KEEP);
          engine.setStencilBuffer(false);
        });
      }
    }

    update(spots, r = APPLE_R) {
      for (let i = 0; i < this.n; i++) {
        const o = this.names[i];
        this.put(i, spots[i], typeof r === "number" ? r : r[i], o ? o.text : NameTags.nameOf(i), o ? o.kind : i === 0 ? "me" : "bot");
      }
    }

    // Apple i's name `text`, looking `kind`, from now on (online: a
    // player's, or the bot's in that seat).
    rename(i, text, kind) {
      this.names[i] = { text, kind };
    }

    // Name i, `text` looking `kind` ("me", "bot", or "": white), under the
    // apple whose middle is `at` (null: hidden), of radius r.
    put(i, at, r, text, kind) {
      const t = this.tags[i] || (this.tags[i] = this._make(i));
      if (!at) return (t.mesh.isVisible = false);
      const camera = this.camera;
      const engine = this.scene.getEngine();
      const canvas = engine.getRenderingCanvas();
      const s = engine.getRenderWidth() / (canvas.clientWidth || 1); // the canvas's pixels to a CSS pixel
      if (t.text !== text || t.kind !== kind || t.font !== tagFont || t.narrow !== TAG_NARROW.matches || t.s !== s) this._draw(t, text, kind, s);
      const vp = onScreen(camera, canvas);
      const vpm = viewProjection(camera);
      const up = SCRATCH.camUp;
      const right = SCRATCH.camRight;
      camera.getDirectionToRef(BABYLON.Axis.Y, up);
      camera.getDirectionToRef(BABYLON.Axis.X, right);
      // Its apple's outline on the screen, a circle: the name just under it.
      const p = BABYLON.Vector3.ProjectToRef(at, BABYLON.Matrix.IdentityReadOnly, vpm, vp, SCRATCH.at);
      const e = BABYLON.Vector3.ProjectToRef(SCRATCH.up.copyFrom(up).scaleInPlace(r).addInPlace(at), BABYLON.Matrix.IdentityReadOnly, vpm, vp, SCRATCH.up);
      const px = Math.hypot(e.x - p.x, e.y - p.y); // its radius, in pixels
      t.mesh.isVisible = p.z > 0 && p.z < 1 && px > 0;
      if (!t.mesh.isVisible) return;
      // Its picture's corner on a whole pixel of the canvas (crisp), in the
      // plane through the apple's middle facing the camera, where a pixel's
      // `k` long: the same size on the screen at any camera.
      const left = Math.round((p.x - t.w / 2) * s) / s;
      const top = Math.round((p.y + px + TAG_GAP - TAG_PAD) * s) / s;
      const k = r / px;
      t.mesh.position.copyFrom(right).scaleInPlace((left + t.w / 2 - p.x) * k).addInPlace(at);
      t.mesh.position.addInPlace(up.scaleInPlace(-(top + t.h / 2 - p.y) * k));
      t.mesh.scaling.set(t.w * k, t.h * k, 1);
    }

    // The names from i on hidden.
    hideFrom(i) {
      for (let j = i; j < this.tags.length; j++) if (this.tags[j]) this.tags[j].mesh.isVisible = false;
    }

    _make(i) {
      const scene = this.scene;
      const mesh = BABYLON.MeshBuilder.CreatePlane(`name${i}`, { size: 1 }, scene);
      mesh.billboardMode = BABYLON.AbstractMesh.BILLBOARDMODE_ALL;
      mesh.renderingGroupId = TAG_GROUP;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.isVisible = false;
      const mat = new BABYLON.StandardMaterial(`name${i}`, scene);
      mat.disableLighting = true;
      mat.diffuseColor = BABYLON.Color3.Black();
      mat.specularColor = BABYLON.Color3.Black();
      mat.backFaceCulling = false;
      mat.fogEnabled = false;
      mat.depthFunction = BABYLON.Constants.ALWAYS; // (over whatever's there…)
      mat.disableDepthWrite = true;
      mat.stencil.enabled = true; // (…but an apple)
      mat.stencil.func = BABYLON.Constants.NOTEQUAL;
      mat.stencil.funcRef = 1;
      mat.stencil.mask = 0;
      mesh.material = mat;
      return { mesh, mat, tex: null, text: null, kind: null, w: 0, h: 0 };
    }

    // Its picture, drawn again only when it changes: the words in the
    // page's font, shadowed as Royale's were.
    // At `s` of its pixels to a CSS pixel: the canvas's, so one to one.
    _draw(t, text, kind, s) {
      Object.assign(t, { text, kind, s, font: tagFont, narrow: TAG_NARROW.matches });
      text = text.toLowerCase(); // (as the page's every word: common.css)
      const font = `${TAG_NARROW.matches ? 14 : 18}px ${getComputedStyle(document.body).fontFamily}`;
      TAG_MEASURE.font = font;
      const m = TAG_MEASURE.measureText(text);
      const asc = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
      const W = Math.ceil((m.width + 2 * TAG_PAD) * s);
      const H = Math.ceil((asc + (m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent) + 2 * TAG_PAD) * s);
      t.w = W / s; // (in CSS pixels)
      t.h = H / s;
      const dpr = s;
      if (!t.tex || t.tex.getSize().width !== W || t.tex.getSize().height !== H) {
        if (t.tex) t.tex.dispose();
        t.tex = new BABYLON.DynamicTexture(`${t.mesh.name}Tex`, { width: W, height: H }, this.scene, false);
        t.tex.hasAlpha = true;
        t.tex.wrapU = t.tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
        t.mat.emissiveTexture = t.mat.opacityTexture = t.tex;
      }
      const ctx = t.tex.getContext();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, t.w, t.h);
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = TAG_LOOK[kind] || TAG_LOOK[""];
      // (text-shadow: 0 0 4px #000, 0 2px 0 #000; a canvas's shadow isn't scaled)
      ctx.shadowColor = "#000";
      for (const [y, blur] of [[0, 4], [2, 0]]) {
        ctx.shadowOffsetY = y * dpr;
        ctx.shadowBlur = blur * dpr;
        ctx.fillText(text, t.w / 2, TAG_PAD + asc);
      }
      t.tex.update(true);
      t.mat.alpha = kind === "bot" ? 0.55 : 1;
      t.mesh.nameRank = kind === "me" ? 2 : 1; // (yours over the others')
    }

    dispose() {
      for (const t of this.tags) {
        if (!t) continue;
        if (t.tex) t.tex.dispose();
        t.mat.dispose();
        t.mesh.dispose();
      }
      this.tags = [];
    }
  }

  // ─── Puffs and the camera's moves ────────────────────────────────────

  // Thin white rings lying flat, each spreading and fading: a hit, a
  // landing, a thump. A pool of `count`, the first reused when all are out.
  class Puffs {
    constructor(scene, count = 10, tessellation = 32) {
      const ring = BABYLON.MeshBuilder.CreateTorus("puff", { diameter: 2, thickness: 0.12, tessellation }, scene);
      const pm = new BABYLON.StandardMaterial("puffMat", scene);
      pm.disableLighting = true;
      pm.emissiveColor = new BABYLON.Color3(1, 1, 1);
      ring.material = pm;
      ring.setEnabled(false);
      this.list = [];
      for (let i = 0; i < count; i++) {
        const m = ring.clone(`puff${i}`);
        m.isPickable = false;
        m.setEnabled(false);
        this.list.push({ mesh: m, t: 1, life: 1, grow: 1 });
      }
    }

    // One at x, y, z: `size` across to start, `grow` more as it spreads,
    // over `life` seconds. Returns its mesh (to turn it, say).
    puff(x, y, z, size, grow, life) {
      const p = this.list.find((q) => q.t >= q.life) || this.list[0];
      p.t = 0;
      p.life = life;
      p.size = size;
      p.grow = grow;
      p.mesh.position.set(x, y, z);
      p.mesh.setEnabled(true);
      return p.mesh;
    }

    update(dt) {
      for (const p of this.list) {
        if (p.t >= p.life) continue;
        p.t += dt;
        const f = Math.min(1, p.t / p.life);
        p.mesh.scaling.setAll(p.size + p.grow * (1 - (1 - f) ** 2));
        p.mesh.visibility = 1 - f;
        if (f >= 1) p.mesh.setEnabled(false);
      }
    }

    hide() {
      for (const p of this.list) p.mesh.setEnabled(false);
    }
  }

  // What happens to a game's camera once it's aimed each frame: tipped up
  // to the sky and coming down over T.FALL_IN as you come in (start()),
  // shaken by a knock (kick(amount): two out-of-step sines, dying away),
  // and jolted as you go out (jolt.start(): common.js Jolt).
  class CamFx {
    constructor() {
      this.fallIn = T.FALL_IN; // (not coming in till start())
      this.shake = 0;
      this.jolt = new Jolt();
    }

    start() {
      this.fallIn = 0;
    }

    kick(amount) {
      this.shake = Math.max(this.shake, amount);
    }

    // `clock`: the game's seconds, for the shake.
    apply(cam, dt, clock) {
      if (this.fallIn < T.FALL_IN) {
        this.fallIn += dt;
        cam.rotation.x -= INTRO_PITCH * (1 - fallEase(Math.min(1, this.fallIn / T.FALL_IN)));
      }
      this.shake *= Math.exp(-10 * dt);
      cam.rotation.x += this.shake * Math.cos(47 * clock);
      cam.rotation.y += this.shake * Math.sin(61 * clock);
      this.jolt.update(dt, cam);
    }
  }

  // ─── Framing ─────────────────────────────────────────────────────────
  // How far back a camera has to be to fit what's played on this screen.
  // It looks down `pitch` radians from level along +z, with vertical field
  // of view `fov`, on a screen `aspect` wide against its height. Screen
  // room is a share of half the screen, out from its middle.

  // A circle of radius `rad` round where it looks (and apples standing on
  // its rim) inside `side` of the width and under `top`.
  const FIT_HEIGHTS = [0, 2.4]; // (an apple's feet and top, on the rim)
  function fitRadius(fov, pitch, aspect, rad, top, side) {
    const tanV = Math.tan(fov / 2);
    const tanH = tanV * aspect;
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    const fits = (D) => {
      for (let i = 0; i < 16; i++) {
        const px = rad * Math.cos((i * Math.PI) / 8);
        const pz = rad * Math.sin((i * Math.PI) / 8);
        for (const py of FIT_HEIGHTS) {
          // From the camera (looking at the origin from D back).
          const dx = px, dy = py - D * sp, dz = pz + D * cp;
          const depth = -dy * sp + dz * cp;
          const up = dy * cp + dz * sp;
          if (Math.abs(dx) > side * tanH * depth) return false;
          if (up > top * tanV * depth || up < -side * tanV * depth) return false;
        }
      }
      return true;
    };
    let lo = 3, hi = 300;
    for (let n = 0; n < 24; n++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  }

  // Every one of `points` ([x, y, z] round where it looks) inside `side`
  // of the width and between `bottom` and `top` (-1 to 1, up the screen);
  // and the middle it looks at moved `shift` on along z, so that `ends`
  // (the highest and lowest on the screen of them) sit midway in that room.
  // Back (to `far` at most) till it fits, then the middle moved, three
  // times. Returns { dist, shift }: the camera at (0, dist sin pitch,
  // shift - dist cos pitch).
  function fitPoints(fov, pitch, aspect, points, ends, top, bottom, side, far = 600) {
    const tan = Math.tan(fov / 2);
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    // A point's place on the screen (−1 to 1 each way), into `at` (one
    // pair, reused: this runs thousands of times a frame).
    const at = [0, 0];
    const project = (x, y, z, shift, dist) => {
      const ry = y - dist * sp;
      const rz = z - shift + dist * cp;
      const depth = -ry * sp + rz * cp;
      at[0] = x / (depth * tan * aspect);
      at[1] = (ry * cp + rz * sp) / (depth * tan);
      return at;
    };
    const fits = (shift, dist) => {
      // (Indexed, not destructured: each destructuring made an iterator.)
      for (let i = 0; i < points.length; i++) {
        const q = points[i];
        project(q[0], q[1], q[2], shift, dist);
        if (Math.abs(at[0]) > side || at[1] > top || at[1] < bottom) return false;
      }
      return true;
    };
    let shift = 0, dist = 10;
    for (let pass = 0; pass < 3; pass++) {
      let lo = 3, hi = far;
      for (let n = 0; n < 30; n++) {
        dist = (lo + hi) / 2;
        if (fits(shift, dist)) hi = dist;
        else lo = dist;
      }
      dist = hi;
      let high = -Infinity, low = Infinity;
      for (const [x, y, z] of ends) {
        const sy = project(x, y, z, shift, dist)[1];
        high = Math.max(high, sy);
        low = Math.min(low, sy);
      }
      shift += ((high + low - (top + bottom)) / 2) * dist * tan * 0.9;
    }
    return { dist, shift };
  }

  // ─── Words ───────────────────────────────────────────────────────────

  // A what-to-do (`how`) goes on the card, its first line the title; tapped,
  // it's hidden till a different one. Anything else (a 3-2-1, "go!") puts it
  // away. "you win…" (yours, in every game) brings out the trophy instead
  // (PARTY3D.won: royale-views.js Trophy, drawn by royale.js), what follows
  // the dash ("tap to play again") under it.
  let howHidden = "";
  let won = false;
  const bannerEl = document.getElementById("banner");
  const howtoEl = document.getElementById("howto");
  function showBanner(text, how = false) {
    const el = bannerEl;
    const wasWon = won;
    won = !how && /^you win/i.test(text);
    const words = how ? "" : won ? text.replace(/^you win\s*(—\s*)?/i, "") : text;
    if (el.textContent !== words) el.textContent = words;
    if (won !== wasWon) el.classList.toggle("won", won);
    setStyle(el, "display", words ? "block" : "none");
    showHowTo(how && text !== howHidden ? text : "");
  }

  function showHowTo(text) {
    const card = howtoEl;
    const show = !!text;
    if (show && card.dataset.text !== text) {
      const [title, ...lines] = text.split("\n");
      card.dataset.text = text;
      card.children[0].textContent = title;
      card.children[1].textContent = lines.join("\n");
    }
    if (card.hidden === show) card.hidden = !show;
  }

  // The solo games keep scores and results in their own message area.
  function showSoloMessage(text, title) {
    if (!document.body.classList.contains("solo") || document.body.classList.contains("solo-3d")) return;
    const message = document.getElementById("msg");
    const instructions = title && text;
    const words = instructions ? "" : text;
    if (message.textContent !== words) message.textContent = words;
    showHowTo(instructions ? `${title}\n${text}` : "");
  }
  howtoEl.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    howHidden = e.currentTarget.dataset.text;
    e.currentTarget.hidden = true;
  });

  // A charge jump's charge, drawn round your apple (index.html #charge): a
  // ring filling up, gold once full (and the phone ticks). a: your apple
  // by core.js's rules (null: none shown); at: the middle of its body, in
  // the world, as `camera` sees it.
  const RING = 1.5 * 1.7; // its size: half as big again as an apple's body (royale.js APPLE_BODY)
  let chargeFull = false;
  const chargeEl = document.getElementById("charge");
  function chargeRing(a, camera, at) {
    const { C } = window.APPLE_CORE;
    const el = chargeEl;
    const f = a && a.alive && a.charging ? Math.max(0, (a.charge - C.CHARGE_TAP) / (C.CHARGE_TIME - C.CHARGE_TAP)) : 0;
    if (f === 1 && !chargeFull) navigator.vibrate?.(15);
    chargeFull = f === 1;
    setStyle(el, "display", f > 0 ? "block" : "none");
    if (!f) return;
    const canvas = camera.getEngine().getRenderingCanvas();
    const vp = onScreen(camera, canvas);
    const vpm = viewProjection(camera);
    const project = (v, to) => BABYLON.Vector3.ProjectToRef(v, BABYLON.Matrix.IdentityReadOnly, vpm, vp, to);
    const p = project(at, SCRATCH.at);
    SCRATCH.up.set(at.x, at.y + 1, at.z);
    const unit = Math.abs(project(SCRATCH.up, SCRATCH.up).y - p.y); // (a unit there, in pixels)
    const size = Math.max(56, RING * unit); // never lost under a thumb
    el.style.width = el.style.height = `${size.toFixed(1)}px`;
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
    el.style.setProperty("--charge", f.toFixed(2));
    el.classList.toggle("full", f === 1);
  }

  // `who` won ("you win", "<name> wins"), and how to play again.
  function wonWords(who) {
    const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
    return `${who}  —  ${touch ? "tap" : "press R"} to play again`;
  }

  window.PARTY3D = {
    list,
    // A new match: its what-to-do shown, though tapped away in one before.
    freshHow() {
      howHidden = "";
    },
    add(mode) {
      list.push(mode);
    },
    get won() {
      return won;
    },
    T,
    // An apple knocked out bursting into slices (sliceBurst.js), as burst({
    // center, colour, ...PARTY3D.BURST }).
    BURST: { lifetimeMs: 1800, radialMin: 0.6, radialMax: 1.6, upMin: 3.5, upMax: 5.5, gravity: -26 },
  };
  window.Stick = Stick;
  window.Tilt = Tilt;
  window.NameTags = NameTags;
  window.Puffs = Puffs;
  window.CamFx = CamFx;
  window.fitRadius = fitRadius;
  window.fitPoints = fitPoints;
  window.showBanner = showBanner;
  window.showSoloMessage = showSoloMessage;
  window.wonWords = wonWords;
  window.chargeRing = chargeRing;
})();
