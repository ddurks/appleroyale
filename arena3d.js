// What the 3D party games share (modes/*.js): where they sign up for Apple
// Royale's lobby to pick, and their controls.
//
//   PARTY3D.add({ id, name, how, Mode })   a game for Apple Royale's lobby
//       to pick. Mode is built as the solo games are (royale.js _playSolo):
//       Mode.create(engine, canvas) → { scene, camera, quality, enter(band),
//       leave(), out(dt, f), frame(dt, over), resize?() }. royale.js sets
//       onAgain on it: when a round's over, "play again" calls that instead
//       (on to the next game: royale.js _again).
//   PARTY3D.list                            the games signed up, in order
//   Stick                                   one thumb to move, one to act
//   NameTags                                each apple's name under it, as in Royale
//   showBanner(text, how)                   Royale's big words mid-screen (index.html
//       #banner); `how` for a game's what-to-do, smaller, in lines
//   wonWords(who)                           the end of a round, in every game alike:
//       "<who> wins — tap to play again" (R on a keyboard)
//
// Needs common.js.

(function () {
  "use strict";

  const list = [];

  // ─── Stick ───────────────────────────────────────────────────────────
  // The controls every 3D party game has: a direction and one button.
  // On a touch screen, a finger down on the left half of the game is a
  // stick wherever it lands (drag from there, up to STICK_R pixels for full
  // speed; drag on past that and the stick comes along behind the finger,
  // so turning back is never a long way), and a finger anywhere on the right
  // half holds the button. Both are drawn: the stick resting bottom left till
  // a thumb comes down, then under it; the button bottom right, lit while
  // held. On a keyboard, WASD or the arrows, and Space. new Stick(canvas,
  // label): label, the button's word ("jump"). read() → { x, y, button }:
  // x right, y up the screen (away from the camera), each -1..1, length at
  // most 1. ready(on): the button faded while it'd do nothing (in the air);
  // charge(f): a ring round it filled f (0 to 1) of the way (a wind-up).

  const STICK_R = 56; // CSS pixels from where the finger landed to full tilt
  const STICK_DEAD = 0.12;
  const EDGE = 28; // the stick's resting place and the button's, in from the bottom corners
  const touchScreen = () => matchMedia("(hover: none) and (pointer: coarse)").matches;

  class Stick {
    constructor(canvas, label = "") {
      this.canvas = canvas;
      this.on = false; // only while its game is being played
      this.keys = new Set();
      this.move = null; // { id, x0, y0, x, y }
      this.acts = new Set(); // pointer ids holding the button
      // The stick, drawn where the finger is: a ring, and a knob in it.
      this.ring = document.createElement("div");
      this.ring.className = "stick";
      this.ring.innerHTML = "<i></i>";
      document.body.appendChild(this.ring);
      // The button: a ring round it for a wind-up, and its word.
      this.btn = document.createElement("div");
      this.btn.className = "stickButton";
      this.btn.innerHTML = "<b></b><span></span>";
      this.btn.lastChild.textContent = label;
      document.body.appendChild(this.btn);

      const local = (e) => {
        const r = canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
      };
      canvas.addEventListener("pointerdown", (e) => {
        if (!this.on || e.pointerType === "mouse") return;
        const p = local(e);
        if (p.x < p.w / 2 && !this.move) this.move = { id: e.pointerId, x0: p.x, y0: p.y, x: p.x, y: p.y };
        else {
          if (!this.acts.size) navigator.vibrate?.(10); // a tick under the thumb
          this.acts.add(e.pointerId);
        }
        this._draw();
      });
      canvas.addEventListener("pointermove", (e) => {
        const m = this.move;
        if (!m || e.pointerId !== m.id) return;
        const p = local(e);
        m.x = p.x;
        m.y = p.y;
        // Past full tilt, the stick follows the finger.
        const len = Math.hypot(p.x - m.x0, p.y - m.y0);
        if (len > STICK_R) {
          m.x0 = p.x - ((p.x - m.x0) * STICK_R) / len;
          m.y0 = p.y - ((p.y - m.y0) * STICK_R) / len;
        }
        this._draw();
      });
      const up = (e) => {
        if (this.move && e.pointerId === this.move.id) this.move = null;
        this.acts.delete(e.pointerId);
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

    // On while its game is played; off, it lets go of everything.
    enable(on) {
      this.on = on;
      if (!on) {
        this.keys.clear();
        this.move = null;
        this.acts.clear();
      }
      this._draw();
    }

    read() {
      const k = (...codes) => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
      let x = k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft");
      let y = k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown");
      if (this.move) {
        x = (this.move.x - this.move.x0) / STICK_R;
        y = -(this.move.y - this.move.y0) / STICK_R;
      }
      const len = Math.hypot(x, y);
      if (len < STICK_DEAD) x = y = 0;
      else if (len > 1) {
        x /= len;
        y /= len;
      }
      return { x, y, button: this.acts.size > 0 || this.keys.has("Space") };
    }

    ready(on) {
      this.btn.classList.toggle("off", !on);
    }

    charge(f) {
      this.btn.style.setProperty("--charge", Math.min(1, Math.max(0, f)).toFixed(3));
    }

    _draw() {
      const touch = this.on && touchScreen();
      this.btn.style.display = touch ? "block" : "none";
      this.btn.classList.toggle("down", this.acts.size > 0);
      this.ring.style.display = touch ? "block" : "none";
      this.ring.classList.toggle("rest", !this.move);
      if (!touch) return;
      const r = this.canvas.getBoundingClientRect();
      const hx = EDGE + STICK_R; // at rest
      const hy = r.height - EDGE - STICK_R;
      const m = this.move || { x0: hx, y0: hy, x: hx, y: hy };
      this.ring.style.transform = `translate(${r.left + m.x0}px, ${r.top + m.y0}px)`;
      this.ring.firstChild.style.transform = `translate(${m.x - m.x0}px, ${m.y - m.y0}px)`;
    }
  }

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

  // ─── Words ───────────────────────────────────────────────────────────

  function showBanner(text, how = false) {
    const el = document.getElementById("banner");
    if (el.textContent !== text) el.textContent = text;
    el.style.display = text ? "block" : "none";
    el.classList.toggle("how", how);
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
  };
  window.Stick = Stick;
  window.NameTags = NameTags;
  window.showBanner = showBanner;
  window.wonWords = wonWords;
})();
