// Gathers the page into app/www, what the app carries: the files deploy.sh
// uploads (index.html's own list of scripts, assets/ and the engine), and
// index.html with the app's layer (native.css, native.js) added.
//
//   node app/build.js   (npm run build, in app/, then syncs it into Xcode's project)
"use strict";
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const WWW = path.join(__dirname, "www");
const LAYER = ["native.css", "native.js"];
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8" });
const copy = (from, to) => fs.cpSync(from, path.join(WWW, to), { recursive: true });

run("node", "tools/build-babylon.js");
const scripts = run("node", "tools/stamp-assets.js", "--list", "index.html").trim().split("\n");

fs.rmSync(WWW, { recursive: true, force: true });
for (const f of new Set([...scripts, "assets", "build"])) copy(path.join(ROOT, f), f);
for (const f of LAYER) copy(path.join(__dirname, f), f);

const release = run("git", "rev-parse", "--short=12", "HEAD").trim() + (run("git", "status", "--porcelain") ? "-dirty" : "");
const page = run("node", "tools/stamp-assets.js", "index.html", release);
const html = page.replace("</head>", `  <link rel="stylesheet" href="native.css" />\n    <script src="native.js"></script>\n  </head>`);
if (html === page) throw new Error("index.html has no </head>");
fs.writeFileSync(path.join(WWW, "index.html"), html);
console.log(`app/www: the page at ${release}`);
