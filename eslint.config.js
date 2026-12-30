// ESLint for this repo: `npm run lint`. Two rules matter here, no-undef and
// no-unused-vars, for the two kinds of file:
//
// - The page's scripts (every local <script src> in index.html): plain
//   scripts sharing one global scope, in load order. What one leaves for the
//   others (a top-level const/let/class/function, `const { a, b } = …`, or
//   `window.X = …` / a UMD's `root.X = …`) is gathered here from all of them
//   and given to each as a global, so only a name nobody defines is flagged;
//   top-level names aren't checked for use (another file may be their user).
//   The rules files also run in node (`typeof module`), so `module` and
//   `require` are known.
// - Everything else (tools/, bots/, this file): node scripts.
//
// bots.js (generated), bots/policies/ (bot generations) and bots/archive/
// aren't linted.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const globals = require("globals");

const page = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const scripts = [...page.matchAll(/<script src="([^"?#:]+)"/g)].map((m) => m[1]).filter((f) => !/^(node_modules|build)\//.test(f));

const shared = { BABYLON: "readonly", module: "readonly", require: "readonly" };
for (const file of scripts) {
  const src = fs.readFileSync(path.join(__dirname, file), "utf8");
  for (const [, name] of src.matchAll(/^(?:const|let|var|class|function\*?|async function)\s+([A-Za-z_$][\w$]*)/gm)) shared[name] = "writable";
  for (const [, list] of src.matchAll(/^(?:const|let|var)\s*\{([^}]*)\}\s*=/gm)) {
    for (const part of list.split(",")) {
      const name = part.split(":").pop().split("=")[0].trim(); // (`a: b = 1` → b)
      if (name) shared[name] = "writable";
    }
  }
  for (const [, name] of src.matchAll(/\b(?:window|root|globalThis|self)\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)) shared[name] = "writable";
}

const rules = {
  "no-undef": "error",
  "no-unused-vars": ["warn", { args: "none", caughtErrors: "none" }],
};

module.exports = [
  { ignores: [".claude/", "node_modules/", "build/", "app/www/", "app/ios/", "bots.js", "bots/policies/", "bots/archive/"] },
  {
    files: ["**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "commonjs", globals: { ...globals.node } },
    rules,
  },
  {
    // (tools/leaf/light-leaves.js runs in a page too, put there by bake.js; app/native.js, by app/build.js.)
    files: [...scripts, "tools/leaf/light-leaves.js", "app/native.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.browser, ...shared } },
    rules: { ...rules, "no-unused-vars": ["warn", { vars: "local", args: "none", caughtErrors: "none" }] },
  },
];
