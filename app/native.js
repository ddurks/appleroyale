// What the app gives the page that a browser would (only the app loads
// this: build.js adds it): the whole screen, and navigator.vibrate.
"use strict";
(function () {
  // Drawn under the notch and home bar; native.css keeps the controls clear.
  document.querySelector("meta[name=viewport]").content += ", viewport-fit=cover";

  // iPhones have no navigator.vibrate: the same calls, as taps of the Taptic
  // Engine, a longer buzz a harder tap. A pattern is [buzz, gap, buzz, …].
  const tap = (ms) => {
    const style = ms <= 15 ? "LIGHT" : ms <= 40 ? "MEDIUM" : "HEAVY";
    window.Capacitor.nativePromise("Haptics", "impact", { style }).catch(() => {});
  };
  navigator.vibrate = (pattern) => {
    let at = 0;
    [].concat(pattern).forEach((ms, i) => {
      if (i % 2 === 0 && ms > 0) at ? setTimeout(tap, at, ms) : tap(ms);
      at += ms;
    });
    return true;
  };
})();
