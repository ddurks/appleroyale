#!/usr/bin/env node
// Determinism check for core.js: its rulesDigest() (a scripted round through
// every phase, hashed step by step) must come out the same every run, and in
// every JS runtime — online prediction relies on that — and match `royale`
// in fingerprints.json (the repo root), so a change to how a round plays is
// made on purpose: update that value, and release the page and the server
// together (docs/releasing.md). In a browser with core.js loaded, compare
// with APPLE_CORE.rulesDigest().
//
//   node bots/tools/core_check.js

"use strict";
const { rulesDigest } = require("../../core.js");
const { royale } = require("../../fingerprints.json");
const a = rulesDigest();
const b = rulesDigest();
console.log(a);
if (a !== b) {
  console.error("NOT deterministic:", b);
  process.exit(1);
}
if (a !== royale) {
  console.error(`fingerprint moved: fingerprints.json has ${royale}. If the rules were meant to change, update it there.`);
  process.exit(1);
}
