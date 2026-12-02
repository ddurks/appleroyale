// What's deployed, and whether its server accepts this checkout's page:
// the page's commit (<meta name="release">, from deploy.sh), the server's
// (/stats revision), and the server's `hi` fingerprints against the ones
// this checkout works out. The probe asks to join a room that doesn't
// exist, which gets the `hi` and changes nothing.
// Usage: node tools/release-status.js [page-url] [server-ws-url]
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const Wire = require(path.join(ROOT, "wire.js"));
const modeDigest = require(path.join(ROOT, "modes/digest.js"));
const core = require(path.join(ROOT, "core.js"));

const PAGE = process.argv[2] || "https://appleroyale.drawvid.com/";
const SERVER = process.argv[3] || "wss://apple-world.drawvid.com";

// royale.js's fingerprint string: GAME_ORDER's online games, the clouds, NET_PROTOCOL.
function expectedRules() {
  const royale = fs.readFileSync(path.join(ROOT, "royale.js"), "utf8");
  const order = JSON.parse(royale.match(/const GAME_ORDER = (\[[^\]]*\]);/)[1]);
  const protocol = royale.match(/const NET_PROTOCOL = (\d+);/)[1];
  const file = (id) => path.join(ROOT, "modes", `${id === "stump" ? "sumo" : id}.js`);
  const digests = order.map((id) => (id === "royale" ? core.rulesDigest() : modeDigest(id, require(file(id)))));
  return [...digests, modeDigest("clouds", require(file("clouds"))), protocol].join(".");
}

function hello() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(SERVER);
    ws.binaryType = "arraybuffer";
    let codec = null;
    const timer = setTimeout(() => (ws.close(), reject(new Error(`no hi from ${SERVER}`))), 10000);
    const send = (m) => ws.send(JSON.stringify(m));
    ws.onopen = () => (send({ t: "auth", token: "" }), send({ t: "join", name: "release-check" }));
    ws.onerror = () => reject(new Error(`cannot reach ${SERVER}`));
    ws.onmessage = (e) => {
      const m = typeof e.data === "string" ? JSON.parse(e.data) : codec && codec.decode(new Uint8Array(e.data));
      if (m?.t === "welcome") {
        if (m.wire) codec = Wire.compile(m.wire.schema);
        send({ t: "jn", r: "ZZZZZZZZ", k: "" });
        if (m.wire && m.wire.v !== Wire.VERSION) console.log(`wire   server v${m.wire.v}, page v${Wire.VERSION}`);
      } else if (m?.t === "hi") {
        clearTimeout(timer);
        ws.close();
        resolve(m.rules);
      }
    };
  });
}

(async () => {
  const html = await (await fetch(PAGE)).text();
  const release = html.match(/<meta name="release" content="([^"]+)"/)?.[1] || "unstamped";
  const statsUrl = SERVER.replace(/^ws/, "http").replace(/\/$/, "") + "/stats";
  const stats = await (await fetch(statsUrl)).json();
  console.log(`page   ${release}  ${PAGE}`);
  console.log(`server ${stats.revision || "unknown"}  ${SERVER}`);
  const [want, got] = [expectedRules(), await hello()];
  console.log(`rules  server ${got}\n       page   ${want}`);
  if (want !== got) {
    console.log("MISMATCH: this checkout's page would be told to reload.");
    process.exit(1);
  }
  console.log("ok: the server accepts this checkout's page.");
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
