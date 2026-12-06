#!/usr/bin/env node
// Every game's rules fingerprint against fingerprints.json (the repo root):
// royale's from core.js (rulesDigest), and each rules file's in modes/ from
// modes/digest.js, as the page and the server work them out. A fingerprint
// that moved means a round now plays differently: if that was meant, update
// fingerprints.json and release the page and the server together
// (docs/releasing.md). A new game needs its entry there too.
//
// The rules files are found, not listed: modes/<m>.js but the drawing
// (-view), the online part (-online) and the helpers (digest, rules-util):
// any whose exports have the rules' N and a Round (or Lobby, or
// fingerprint). Its id is the file's name, but stump's (modes/sumo.js).
//
//   node tools/fingerprints-check.js

"use strict";
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const expected = require(path.join(ROOT, "fingerprints.json"));
const modeDigest = require(path.join(ROOT, "modes/digest.js"));

const got = { royale: require(path.join(ROOT, "core.js")).rulesDigest() };
for (const file of fs.readdirSync(path.join(ROOT, "modes")).sort()) {
  const m = file.match(/^([a-z0-9]+)\.js$/);
  if (!m || m[1] === "digest") continue; // (rules-util and the rest have a "-")
  const Rules = require(path.join(ROOT, "modes", file));
  if (!Rules || Rules.N === undefined || !(Rules.Round || Rules.Lobby || Rules.fingerprint)) continue;
  const id = m[1] === "sumo" ? "stump" : m[1];
  got[id] = modeDigest(id, Rules);
}

let failed = 0;
for (const id of new Set([...Object.keys(expected), ...Object.keys(got)])) {
  const [want, have] = [expected[id], got[id]];
  const ok = want === have;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${id.padEnd(12)} ${have || "(no rules file found)"}${ok ? "" : `  fingerprints.json: ${want || "(none)"}`}`);
}
if (failed) {
  console.error(`${failed} moved. If the rules were meant to change, update fingerprints.json.`);
  process.exit(1);
}
