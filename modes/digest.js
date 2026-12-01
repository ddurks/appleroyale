// The 3D party games' rules fingerprints (core.js rulesDigest is Royale's):
// a round of the game, played headless with made-up seeded inputs, hashed.
// The page and the server (drawvidverse runs these same files, copied by its
// tools/scripts/sync-appleroyale.sh) each work them out; online, a page
// whose fingerprints differ from the server's is told to reload. Positions
// are rounded, so last-digit differences in two engines' maths don't count.
//
//   modeDigest(id, Rules)   id, the game's; Rules, its module.exports
//
// The round to play is the game's own to say: its rules export
// fingerprint({ mix, press, pads }), which plays one from a fixed seed with
// `pads` (ten made-up sticks, { x, z, b }, moved on a step by press()) for
// inputs, and mix()es in what each step came to (numbers, to three places;
// anything else as text) and who won. modes/snatch.js's is the one to copy.
// (Stump's and timber's, the first two, are here instead.)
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
    if (id === "stump") {
      const round = new Rules.Round(12345, pads.map(() => null));
      const inputs = () => pads.map((p) => ({ x: p.x, z: p.z, button: p.b }));
      for (let k = 0; k < 120; k++) press(), round.lobby(inputs());
      round.start();
      for (let k = 0; k < 60 * 30 && !round.over; k++) {
        press();
        round.step(inputs());
        for (const a of round.apples) mix(a.x), mix(a.z), mix(a.y), mix(a.state);
      }
      mix(round.winner);
    } else if (id === "timber") {
      const round = new Rules.Round(12345, Rules.N, 2);
      for (let k = 0; k < 60 * 30 && round.phase !== "over"; k++) {
        press();
        round.step(pads.map((p) => ({ x: p.x, z: p.z, jump: p.b })));
        for (const a of round.apples) mix(a.x), mix(a.z), mix(a.y), mix(a.alive);
        for (const t of round.trees) mix(t.state);
        mix(round.logs.length);
      }
      mix(round.winner);
    } else Rules.fingerprint({ mix, press, pads });
    return h.toString(16).padStart(8, "0");
  }

  if (typeof module !== "undefined" && module.exports) module.exports = modeDigest;
  else window.modeDigest = modeDigest;
})();
