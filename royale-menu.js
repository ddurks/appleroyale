// ═══════════════════════════════════════════════════════════════════════
// Apple Royale's title and menus: the difficulty, the fall
// to the lobby and the rise back up, picking a game, and the solo games.
// ═══════════════════════════════════════════════════════════════════════

// Methods of royale.js's Game, loaded after it and sharing its top-level
// scope.
"use strict";

const ASCENT_TIME = 2; // seconds for the view to rise back up to the title's sky
const LOGO_OUT_TIME = 0.3; // the logo fading as the choice of game comes in
const LOGO_IN_TIME = 0.7; // …where the logo fades in over this long, from when the view's all but there
const SOLO_OUT = [0.35, 0.9]; // a solo game's picture fades from over the sky between these shares of the way up
// The single-player games (their classes: _buildSolo).
// `best`: your best, as each game keeps it, for its button ("" if none).
const SOLOS = [
  { id: "toss", name: "Toss", best: () => +store.get(`toss.best${+store.get("toss.dist", 0) % 3}`, 0) || "" }, // at the distance you play
  { id: "run", name: "Run", best: () => (+store.get("run.best", 0) ? `${store.get("run.best")} m` : "") },
  { id: "ninja", name: "Ninja", best: () => +store.get("ninja.best", 0) || "" },
  { id: "maze", name: "Maze", best: mazeBest },
  { id: "copter", name: "Copter", best: () => +store.get("copter.best", 0) || "" },
  { id: "flight", name: "Flight", best: () => +store.get("flight.best", 0) || "" },
];
// Maze's furthest level done: past the last made one, the deepest; else
// how many have a best time (they're done in order).
function mazeBest() {
  let n = +store.get("maze.deepest", 0);
  if (!n) while (+store.get(`maze.best${n}`, 0)) n++;
  return n ? `Level ${n}` : "";
}
// Each choice of game's own address (index.html, served there too: deploy.sh,
// serve.json); the title's is "/".
const MENU_PATHS = { single: "/singleplayer", multi: "/multiplayer", practice: "/multiplayer" };
// Invite's and Join's pictures: an envelope with the game's apple
// (assets/thumbs/apple-0.webp) inside, in white, and the same one open,
// the apple coming out.
// The same view, envelope and apple, so they match.
const ENVELOPE_INK = 'fill="#fff8ec" stroke="#16300f" stroke-width="2.5" stroke-linejoin="round"';
const INVITE_ICON = `<svg class="icon" viewBox="0 0 64 60" aria-hidden="true">
  <rect x="2" y="24" width="60" height="34" rx="2" ${ENVELOPE_INK}/>
  <filter id="appleWhite"><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncR type="linear" slope="0.35" intercept="0.7"/><feFuncG type="linear" slope="0.35" intercept="0.7"/><feFuncB type="linear" slope="0.35" intercept="0.7"/></feComponentTransfer></filter>
  <image href="assets/thumbs/apple-0.webp" x="19" y="28" width="26" height="26" filter="url(#appleWhite)"/>
  <path d="M2 24 L32 40 L62 24" fill="none" stroke="#16300f" stroke-width="2.5" stroke-linejoin="round"/>
</svg>`;
const JOIN_ICON = `<svg class="icon" viewBox="0 0 64 60" aria-hidden="true">
  <path d="M2 24 L32 4 L62 24 Z" fill="#efe0c4" stroke="#16300f" stroke-width="2.5" stroke-linejoin="round"/>
  <rect x="2" y="24" width="60" height="34" fill="#efe0c4" stroke="#16300f" stroke-width="2.5"/>
  <image href="assets/thumbs/apple-0.webp" x="19" y="14" width="26" height="26"/>
  <path d="M2 24 L32 40 L62 24 L62 56 Q62 58 60 58 L4 58 Q2 58 2 56 Z" ${ENVELOPE_INK}/>
</svg>`;
// Leaving the title, the camera falls from the sky past the treetop (its
// crown sits CROWN_SCREENS screens of canopy above the lobby's view) and
// down to the lobby (logo.js FALL_TIME), the logo's apple coming along.
const CROWN_SCREENS = 2;

Object.assign(Game.prototype, {
  _setDifficulty(i) {
    if (this.state !== "select" || !BOT_TIERS[i]) return;
    this.difficulty = i;
    store.set(DIFFICULTY_KEY, String(i));
    this._renderTitleMenu();
  },

  // The game to play: the one picked, or one at random (not the one just
  // played).
  _chooseGame() {
    if (this.pick !== "random") return this.pick;
    const ids = games().map((m) => m.id).filter((id) => id !== this.mode);
    return ids[Math.floor(Math.random() * ids.length)];
  },

  // The radio group: the bots' difficulty.
  _renderTitleMenu() {
    const radio = (attr, opts, on) =>
      opts.map(([v, label]) => `<button data-${attr}="${v}" role="radio" aria-checked="${v === on}">${label}</button>`).join("");
    document.getElementById("tiers").innerHTML = radio("tier", BOT_TIERS.map((t, i) => [String(i), t.name]), String(this.difficulty));
  },

  // ── Title ──────────────────────────────────────────────────────────

  // The title screen: sky. A message (why online play ended) shows above the menu.
  _showTitle(message) {
    this._clearRound();
    this.round = null;
    this.state = "title";
    this.column?.setEnabled(true); // (gone while in the clouds; not yet there as the page opens)
    this.descent = null;
    document.body.classList.remove("falling");
    const camY = this.camera.position.y;
    this._placeCrown();
    this.crown.setEnabled(true);
    // Risen to: keep the sky's clouds, moved with the treetop.
    if (this.ascent) for (const c of this.clouds.clouds) c.mesh.position.y += this.camera.position.y - camY;
    else this.clouds.scatter();
    this.ascent = null;
    this.clouds.show(true);
    this.logo.show(true);
    document.body.classList.remove("arriving", "royale");
    document.body.classList.add("titlescreen");
    this._setPath("/");
    document.getElementById("titlemsg").textContent = message || (this.invite ? `You're invited to lobby ${this.invite}: Multiplayer to join.` : "");
    this._renderTitleMenu();
    this.setBanner("");
    this._updateHUD();
  },

  // Where the logo fits: between the name box and the title's menu, in CSS
  // pixels down from the canvas's top.
  _logoBand() {
    const box = this.engine.getRenderingCanvas().getBoundingClientRect();
    return { top: 64, bottom: document.getElementById("title").getBoundingClientRect().top - box.top - 16 };
  },

  _hideTitle() {
    this.logoIn = null;
    this.logo.fade(1);
    this.logo.show(false);
    document.body.classList.remove("titlescreen");
  },

  // The treetop: where the tree's dome stands during the title and the
  // fall from it (a round's climb goes on up for ever without it).
  _buildCrown() {
    this.crown = new BABYLON.TransformNode("crown", this.scene);
    this.crown.setEnabled(false);
  },

  // The crown CROWN_SCREENS screens above the top of the lobby's view (or of
  // a view at height `from`: a round's, to rise from), and the title's
  // camera just clear of it, all sky.
  _placeCrown(from = LOBBY_CAM_Y) {
    const cam = this.camera;
    const viewH = cam.orthoTop - cam.orthoBottom;
    this.crown.position.y = from + cam.orthoTop + CROWN_SCREENS * viewH;
    cam.position.set(0, this.crown.position.y - cam.orthoBottom + 1, -18);
    this._updateBgScroll();
  },

  // From the title: fall to the lobby's view, leaving the logo in the sky.
  _beginDescent(fromY) {
    this.descent = { t: 0, from: fromY, launchY: fromY };
    document.body.classList.add("falling"); // name labels wait for the landing
    this.logo.show(true);
    this.logo.startFall();
    this.crown.setEnabled(true);
  },

  // Where your apple stands (feet), for the logo's apple to land on.
  _landingSpot() {
    const v = this.views[this.humanIdx];
    return { x: v.core.x, y: v.core.y - APPLE_FOOT };
  },

  // The camera's height while falling from the title (null when not). The
  // end is the lobby's view, wherever that is this frame.
  _advanceDescent(dt) {
    const d = this.descent;
    if (!d) return null;
    d.t += dt;
    this.clouds.update(dt);
    const to = LOBBY_CAM_Y;
    // Your apple is the logo's until it lands.
    const you = this.views[this.humanIdx];
    if (d.t >= FALL_END) {
      this.descent = null;
      document.body.classList.remove("falling");
      this.logo.show(false);
      this.crown.setEnabled(false);
      this.clouds.show(false);
      if (you) you.mesh.setEnabled(true);
      return to;
    }
    if (you) you.mesh.setEnabled(false);
    const camAt = (t) => d.from + (to - d.from) * fallEase(t / FALL_TIME);
    const camY = camAt(d.t);
    const viewH = this.camera.orthoTop - this.camera.orthoBottom;
    this.logo.fallFrame(d.t, dt, camY, camAt(FALL_SHRINK), to, this._landingSpot(), viewH);
    return camY;
  },

  // Back to the title, the fall in reverse: the view rises up the tree to
  // the sky, where the logo fades in, then the menu. From a solo game
  // (`solo`) its own camera swings up to the sky as its picture fades.
  // Without a message, it's to the choice of game it was picked from
  // instead (`menu`), with no logo.
  _beginAscent(message, solo) {
    const menu = !message && this.selectKind;
    const cam = this.camera;
    if (this.state === "clouds") {
      this.state = "ascent";
      this._updateOrtho(); // (the clouds' view is its own)
    }
    let from = { x: cam.position.x - this.shakeOff.x, y: cam.position.y - this.shakeOff.y };
    this.shakeOff.x = this.shakeOff.y = 0;
    // The treetop two screens above wherever the view is, the title above it.
    this._placeCrown(solo ? undefined : Math.max(LOBBY_CAM_Y, from.y));
    this.crown.setEnabled(true);
    this.clouds.scatter();
    this.clouds.show(true);
    const to = cam.position.y;
    if (solo) from = { x: 0, y: to };
    cam.position.x = from.x;
    cam.position.y = from.y;
    this._updateBgScroll();
    // The menu laid out, unseen, for the logo to fit over (_logoBand).
    document.getElementById("titlemsg").textContent = message || "";
    document.body.classList.remove("royale");
    document.body.classList.add("arriving");
    this.logo.show(!menu);
    this.logo.fade(0);
    this.logoIn = menu ? null : 0;
    this.descent = null;
    document.body.classList.remove("falling");
    const you = this.views[this.humanIdx];
    if (you) you.mesh.setEnabled(true);
    this.ascent = { t: 0, from, to, message, solo, menu };
    this.state = "ascent";
    if (solo) this.fader.from(solo.scene, solo.camera);
    this._clearLabels();
    this.setBanner("");
    this._updateHUD();
  },

  _advanceAscent(dt) {
    const a = this.ascent;
    a.t += dt;
    this.clouds.update(dt);
    const f = Math.min(1, a.t / ASCENT_TIME);
    const e = fallEase(f);
    this.camera.position.x = a.from.x * (1 - e);
    this.camera.position.y = a.from.y + (a.to - a.from.y) * e;
    this._updateBgScroll();
    if (a.solo) {
      a.solo.out(dt, f);
      const [f0, f1] = SOLO_OUT;
      const gone = Math.min(1, Math.max(0, (f - f0) / (f1 - f0)));
      this.fader.again(1 - gone * gone * (3 - 2 * gone));
    }
    this.logo.update(dt);
    if (e > 0.97) this._fadeLogoIn(dt);
    if (a.t < ASCENT_TIME) return;
    this._showTitle(a.message);
    if (a.menu) this._openSelect(a.menu, true);
  },

  // The logo, fading out as the choice of game comes in.
  _fadeLogoOut(dt) {
    if (this.logoOut == null) return;
    this.logoOut = Math.min(1, this.logoOut + dt / LOGO_OUT_TIME);
    this.logo.fade(1 - this.logoOut);
    if (this.logoOut < 1) return;
    this.logo.show(false);
    this.logoOut = null;
  },

  // The logo, fading in at the end of the way back up (and on, in the title).
  _fadeLogoIn(dt) {
    if (this.logoIn === null) return;
    this.logoIn = Math.min(1, this.logoIn + dt / LOGO_IN_TIME);
    this.logo.fade(this.logoIn);
    if (this.logoIn === 1) this.logoIn = null;
  },

  // Multiplayer, Practice or Single player (`kind`): that screen of
  // index.html #games, fading in from the title. Multiplayer is online: the
  // public lobby, or a private one made (Invite) or joined by code; its
  // Practice button opens practice vs bots (a game or random). Called again
  // to show the code's box. `direct`: straight there, not from the title
  // (no title or logo fading out).
  _openSelect(kind, direct) {
    const multi = kind === "multi";
    const practice = kind === "practice";
    this.selectKind = kind;
    this._setPath(MENU_PATHS[kind]);
    document.getElementById("games").dataset.kind = kind;
    this._setGamesTitle(kind, multi ? "Multiplayer" : practice ? "Practice" : "Single player");
    // Your name and colour among other apples online (Multiplayer only).
    document.getElementById("me").hidden = !multi;
    for (const id of ["publicCap", "online", "privateCap", "rooms", "toPractice"]) document.getElementById(id).hidden = !multi;
    for (const id of ["practiceCap", "tiers", "random"]) document.getElementById(id).hidden = !practice;
    document.getElementById("gamelist").hidden = multi;
    // Each game's picture (assets/thumbs, made by tools/thumbs.js), left out if it has none.
    const thumb = (id) => `<img src="assets/thumbs/${id}.webp" alt="" onerror="this.remove()">`;
    const button = (id, name, note, pic = "") =>
      `<button data-game="${id}">${pic}<span>${name}${note ? `<small>${note}</small>` : ""}</span></button>`;
    const game = (m) => button(m.id, m.name, "", thumb(m.id));
    document.getElementById("gamelist").innerHTML = practice
      ? games().map(game).join("")
      : SOLOS.map((m) => {
          const best = m.best();
          return `<button data-solo="${m.id}">${thumb(m.id)}<span>${m.name}</span>${best ? `<b class="best"><small>Best:</small>${best}</b>` : ""}</button>`;
        }).join("");
    // The trophy turning (assets/thumbs/trophy-spin.webp, tools/trophy-sprite.js).
    document.getElementById("online").innerHTML = button("online", "Apple Royale online", "", '<span class="trophy" aria-hidden="true"><i></i></span>');
    document.getElementById("random").innerHTML = button("random", "Random", "", thumb("random"));
    document.getElementById("toPractice").innerHTML = button("practice", "Practice", "");
    // Private: a lobby of your own (to invite friends to), or a friend's by its code.
    const rooms = document.getElementById("rooms");
    if (this.invite) rooms.innerHTML = button("join", `Join ${this.invite}`, "", JOIN_ICON) + button("private", "Invite", "", INVITE_ICON);
    else if (this.codeEntry) rooms.innerHTML = `<input id="code" maxlength="5" placeholder="Code" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Lobby code" />${button("join", "Join", "", JOIN_ICON)}`;
    else rooms.innerHTML = button("private", "Invite", "", INVITE_ICON) + button("code", "Join", "", JOIN_ICON);
    if (this.codeEntry && multi) document.getElementById("code").focus();
    if (practice) document.querySelector(`#games [data-game="${this.pick}"]`)?.classList.add("last");
    // Online as Multiplayer opens: the public lobby behind it (royale-online.js _watch).
    if (multi) this._watch();
    else if (!practice) this._stopWatching();
    if (this.state === "select") return;
    this.state = "select";
    document.body.classList.remove("titlescreen");
    document.body.classList.add("selecting");
    document.body.classList.toggle("direct", !!direct);
    this.logoIn = null;
    this.logoOut = direct ? null : 0;
    if (direct) this.logo.show(false);
  },

  // The screen's name over it: the logo's words made with its text
  // (assets/thumbs/title-<kind>.webp, tools/title-images.js).
  _setGamesTitle(kind, text) {
    const img = document.getElementById("gamesTitle");
    img.src = `assets/thumbs/title-${kind}.webp`;
    img.alt = text;
  },

  // The address shown (`path`), keeping its query (?room, ?server).
  _setPath(path) {
    if (location.pathname !== path) history.replaceState(null, "", path + location.search + location.hash);
  },

  // Back: from Practice to Multiplayer, else to the title.
  _backSelect() {
    if (this.selectKind === "practice" && !this.soloLoading) return this._openSelect("multi");
    this._closeSelect();
  },

  // Back from the choice of game to the title, the logo fading back in.
  _closeSelect() {
    if (this.soloLoading) return;
    if (this.online && !this.online.view) {
      // (Still connecting: never mind.)
      this.online.net.close();
      this.online = null;
    }
    this._stopWatching();
    this.codeEntry = false;
    this.state = "title";
    this._setPath("/");
    document.body.classList.remove("selecting");
    document.body.classList.add("titlescreen");
    this.logo.show(true);
    this.logoIn = this.logoOut === null ? 0 : 1 - this.logoOut;
    this.logoOut = null;
  },

  // The game picked (`id`, or "random", from its button `btn`) begins:
  // Royale falls from the sky into its lobby; a 3D one (built the first
  // time, the button busy meanwhile) fades in.
  async _pickGame(id, btn) {
    if (this.soloLoading) return;
    // Tilting: the tap that got here is iOS's leave to ask for it.
    if (Tilt.on) Tilt.ask(); // (refused: ◀ ▶ steer, arena3d.js Stick)
    if (id === "practice") return this._openSelect("practice");
    // The tree, if it's still coming (_columnReady): waited for, the button
    // busy, by everything from here on. Branch Climber and online play
    // are in it, and a 3D game's next (_again) may be Branch Climber.
    if (id !== "code" && !this.column && (!(await this._buildBusy("column", btn)) || this.state !== "select")) return;
    if (["online", "private", "code", "join"].includes(id)) return this._pickOnline(id, btn);
    this.pick = id;
    store.set(MODE_KEY, id);
    const game = this._chooseGame();
    if (!this._party3d(game)) {
      this._stopWatching(); // (the title's sky to fall from)
      return this._play(game);
    }
    if (!this.solos[game] && (!(await this._buildBusy(game, btn)) || this.state !== "select")) return;
    this.fader.from(this.scene, this.camera, [this.logo.root]);
    this._stopWatching();
    document.body.classList.remove("selecting");
    this.logo.show(false);
    this.logoOut = null;
    this.clouds.show(false);
    this._enter3d(game);
  },

  // Into the tree with `game` (of games()), vs bots: its lobby.
  _play(game) {
    this.mode = game;
    document.body.classList.remove("selecting");
    this.logoOut = null;
    this.input.sample(); // drop taps made on the title
    document.body.classList.add("royale");
    const fromY = this.camera.position.y;
    this._startLobby();
    this._beginDescent(fromY);
  },

  // A solo game (`kind`), from its button `btn`: built the first time, then
  // the logo's apple falls into it as the title's sky fades away.
  async _playSolo(kind, btn) {
    if (this.soloLoading) return;
    if (kind === "maze") Tilt.ask(); // steered by tilting: the tap that got here is iOS's leave to ask
    if (kind === "flight" && Tilt.on) Tilt.ask(); // (as _pickGame)
    if (!this.solos[kind] && (!(await this._buildBusy(kind, btn)) || this.state !== "select")) return;
    const band = this._logoBand();
    this.fader.from(this.scene, this.camera, [this.logo.root]);
    document.body.classList.remove("selecting");
    this.logoOut = null;
    this._hideTitle();
    this.clouds.show(false);
    this.state = "solo";
    this.solo = this.solos[kind];
    document.body.classList.add("solo", `solo-${kind}`);
    if (this._party3d(kind)) document.body.classList.add("solo-3d"); // (from the console: the title has no 3D games)
    this.solo.enter(band);
    this._updateBar();
  },

  // A solo or 3D party game, built the first time it's wanted (into this.solos).
  // Build `kind` ("column": the tree, _columnReady) from the menu, its
  // button `btn` busy meanwhile. False if
  // it couldn't load: back to the title, saying so (a retry builds again).
  async _buildBusy(kind, btn) {
    this.soloLoading = true;
    btn.classList.add("busy");
    let ok = true;
    try {
      await (kind === "column" ? this._columnReady() : this._buildSolo(kind));
    } catch (error) {
      console.error("Could not load", kind, error);
      ok = false;
    }
    btn.classList.remove("busy");
    this.soloLoading = false;
    if (!ok && this.state === "select") {
      this._closeSelect();
      document.getElementById("titlemsg").textContent = "Couldn't load that game. Check your connection and try again.";
    }
    return ok;
  },

  _buildSolo(kind) {
    this.soloBuilds = this.soloBuilds || {};
    if (!this.soloBuilds[kind]) {
      const Mode = { toss: Toss, run: Run, ninja: Ninja, maze: Maze, copter: Copter, flight: Flight }[kind] || this._party3d(kind).Mode;
      this.soloBuilds[kind] = Mode.create(this.engine, this.engine.getRenderingCanvas())
        .then((s) => (this.solos[kind] = s))
        .catch((error) => {
          delete this.soloBuilds[kind];
          throw error;
        });
    }
    return this.soloBuilds[kind];
  },

  // One of the 3D party games (arena3d.js, modes/*.js), by its id.
  _party3d(id) {
    return PARTY3D.list.find((m) => m.id === id);
  },

  // Into the 3D party game `kind` (built): its lobby, then its round.
  // Played out, it's on to the next game (_again).
  _enter3d(kind) {
    if (this.round) {
      this._clearRound();
      this.round = null;
    }
    this.setBanner("");
    document.body.classList.remove("royale");
    this.mode = kind;
    this.state = "solo";
    this.solo = this.solos[kind];
    this.solo.onAgain = () => this._again();
    document.body.classList.add("solo", `solo-${kind}`, "solo-3d");
    this.solo.enter();
    this._updateBar();
    this._queueNext();
  },

  // The game after this one: the same, or (picked at random) another; a 3D
  // one is built meanwhile.
  _queueNext() {
    this.next = this._chooseGame();
    if (this._party3d(this.next)) this._buildSolo(this.next).catch(() => {}); // (_again builds it again, and says if it can't)
  },

  // A game's played out (offline): on to the next, from the tree's or a 3D
  // game's last picture.
  async _again() {
    if (this.againing) return;
    const game = this.next;
    if (this._party3d(game)) {
      const wait = (this.againing = {});
      try {
        await this._buildSolo(game);
      } catch (error) {
        console.error("Could not load", game, error);
        if (this.againing !== wait) return;
        this.againing = null;
        return this.solo ? this._leaveSolo("Couldn't load the next game. Check your connection and try again.") : this._menu();
      }
      if (this.againing !== wait) return; // gone back to the title meanwhile (_menu)
      this.againing = null;
    }
    if (this.solo) {
      this.fader.from(this.solo.scene, this.solo.camera);
      this._endSolo();
    } else this.fader.from(this.scene, this.camera);
    if (this._party3d(game)) return this._enter3d(game);
    document.body.classList.add("royale");
    this.mode = game;
    this._startLobby();
  },

  _endSolo() {
    this.solo.leave();
    this.solo.onAgain = null;
    this.solo.online = null;
    if (this.online) this.online.d3 = null;
    this.solo = null;
    document.body.classList.remove("solo", ...[...document.body.classList].filter((c) => c.startsWith("solo-")));
  },

  // Out of a solo game, back up to the title (_beginAscent), with a message.
  _leaveSolo(message) {
    const solo = this.solo;
    this._endSolo();
    this._beginAscent(message, solo);
  },

  // Back to the title (from a lobby, the end of an offline round, or a solo game).
  _menu() {
    this.againing = null; // the next game, if it's still being built, isn't wanted
    if (this.online) this._goOffline();
    else if (this.solo) this._leaveSolo();
    else if (this.state === "lobby" || this.state === "over") this._beginAscent();
  },
});
