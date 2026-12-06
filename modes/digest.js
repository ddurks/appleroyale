// The 3D party games' rules fingerprints (core.js rulesDigest is Royale's):
// a round of the game, played headless with made-up seeded inputs, hashed.
// The page and the server (drawvidverse runs these same files, copied by its
// tools/scripts/sync-appleroyale.sh) each work them out; online, a page
// whose fingerprints differ from the server's is told to reload. The rules'
// maths comes out alike in every engine (modes/rules-util.js;
// tools/engines-check.js checks), and positions are mixed in rounded.
//
//   modeDigest(id, Rules)   id, the game's (or "clouds"); Rules, its module.exports
//
// Each game's rules export fingerprint({ mix, press, pads }), which plays a
// round from a fixed seed with `pads` (ten made-up sticks, { x, z, b },
// moved on a step by press()) for inputs, and mix()es in what each step
// came to (numbers, to three places; anything else as text) and who won.
// modes/balance.js's is the one to copy.
//
// Browser: window.modeDigest. Node: module.exports.

(function () {
  "use strict";

  function modeDigest(id, Rules) {
    let h = 0x811c9dc5; // FNV-1a
    const mix = (v) => {
      const s = typeof v === "number" ? v.toFixed(3) : String(v);
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    };
    const rng = Rules.mulberry32(777);
    const pads = Array.from({ length: Rules.N }, () => ({ x: 0, z: 0, b: false }));
    const press = () => {
      for (const p of pads) {
        if (rng() < 0.03) [p.x, p.z] = [rng() * 2 - 1, rng() * 2 - 1];
        if (rng() < 0.04) p.b = !p.b;
      }
    };
    Rules.fingerprint({ mix, press, pads });
    return h.toString(16).padStart(8, "0");
  }

  if (typeof module !== "undefined" && module.exports) module.exports = modeDigest;
  else window.modeDigest = modeDigest;
})();
