// The page's classic scripts (index.html's, but the engine's) share one
// top-level scope: royale.js and its royale-*.js parts, and common.js,
// logo.js, grass.js, room-panels.js beside them. A name declared at the top
// of two of them stops the page at load (let, const, class) or quietly
// takes the place of the first (function, var). This fails on either,
// naming the files.
//
//   node tools/royale-scope-check.js

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const files = [...html.matchAll(/<script src="([^"]+\.js)"/g)].map((m) => m[1]).filter((f) => !/^(node_modules|build)\//.test(f));

// Each file's top-level names (declarations at the start of a line, the
// convention these files keep; a destructuring const's names too).
const DECL = /^(?:const|let|var|class|function\*?|async function)\s+(?:([A-Za-z_$][\w$]*)|\{([^}]*)\}|\[([^\]]*)\])/gm;
const seen = new Map(); // name → file
const failed = [];
for (const f of files) {
  const src = fs.readFileSync(path.join(ROOT, f), "utf8");
  for (const m of src.matchAll(DECL)) {
    const names = m[1] ? [m[1]] : (m[2] || m[3]).split(",").map((p) => p.split(":").pop().split("=")[0].trim().replace(/^\.\.\./, "")).filter(Boolean);
    for (const name of names) {
      if (seen.has(name) && seen.get(name) !== f) failed.push(`${name}: ${seen.get(name)} and ${f}`);
      else seen.set(name, f);
    }
  }
}

// And as the browser sees them, near enough: all of them as one script,
// compiled (not run; the leading ";" keeps any "use strict" from applying
// to the rest). A let, const or class clash the pattern above missed shows
// here as a SyntaxError.
try {
  new vm.Script(";" + files.map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n;\n"), { filename: "page" });
} catch (e) {
  failed.push(`the page's scripts together: ${e.message}`);
}

for (const f of failed) console.log("FAIL", f);
console.log(failed.length ? `${failed.length} clash(es) in the page's shared scope` : `ok   ${files.length} scripts, ${seen.size} top-level names, no clashes`);
process.exit(failed.length ? 1 : 0);
