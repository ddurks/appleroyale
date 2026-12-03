// Copterthon, signing up with PARTY3D. Needs copterthon.js and
// copterthon-view.js. Practice against bots only, so far: with no `online`
// part (online3d.js) it isn't offered online (README "Copterthon" says
// what's left).

(function () {
  "use strict";

  const { Rules, Mode, NAME, HOW_TO } = Copterthon;
  PARTY3D.add({ id: "copterthon", name: NAME, how: HOW_TO, Mode, Rules });
})();
