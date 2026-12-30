// ═══════════════════════════════════════════════════════════════════════
// Apple Royale's screen: the shake, the charge ring, colours and names,
// the labels and status line.
// ═══════════════════════════════════════════════════════════════════════

// Methods of royale.js's Game, loaded after it and sharing its top-level
// scope.
"use strict";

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

// What the charge ring reuses each frame (nothing made new a frame).
const HUD_SCRATCH = { charge: new V3(), name: new V3() };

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

  // A charge jump's charge, drawn round your apple in the world (arena3d.js
  // chargeRing).
  _updateCharge() {
    const v = this.views[this.humanIdx];
    chargeRing(v && v.core, this.camera, HUD_SCRATCH.charge.set(v ? v.x : 0, v ? v.y - APPLE_FOOT + APPLE_BODY / 2 : 0, 0));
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

  // Apple i's colour: yours your own; online, the room's seat palette;
  // offline, the bots take the other colours in turn, never yours.
  _colourOf(i) {
    if (i === this.humanIdx) return this.colour;
    const o = this.conn; // (watching too: royale-online.js _watch)
    if (o) return onlineAppleColour(i, o.names, o.colours);
    return otherColour(i - (i > this.humanIdx ? 1 : 0), this.colour);
  },

  _setPlayerName(raw) {
    this.playerName = raw.trim().slice(0, 16);
    store.set(NAME_KEY, this.playerName);
    this._nameBlocked(false);
    // Online (watching too), tell the server once typing pauses.
    clearTimeout(this.renameTimer);
    this.renameTimer = setTimeout(() => {
      if (this.conn) this.conn.net.rename(this.playerName || "Apple");
    }, 400);
  },

  // Under your name, whether the server blocked it (the others see Apple).
  _nameBlocked(blocked) {
    document.getElementById("nameErr").hidden = !blocked;
  },

  _nameOf(i) {
    return botName(i, (this.conn && this.conn.names) || [], this.humanIdx, this.playerName);
  },

  // Everyone but you offline; online, the seats without a player's name.
  _isBot(i) {
    const o = this.conn;
    return i !== this.humanIdx && !(o && o.names && o.names[i]);
  },

  // Each apple's name, centered just under it (arena3d.js NameTags: in the
  // scene, under the apples); none while falling in from the title.
  _updateLabels() {
    if (!this.labels) this.labels = new NameTags(this.scene, this.camera);
    const falling = !!this.descent;
    for (const v of this.views) {
      const kind = v.index === this.humanIdx ? "me" : this._isBot(v.index) ? "bot" : "";
      const at = v.core.alive && !falling ? HUD_SCRATCH.name.set(v.x, v.y - APPLE_FOOT + APPLE_R, 0) : null;
      this.labels.put(v.index, at, APPLE_R, this._nameOf(v.index), kind);
    }
    this.labels.hideFrom(this.views.length);
  },

  // One short status line (below the connection pill in online rooms).
  _updateHUD() {
    if (!this.hud) return;
    this._updateBar();
    let text = "";
    if (this.online) text = this._onlineStatus(this.online.mirror && this.state === "playing" ? this._aliveStatus() : "");
    else if (this.state === "lobby") text = `Round starts in ${Math.max(0, Math.ceil(this.lobbyTimer))} · ${this.round.apples.length} apples`;
    else if (this.state !== "transition" && this.state !== "title" && this.state !== "ascent") text = this._aliveStatus();
    if (text !== this.hud.textContent) this.hud.textContent = text;
  },

  _aliveStatus() {
    if (this.state === "over") return "";
    const left = this.round.apples.filter((a) => a.alive).length;
    return `${left} apples left`;
  },

  // Keep Menu available through the whole match.
  _updateBar() {
    const menu = !!this.online?.view || !!this.solo || this._royaleShown();
    if (this.menuBtn.hidden === menu) this.menuBtn.hidden = !menu;
  },

  // Big words mid-screen (arena3d.js showBanner, as the 3D games'); `how`
  // for the lobby's what-to-do.
  setBanner(text, how = false) {
    showBanner(text, how);
    this.howShown = how ? text : ""; // (_update)
  },
});
