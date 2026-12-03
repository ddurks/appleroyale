// Copter Clash, signing up with PARTY3D. Needs copterclash.js and
// copterclash-view.js. Practice against bots only, so far: with no `online`
// part (online3d.js) it isn't offered online (README "Copter Clash" says
// what's left).

(function () {
  "use strict";

  const { Rules, Mode, NAME, HOW_TO } = CopterClash;
  PARTY3D.add({ id: "copterclash", name: NAME, how: HOW_TO, Mode, Rules });
})();
