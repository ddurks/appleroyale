// Gathers the page into app/www, what the app carries: the files deploy.sh
// uploads (tools/app-manifest.js lists them), and index.html with the app's
// layer (native.html's tags: native.css, native.js) added. The manifest goes
// in too: the app updates from there (ios/App/App/GameViewController.swift).
//
//   node app/build.js   (npm run build, in app/, then syncs it into Xcode's project)
"use strict";
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const WWW = path.join(__dirname, "www");
const LAYER = ["native.html", "native.css", "native.js"];
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8" });
const copy = (from, to) => fs.cpSync(from, path.join(WWW, to), { recursive: true });

run("node", "tools/build-babylon.js");
const release = run("git", "rev-parse", "--short=12", "HEAD").trim() + (run("git", "status", "--porcelain") ? "-dirty" : "");
const manifest = run("node", "tools/app-manifest.js", release);

fs.rmSync(WWW, { recursive: true, force: true });
for (const f of Object.keys(JSON.parse(manifest).files)) copy(path.join(ROOT, f), f);
for (const f of LAYER) copy(path.join(__dirname, f), f);

const page = run("node", "tools/stamp-assets.js", "index.html", release);
const html = page.replace("</head>", fs.readFileSync(path.join(__dirname, "native.html"), "utf8") + "</head>");
if (html === page) throw new Error("index.html has no </head>");
fs.writeFileSync(path.join(WWW, "index.html"), html);
fs.writeFileSync(path.join(WWW, "app.json"), manifest);
console.log(`app/www: the page at ${release}`);
