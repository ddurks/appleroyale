// Keepy Uppy, signing up with PARTY3D. Needs juggle.js and juggle-view.js.
// Practice against bots only, so far: with no `online` part (online3d.js)
// it isn't offered online (README "Keepy Uppy" says what's left).

(function () {
  "use strict";

  const { Rules, Mode, NAME, HOW_TO } = Juggle;
  PARTY3D.add({ id: "juggle", name: NAME, how: HOW_TO, Mode, Rules });
})();
