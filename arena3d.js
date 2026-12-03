// What the 3D party games share (modes/*.js): where they sign up for Apple
// Royale's lobby to pick, and their controls.
//
//   PARTY3D.add({ id, name, how, Mode, Rules, online })   a game for Apple
//       Royale's lobby to pick. Mode is built as the solo games are
//       (royale.js _playSolo): Mode.create(engine, canvas) → { scene, camera,
//       quality, enter(band), leave(), out(dt, f), frame(dt, over),
//       resize?() }. royale.js sets onAgain on it: when a round's over, "play
//       again" calls that instead (on to the next game: royale.js _again).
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
//       #banner); `how` for a game's what-to-do, smaller, in lines
//   wonWords(who)                           the end of a round, in every game alike:
//       "<who> wins — tap to play again" (R on a keyboard)
//   chargeRing(a, camera, at)               a charge jump's charge round your apple,
//       in every game with one (Branch Climber, its lobby, the clouds, Big Apple)
//
// Needs common.js and logo.js.

(function () {
  "use strict";

  const list = [];
  // The games' timings, alike in each (PARTY3D.T).
  const T = {
    LOBBY_TIME: 8, // seconds as yourselves before the round (royale.js's)
    GO_T: 0.6, // "go!" up this long as it starts (royale.js GO_BANNER_TIME)
    FALL_IN: 1.1, // seconds of the camera tipping down from the sky, coming in
    OVER_WAIT: 1, // before a tap plays again
  };

  // ─── Stick ───────────────────────────────────────────────────────────
  // The controls every game in the tree has (Royale's too: royale.js
  // InputManager). No buttons: the whole game view is the pad, played with
  // one thumb, and nothing needs a finger kept on a small target.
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
  //   hold    still for HOLD_T (with `hold` on): the button held till it
  //           lifts (a charge, a wind-up). It steers as a drag does (carried
  //           on, or slid to aim), and that way is kept STICKY_T after it
  //           lifts, as a tap's. A drag brought back to the middle of its
  //           stick (stopped) and still for HOLD_T is a hold too.
  //   air     with `airborne` (() → whether yours is in the air, not
  //           jumping yet), a finger's button does nothing in the air (a
  //           thumb put back down mid-jump, to steer, never pounds): a hold
  //           begun there waits for it to lift, and a tap is kept till you
  //           land, AIR_TAP_T at the most (a jump as you land). Space and
  //           flicks are as ever.
  //   flick   a quick stroke up or down: onFlick(1 up, or -1 down), if given.
  //   pull    with `pull` on (a game steered across), a finger drawn down
  //           PULL_DEAD below where it's been (and quicker than PULL_CREEP)
  //           is a slingshot's pull: the button held (a charge) till it's
  //           brought back up PULL_BACK, or lifted (a launch the way it was
  //           steering, kept STICKY_T as a tap's). Not in the air
  //           (`airborne`): drawn there, it's from where it landed.
  //   swipe  with `swipe` on, a finger lifted while still moving fast (a
  //          flick: from where it landed, or off the end of a drag, so one
  //          thumb steers and lunges) sends the flick's direction and
  //          length as one button step, with a buzz; a finger slowing to
  //          lift (letting go, a re-grip) doesn't, and nothing carries on
  //          after a flick. Space and taps do not act.
  // A second finger taps and holds the same while the first steers. Drawn:
  // a faint ring where a drag's stick is, the knob under the thumb, and a
  // ripple where a tap lands; a charge or wind-up is drawn on the apple, by
  // its game. With tilt live (Tilt below), a finger never steers (no ring):
  // tilt does, and a finger only acts (taps, holds, flicks up and down,
  // pulls, swipes), with TILT_SLOP to wander and still be still. On a
  // keyboard, WASD or the arrows, and Space. new Stick(canvas, { hold,
  // swipe, minHold, onFlick, across, pull, airborne }): minHold, seconds
  // the button stays down at the least once pressed (a tap's too); across,
  // a game steered only left and right (y always 0), so a flick up or down
  // mid-drag leaves the run as it was. read() → { x, y, button }: x right, y up the
  // screen (away from the camera), each -1..1, length at most 1.

  const STICK_R = 56; // CSS pixels from where the finger landed to full tilt
  const STICK_DEAD = 0.12;
  const SLOP = 10; // pixels a finger can wander and still be still (a tap, a hold)
  const TILT_SLOP = 24; // …with tilt steering (a finger never steers then)
  const TAP_T = 0.3; // seconds: lifted sooner (and still), a tap
  const SWIPE_MIN = 24; // CSS pixels
  const SWIPE_FULL = 120;
  const SWIPE_T = 0.24; // seconds of a stroke looked back on for a swipe
  const SWIPE_V = 400; // CSS pixels a second, at least, to the finger lifting: a swipe, not steering
  const HOLD_T = 0.2; // …held still this long, a hold
  const AIR_TAP_T = 0.2; // seconds a tap in the air is kept for landing (airborne)
  const PULL_DEAD = 24; // CSS pixels down: a pull
  const PULL_BACK = 10; // pixels back up from its lowest: let go
  const PULL_CREEP = 40; // pixels a second a finger can drift down without pulling
  const CARRY_T = 0.25; // seconds after a drag lifts that a finger coming down carries it on
  const STICKY_T = 0.7; // seconds a tap or hold that was steering keeps steering once it lifts (a jump's time in the air)
  const STICK_EXP = 1.3; // the response past the dead zone: finer at a crawl, full at STICK_R
  const FLICK_D = 30; // pixels up or down…
  const FLICK_T = 0.12; // …within this long: a flick
  const now = () => performance.now() / 1000;
  const stamp = (e) => (Math.abs(e.timeStamp / 1000 - now()) < 1 ? e.timeStamp / 1000 : now()); // when the finger got there
  const buzz = (ms) => navigator.vibrate?.(ms); // a tick under the thumb, where a phone can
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
      this.fingers = new Map(); // pointer id → { x0, y0, x, y, t0, kind: "new" | "drag" | "hold", trail, flick, carried }
      this.move = null; // the finger steering, with its stick's middle (ox, oy)
      this.carry = null; // { x, y, t, keep }: the stick as the last drag let go (keep: a tap's or hold's, steering on STICKY_T)
      this.pulse = false; // a tap, till it's read
      this.swipe = null;
      this.downAt = -Infinity; // when the button last went down (minHold)
      this.airTap = -Infinity; // when a tap in the air came (airborne)
      this.muted = false; // a finger's button, held since the air (airborne)
      // The stick, drawn where the finger is: a ring, and a knob in it.
      this.ring = document.createElement("div");
      this.ring.className = "stick";
      this.ring.innerHTML = "<i></i>";
      document.body.appendChild(this.ring);
      // A tap's ripple.
      this.dot = document.createElement("div");
      this.dot.className = "tapDot";
      document.body.appendChild(this.dot);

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
        const f = { x0: p.x, y0: p.y, x: p.x, y: p.y, t0: t, kind: "new", trail: [{ t: stamp(e), x: p.x, y: p.y }], flick: 0, top: p.y, pull: false, low: p.y };
        this.fingers.set(e.pointerId, f);
        if (!this.move) {
          this.move = f;
          const c = this.carry && t - this.carry.t < (this.carry.keep ? STICKY_T : CARRY_T) ? this.carry : null;
          f.carried = !!c;
          f.ox = p.x - (c ? c.x : 0);
          f.oy = p.y - (c ? c.y : 0);
        }
        this.carry = null;
        if (this.opts.hold) f.timer = setTimeout(() => this._hold(f), HOLD_T * 1000);
        this._draw();
      });
      canvas.addEventListener("pointermove", (e) => {
        const f = this.fingers.get(e.pointerId);
        if (!f) return;
        const p = local(e);
        const t = stamp(e);
        f.x = p.x;
        f.y = p.y;
        const dt = t - f.trail[f.trail.length - 1].t;
        f.trail.push({ t, x: p.x, y: p.y });
        const keep = this.opts.swipe ? SWIPE_T : FLICK_T;
        while (f.trail.length > 2 && f.trail[1].t < t - keep) f.trail.shift();
        if (f.kind === "new" && Math.hypot(p.x - f.x0, p.y - f.y0) > (Tilt.live ? TILT_SLOP : SLOP)) {
          f.kind = "drag";
          clearTimeout(f.timer);
        }
        // A pull: drawn down from the finger's top (which drifts down after
        // it, slowly); back up a little, let go.
        if (this.opts.pull && f === this.move) {
          if (this.opts.airborne && this.opts.airborne()) (f.top = p.y), (f.pull = false);
          else if (f.pull) {
            f.low = Math.max(f.low, p.y);
            if (f.low - p.y >= PULL_BACK) (f.pull = false), (f.top = p.y), (f.flick = 1); // (no flick up for it, too)
          } else {
            f.top = Math.min(p.y, f.top + PULL_CREEP * Math.max(0, dt));
            if (p.y - f.top > PULL_DEAD) (f.pull = true), (f.low = p.y), clearTimeout(f.timer), (f.timer = null);
          }
        }
        // A drag that ran, stopped (back in the middle of its stick) and
        // still: a hold to come. (Not one only flicking: it never ran.)
        if (this.opts.hold && f.kind === "drag" && f === this.move && !f.pull) {
          const run = moving(p.x - f.ox, this.opts.across ? 0 : p.y - f.oy);
          f.ran = f.ran || run;
          if (run || !f.ran || !f.timer || Math.hypot(p.x - f.hx, p.y - f.hy) > SLOP) {
            clearTimeout(f.timer);
            f.timer = run || !f.ran ? null : setTimeout(() => this._hold(f), HOLD_T * 1000);
            [f.hx, f.hy] = [p.x, p.y];
          }
        }
        // Past full tilt, the stick follows the finger.
        if (this.opts.across) f.oy = p.y; // (only ever across)
        const len = Math.hypot(p.x - f.ox, p.y - f.oy);
        if (f === this.move && len > STICK_R) {
          f.ox = p.x - ((p.x - f.ox) * STICK_R) / len;
          f.oy = p.y - ((p.y - f.oy) * STICK_R) / len;
        }
        // A flick: far enough up or down (more than across) in the last
        // FLICK_T; once a stroke.
        if (this.opts.onFlick && f.kind === "drag") {
          const s = f.trail[0];
          const up = s.y - p.y;
          const dir = Math.abs(up) >= FLICK_D && Math.abs(up) > 1.5 * Math.abs(p.x - s.x) ? Math.sign(up) : 0;
          if (dir && dir !== f.flick) {
            buzz(8);
            this.opts.onFlick(dir);
          }
          f.flick = dir;
        }
        this._draw();
      });
      const up = (e) => {
        const f = this.fingers.get(e.pointerId);
        if (!f) return;
        this.fingers.delete(e.pointerId);
        clearTimeout(f.timer);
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
        const tapped = !this.opts.swipe && e.type === "pointerup" && f.kind === "new" && t - f.t0 < TAP_T;
        if (tapped) {
          this.pulse = true;
          this.downAt = t;
          buzz(8);
          this._ripple(f);
        }
        if (f === this.move) {
          // A drag let go carries on if a finger's soon back; a tap or hold
          // that was steering steers on (through the jump it made).
          const x = f.x - f.ox, y = f.y - f.oy;
          const keep = (tapped && f.carried) || f.kind === "hold" || f.pull;
          this.carry = !swiped && moving(x, y) && (keep || f.kind === "drag" || f.carried) ? { x, y, t, keep } : null;
          this.move = null;
        }
        this._draw();
      };
      canvas.addEventListener("pointerup", up);
      canvas.addEventListener("pointercancel", up);
      window.addEventListener("keydown", (e) => {
        if (this.on && !(e.target && e.target.tagName === "INPUT")) this.keys.add(e.code);
      });
      window.addEventListener("keyup", (e) => this.keys.delete(e.code));
      window.addEventListener("blur", () => this.keys.clear());
    }

    // A finger still for HOLD_T: the button's held.
    _hold(f) {
      if (!this.on || (f.kind !== "new" && f.kind !== "drag") || ![...this.fingers.values()].includes(f)) return;
      f.kind = "hold";
      this.downAt = now();
      buzz(12);
      this._draw();
    }

    // On while its game is played (tilt steering from how the phone's held
    // now); off, it lets go of everything.
    enable(on) {
      if (on && !this.on) Tilt.calibrate();
      this.on = on;
      if (!on) {
        this.keys.clear();
        for (const f of this.fingers.values()) clearTimeout(f.timer);
        this.fingers.clear();
        this.move = this.carry = null;
        this.pulse = false;
        this.swipe = null;
        this.downAt = -Infinity;
        this.airTap = -Infinity;
        this.muted = false;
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
      let y = k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown");
      const m = this.move;
      const c = this.carry;
      // The finger steering (a drag; or carrying one on, or holding); else a
      // tap's or hold's way, kept a while; else the keys; else the tilt.
      const s = Tilt.live ? null : m && this._steers(m) ? shape(m.x - m.ox, m.y - m.oy) : !m && c && c.keep && now() - c.t < STICKY_T ? shape(c.x, c.y) : null;
      if (s && (s.x || s.y)) ({ x, y } = s);
      else if (!x && !y && Tilt.on && Math.hypot(Tilt.x, Tilt.y) >= STICK_DEAD) {
        x = Tilt.x;
        y = Tilt.y;
      }
      const hold = [...this.fingers.values()].find((f) => f.kind === "hold");
      const len = Math.hypot(x, y);
      if (len > 1) {
        x /= len;
        y /= len;
      }
      const pulled = this.opts.pull && m && m.pull && !(this.opts.airborne && this.opts.airborne());
      let touch = !!hold || pulled || this.pulse || now() - this.downAt < (this.opts.minHold || 0);
      if (this.opts.airborne) {
        // In the air a finger's button waits: a tap till you land, a hold till it lifts.
        const air = this.opts.airborne();
        if (touch && air && this.pulse) this.airTap = now();
        if (touch && (air || this.muted)) (this.muted = true), (touch = false);
        if (!hold && !pulled) this.muted = false;
        if (!air && !touch && !this.muted && now() - this.airTap < AIR_TAP_T) (touch = true), (this.airTap = -Infinity);
      }
      const button = touch || this.keys.has("Space");
      this.pulse = false;
      return { x, y, button: !this.opts.swipe && button };
    }

    // Whether a finger steers: a drag, or one carrying a drag on, or a hold
    // (a finger still, fresh down, is a tap or hold to come: tilt steers on).
    _steers(f) {
      return f.kind !== "new" || f.carried;
    }

    // The ring under a drag, faint.
    _draw() {
      const m = this.move;
      const at = m && this._steers(m) && (m.kind === "drag" || moving(m.x - m.ox, m.y - m.oy)) ? m : null;
      const show = this.on && !!at && !Tilt.live;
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
  // Steering by leaning the phone: a choice for every game, remembered
  // (royale.js _setTilt). While it's live (on, and the phone telling us how
  // it leans), it alone steers: a finger only acts (Stick). x: leaning left or right, from level; y: tipping
  // the top away or back, from however the phone was held as the game
  // began (calibrate(), by Stick.enable). Each nothing inside TILT_DEAD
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
    tip0: null, // the tip taken as level (null: the next reading's)
    heard: -Infinity, // when the phone last said how it leans (ms)
    get live() {
      return this.on && performance.now() - this.heard < TILT_HEARD;
    },
    // A game's touch how-to, as it is with tilt live ("drag to move": "tilt to move").
    words(s) {
      return this.live ? s.replace(/\bdrag to (move|roll)\b/, "tilt to $1") : s;
    },
    ask() {
      const D = window.DeviceOrientationEvent;
      if (!D || typeof D.requestPermission !== "function") return Promise.resolve(true);
      return D.requestPermission().then((r) => r === "granted", () => false);
    },
    calibrate() {
      this.tip0 = null;
    },
  };
  window.addEventListener("deviceorientation", (e) => {
    if (e.gamma === null) return;
    Tilt.heard = performance.now();
    const angle = (screen.orientation ? screen.orientation.angle : window.orientation) || 0;
    // Degrees leaning right, and tipping the top away, whichever way up the screen is.
    const side = angle === 270 || angle === -90;
    const lean = angle === 90 ? e.beta : side ? -e.beta : angle === 180 ? -e.gamma : e.gamma;
    const tip = angle === 90 ? e.gamma : side ? -e.gamma : angle === 180 ? e.beta : -e.beta;
    if (Tilt.tip0 === null) Tilt.tip0 = tip;
    const f = (deg) => Math.sign(deg) * Math.min(Math.max((Math.abs(deg) - TILT_DEAD) / (TILT_FULL - TILT_DEAD), 0), 1);
    Tilt.x += (f(lean) - Tilt.x) * TILT_EASE;
    Tilt.y += (f(tip - Tilt.tip0) - Tilt.y) * TILT_EASE;
  });

  // ─── NameTags ────────────────────────────────────────────────────────
  // Each apple's name just under it, as in Royale (royale.js _updateLabels,
  // index.html #names): yours (apple 0) in gold, your name or "You"; the
  // bots' Royale names, faded grey. new NameTags(scene, camera, n);
  // update(spots) each frame, spots[i] the world point under apple i (a
  // BABYLON.Vector3), or null to hide its name (out); dispose() when done.

  class NameTags {
    constructor(scene, camera, n) {
      this.scene = scene;
      this.camera = camera;
      const host = document.getElementById("names");
      this.els = Array.from({ length: n }, (_, i) => {
        const el = document.createElement("div");
        el.className = i === 0 ? "me" : "bot";
        el.textContent = NameTags.nameOf(i);
        el.style.display = "none";
        host.appendChild(el);
        return el;
      });
    }

    static nameOf(i) {
      if (i === 0) return (window.royale && window.royale.playerName) || "You";
      return typeof BOT_NAMES !== "undefined" ? BOT_NAMES[(i - 1) % BOT_NAMES.length] : `Apple ${i}`;
    }

    update(spots) {
      const canvas = this.scene.getEngine().getRenderingCanvas();
      const vp = this.camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
      const vpm = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true));
      this.els.forEach((el, i) => {
        const at = spots[i];
        const p = at && BABYLON.Vector3.Project(at, BABYLON.Matrix.IdentityReadOnly, vpm, vp);
        const show = !!p && p.z > 0 && p.z < 1;
        el.style.display = show ? "" : "none";
        if (!show) return;
        if (i === 0 && el.textContent !== NameTags.nameOf(0)) el.textContent = NameTags.nameOf(0);
        el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, 0)`;
      });
    }

    dispose() {
      for (const el of this.els) el.remove();
      this.els = [];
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
  function fitRadius(fov, pitch, aspect, rad, top, side) {
    const tanV = Math.tan(fov / 2);
    const tanH = tanV * aspect;
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    const fits = (D) => {
      for (let i = 0; i < 16; i++) {
        const px = rad * Math.cos((i * Math.PI) / 8);
        const pz = rad * Math.sin((i * Math.PI) / 8);
        for (const py of [0, 2.4]) {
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
    // A point's place on the screen (−1 to 1 each way).
    const project = (x, y, z, shift, dist) => {
      const ry = y - dist * sp;
      const rz = z - shift + dist * cp;
      const depth = -ry * sp + rz * cp;
      return [x / (depth * tan * aspect), (ry * cp + rz * sp) / (depth * tan)];
    };
    const fits = (shift, dist) => {
      for (const [x, y, z] of points) {
        const [sx, sy] = project(x, y, z, shift, dist);
        if (Math.abs(sx) > side || sy > top || sy < bottom) return false;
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

  function showBanner(text, how = false) {
    const el = document.getElementById("banner");
    if (el.textContent !== text) el.textContent = text;
    el.style.display = text ? "block" : "none";
    el.classList.toggle("how", how);
  }

  // A charge jump's charge, drawn round your apple (index.html #charge): a
  // ring filling up, gold once full (and the phone ticks). a: your apple
  // by core.js's rules (null: none shown); at: the middle of its body, in
  // the world, as `camera` sees it.
  const RING = 1.5 * 1.7; // its size: half as big again as an apple's body (royale.js APPLE_BODY)
  let chargeFull = false;
  function chargeRing(a, camera, at) {
    const { C } = window.APPLE_CORE;
    const el = document.getElementById("charge");
    const f = a && a.alive && a.charging ? Math.max(0, (a.charge - C.CHARGE_TAP) / (C.CHARGE_TIME - C.CHARGE_TAP)) : 0;
    if (f === 1 && !chargeFull) navigator.vibrate?.(15);
    chargeFull = f === 1;
    el.style.display = f > 0 ? "block" : "none";
    if (!f) return;
    const canvas = camera.getEngine().getRenderingCanvas();
    const vp = camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
    const vpm = camera.getViewMatrix(true).multiply(camera.getProjectionMatrix(true));
    const project = (v) => BABYLON.Vector3.Project(v, BABYLON.Matrix.IdentityReadOnly, vpm, vp);
    const p = project(at);
    const unit = Math.abs(project(at.add(new V3(0, 1, 0))).y - p.y); // (a unit there, in pixels)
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
    add(mode) {
      list.push(mode);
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
  window.wonWords = wonWords;
  window.chargeRing = chargeRing;
})();
