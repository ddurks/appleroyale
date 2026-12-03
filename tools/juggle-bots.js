// Keepy Uppy's bots, measured headless (the rules, no page): rounds of ten
// bots all at one level, and rounds of the levels mixed.
//
//   node tools/juggle-bots.js [rounds]
//
// Per level: how long a bot lasts (s, mean), hits a second, how high its
// bumper is when it hits (a share of the box: mean, 10th–90th percentile),
// its finger's height on average and how far it goes a second; mixed, its
// mean place (1 the best) and the rounds it won.

const J = require("../modes/juggle.js");
const ROUNDS = +process.argv[2] || 40;
const CAP = 60 * 300; // steps a round, at most
const NAMES = ["easy", "medium", "hard"];
const pct = (s, q) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
const mean = (list, f) => list.reduce((s, a) => s + f(a), 0) / list.length;

function rounds(levelsOf) {
  const out = [];
  for (let s = 0; s < ROUNDS; s++) {
    const levels = levelsOf(s);
    const r = new J.Round(1000 + s * 7919, levels);
    r.start();
    const t = levels.map(() => null), hy = levels.map(() => []);
    const f = levels.map(() => ({ y: 0, n: 0, went: 0, x0: null, y0: 0 }));
    for (let k = 0; k < CAP && !r.over; k++) {
      r.events.length = 0;
      r.step();
      for (const a of r.apples) {
        if (!a.alive) continue;
        const q = f[a.i], { fx, fy } = a.bot;
        if (q.x0 !== null) q.went += Math.hypot(fx - q.x0, fy - q.y0);
        Object.assign(q, { x0: fx, y0: fy, y: q.y + fy, n: q.n + 1 });
      }
      for (const e of r.events) {
        if (e.type === "hit") hy[e.i].push(e.y / J.TOP);
        if (e.type === "out") t[e.i] = r.t;
      }
    }
    r.apples.forEach((a) => out.push({ level: levels[a.i], life: t[a.i] ?? r.t, hits: a.hits, place: a.place || 1, hy: hy[a.i], f: f[a.i] }));
  }
  return out;
}

for (let L = 0; L < 3; L++) {
  const all = rounds(() => Array(10).fill(L));
  const hy = all.flatMap((a) => a.hy).sort((p, q) => p - q);
  const steps = mean(all, (a) => a.f.n);
  const pc = (v) => (v * 100).toFixed(0) + "%";
  console.log(
    `${NAMES[L].padEnd(6)} alone: lasts ${mean(all, (a) => a.life).toFixed(1)} s (longest ${Math.max(...all.map((a) => a.life)).toFixed(0)}), ` +
      `${(mean(all, (a) => a.hits) / mean(all, (a) => a.life)).toFixed(2)} hits/s, hits at ${pc(mean(hy, (v) => v))} up (${pc(pct(hy, 0.1))}–${pc(pct(hy, 0.9))}), ` +
      `finger at ${pc(mean(all, (a) => a.f.y) / steps / J.TOP)} up, going ${(mean(all, (a) => a.f.went) / steps / J.DT).toFixed(1)} u/s`,
  );
}
const mixed = rounds((s) => [0, 0, 0, 1, 1, 1, 2, 2, 2, s % 3]);
for (let L = 0; L < 3; L++) {
  const m = mixed.filter((a) => a.level === L);
  console.log(`${NAMES[L].padEnd(6)} mixed: place ${mean(m, (a) => a.place).toFixed(2)}, lasts ${mean(m, (a) => a.life).toFixed(1)} s, won ${m.filter((a) => a.place === 1).length}/${ROUNDS} rounds`);
}
