// Each game's rules fingerprint as Chrome (node: V8) and Safari
// (JavaScriptCore, the jsc that comes with every Mac) work it out: they
// must be the same, or the server (node) turns every iPhone away as out of
// date. Math.hypot, exp, sin, cos and atan2 can differ in the last digit
// engine to engine, and a game's rules can make that matter; only + − × ÷
// and sqrt come out alike everywhere (modes/rules-util.js has the rules' own).
//
//   node tools/engines-check.js
//
// Skipped, not failed, with no jsc (not a Mac).

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const JSC = process.env.JSC || "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc";
// Each game: its file, and the global it sets in a page.
const GAMES = { stump: ["sumo", "StumpSumo"], timber: ["timber", "Timber"], vine: ["vine", "VineLine"], bigapple: ["bigapple", "BigApple"], balance: ["balance", "Balance"], copterclash: ["copterclash", "CopterClash"], juggle: ["juggle", "Juggle"] };

if (!fs.existsSync(JSC)) {
  console.log(`no jsc at ${JSC}: skipped`);
  process.exit(0);
}

const digest = require(path.join(ROOT, "modes/digest.js"));
const inNode = { royale: require(path.join(ROOT, "core.js")).rulesDigest() };
for (const [id, [file]] of Object.entries(GAMES)) inNode[id] = digest(id, require(path.join(ROOT, `modes/${file}.js`)));

// The same in JavaScriptCore: the files loaded as a page loads them.
const script = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "engines-")), "digests.js");
fs.writeFileSync(
  script,
  [
    "var window = this, module = undefined;",
    `load(${JSON.stringify(path.join(ROOT, "modes/digest.js"))}); load(${JSON.stringify(path.join(ROOT, "core.js"))}); load(${JSON.stringify(path.join(ROOT, "modes/rules-util.js"))});`,
    'print("royale " + window.APPLE_CORE.rulesDigest());',
    ...Object.entries(GAMES).map(([id, [file, global]]) => `load(${JSON.stringify(path.join(ROOT, `modes/${file}.js`))}); print(${JSON.stringify(id)} + " " + window.modeDigest(${JSON.stringify(id)}, window.${global}.Rules));`),
  ].join("\n"),
);
const inJsc = Object.fromEntries(execFileSync(JSC, [script], { encoding: "utf8" }).trim().split("\n").map((l) => l.split(" ")));
fs.rmSync(path.dirname(script), { recursive: true, force: true });

let failed = 0;
for (const id of Object.keys(inNode)) {
  const same = inNode[id] === inJsc[id];
  if (!same) failed++;
  console.log(`${same ? "ok  " : "FAIL"} ${id}: Chrome ${inNode[id]}, Safari ${inJsc[id]}`);
}
console.log(failed ? `${failed} FAILED: rules that differ by engine (see the top of this file)` : "all ok");
process.exit(failed ? 1 : 0);
