// ═══════════════════════════════════════════════════════════════════════
// Apple Royale's screen: the shake, the charge ring, colours and names,
// the labels and status line, and the tree column behind it all.
// ═══════════════════════════════════════════════════════════════════════

// Methods of royale.js's Game, loaded after it and sharing its top-level
// scope.
"use strict";

// The tree: the Apple Toss tree cut down its middle, seen from the front
// (assets/treecolumn.glb, appletree.blend's RoyaleColumn scene): trunk, the
// far half of the canopy's bottom, then a leafy wall piece that repeats
// upward for ever. Scaled so its sides are past the screen's
// (_updateBgScroll). Sizes are the model's.
const COLUMN_R = 10; // its wall's radius
const COLUMN_SCALE_MIN = 1.6;
const COLUMN_Z = 60; // all of it (the near half too) behind the apples and grass, and in front of the lobby's clouds
const COLUMN_BASE_H = 16.1; // ground to where the wall starts
const COLUMN_H = 3 * 2 * Math.PI * 1.3; // one repeat of the wall
const COLUMN_TILES = 3; // enough to fill the tallest view at its smallest
const COLUMN_TOP_H = 9.7; // the dome at its top, scallops and all
const COLUMN_DEEP = 0.34; // how dark its leaves get, deepest inside
const COLUMN_OPEN_TIME = 1.4; // seconds for the near half to fade away as a round begins

// Screen shake. Stomped on: a jittery wobble ("hit"). Stomping: one
// vertical thump that springs back ("bounce"). Pounds shake harder;
// knocked out, hardest.
const SHAKE_STOMP = 0.18; // peak camera offset, world units
const SHAKE_POUND = 0.32;
const SHAKE_OUT = 0.45;
const SHAKE_DECAY = 9; // 1/s, exponential falloff
const SHAKE_BOUNCE = 0.14;
const SHAKE_BOUNCE_POUND = 0.24;
const SHAKE_BOUNCE_FREQ = 30; // rad/s — one slow bob, vs the hit's fast jitter
const SHAKE_BOUNCE_DECAY = 7;

// Bot names, by seat (so every online client agrees). One fewer than the
// seats: a bot in the last seat takes the name a player's seat leaves unused.
const BOT_NAMES = [
  "Jimmy", "Applebert", "Fear", "Applito", "Hugo", "Abi Al-Apple", "Urpple", "Ahhpple", "Applefonso",
];

Object.assign(Game.prototype, {
  // Start a shake unless a stronger one is still running.
  shake(amount, kind = "hit") {
    if (amount < this.shakeAmp) return;
    this.shakeAmp = amount;
    this.shakeT = 0;
    this.shakeKind = kind;
    navigator.vibrate?.(Math.round(amount * 150)); // and the phone with it, as hard
  },

  _updateShake(dt) {
    if (this.shakeAmp < 0.005) return;
    const t = this.shakeT;
    this.shakeT += dt;
    if (this.shakeKind === "bounce") {
      // Dip down, then spring back up past rest and settle.
      this.shakeAmp *= Math.exp(-SHAKE_BOUNCE_DECAY * dt);
      this.shakeOff.y = -this.shakeAmp * Math.cos(t * SHAKE_BOUNCE_FREQ);
    } else {
      // Two out-of-step sines: jittery without looking like random noise.
      this.shakeAmp *= Math.exp(-SHAKE_DECAY * dt);
      this.shakeOff.x = this.shakeAmp * Math.sin(t * 61);
      this.shakeOff.y = this.shakeAmp * Math.cos(t * 47);
    }
    this.camera.position.x += this.shakeOff.x;
    this.camera.position.y += this.shakeOff.y;
  },

  // ── UI ───────────────────────────────────────────────────────────

  // A charge jump's charge, drawn round your apple in the world (index.html
  // #charge): a ring filling up, gold once full (and the phone ticks).
  _updateCharge() {
    const el = document.getElementById("charge");
    const v = this.views[this.humanIdx];
    const a = v && v.core.alive ? v.core : null;
    const f = a && a.charging ? Math.max(0, (a.charge - C.CHARGE_TAP) / (C.CHARGE_TIME - C.CHARGE_TAP)) : 0;
    if (f === 1 && !this.chargeFull) navigator.vibrate?.(15);
    this.chargeFull = f === 1;
    el.style.display = f > 0 ? "block" : "none";
    if (!f) return;
    const canvas = this.engine.getRenderingCanvas();
    const vp = this.camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
    const vpm = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true));
    const p = BABYLON.Vector3.Project(new V3(v.x, v.y - APPLE_FOOT + APPLE_BODY / 2, 0), BABYLON.Matrix.IdentityReadOnly, vpm, vp);
    const size = Math.max(56, (1.5 * APPLE_BODY * canvas.clientHeight) / (this.camera.orthoTop - this.camera.orthoBottom)); // never lost under a thumb
    el.style.width = el.style.height = `${size.toFixed(1)}px`;
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
    el.style.setProperty("--charge", f.toFixed(2));
    el.classList.toggle("full", f === 1);
  },

  // Your apple in colour i (round the end of APPLE_COLOURS), from now on.
  _setColour(i) {
    this.colour = (i + APPLE_COLOURS.length) % APPLE_COLOURS.length;
    store.set(COLOUR_KEY, this.colour);
    paintApple(this.logo.apple.node, this.colour);
    this._showColour();
  },

  // Your apple, between its arrows on the multiplayer screen: a picture in
  // each colour (assets/thumbs, made by tools/thumbs.js).
  _showColour() {
    document.getElementById("meApple").src = `assets/thumbs/apple-${this.colour}.webp`;
  },

  // Apple i's colour: yours your own; online, each player's (bots red);
  // offline, the bots take the other colours in turn, never yours.
  _colourOf(i) {
    if (i === this.humanIdx) return this.colour;
    if (this.online) return (this.online.colours && this.online.colours[i]) || 0;
    return otherColour(i - (i > this.humanIdx ? 1 : 0), this.colour);
  },

  _setPlayerName(raw) {
    this.playerName = raw.trim().slice(0, 16);
    store.set(NAME_KEY, this.playerName);
    // Online, tell the server once typing pauses.
    clearTimeout(this.renameTimer);
    this.renameTimer = setTimeout(() => {
      if (this.online) this.online.net.rename(this.playerName || "Apple");
    }, 400);
  },

  _nameOf(i) {
    if (i === this.humanIdx) return this.playerName || "You";
    const online = this.online && this.online.names && this.online.names[i];
    if (online) return online;
    if (i < BOT_NAMES.length) return BOT_NAMES[i];
    for (let seat = 0; seat < BOT_NAMES.length; seat++) if (!this._isBot(seat)) return BOT_NAMES[seat];
    return BOT_NAMES[0];
  },

  // Everyone but you offline; online, the seats without a player's name.
  _isBot(i) {
    return i !== this.humanIdx && !(this.online && this.online.names && this.online.names[i]);
  },

  // Each apple's name, centered just under it (HTML over the canvas).
  _updateLabels() {
    if (!this.namesEl) return;
    while (this.labels.length < this.views.length) {
      const el = document.createElement("div");
      this.namesEl.appendChild(el);
      this.labels.push(el);
    }
    while (this.labels.length > this.views.length) this.labels.pop().remove();
    const canvas = this.engine.getRenderingCanvas();
    const vp = this.camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
    const vpm = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true));
    // Yours first; a bot's name that would overlap one already shown isn't.
    const placed = [];
    const order = [...this.views].sort((a, b) => (b.index === this.humanIdx) - (a.index === this.humanIdx));
    for (const v of order) {
      const el = this.labels[v.index];
      let show = v.core.alive;
      if (!show) {
        el.style.display = "none";
        continue;
      }
      const name = this._nameOf(v.index);
      if (el.textContent !== name) {
        el.textContent = name;
        el.size = null;
      }
      el.classList.toggle("me", v.index === this.humanIdx);
      el.classList.toggle("bot", this._isBot(v.index));
      const p = BABYLON.Vector3.Project(new V3(v.x, v.y - APPLE_FOOT - 0.1, 0), BABYLON.Matrix.IdentityReadOnly, vpm, vp);
      const y = Math.min(p.y, canvas.clientHeight - 24); // keep it on screen (the lobby ground is at the very bottom)
      // Its size, measured once per name and screen width.
      if (!el.size || el.size.vw !== innerWidth) {
        el.style.display = "";
        el.size = el.offsetWidth ? { vw: innerWidth, w: el.offsetWidth, h: el.offsetHeight } : null;
      }
      const { w, h } = el.size || { w: 0, h: 0 };
      if (this._isBot(v.index)) show = !placed.some((q) => Math.abs(q.x - p.x) < (q.w + w) / 2 && Math.abs(q.y - y) < (q.h + h) / 2);
      el.style.display = show ? "" : "none";
      if (!show) continue;
      placed.push({ x: p.x, y, w, h });
      el.style.transform = `translate(${p.x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 0)`;
    }
  },

  // One short status line, top left.
  _updateHUD() {
    if (!this.hud) return;
    this._updateBar();
    let text = "";
    if (this.online) {
      text = this._onlineStatus(this.online.mirror && this.state !== "over" ? this._aliveStatus() : "");
      this._renderRoom();
    }
    else if (this.state === "lobby") text = `Round starts in ${Math.max(0, Math.ceil(this.lobbyTimer))}`;
    else if (this.state !== "transition" && this.state !== "title" && this.state !== "ascent") text = this._aliveStatus();
    if (text !== this.hud.textContent) this.hud.textContent = text;
  },

  _aliveStatus() {
    const left = this.round.apples.filter((a) => a.alive).length;
    const you = this.round.apples[this.humanIdx];
    if (this.state === "over") return "";
    return you && !you.alive ? `You're out · ${left} left` : `${left} apples left`;
  },

  // "Menu" (back to the title), top left: in a lobby, the clouds, a round
  // over, a solo game.
  _updateBar() {
    const menu = !!this.solo || this.state === "lobby" || this.state === "clouds" || (!this.online && this.state === "over");
    if (this.menuBtn.hidden === menu) this.menuBtn.hidden = !menu;
  },

  // Big words mid-screen (arena3d.js showBanner, as the 3D games'); `how`
  // for the lobby's what-to-do.
  setBanner(text, how = false) {
    showBanner(text, how);
    this.howShown = how ? text : ""; // (_update)
  },

  // The tree, standing on the lobby's ground, with copies of its repeating
  // piece kept round the view by _updateBgScroll.
  async _buildColumn() {
    const scene = this.scene;
    const c = await BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "treecolumn.glb", scene);
    c.addAllToScene();
    const column = new BABYLON.TransformNode("column", scene);
    column.position.set(0, LOBBY_GROUND_Y, COLUMN_Z);
    column.rotation.y = Math.PI; // its open side to the camera
    const root = c.rootNodes[0];
    root.parent = column;
    for (const m of c.materials) {
      m.backFaceCulling = false; // the leaves are seen from both sides
      m.twoSidedLighting = true;
    }
    const parts = (node, name) => node.getChildren().filter((n) => n.name.endsWith(name)); // a copy's are "<copy>.name"
    const tile = parts(root, "column_tile")[0];
    for (let i = 1; i < COLUMN_TILES; i++) tile.clone("column_tile", tile.parent);
    this.column = column;

    // The near half, making the tree whole until a round begins, when it
    // fades away: the model's column_front_* pieces (leaves facing out),
    // mirrored through the cut, on materials of their own to fade.
    const front = new BABYLON.TransformNode("columnFront", scene);
    front.parent = column;
    front.scaling.z = -1;
    const frontRoot = new BABYLON.TransformNode("columnFrontRoot", scene); // placed as the model's root is
    frontRoot.parent = front;
    frontRoot.scaling.copyFrom(root.scaling);
    frontRoot.rotationQuaternion = root.rotationQuaternion && root.rotationQuaternion.clone();
    for (const n of root.getChildren().filter((n) => n.name.startsWith("column_front_"))) n.parent = frontRoot;
    const frontTile = parts(frontRoot, "column_front_tile")[0];
    for (let i = 1; i < COLUMN_TILES; i++) frontTile.clone("column_front_tile", frontRoot);
    this.columnFront = front;
    this.columnFrontMats = new Map();
    for (const m of frontRoot.getChildMeshes(false)) {
      if (!m.material) continue;
      if (!this.columnFrontMats.has(m.material)) {
        const mat = m.material.clone(`${m.material.name}_front`);
        mat.needDepthPrePass = false; // on while it fades (_updateColumn): then it fades as one skin, not leaf through leaf
        mat.forceDepthWrite = true; // whole, it's drawn once, nearest leaves in front
        mat.transparencyMode = BABYLON.Material.MATERIAL_ALPHABLEND;
        this.columnFrontMats.set(m.material, mat);
      }
      m.material = this.columnFrontMats.get(m.material);
      m.renderingGroupId = 1; // over the branches, trunk and far half, under the apples
    }
    this.columnOpen = 0; // 0 whole … 1 the near half gone
    // The inside's leaves, not drawn while the near half covers them (the
    // dark skin shows through the near leaves instead); once they're drawn
    // the skin goes, so the sky shows between them.
    this.columnBack = root.getChildMeshes(false).filter((m) => m.material && /leaf/.test(m.material.name));
    for (const m of this.columnBack) m.setEnabled(false);
    this.columnSkin = root.getChildMeshes(false).filter((m) => m.material && /canopy/.test(m.material.name));

    this.branchMats.platform = c.materials.find((m) => /bark/.test(m.name)) || this.branchMats.platform;

    // Inside, the leaves darken with how deep into the tree they are (how
    // far behind the cut), to none at its edges.
    for (const m of c.materials) new ColumnDepth(m, this);
    // Readied now, while hidden, so a round's start doesn't stall on it.
    for (const m of this.columnBack) m.material.forceCompilation(m);

    // The pieces of each half: the wall's repeats, and the treetop dome
    // (seen on the title and the fall from it).
    this.columnHalves = [[root, "column"], [frontRoot, "column_front"]].map(([r, name]) => ({
      tiles: parts(r, `${name}_tile`),
      top: parts(r, `${name}_top`)[0],
    }));
    for (const m of column.getChildMeshes(false)) m.isPickable = false;
  },

  // The near half is there in the title and the lobbies, and fades out as a
  // round begins (and back for the next lobby).
  _updateColumn(dt) {
    if (!this.columnFront) return;
    const whole = this.state === "lobby" || this.state === "title" || this.state === "loading" || this.state === "ascent";
    const to = whole ? 0 : 1;
    if (this.columnOpen === to) return;
    this.columnOpen = Math.max(0, Math.min(1, this.columnOpen + ((to ? 1 : -1) * dt) / COLUMN_OPEN_TIME));
    this.columnFront.setEnabled(this.columnOpen < 1);
    for (const m of this.columnBack) m.setEnabled(this.columnOpen > 0);
    for (const m of this.columnSkin) m.setEnabled(this.columnOpen === 0);
    for (const mat of this.columnFrontMats.values()) {
      mat.alpha = 1 - this.columnOpen;
      mat.needDepthPrePass = this.columnOpen > 0; // whole, it needn't be drawn twice
    }
  },

  // Hop the tree's repeats up by whole pieces to keep them round the view:
  // the picture is unchanged, but it never ends.
  _updateBgScroll() {
    if (this.columnHalves) {
      // Wide enough for the view, whatever its shape, with room to spare.
      const scale = Math.max(COLUMN_SCALE_MIN, (this.camera.orthoRight + 3) / COLUMN_R);
      this.column.scaling.setAll(scale);
      const wall = LOBBY_GROUND_Y + COLUMN_BASE_H * scale; // where the repeats start
      let first = Math.max(0, Math.floor((this.camera.position.y + this.camera.orthoBottom - wall) / (COLUMN_H * scale)));
      // While the treetop is there (the title, and the fall from it), only
      // as many pieces as fit under it; in a round, on up for ever.
      const top = !!this.crown && this.crown.isEnabled();
      const fit = top ? Math.max(0, Math.floor((this.crown.position.y - 1 - COLUMN_TOP_H * scale - wall) / (COLUMN_H * scale))) : Infinity;
      first = Math.min(first, Math.max(0, fit - COLUMN_TILES));
      for (const half of this.columnHalves) {
        half.tiles.forEach((t, i) => {
          t.setEnabled(first + i < fit);
          t.position.y = COLUMN_BASE_H + (first + i) * COLUMN_H;
        });
        half.top.setEnabled(top);
        if (top) half.top.position.y = COLUMN_BASE_H + fit * COLUMN_H; // its lowest leaves hang over the wall's top ones
      }
    }
  },
});
