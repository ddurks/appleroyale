// Online play: a WebSocket to the Apple Royale world (drawvidverse
// worldserver, games/appleroyale). Speaks its protocol:
//   → auth, join, c (your apple's colour), then one of q (a public room),
//     mk (make a private room, playing a game), jn (join one by its code, or
//     rejoin yours with your token); v (your vote: one of the games a public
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
      this._connect();
    }

    _connect() {
      this.joined = false;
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

    // The connection's gone: in a room, try again; else that's it.
    _lost() {
      if (this.closed) return;
      if (!this.rejoin || this.tries >= RETRIES) return this.close(this.rejoin ? "connection lost" : "can't reach the server");
      this.h.onReconnecting();
      setTimeout(() => this.closed || this._connect(), 1000 * Math.min(4, 2 ** this.tries++));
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
      } else if (m.t === "hi") this.h.onHello(m.rules);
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
      later(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      });
    }
  }

  window.AppleNet = Net;
})();
