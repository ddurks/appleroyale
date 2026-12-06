// The controls every game in the tree shares (Royale's, the party games',
// Flight's and the maze's): global, as common.js's.
//
//   Stick     one thumb on the whole screen, drag to move, tap, hold, flick;
//             WASD or the arrows and Space on a keyboard
//   Tilt      steering by leaning the phone, if chosen
//
// The one game with controls of its own is Keepy Uppy (modes/juggle-view.js
// _bindInput, _input): a finger (or the mouse) holds your bumper where it
// is in the world, not a stick, so it reads the pointer and keys itself.
// What it makes is a place, { x, y, button }, in the box's own units; online
// it goes out as a stick does (juggle.js toStick: x and y each -1..1), and
// online3d.js sends a stick's y as the wire's z (as each game's rules take
// a stick: x across, z away), so its y travels as z and fromStick turns it
// back on the server.
//
// Needs common.js (isTouch).

(function () {
  "use strict";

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
      canvas.addEventListener("pointerdown", (e) => this._down(e), options);
      canvas.addEventListener("pointermove", (e) => this._move(e), options);
      canvas.addEventListener("pointerup", (e) => this._up(e), options);
      canvas.addEventListener("pointercancel", (e) => this._up(e), options);
      window.addEventListener("keydown", (e) => {
        if (this.on && !(e.target && e.target.tagName === "INPUT")) this.keys.add(e.code);
      }, options);
      window.addEventListener("keyup", (e) => this.keys.delete(e.code), options);
      window.addEventListener("blur", () => this.keys.clear(), options);
    }

    // Where a pointer event is on the canvas, in CSS pixels.
    _local(e) {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    // A finger down: with `arrows`, the button; else the stick, if none's
    // steering (carrying on a drag just let go).
    _down(e) {
      if (!this.on || (e.pointerType === "mouse" && e.button !== 0)) return;
      e.preventDefault();
      try {
        this.canvas.setPointerCapture(e.pointerId); // its moves keep coming here, off the edge too
      } catch {}
      const p = this._local(e);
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
    }

    // A finger moved: its trail (for a swipe), a drag once it's wandered,
    // the stick following it past full tilt.
    _move(e) {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      const p = this._local(e);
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
    }

    // A finger lifted (or lost): a swipe, a tap, or a drag let go.
    _up(e) {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      this.fingers.delete(e.pointerId);
      const t = now();
      let swiped = false;
      if (this.opts.swipe && e.type === "pointerup") {
        // The stroke it was still moving fast in, back from where it
        // lifted (each step at least half SWIPE_V), fast enough to the lift.
        const p = this._local(e);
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

  window.Stick = Stick;
  window.Tilt = Tilt;
})();
