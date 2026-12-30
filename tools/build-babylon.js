// Builds build/babylon.js, the engine the page loads: Babylon.js trimmed to
// the classes the page's scripts name (every `BABYLON.X` in them) and the
// glTF loader, as one script setting window.BABYLON. The whole engine
// (node_modules/babylonjs) is twice its size, to download and to parse.
// Beside it goes the Draco decoder the tree models need, so nothing comes
// from Babylon's CDN. `npm install` runs it, and so do deploy.sh,
// app/build.js and tools/quick-check.sh: a class the page starts using is
// in the next build.
//
//   node tools/build-babylon.js
"use strict";
const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const CORE = path.join(ROOT, "node_modules/@babylonjs/core");
// What the page uses through methods rather than names, which a class's
// own module doesn't bring along: picking (scene.pick), instances and thin
// instances, animation groups' playing, the loading screen the loader asks
// for.
const EFFECTS = ["Culling/ray", "Meshes/instancedMesh", "Meshes/thinInstanceMesh", "Animations/animatable", "Loading/loadingScreen"];

const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const scripts = [...page.matchAll(/<script src="([^"?#:]+)"/g)].map((m) => m[1]).filter((f) => !/^(node_modules|build)\//.test(f));
const names = new Set();
for (const f of scripts) for (const [, n] of fs.readFileSync(path.join(ROOT, f), "utf8").matchAll(/\bBABYLON\.([A-Za-z_$][\w$]*)/g)) names.add(n);

// Each name's module: the one whose (.pure) file exports it.
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith(".js") && !p.endsWith("index.js") && !/legacy/i.test(p)) files.push(p);
  }
})(CORE);
const from = new Map();
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  for (const n of names) {
    if (from.has(n)) continue;
    if (new RegExp(`^export (?:declare )?(?:abstract )?(?:class|const|var|let|function|enum) ${n}\\b|^export \\{ ${n} \\}`, "m").test(src)) {
      from.set(n, path.relative(CORE, f).replace(/(\.pure)?\.js$/, ""));
    }
  }
}
const missing = [...names].filter((n) => !from.has(n));
if (missing.length) throw new Error(`Not found in @babylonjs/core: ${missing.join(", ")}`);

const byModule = new Map();
for (const [n, m] of from) byModule.set(m, [...(byModule.get(m) || []), n]);
const sorted = [...names].sort();
const entry = [
  ...[...byModule].sort().map(([m, ns]) => `import { ${ns.sort().join(", ")} } from "@babylonjs/core/${m}.js";`),
  ...EFFECTS.map((m) => `import "@babylonjs/core/${m}.js";`),
  `import "@babylonjs/loaders/glTF/2.0/index.js";`,
  `import { Tools } from "@babylonjs/core/Misc/tools.js";`,
  `Tools.ScriptBaseUrl = "build";`, // (where the decoder's fetched from)
  `window.BABYLON = { ${sorted.join(", ")} };`,
].join("\n");

const version = require(path.join(CORE, "package.json")).version;
esbuild.buildSync({
  stdin: { contents: entry, resolveDir: ROOT },
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  legalComments: "none",
  banner: { js: `// Babylon.js ${version} (@babylonjs/core, @babylonjs/loaders): ${sorted.length} classes. Built by tools/build-babylon.js.` },
  outfile: path.join(ROOT, "build/babylon.js"),
  logLevel: "warning",
});
for (const f of ["draco_wasm_wrapper_gltf.js", "draco_decoder_gltf.wasm"]) fs.copyFileSync(path.join(CORE, "assets/Draco", f), path.join(ROOT, "build", f));
