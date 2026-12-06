// Online play: a WebSocket to the Apple Royale world (drawvidverse
// worldserver, games/appleroyale). Speaks its protocol:
//   → auth, join, c (your apple's colour), then one of q (a public room),
//     mk (make a private room, playing a game), jn (join one by its code, or
//     rejoin yours with your token), w (watch the public room q would
//     join: its clouds' snapshots, no seat; then q, mk or jn); v (your vote: one of the games a public
//     room offers), pk (a private room's host picks its game), go (and
//     starts it), i (one step's input), n (rename)
//   ← welcome, hi (the server's rules fingerprints), rm (your room: its code,
//     who's in it, its vote or game), no (a room you can't join), s
//     (snapshot, 30/s: of its clouds, or of the match you're in)
// Snapshots come and inputs go as binary, in drawvidverse's shared format
// (wire.js, copied from there by its tools/scripts/copy-wire.sh); the
// welcome brings their schema. See the server's games/appleroyale/protocol.ts.
//
// A connection lost while in a room is tried again (RETRIES times, a little
// longer between each), and the room rejoined with your token: the server
// keeps your place, and your apple, for a while.

(function () {
  "use strict";

  // Served from this machine or the local network (a phone testing against
  // your Mac) → the dev server on that host; anywhere else → the live world.
  // ?server=ws://host:port overrides.
  function serverUrl() {
    const override = new URLSearchParams(location.search).get("server");
    if (override) return override;
    const h = location.hostname;
    const local = /^(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$/.test(h);
    return local ? `ws://${h}:7781` : "wss://apple-world.drawvid.com";
  }

  // ?lag=100 delays every message 100 ms each way (testing on localhost).
  const LAG = +new URLSearchParams(location.search).get("lag") || 0;
  const later = (fn) => (LAG ? setTimeout(fn, LAG) : fn());

  // Snapshots come 30 a second; none for this long and the link has
  // stalled. Inputs aren't sent into it meanwhile: they'd only pile up and
  // arrive in one late burst (the server keeps just the newest few).
  const STALL_MS = 500;
  const OFFLINE_MS = 5000; // nothing heard for this long: as good as offline
  const PING_MS = 1000; // pinged this often
  const SHAKY_MS = 2000; // unstable is said at least this long
  const RETRIES = 6; // reconnecting: after 1, 2, 4, 4, 4, 4 s (the server keeps your place 30 s)

  class Net {
    // handlers: onHello(rules), onRoom(rm), onNoRoom(why), onSnapshot(s),
    // onReconnecting(), onClose(reason). entry: the first message after the
    // colour: { t: "q" } | { t: "mk", g } | { t: "jn", r }.
    constructor(name, colour, handlers, entry) {
      this.h = handlers;
      this.name = name;
      this.colour = colour;
      this.entry = entry;
      this.closed = false;
      this.rejoin = null; // { r, k }: our room and token, once we're in one
      this.tries = 0;
      this.shakyAt = -Infinity;
      this.pingI = 0;
      this.pingNext = 0;
      this._connect();
    }

    _connect() {
      this.joined = false;
      this.pingAt = 0; // when the ping out was sent (0: none)
      const ws = (this.ws = new WebSocket(serverUrl()));
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        this._send({ t: "auth", token: "" });
        this._send({ t: "join", name: this.name });
      };
      this.heardAt = performance.now();
      ws.onmessage = (e) => {
        this.heardAt = performance.now();
        later(() => ws === this.ws && this._receive(e));
      };
      ws.onclose = () => ws === this.ws && this._lost();
      ws.onerror = () => {};
    }

    // How the link is, for the pill: "connecting" (not reached yet),
    // "online", "unstable" (stalled, or just lost and trying again) or
    // "offline".
    get state() {
      const now = performance.now();
      const quiet = now - this.heardAt;
      if (this.closed) return "offline";
      if (!this.codec) return quiet > OFFLINE_MS ? "offline" : "connecting";
      if (quiet > OFFLINE_MS || this.tries > 2) return "offline";
      return this._shaky(now) || now - this.shakyAt < SHAKY_MS ? "unstable" : "online";
    }

    // Whether the link's stalled or down right now (lately: shakyAt, kept
    // by ping()).
    _shaky(now) {
      return this.ws.readyState !== WebSocket.OPEN || now - this.heardAt > STALL_MS;
    }

    // Called each frame: when the link was last shaky kept (for `state`);
    // the server pinged once a second (it answers at once), how long it
    // takes kept as pingMs: smoothed, and as long as one not answered yet
    // has been (a stall). None before the first answer.
    ping() {
      const now = performance.now();
      if (this.codec && this._shaky(now)) this.shakyAt = now;
      if (this.pingAt) {
        if (this.pingMs !== undefined && now - this.pingAt > PING_MS) this.pingMs = Math.max(this.pingMs, now - this.pingAt);
        return;
      }
      if (!this.codec || this.ws.readyState !== WebSocket.OPEN || now < this.pingNext) return;
      this.pingAt = now;
      this.pingNext = now + PING_MS;
      this._send({ t: "p", i: ++this.pingI });
    }

    _pong(i) {
      if (i !== this.pingI || !this.pingAt) return;
      const ms = performance.now() - this.pingAt;
      this.pingAt = 0;
      // (A stall's over: straight to how it is now.)
      this.pingMs = this.pingMs === undefined || Math.abs(ms - this.pingMs) > 150 ? ms : this.pingMs + 0.3 * (ms - this.pingMs);
    }

    // Try again now (the pill tapped), from the first of the tries.
    retry() {
      if (this.closed) return;
      clearTimeout(this.retryTimer);
      this.tries = 0;
      const ws = this.ws;
      this._connect();
      ws.close(); // (its onclose is let be: no longer ours)
      if (this.rejoin) this.h.onReconnecting();
    }

    // The connection's gone: in a room, try again; else that's it.
    _lost() {
      if (this.closed) return;
      if (!this.rejoin || this.tries >= RETRIES) return this.close(this.rejoin ? "connection lost" : "can't reach the server");
      this.h.onReconnecting();
      this.retryTimer = setTimeout(() => this.closed || this._connect(), 1000 * Math.min(4, 2 ** this.tries++));
    }

    _receive(e) {
      let m;
      try {
        if (typeof e.data === "string") m = JSON.parse(e.data);
        else if (this.codec) m = this.codec.decode(new Uint8Array(e.data));
        else return;
      } catch (err) {
        return;
      }
      if (m.t === "welcome") {
        if (m.wire) {
          if (m.wire.v !== DrawvidWire.VERSION) return this.close("This page is out of date — reload it to play online.");
          this.codec = DrawvidWire.compile(m.wire.schema);
        }
        this._send({ t: "c", c: this.colour });
        this._send(this.rejoin ? { t: "jn", r: this.rejoin.r, k: this.rejoin.k } : this.entry);
      } else if (m.t === "p") this._pong(m.i);
      else if (m.t === "hi") this.h.onHello(m.rules);
      else if (m.t === "rm") {
        this.joined = true;
        this.rejoin = { r: m.r, k: m.k };
        this.tries = 0;
        this.h.onRoom(m);
      } else if (m.t === "no") this.h.onNoRoom(m.why, !!this.rejoin);
      else if (m.t === "s") this.h.onSnapshot(m);
      else if (m.t === "err" || m.t === "error") this.close(m.msg || m.message || m.code || "server error"); // (the server's refusals: "This world is full")
    }

    // input: { move, button } (Royale), or the 3D games' stick: { move (its
    // x), z, button }. True if accepted for sending and local prediction.
    input(seq, input) {
      if (!this.joined || this.closed || this.ws.readyState !== WebSocket.OPEN || performance.now() - this.heardAt > STALL_MS) return false;
      const m = { t: "i", s: seq, m: input.move, b: input.button };
      if (input.z) m.z = input.z;
      if (this.codec && this.codec.has("i")) this._sendRaw(this.codec.encode(m));
      else this._send(m);
      return true;
    }

    // Watching (entry w), into a room after all: the room's handlers, its
    // entry, and our name and colour as they are now.
    enter(handlers, entry, name, colour) {
      this.h = handlers;
      this.entry = entry;
      if (name !== this.name) this.rename(name);
      this.colour = colour;
      this._send({ t: "c", c: colour });
      this._send(entry);
      return this;
    }

    startNow() {
      this._send({ t: "go" });
    }

    vote(option) {
      this._send({ t: "v", o: option });
    }

    pick(game) {
      this._send({ t: "pk", g: game });
    }

    rename(name) {
      this.name = name;
      this._send({ t: "n", name });
    }

    close(reason) {
      if (this.closed) return;
      this.closed = true;
      try {
        this.ws.close();
      } catch (e) {}
      if (reason) this.h.onClose(reason);
    }

    _send(m) {
      this._sendRaw(JSON.stringify(m));
    }

    _sendRaw(data) {
      const ws = this.ws;
      if (ws.readyState !== WebSocket.OPEN) return; // (as without ?lag: nothing's sent before it's open, so nothing before the join)
      later(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      });
    }
  }

  window.AppleNet = Net;

  // A snapshot apple's flags ([x, y, vx, vy, squish, flags, facing]: Branch
  // Climber's, and Big Apple's): alive 1, grounded 2, charging 4, pounding
  // 8, fully charged SNAP_FULL_CHARGE. Onto core apple `a` (core.js Apple;
  // its APPLE_FIELDS are the full state, `me`, instead); alive returned.
  const SNAP_FULL_CHARGE = 16;
  window.SNAP_FULL_CHARGE = SNAP_FULL_CHARGE;
  window.decodeSnapFlags = (a, flags) => {
    a.grounded = !!(flags & 2);
    a.charging = !!(flags & 4);
    a.pounding = !!(flags & 8);
    a.charge = flags & SNAP_FULL_CHARGE ? APPLE_CORE.C.CHARGE_TIME : 0;
    return !!(flags & 1);
  };

  // The snapshot clock the online views share (royale-online.js: the clouds
  // and Branch Climber; online3d.js: the 3D games). `c` holds `snaps`, the
  // recent snapshots oldest first, and `renderK`, the (fractional) server
  // step everyone else is drawn at: INTERP steps behind the newest (67 ms:
  // two snapshot gaps), so there's always one to blend toward. Prediction
  // and reconciliation stay with each caller.
  const INTERP = 4;
  window.SnapClock = {
    // Start again (a new match, or the clouds) from step k's snapshot.
    reset(c, k) {
      c.snaps = [];
      c.renderK = k - INTERP;
    },

    // A snapshot in; the last 40 are kept.
    push(c, s) {
      c.snaps.push(s);
      if (c.snaps.length > 40) c.snaps.shift();
    },

    // A frame dt seconds on: renderK runs at real time, eased toward INTERP
    // behind the newest snapshot (or put there, if it's over 30 steps off).
    // The two snapshots round it, and f, how far it is from s0 to s1.
    advance(c, dt) {
      const snaps = c.snaps;
      const newest = snaps[snaps.length - 1];
      const target = newest.k - INTERP;
      c.renderK += dt / STEP_DT;
      if (Math.abs(target - c.renderK) > 30) c.renderK = target;
      else c.renderK += (target - c.renderK) * 0.05;
      let s0 = snaps[0];
      let s1 = newest;
      for (let i = snaps.length - 1; i > 0; i--) {
        if (snaps[i - 1].k <= c.renderK) {
          s0 = snaps[i - 1];
          s1 = snaps[i];
          break;
        }
      }
      const f = s1.k > s0.k ? Math.max(0, Math.min(1, (c.renderK - s0.k) / (s1.k - s0.k))) : 1;
      return { s0, s1, f };
    },
  };
})();
