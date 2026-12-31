// Online play: a WebSocket to the Apple Royale world (drawvidverse
// worldserver, games/appleroyale). Speaks its protocol:
//   → auth, join, c (your apple's colour), then one of q (a public room),
//     mk (make a private room, playing a game), jn (join one by its code, or
//     rejoin yours with your token), w (watch the public room q would
//     join: its clouds' snapshots, no seat; then q, mk or jn); v (your vote: one of the games a public
//     room offers), pk (a private room's host picks its game), go (and
//     starts it), i (one step's input), n (rename),
//     rp (report the name of someone else in your room)
//   ← welcome, hi (the server's rules fingerprints), rm (your room: its code,
//     who's in it, its vote or game), no (a room you can't join), s
//     (snapshot, 30/s: of its clouds, or of the match you're in)
// The socket, auth and join (with NET_PROTOCOL: a server speaking another
// turns the page away as out of date), reconnects and the binary messages
// are drawvidverse's shared connection (drawvid-net.js, DrawvidNet, and
// wire.js, its codec: both copied from there by its
// tools/scripts/copy-wire.sh); the welcome brings the binary messages'
// schema. See the server's games/appleroyale/protocol.ts.
//
// A connection lost while in a room is tried again (RETRIES times, a little
// longer between each), and the room rejoined with your token: the server
// keeps your place, and your apple, for a while. Not in one, it's lost.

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

  // ?lag=100 delays every message 100 ms each way (testing on localhost):
  // the socket DrawvidNet opens, with each event and send put off.
  const LAG = +new URLSearchParams(location.search).get("lag") || 0;
  class LagSocket {
    constructor(url) {
      const ws = (this.ws = new WebSocket(url));
      for (const on of ["onopen", "onmessage", "onclose", "onerror"]) ws[on] = (e) => setTimeout(() => this[on] && this[on](e), LAG);
    }
    get readyState() {
      return this.ws.readyState;
    }
    set binaryType(type) {
      this.ws.binaryType = type;
    }
    send(data) {
      setTimeout(() => this.ws.readyState === WebSocket.OPEN && this.ws.send(data), LAG);
    }
    close() {
      this.ws.close();
    }
  }

  // Snapshots come 30 a second; none for this long and the link has
  // stalled. Inputs aren't sent into it meanwhile: they'd only pile up and
  // arrive in one late burst (the server keeps just the newest few).
  const STALL_MS = 500;
  const OFFLINE_MS = 5000; // nothing heard for this long: as good as offline
  const PING_MS = 1000; // pinged this often
  const SHAKY_MS = 2000; // unstable is said at least this long
  const RETRIES = 6; // reconnecting: after about 1, 2, 4, 4, 4, 4 s (the server keeps your place 30 s)

  class Net {
    // handlers: onHello(rules), onRoom(rm), onNoRoom(why), onNameBlocked(), onSnapshot(s),
    // onReconnecting(), onClose(reason), onFull(kind: "game", which turns
    // us away, or "drawvidverse", the server out of room: tried again
    // shortly). entry: the first message after the colour: { t: "q" } |
    // { t: "mk", g } | { t: "jn", r }.
    constructor(name, colour, handlers, entry) {
      this.h = handlers;
      this.colour = colour;
      this.entry = entry;
      this.closed = false;
      this.joined = false;
      this.full = null; // turned away as full (its kind), till welcomed
      this.rejoin = null; // { r, k }: our room and token, once we're in one
      this.shakyAt = -Infinity;
      this.heardAt = performance.now();
      this.pingAt = 0; // when the ping out was sent (0: none)
      this.pingI = 0;
      this.pingNext = 0;
      const net = this;
      this.conn = DrawvidNet.connect({
        url: serverUrl(),
        name,
        v: NET_PROTOCOL,
        retries: RETRIES,
        backoffMs: 1000,
        maxBackoffMs: 4000,
        // (The socket kept as ws: tools/stall-check.js holds its messages.)
        WebSocket: function (url) {
          return (net.ws = LAG ? new LagSocket(url) : new WebSocket(url));
        },
        onWelcome: (m, again) => this._welcome(again),
        onMessage: (m) => this._receive(m),
        onStatus: (status) => this._status(status),
        onFull: (kind) => {
          if (this.closed) return;
          this.full = kind;
          this.h.onFull(kind);
        },
        onOutdated: () => this.close("This page is out of date — reload it to play online."),
      });
    }

    // How the link is, for the pill: "connecting" (not reached yet),
    // "online", "unstable" (stalled, or just lost and trying again) or
    // "offline".
    get state() {
      const now = performance.now();
      const quiet = now - this.heardAt;
      if (this.closed || this.full) return "offline";
      if (!this.conn.codec) return quiet > OFFLINE_MS ? "offline" : "connecting";
      if (quiet > OFFLINE_MS) return "offline";
      return this._shaky(now) || now - this.shakyAt < SHAKY_MS ? "unstable" : "online";
    }

    // Whether the link's stalled or down right now (lately: shakyAt, kept
    // by ping()).
    _shaky(now) {
      return this.conn.status !== "online" || now - this.heardAt > STALL_MS;
    }

    // Called each frame: when the link was last shaky kept (for `state`);
    // the server pinged once a second (it answers at once), how long it
    // takes kept as pingMs: smoothed, and as long as one not answered yet
    // has been (a stall). None before the first answer.
    ping() {
      const now = performance.now();
      if (this.conn.codec && this._shaky(now)) this.shakyAt = now;
      if (this.pingAt) {
        if (this.pingMs !== undefined && now - this.pingAt > PING_MS) this.pingMs = Math.max(this.pingMs, now - this.pingAt);
        return;
      }
      if (this.closed || now < this.pingNext || !this.conn.send({ t: "p", i: this.pingI + 1 })) return;
      this.pingI++;
      this.pingAt = now;
      this.pingNext = now + PING_MS;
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
      if (!this.closed) this.conn.retry();
    }

    // The link's state, from DrawvidNet: reconnecting is only for a room
    // (or a busy drawvidverse, which it tries again itself); offline, out
    // of tries or closed by the server, is the end.
    _status(status) {
      if (this.closed) return;
      if (status === "connecting" || status === "reconnecting") this.joined = false;
      if (status === "reconnecting") {
        if (!this.rejoin && !this.full) return this.close("can't reach the server");
        if (this.rejoin) this.h.onReconnecting();
      } else if (status === "offline") this.close(this.full ? "" : this.rejoin ? "connection lost" : "can't reach the server");
    }

    // Welcomed (again, after a reconnect: our room rejoined with its token).
    _welcome(again) {
      if (this.closed) return;
      this.heardAt = performance.now();
      this.full = null;
      this.pingAt = 0;
      this._send({ t: "c", c: this.colour });
      this._send(again && this.rejoin ? { t: "jn", r: this.rejoin.r, k: this.rejoin.k } : this.entry);
    }

    _receive(m) {
      if (this.closed) return;
      this.heardAt = performance.now();
      if (m.t === "p") this._pong(m.i);
      else if (m.t === "hi") this.h.onHello(m.rules);
      else if (m.t === "rm") {
        this.joined = true;
        this.rejoin = { r: m.r, k: m.k };
        this.h.onRoom(m);
      } else if (m.t === "no") this.h.onNoRoom(m.why, !!this.rejoin);
      else if (m.t === "nb") this.h.onNameBlocked();
      else if (m.t === "s") this.h.onSnapshot(m);
      else if ((m.t === "err" || m.t === "error") && !/_FULL$/.test(m.code)) this.close(m.msg || m.message || m.code || "server error"); // (a full one: onFull)
    }

    // input: { move, button } (Royale), or the 3D games' stick: { move (its
    // x), z, button }. True if accepted for sending and local prediction.
    input(seq, input) {
      if (!this.joined || this.closed || performance.now() - this.heardAt > STALL_MS) return false;
      const m = { t: "i", s: seq, m: input.move, b: input.button };
      if (input.z) m.z = input.z;
      return this.conn.send(m);
    }

    // Watching (entry w), into a room after all: the room's handlers, its
    // entry, and our name and colour as they are now.
    enter(handlers, entry, name, colour) {
      this.h = handlers;
      this.entry = entry;
      this.rename(name);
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

    report(name) {
      this._send({ t: "rp", n: name });
    }

    rename(name) {
      this._send({ t: "n", name });
    }

    close(reason) {
      if (this.closed) return;
      this.closed = true;
      this.conn.close();
      if (reason) this.h.onClose(reason);
    }

    // (Nothing's sent till we're welcomed, so nothing before the join.)
    _send(m) {
      this.conn.send(m);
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
