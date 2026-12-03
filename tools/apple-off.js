// Makes assets/thumbs/apple-off.webp, Multiplayer's "offline" (index.css
// #netState): Apple Ninja's mark for an apple let fall (ninja.js
// _strikeArt: the apple crossed out), in grey.
//
//   node tools/apple-off.js
//
// Chrome: the usual place on a Mac, or CHROME=/path/to/chrome.

const fs = require("fs");
const path = require("path");
const { ROOT, log, serve, chrome, tab } = require("./browser");

(async () => {
  const server = await serve();
  const browser = await chrome();
  try {
    const t = await tab(browser, "off", { width: 600, height: 600 });
    await t.open(`http://127.0.0.1:${server.address().port}/index.html`);
    await t.until("window.royale && royale.state === 'title'", "the title", 60);
    await t.run("royale._buildSolo('ninja').then(() => 1)");
    const strike = "getComputedStyle(document.getElementById('soloHud')).getPropertyValue('--strike')";
    await t.until(`${strike}.length > 20`, "Ninja's mark", 60);
    const out = await t.run(`(async () => {
      const img = new Image();
      img.src = ${strike}.match(/url\\("?([^")]+)"?\\)/)[1];
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.filter = "grayscale(1) brightness(2.1)";
      ctx.drawImage(img, 0, 0);
      return canvas.toDataURL("image/webp", 0.9);
    })()`);
    const file = path.join(ROOT, "assets/thumbs/apple-off.webp");
    fs.writeFileSync(file, Buffer.from(out.split(",")[1], "base64"));
    log("wrote", path.relative(ROOT, file), t.errors.length ? t.errors : "");
  } finally {
    browser.close();
    server.close();
    setTimeout(() => process.exit(0), 600);
  }
})();
