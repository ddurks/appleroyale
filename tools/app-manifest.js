// The site's files as the app keeps them (app/README.md): prints JSON,
//   { at, release, files: { "<path>": "<sha256>", … } }
// at: when it was made (ms): of two copies of the page, the app plays the
// later. deploy.sh puts it on the site as app.json, after the files in it;
// app/build.js puts one in the app.
// Usage: node tools/app-manifest.js <release>
"use strict";
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const release = process.argv[2];
if (!release) throw new Error("Usage: node tools/app-manifest.js <release>");
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8" });
const lines = (text) => text.split("\n").filter(Boolean);
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

const paths = new Set([
  ...lines(run("node", "tools/stamp-assets.js", "--list", "index.html")),
  ...lines(run("git", "ls-files", "assets")),
  ...fs.readdirSync(path.join(ROOT, "build")).map((f) => `build/${f}`),
]);
const files = { "index.html": sha256(run("node", "tools/stamp-assets.js", "index.html", release)) };
for (const p of paths) files[p] = sha256(fs.readFileSync(path.join(ROOT, p)));
console.log(JSON.stringify({ at: Date.now(), release, files }));
