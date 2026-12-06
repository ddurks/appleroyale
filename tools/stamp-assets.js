// Print an HTML page with each local script and stylesheet URL versioned by
// its content (?v=<hash>), and the release's git commit in
// <meta name="release">, so a deployed page names the exact files it loads.
// deploy.sh uploads the stamped copy; the checked-in page stays unversioned.
// With --list, print just those local files instead, one a line (relative
// to the page): what deploy.sh uploads.
// Usage: node tools/stamp-assets.js <page.html> <release>
//        node tools/stamp-assets.js --list <page.html>
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ASSET = /(<script src="|<link rel="stylesheet" href=")([^"?#:]+)(?:\?[^"]*)?"/g;

if (process.argv[2] === "--list") {
  const page = process.argv[3];
  if (!page) throw new Error("Usage: node tools/stamp-assets.js --list <page.html>");
  for (const [, , file] of fs.readFileSync(page, "utf8").matchAll(ASSET)) console.log(file);
  process.exit(0);
}

const [page, release] = process.argv.slice(2);
if (!page || !release) throw new Error("Usage: node tools/stamp-assets.js <page.html> <release>");
const dir = path.dirname(page);

const html = fs
  .readFileSync(page, "utf8")
  .replace(ASSET, (_, lead, file) => {
    const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, file))).digest("hex").slice(0, 10);
    return `${lead}${file}?v=${hash}"`;
  })
  .replace("<head>", `<head>\n    <meta name="release" content="${release}" />`);
if (!html.includes('name="release"')) throw new Error(`${page} has no <head>`);
process.stdout.write(html);
