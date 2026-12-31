// ═══════════════════════════════════════════════════════════════════════
// Apple Royale online (net.js): rooms and invites, the clouds between
// matches (modes/clouds.js), and Branch Climber's snapshots and prediction.
// ═══════════════════════════════════════════════════════════════════════

// Methods of royale.js's Game, loaded after it and sharing its top-level
// scope.
"use strict";

// Why a room couldn't be joined (net.js onNoRoom), on the title.
const OUT_OF_DATE = "This page is out of date — reload it to play online.";
// Turned away as full (net.js onFull): the game (that's it), or the whole
// drawvidverse (tried again shortly).
const FULL = {
  game: "Apple Royale is full right now.",
  drawvidverse: "The drawvidverse is full right now — trying again shortly.",
};
const NO_ROOM = {
  none: "There's no lobby with that code.",
  full: "That lobby's full.",
  busy: "Too many tries: wait a minute and try again.",
};
// A snapshot's `me` (our apple in full) lists these, in the server's order.
const ME_FIELDS = APPLE_CORE.APPLE_FIELDS.map(([field]) => field);
const CORRECTION_DECAY = 12; // 1/s: how fast a prediction correction is eased out
// Online, between matches, your apple drops into the clouds from the
// multiplayer screen or from above when returning from a match.
const SKY_DROP_TIME = 1.1;
// A Branch Climber match begins (its lobby) with everyone falling from the
// sky into their places, one after another, then landing with a squash.
const FALL_G = 60; // units/s²
const FALL_GAP = 0.07; // seconds between one slot's apple setting off and the next's
const FALL_DONE = 1.8; // seconds till they're all down (then yours is yours to move)

// Online: copy a snapshot apple ([x, y, vx, vy, squish, flags, facing]) onto
// a core apple, blended from p (if given) by f.
function setFromSnapshot(a, q, p = q, f = 1) {
  const lerp = (i) => p[i] + (q[i] - p[i]) * f;
  const flags = (f < 0.5 ? p : q)[5];
  a.x = lerp(0);
  a.y = lerp(1);
  a.vx = lerp(2);
  a.vy = lerp(3);
  a.squish = lerp(4);
  a.alive = decodeSnapFlags(a, flags); // (net.js)
  a.facing = q[6];
  a.bounceVx = 0;
  a.jumpWindup = 0;
}

// The clouds' view on a screen this shape (width / height): how far it
// sees either side and up and down from its middle (modes/clouds.js).
function skyView(aspect) {
  const halfH = Math.max(CLOUDS.MIN_HALF_H, CLOUDS.HALF_W / aspect);
  return { halfW: halfH * aspect, halfH };
}

// Names you've reported: Apple to you from then on (till the page reloads).
const hiddenNames = new Set();
const shownName = (name) => (hiddenNames.has(name) ? "Apple" : name);

// An apple colour (APPLE_COLOURS' index) for the page's own words: a room's
// members, the vote's.
function cssColour(c) {
  return APPLE_COLOURS[c] ? `rgb(${APPLE_COLOURS[c].map((v) => Math.round(255 * v ** (1 / 2.2))).join(",")})` : "#d8262b";
}

// Online: the server's full state of our apple: ME_FIELDS in order (true/false
// as 1/0), then its standing and pass branches by id.
function applyFullState(a, st, round) {
  const byId = (id) => (id === null ? null : round.branches.find((b) => b.id === id) || null);
  ME_FIELDS.forEach((k, i) => {
    a[k] = typeof a[k] === "boolean" ? !!st[i] : st[i];
  });
  a.standingBranch = byId(st[ME_FIELDS.length]);
  a.passBranch = byId(st[ME_FIELDS.length + 1]);
}

// The link to the server (Game.conn): watching Multiplayer's clouds (_watch),
// then a `member` of a room (_goOnline), on the one connection.
function newConn() {
  return {
    net: null, // net.js AppleNet
    member: false,
    hello: false, // (watching) the server's rules heard, and ours
    view: null, // what's shown: "clouds", "royale", or a 3D game's id
    btn: null, // the button that went online, busy meanwhile
    room: null, // the server's `rm`
    phase: null, // the match's, as the newest snapshot has it
    d3: null, // a 3D game's Online3D (online3d.js)
    mirror: null, // the core Round mirroring our match (Royale)
    snaps: [], // recent snapshots, oldest first
    renderK: 0, // the (fractional) server step others are drawn at
    events: [], // not yet shown: [id, step, type, ...]
    lastEvent: 0,
    pending: [], // our inputs the server hasn't applied yet
    seq: 0,
    acc: 0,
  };
}

// The connection as a member of a room (online) or not (watching); null
// when it isn't that, or there's none.
Object.defineProperties(Game.prototype, {
  online: {
    get() {
      return this.conn?.member ? this.conn : null;
    },
  },
  watching: {
    get() {
      return this.conn && !this.conn.member ? this.conn : null;
    },
  },
});

Object.assign(Game.prototype, {
  // ── Online (net.js) ──────────────────────────────────────────────
  // The server runs the round; we mirror it in a core Round (same branches,
  // same phases), predict our own apple with the core, and draw everyone
  // else a little behind the newest snapshot, blended between two (net.js
  // SnapClock).
  // Between matches we're in our room's clouds (the same, with the clouds'
  // rules).

  // A choice on the multiplayer screen, online (`id`, from its button
  // `btn`): a public room, a private room of our own (its game the one last
  // picked, if that's played online), or a friend's by its code.
  _pickOnline(id, btn) {
    if (this.online) return; // (already on the way)
    if (id === "code") {
      this.codeEntry = true;
      return this._openSelect("multi");
    }
    let entry;
    if (id === "private") entry = { t: "mk", g: ONLINE_GAMES.includes(this.pick) ? this.pick : "royale" };
    else if (id === "join") {
      const code = (this.invite || document.getElementById("code")?.value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!code) return;
      entry = { t: "jn", r: code };
    } else entry = { t: "q" };
    if (btn?.tagName === "BUTTON") btn.classList.add("busy");
    const at = this._pictureAt();
    // (Over the clouds watched, our apple drops in from the top, over its picture.)
    if (at) entry.at = this.sky?.watch ? [at.at[0], CLOUDS.DROP_Y] : at.at;
    this._goOnline(entry, btn);
  },

  // Each online game's rules fingerprint, in GAME_ORDER, the clouds', then
  // the protocol's version: the server's `hi` must say the same. (Worked
  // out once: each plays a headless round.)
  _rules() {
    const digest = (id) => (RULES_DIGESTS[id] ??= id === "royale" ? APPLE_CORE.rulesDigest() : modeDigest(id, this._party3d(id).Rules));
    return [...ONLINE_GAMES.map(digest), (RULES_DIGESTS.clouds ??= modeDigest("clouds", CLOUDS)), NET_PROTOCOL].join(".");
  },

  // Connect, and into a room (entry: net.js's). We stay on the menu till the
  // server says what we're in (_onlineView). Watching the clouds
  // (_watch), on the same connection, the clouds drawn on meanwhile.
  _goOnline(entry, btn) {
    this._onlineError("");
    const name = this.playerName || "Apple";
    let w = this.watching;
    if (w && !w.hello) {
      w.net.close(); // (not there yet: start again)
      w = null;
    }
    // The clouds watched go on drawing as they were (their snapshots, events
    // and names); what's ours starts afresh.
    const o = (this.conn = Object.assign(w || newConn(), { member: true, btn, rules: this._rules(), pending: [], seq: 0, acc: 0 }));
    const live = (fn) => (...args) => this.online === o && fn(...args);
    const handlers = {
        onHello: live((rules) => {
          if (rules === o.rules) return;
          console.warn(`Rules differ: this page ${o.rules}, the server ${rules}`);
          this._goOffline(OUT_OF_DATE);
        }),
        onRoom: live((rm) => this._onRoom(rm)),
        onNoRoom: live((why, rejoining) => this._goOffline(rejoining ? "Your lobby's gone." : NO_ROOM[why])),
        onNameBlocked: live(() => this._nameBlocked(true)),
        onSnapshot: live((s) => this._onSnapshot(s)),
        onReconnecting: live(() => {
          o.reconnecting = true;
          o.latest = null; // a pending scene build needs a snapshot from the new connection
        }),
        onClose: live((reason) => this._goOffline(reason === OUT_OF_DATE ? reason : `Offline: ${reason}.`)),
        onFull: live((kind) => (kind === "game" ? this._goOffline(FULL.game) : this._onlineError(FULL[kind]))),
    };
    o.net = w ? w.net.enter(handlers, entry, name, this.colour) : new AppleNet(name, this.colour, handlers, entry);
  },

  // Why online didn't work, in red under Apple Royale online ("" to clear):
  // the page out of date, with a reload that's sure to fetch it afresh.
  _onlineError(message) {
    const el = document.getElementById("onlineErr");
    el.textContent = message;
    if (message !== OUT_OF_DATE) return;
    const reload = document.createElement("button");
    reload.textContent = "Reload";
    reload.onclick = () => {
      const url = new URL(location.href);
      url.searchParams.set("fresh", Date.now().toString(36)); // (an address the browser hasn't kept)
      location.replace(url);
    };
    el.append(reload);
  },

  // Online's gone (`message`, why). From the menu, the Multiplayer screen
  // stays, the why under Apple Royale online; from the clouds, it fades in
  // over them, watched now (_skyToMenu); from a game, back up to it.
  _goOffline(message) {
    const o = this.online;
    if (!o) return;
    this.conn = null;
    o.net.close();
    if (o.btn && o.btn.classList) o.btn.classList.remove("busy");
    this._renderRoom();
    this.input.consumeRestart(); // a press from online doesn't restart offline
    // Gone from Multiplayer, the why's under Apple Royale online; else
    // (an invite, from the title) it's said on the title.
    const multi = this.selectKind === "multi";
    const why = multi ? undefined : message;
    if (message && multi) this._onlineError(message);
    // Back from what was shown: nothing yet (still on the menu), a 3D game,
    // our room's clouds (to Multiplayer over them), or the tree or the
    // clouds up to the title.
    const back = !o.view ? "menu" : this.solo ? "solo" : multi && o.view === "clouds" ? "sky" : "up";
    if (back === "menu" && !multi) document.getElementById("titlemsg").textContent = message || "";
    else if (back === "solo") this._leaveSolo(why);
    else if (back === "up") this._beginAscent(why);
    this.humanIdx = Math.floor(NUM_APPLES / 2);
    if (back === "sky") this._skyToMenu();
    if (this.state !== "select") return;
    // (From Multiplayer, never in: watching again, but for a page out of date.)
    if (message === OUT_OF_DATE) this._stopWatching(message);
    else if (multi) this._watch(true);
  },

  // Our room, as it changes (who's in it, its vote or game).
  _onRoom(rm) {
    const o = this.online;
    if (rm.vo && (!o.room || String(o.room.vo) !== String(rm.vo))) o.myVote = -1; // a new vote
    for (const x of rm.p) x.n = shownName(x.n);
    o.room = rm;
    this.roomPanels.trackVotes(rm);
    o.reconnecting = false;
    if (rm.r === this.invite) this._clearInvite();
    this._renderRoom();
  },

  _clearInvite() {
    if (!this.invite) return;
    this.invite = null;
    const url = new URL(location.href);
    url.searchParams.delete("room");
    history.replaceState(null, "", url);
  },

  // The server's snapshot of our room's clouds or our match: to the
  // clouds', to Royale's mirror, or to the 3D game's Online3D; a new one
  // first shown (_onlineView).
  _onSnapshot(s) {
    const o = this.online;
    if (!o || s.k === undefined) return; // not in a room yet
    if (s.n) s.n = s.n.map(shownName);
    if (s.you === undefined) return void (this.sky?.watch && this._onSkySnapshot(s)); // (still the clouds watched: into a room's next)
    o.latest = s;
    o.phase = s.ph;
    const left = o.lobbyLeft;
    o.lobbyLeft = s.lt; // (seconds left to vote, or of a match's what-to-do)
    if (s.n) {
      // Sent with a match's (or the clouds') first snapshot and when they change.
      o.names = s.n;
      o.colours = s.c;
    }
    const g = s.g || "royale";
    if (o.view !== g) this._onlineView(g, s);
    else if (g === "clouds") this._onSkySnapshot(s);
    else if (g === "royale") this._onRoyaleSnapshot(s);
    else o.d3.snapshot(s);
    if (o.lobbyLeft !== left) this._renderRoom();
  },

  // Show `g` (the clouds, or a game). A 3D game builds on its first visit
  // and starts at the newest snapshot.
  async _onlineView(g, s) {
    const o = this.online;
    if (o.switching) return;
    const needsColumn = g === "royale" && !this.column;
    if (needsColumn || (this._party3d(g) && !this.solos[g])) {
      o.switching = true;
      let failed = false;
      try {
        await (needsColumn ? this._columnReady() : this._buildSolo(g));
      } catch (error) {
        console.error("Could not load online game", g, error);
        failed = true;
      } finally {
        o.switching = false;
      }
      if (this.online !== o || !o.latest) return;
      if (failed && o.latest.g === g) this._goOffline("Could not load the game. Try joining again.");
      else this._onSnapshot(o.latest);
      return;
    }
    const from = o.view;
    o.view = g;
    this.whoOpen = false;
    this._renderRoom(); // (the room's panels are the clouds')
    if (o.btn && o.btn.classList) o.btn.classList.remove("busy");
    if (g === "clouds") return this._enterSky(from, s);
    if (from === "clouds") this.fader.from(this.scene, this.camera);
    if (this.solo) this._endSolo();
    this._leaveMenuScene();
    this._clearRound();
    this.round = null;
    if (this._party3d(g)) return this._enterOnline3d(g, s);
    this.mode = "royale";
    // A match's lobby online is up in the tree (everyone falls onto its
    // start branch: _fallIn), not on the ground as practice's: so it's
    // "transition" (the tree open, the fog under the play) till the
    // countdown (_onOnlinePhase), not "lobby".
    this._setState("transition");
    this.column.setEnabled(true);
    this._updateOrtho();
    o.mirror = null;
    this._updateBar();
    this._onRoyaleSnapshot(s);
  },

  // Into the 3D game `g` (built), online: its drawing shows the server's
  // round (online3d.js), and play again is the server's next round.
  _enterOnline3d(g, s) {
    const o = this.online;
    o.mirror = null;
    this.setBanner("");
    this.mode = g;
    this._setState("solo");
    this.solo = this.solos[g];
    this.solo.onAgain = () => {};
    o.d3 = this.solo.online = new Online3D(this.solo, this._party3d(g), this);
    this._soloClasses(g);
    this.solo.enter();
    o.d3.snapshot(s);
    this._updateBar();
  },

  // Each frame in a 3D game online (online3d.js): the bar.
  _onlineTick() {
    this._updateBar();
  },

  // The room's panels (room-panels.js), drawn again as what they show
  // changes: our room (_onRoom), its seconds left (_onSnapshot), our vote,
  // the link copied, the clouds shown (_onlineView) and our drop into them
  // done (_enterSky, _updateSky), and online gone (_goOffline).
  _renderRoom() {
    const o = this.online;
    this.roomPanels.render({
      room: o?.view === "clouds" ? o.room : null,
      copied: this.copied,
      voteVisible: !this.sky?.drop,
      myVote: o?.myVote,
      secondsLeft: o?.lobbyLeft,
      whoOpen: this.whoOpen,
    });
  },

  // Report another player's name (to the game's owner), and see it no more.
  _report(name) {
    const o = this.online;
    if (!o?.room) return;
    o.net.report(name);
    hiddenNames.add(name);
    for (const x of o.room.p) x.n = shownName(x.n);
    if (o.names) o.names = o.names.map(shownName);
    this._renderRoom();
  },

  // Our vote: the card at i (shown at once; the server's word follows).
  _vote(i) {
    const o = this.online;
    const room = o && o.room;
    if (!room || !room.pub || !room.vo || room.won !== undefined || room.wait || o.view !== "clouds") return;
    o.myVote = i;
    o.net.vote(i);
    this._renderRoom();
  },

  // The link to our private lobby (keeping ?server and ?lag, for testing).
  _inviteUrl(code) {
    const url = new URL(location.pathname, location.origin.replace("capacitor:", "https:")); // (from the app, the site's)
    url.searchParams.set("room", code);
    const here = new URLSearchParams(location.search);
    for (const k of ["server", "lag"]) if (here.get(k)) url.searchParams.set(k, here.get(k));
    return url.toString();
  },

  // Invite friends to our lobby: the share sheet (`share`: text it, or
  // whatever they like), else the link copied.
  _invite(share) {
    const code = this.online?.room?.r;
    if (!code) return;
    const url = this._inviteUrl(code);
    if (share && navigator.share) return navigator.share({ title: "Apple Royale", text: "Come play Apple Royale with me", url }).catch(() => {});
    const done = () => {
      this.copied = code;
      this._renderRoom();
    };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => prompt("Copy this link:", url));
    else prompt("Copy this link:", url);
  },

  // ── Watching (Multiplayer) ──
  // Multiplayer connects as it opens, and shows the public lobby's clouds
  // behind its menu: the server's watching (`w`: the room Apple Royale
  // online would join, every apple in it but none of ours, and we're no
  // member of it). Pressing Apple Royale online (or Invite, or Join) goes
  // into a room on the same connection (_goOnline); our apple drops in from
  // the top as the menu fades (_enterSky). Leaving Multiplayer (but for its
  // Practice) stops it (_stopWatching). Its state, top right: _updateNet.

  // Watching, if we aren't (or aren't online). `keep`: the why under Apple
  // Royale online stays (a try at a room that failed), else it goes once
  // the server's reached.
  _watch(keep) {
    if (this.conn) return;
    if (this.sky?.watch) this.humanIdx = -1;
    const w = (this.conn = newConn());
    const live = (fn) => (...args) => this.watching === w && fn(...args);
    const lost = (message) => this._stopWatching(message);
    let full = false; // (said so: unsaid once the server's reached)
    w.net = new AppleNet(
      this.playerName || "Apple",
      this.colour,
      {
        onHello: live((rules) => {
          if (rules !== this._rules()) return lost(OUT_OF_DATE);
          w.hello = true;
          if (!keep || full) this._onlineError(""); // (reached: as it was before is past)
        }),
        onRoom: () => {},
        onNoRoom: live(() => lost("")), // (watched too long untouched)
        onNameBlocked: live(() => this._nameBlocked(true)),
        onSnapshot: live((s) => this._onWatchSnapshot(s)),
        onReconnecting: () => {},
        onClose: live((reason) => lost(reason === OUT_OF_DATE ? reason : `Offline: ${reason}.`)),
        onFull: live((kind) => {
          full = true;
          if (kind === "game") lost(FULL.game);
          else this._onlineError(FULL[kind]);
        }),
      },
      { t: "w" },
    );
  },

  // A snapshot of the clouds watched: drawn from their first (or another
  // room's, its seed another), as a room's clouds are. None (no public
  // room yet; the server makes none for watching): clouds of our own, empty
  // (those watched till now, going on), till there's one.
  _onWatchSnapshot(s) {
    const w = this.watching;
    if (!w.hello) return;
    if (s.k === undefined) {
      const sky = this.sky;
      if (!sky) this._watchSky(null);
      else if (!sky.local) {
        Object.assign(sky, { local: true, k: w.renderK });
        for (const a of sky.lobby.apples) a.alive = false;
      }
      w.snaps = [];
      return;
    }
    if (s.n) {
      s.n = s.n.map(shownName);
      w.names = s.n;
      w.colours = s.c;
    }
    if (!w.snaps.length) SnapClock.reset(w, s.k);
    if (this.sky?.seed !== s.seed || this.sky.local) this._watchSky(s);
    else this._onSkySnapshot(s);
  },

  // The clouds watched, every apple in them another's, faded to from the
  // title's sky (or the clouds before); s null: empty clouds of our own.
  _watchSky(s) {
    const w = this.watching;
    this.fader.from(this.scene, this.camera, [this.logo.root]);
    this._leaveMenuScene(true); // (the menu stays, over them)
    this._clearRound();
    this.lobbyClouds.show(false);
    this.column?.setEnabled(false);
    const seed = s ? s.seed : (Math.random() * 2 ** 32) >>> 0;
    const lobby = new CLOUDS.Lobby(seed);
    this.round = lobby.round; // (the views' apples)
    this.sky = { lobby, seed, row: new CLOUDS.Row(this.scene, lobby), t: 0, drop: null, watch: true, local: !s, k: 0 };
    if (s) SnapClock.reset(w, s.k);
    w.events = [];
    w.lastEvent = 0;
    this.humanIdx = -1;
    this._spawnViews(CLOUDS.N, -1, false);
    if (s) this._onSkySnapshot(s);
    this._updateOrtho();
  },

  // Out of our room's clouds to Multiplayer, its menu fading in over them:
  // they're watched from here on (our apple just another's, standing a while
  // where we left it, as anyone's who goes).
  _skyToMenu() {
    const sky = this.sky;
    sky.watch = true;
    sky.drop = null;
    const i = this.views.findIndex((v) => v.isHuman);
    if (i >= 0) {
      this.views[i].dispose();
      this.views[i] = new AppleView(this, i, false);
      this.views[i].attachModel(this.appleContainer);
    }
    this.humanIdx = -1;
    document.body.classList.remove("cloud-lobby"); // (and royale, as the menu opens)
    this.setBanner("");
    this.hud.textContent = "";
    this._watch(true); // (any why for leaving stays)
    this._openSelect("multi", true);
    this._updateBar();
  },

  // Not watching (`message`, why, under Apple Royale online), the title's
  // sky back behind the menu.
  _stopWatching(message) {
    const w = this.watching;
    if (w) {
      this.conn = null;
      w.net.close();
    }
    if (message) this._onlineError(message);
    if (!this.sky?.watch || this.online) return;
    this.fader.from(this.scene, this.camera);
    this._clearRound();
    this.round = null;
    this.humanIdx = Math.floor(NUM_APPLES / 2);
    this.clouds.show(true);
    this.lobbyClouds.show(true);
    this.crown.setEnabled(true);
    this.column?.setEnabled(true);
    this._updateOrtho();
    this._placeCrown();
  },

  // Each frame: the link's pill, top right on Multiplayer's menu and in its
  // lobbies and games. In a room, the HUD goes below the pill.
  _updateNet() {
    const els = (this.netEls ??= Object.fromEntries(["topright", "topleft", "youout", "netState"].map((id) => [id, document.getElementById(id)])));
    const o = this.online;
    const net = this.conn?.net;
    const inside = !!o?.view;
    const practice = !this.conn && !this.solo && this._royaleShown();
    const state = net ? net.state : "offline";
    net?.ping();
    this._netPill(inside || practice || (this.state === "select" && this.selectKind === "multi") ? state : "", net?.pingMs, practice);
    const hudParent = inside || practice ? els.topright : els.topleft;
    if (this.hud.parentElement !== hudParent) hudParent.append(this.hud);
    const me = o?.d3 ? o.d3.me() : o?.mirror?.apples[this.humanIdx];
    const practiceMe = practice && this.round?.apples[this.humanIdx];
    const out = inside && o.view !== "clouds" && o.phase === "playing" && me && !me.alive ||
      practice && this.state === "playing" && practiceMe && !practiceMe.alive;
    const text = out ? "You're out" : "";
    if (els.youout.textContent !== text) els.youout.textContent = text;
  },

  _netPill(state, ms, practice = false) {
    const el = this.netEls.netState;
    if (el.disabled !== practice) el.disabled = practice;
    const [art, words, ping] = el.children;
    if (el.dataset.state !== state) {
      el.dataset.state = state;
      art.innerHTML = {
        online: '<img src="assets/thumbs/apple-0.webp" alt="">',
        unstable: "⚠️",
        offline: '<img src="assets/thumbs/apple-off.webp" alt="">',
      }[state] || "";
    }
    const pinged = ms !== undefined && (state === "online" || state === "unstable");
    const text = practice && state === "offline" ? "offline" : { connecting: "connecting…", online: "online", unstable: "unstable", offline: "offline · tap to retry" }[state] || "";
    const shown = pinged ? `${text} ·` : text;
    if (words.textContent !== shown) words.textContent = shown;
    if (ping.hidden === pinged) ping.hidden = !pinged;
    const n = !pinged ? "" : ms >= 999.5 ? "999+" : String(Math.round(ms));
    if (ping.firstChild.textContent !== n) ping.firstChild.textContent = n;
  },

  // The pill tapped, offline: try again, for our place in the room, or (on
  // Multiplayer's menu, in no room) for the server.
  _retryNet() {
    const net = this.conn?.net;
    if (net && net.state !== "offline") return;
    if (this.online) return this.online.net?.retry();
    this._stopWatching();
    this._watch();
  },

  // ── The clouds (modes/clouds.js) ──
  // Our room's clouds, between matches: the clouds' rules (the core's, with
  // clouds for branches) mirrored as a match's are (_onRoyaleSnapshot,
  // _updateOnline), our apple predicted on them. View: skyView.

  // Into the clouds: from the multiplayer screen (from null), our apple
  // dropping from its place there; or back from a match.
  // From the clouds watched behind the menu (_watch): the menu fading out
  // as our apple drops into them from the top (or, other clouds, faded to).
  _enterSky(from, s) {
    const o = this.online;
    if (this.solo) this._endSolo();
    const cam = this.camera;
    const watched = this.sky?.watch;
    if (watched && this.sky.seed !== s.seed) this.fader.from(this.scene, cam);
    const pic = !from && !watched && this._pictureAt();
    const was = { l: cam.orthoLeft, r: cam.orthoRight, t: cam.orthoTop, b: cam.orthoBottom };
    if (this.state === "select") {
      document.body.classList.add("menu-out");
      setTimeout(() => document.body.classList.remove("menu-out"), 450);
    }
    this._leaveMenuScene();
    this.descent = null;
    this.input.sample(); // drop taps made on the menu
    this._clearRound();
    this.mode = "royale";
    this._setState("clouds");
    document.body.classList.add("cloud-lobby");
    this.setBanner("");
    this._updateOrtho();
    this.column?.setEnabled(false); // an invite can enter the clouds before the tree loads
    this.lobbyClouds.show(false);
    // Our room's clouds, and every apple on them.
    const lobby = new CLOUDS.Lobby(s.seed);
    o.mirror = this.round = lobby.round;
    this.sky = { lobby, seed: s.seed, row: new CLOUDS.Row(this.scene, lobby), t: 0, drop: null };
    SnapClock.reset(o, s.k);
    o.events = [];
    o.lastEvent = 0;
    o.pending = [];
    this.humanIdx = s.you;
    this._spawnViews(CLOUDS.N, s.you, false);
    this._onSkySnapshot(s);
    const me = lobby.apples[s.you];
    if (pic && me.alive) this.sky.drop = this._dropFrom(pic, was, me);
    this._updateOrtho();
    this._updateBar();
    this._renderRoom();
  },

  // Our apple's picture on the multiplayer screen: where its feet are (fx,
  // fy: shares of the screen across and down), its height (h, a share of
  // the screen's), and `at`, that spot in the clouds (where the server
  // drops our apple in: _pickOnline).
  _pictureAt() {
    const img = document.getElementById("meApple");
    const box = img && img.getBoundingClientRect();
    const canvas = this.engine.getRenderingCanvas().getBoundingClientRect();
    if (!box || !box.width || !canvas.width) return null;
    const fx = (box.left + box.width / 2 - canvas.left) / canvas.width;
    const fy = (box.top + 0.86 * box.height - canvas.top) / canvas.height; // (its apple stands low in it)
    const { halfW, halfH } = skyView(canvas.width / canvas.height);
    const round2 = (v) => Math.round(v * 100) / 100;
    return { fx, fy, h: (0.7 * box.height) / canvas.height, at: [round2(halfW * (2 * fx - 1)), round2(2 * halfH * (1 - fy) + APPLE_FOOT)] };
  },

  // The drop from the multiplayer screen: the old view, moved so our apple
  // (me) is where its picture was, and the scale that draws it at the
  // picture's size; _skyOrtho eases from there into the clouds' own view.
  _dropFrom(pic, was, me) {
    const cam = this.camera;
    const [w, h] = [was.r - was.l, was.t - was.b];
    const l = me.x - pic.fx * w;
    const t = me.y - APPLE_FOOT - cam.position.y + pic.fy * h;
    return { ortho: { l, r: l + w, t, b: t - h }, k: (pic.h * h) / APPLE_BODY };
  },

  // The clouds' view (_updateOrtho): the bottom of the sky at the bottom of
  // the screen, eased into from _dropFrom's.
  _skyOrtho(aspect) {
    const cam = this.camera;
    const { halfW, halfH } = skyView(aspect);
    let [l, r, t, b] = [-halfW, halfW, halfH, -halfH];
    const d = this.sky && this.sky.drop;
    if (d) {
      const e = fallEase(Math.min(1, this.sky.t / SKY_DROP_TIME));
      [l, r, t, b] = [d.ortho.l + (l - d.ortho.l) * e, d.ortho.r + (r - d.ortho.r) * e, d.ortho.t + (t - d.ortho.t) * e, d.ortho.b + (b - d.ortho.b) * e];
    }
    Object.assign(cam, { orthoLeft: l, orthoRight: r, orthoTop: t, orthoBottom: b });
    cam.position.set(0, halfH, -18);
  },

  _disposeSky() {
    if (!this.sky) return;
    this.sky.row.dispose();
    this.lobbyClouds.show(true);
    document.body.classList.remove("cloud-lobby");
    this.sky = null;
  },

  // A snapshot of the clouds: as a match's (_onRoyaleSnapshot); ours replayed
  // from the server's state with the clouds placed for each pending step.
  _onSkySnapshot(s) {
    const o = this.conn;
    const sky = this.sky;
    if (!sky) return;
    const lobby = sky.lobby;
    this._ingest(o, s);
    const me = lobby.apples[s.you];
    if (!s.me) return;
    const [bx, by] = [me.x, me.y];
    applyFullState(me, s.me, lobby.round);
    o.pending.forEach((p, j) => this._skyStep(me, p.input, s.k + 1 + j));
    const v = this.views[s.you];
    // (In again from above, or new: there at once, nothing to ease from.)
    if (Math.abs(bx - me.x) < 3 && Math.abs(by - me.y) < 3) {
      v.errX += bx - me.x;
      v.errY += by - me.y;
    } else v.savePrev();
  },

  // Our apple, one step on (step k's) by the clouds' rules.
  _skyStep(me, input, k) {
    const lobby = this.sky.lobby;
    lobby.carry(me, k);
    lobby.place(k);
    me.step(DT, input, lobby.round);
    lobby.fall(me);
  },

  // A frame in the clouds (or watching them: no apple of ours).
  _updateSky(dt) {
    const o = this.conn;
    const sky = this.sky;
    if (sky?.local) {
      // Clouds of our own (_onWatchSnapshot), nobody on them.
      sky.k += this.frameTime / DT;
      sky.lobby.place(sky.k);
      sky.row.update(this.camera);
      for (const v of this.views) v.mesh.setEnabled(false);
      this._updateLabels();
      return;
    }
    if (!sky || !o?.snaps.length) return;
    const lobby = sky.lobby;
    sky.t += dt;
    if (sky.drop && sky.t >= SKY_DROP_TIME) {
      sky.drop = null;
      this._renderRoom();
    }
    if (sky.drop || sky.t < SKY_DROP_TIME + 0.1) this._updateOrtho();
    const newest = o.snaps[o.snaps.length - 1];
    const me = lobby.apples[this.humanIdx];
    const mine = this.views[this.humanIdx];

    // Our inputs, sent and predicted; none while the clouds are only
    // watched (their time still counted, as it always has been).
    if (sky.watch) o.acc = Math.min(o.acc + this.frameTime, 0.25);
    else {
      this._sendInputs(o, () => me.alive, (input) => {
        mine.savePrev();
        const y = me.y;
        this._skyStep(me, input, newest.k + o.pending.length);
        if (me.y > y + 10) mine.savePrev(); // (in again from above: no streak down the sky)
      });
    }

    // Everyone else, blended between the two snapshots round renderK.
    const { s0, s1, f } = SnapClock.advance(o, this.frameTime);
    for (const a of lobby.apples) {
      if (a.index === this.humanIdx) continue;
      const q = s1.a[a.index];
      const p = s0.a[a.index] || q;
      a.alive = !!q;
      if (!q) continue;
      this.views[a.index].savePrev();
      setFromSnapshot(a, q, p, Math.abs(q[1] - p[1]) > 10 ? 1 : f); // (in again from above: no streak)
    }
    this._playEvents(o);
    lobby.place(o.renderK); // (the clouds as the others are drawn)

    sky.row.update(this.camera);
    const alpha = o.acc / DT;
    for (const v of this.views) {
      v.mesh.setEnabled(v.core.alive);
      v.render(dt, v.index === this.humanIdx ? alpha : 1);
    }
    this._updateLabels();
    if (sky.watch) return;
    // Ours, the size of its picture at first, shrinking to its own (on its feet).
    const d = sky.drop;
    const k = d ? d.k + (1 - d.k) * fallEase(Math.min(1, sky.t / SKY_DROP_TIME)) : 1;
    mine.mesh.scaling.setAll(k);
    mine.mesh.position.y += APPLE_FOOT * (k - 1);

    this._updateShake(dt);
    this._updateHUD();
  },

  // A fresh match: a mirror round (everyone on the start branch, as the
  // server's), the view up in the tree.
  _newMirror(s) {
    const o = this.online;
    this._clearRound();
    o.mirror = new Round({ seed: s.seed, fillAhead: this._fillAhead() });
    o.mirror.startPlaying();
    o.mirror.phase = "lobby";
    o.gather = new Gather();
    o.phaseT = 0;
    SnapClock.reset(o, s.k);
    o.events = [];
    o.lastEvent = 0; // event ids start again with each match
    o.pending = [];
    o.fallT = 0;
    PARTY3D.freshHow();
    this.round = o.mirror;
    this.humanIdx = s.you;
    for (const a of o.mirror.apples) if (s.a[a.index]) setFromSnapshot(a, s.a[a.index]);
    this._spawnViews(o.mirror.apples.length, s.you);
    this.camera.position.set(0, C.GAME_CAM_Y, -18);
    this.prevCamY = C.GAME_CAM_Y;
    this.setBanner("");
  },

  _onRoyaleSnapshot(s) {
    const o = this.online;
    // What a snapshot leaves out: values that only matter in another phase.
    s.cd ??= 0;
    s.w ??= -1;
    if (!o.mirror || s.seed !== o.mirror.seed) this._newMirror(s);
    const m = o.mirror;
    const phase = m.phase;
    m.phase = s.ph; // (the lobby's round goes straight to its countdown: nothing built on the way)
    m.mirror({ phase: s.ph, scrollY: s.sy, scrollSpeed: s.ss, roundTime: s.rt, countdown: s.cd, transT: 1, winner: s.w });
    if (m.phase !== phase) this._onOnlinePhase(m.phase);

    this._ingest(o, s);

    // Reconcile: take the server's state of our apple at the last input it
    // applied, then replay the inputs it hasn't seen yet.
    const me = m.apples[s.you];
    if (me && s.a[s.you] === 0) me.alive = false; // we're out: no more `me` to say so
    if (me && s.me && this._predicting()) {
      const bx = me.x;
      const by = me.y;
      applyFullState(me, s.me, m);
      for (const p of o.pending) me.step(DT, p.input, m);
      const v = this.views[s.you];
      v.errX += bx - me.x;
      v.errY += by - me.y;
    }
  },

  // Our apple is predicted while we can move it: in the lobby (once fallen
  // in), and in play.
  _predicting() {
    const o = this.online;
    const me = o.mirror && o.mirror.apples[this.humanIdx];
    return !!me && me.alive && (o.mirror.phase === "playing" || (o.mirror.phase === "lobby" && o.fallT > FALL_DONE));
  },

  _onOnlinePhase(phase) {
    this._setState(phase);
    if (phase === "playing") this.goTimer = GO_BANNER_TIME;
    else if (phase === "over") {
      this.goTimer = 0; // (its "GO!" running out mustn't clear these words)
      this.setBanner(`${this._winsText(this.online.mirror.winner)}  —  next round soon`); // (yours: the trophy, arena3d.js showBanner)
    }
  },

  _updateOnline(dt, fallY) {
    const o = this.online;
    if (!o.mirror) return;
    const m = o.mirror;
    const me = m.apples[this.humanIdx];
    const myView = this.views[this.humanIdx];

    // Our inputs (still while falling in), predicted while we can move.
    const still = m.phase === "lobby" && o.fallT <= FALL_DONE;
    this._sendInputs(o, () => this._predicting(), (input) => {
      myView.savePrev();
      me.step(DT, input, m);
    }, still);

    // Everyone else (and us, when not predicting): blended between the two
    // snapshots around renderK, which runs at real time a little behind.
    const { s0, s1, f } = SnapClock.advance(o, this.frameTime);
    const predicting = this._predicting();
    for (const a of m.apples) {
      if (a.index === this.humanIdx && predicting) continue;
      const q = s1.a[a.index];
      if (q === 0) a.alive = false; // out: the server stops sending it
      if (!q) continue;
      const p = s0.a[a.index] || q;
      this.views[a.index].savePrev();
      setFromSnapshot(a, q, p, f);
    }
    o.fallT += dt;
    o.phaseT = s1.ph === "countdown" ? o.phaseT + dt : 0;
    if (s1.ph === "lobby") {
      if (o.fallT <= FALL_DONE) this._fallIn();
      else o.gather.hold(m.apples, m.phase === "lobby" ? -1 : this.humanIdx);
    } else if (s1.ph === "countdown") o.gather.back(m.apples, o.phaseT, dt);

    // Stomps and knockouts, as the apples drawn reach them.
    this._playEvents(o);

    // Camera: from the blended snapshots too (where play starts, as they fall in).
    const lerp = (x, y) => x + (y - x) * f;
    const falling = s1.ph === "lobby" && o.fallT <= FALL_DONE;
    const pan = falling ? CAMERA_HALF_HEIGHT * (1 - fallEase(o.fallT / SKY_DROP_TIME)) : 0;
    this.camera.position.y = falling ? C.GAME_CAM_Y + pan : lerp(s0.sy, s1.sy) + CAMERA_HALF_HEIGHT;
    this.ceilingY = m.scrollY + VIEW_HEIGHT;

    const alpha = o.acc / DT;
    for (const v of this.views) v.render(dt, v.index === this.humanIdx && predicting ? alpha : 1);
    this._syncBranches(1);
    this._updateCameraX(dt);

    this._drawBanner(m.phase, m.countdown, dt);
    this._frameTail(dt);
  },

  // Our inputs, one per server step of real time (frameTime, not dt: one
  // input per step the server takes), each sent (`still`: no move or
  // button, the taps meanwhile dropped). Those sent while `predicting()`
  // are kept to replay on the server's next word (o.pending) and stepped
  // on by `step(input)`.
  _sendInputs(o, predicting, step, still = false) {
    o.acc = Math.min(o.acc + this.frameTime, 0.25);
    while (o.acc >= DT) {
      o.acc -= DT;
      let input = this.input.sample();
      if (still) input = { move: 0, button: false };
      o.seq++;
      if (!o.net.input(o.seq, input) || !predicting()) continue;
      o.pending.push({ s: o.seq, input });
      if (o.pending.length > 120) o.pending.shift();
      step(input);
    }
  },

  // A snapshot's part common to the clouds and a match: kept for the clock,
  // names repainted, its events queued (each once), and our inputs it has
  // applied (ack) no longer pending.
  _ingest(o, s) {
    SnapClock.push(o, s);
    if (s.n) for (const v of this.views) v.paint(); // (o.names: _onSnapshot)
    for (const e of s.ev || []) {
      if (e[0] > o.lastEvent) o.events.push(e);
      o.lastEvent = Math.max(o.lastEvent, e[0]);
    }
    o.pending = o.pending.filter((p) => p.s > s.ack);
  },

  // The events (stomps, knockouts) the apples drawn have reached.
  _playEvents(o) {
    while (o.events.length && o.events[0][1] <= o.renderK) this._onlineEvent(o.events.shift());
  },

  // A match's beginning, drawn as everyone falling from the sky onto the
  // start branch, left to right (see FALL_G).
  _fallIn() {
    const o = this.online;
    const m = o.mirror;
    const top = C.GAME_CAM_Y + this.camera.orthoTop + 2;
    const order = m.apples.filter((a) => a.alive).sort((a, b) => a.x - b.x);
    order.forEach((a, k) => {
      const t = Math.max(0, o.fallT - FALL_GAP * k);
      const h = top - C.SPAWN_REST_Y;
      const down = Math.sqrt((2 * h) / FALL_G); // seconds to fall
      const v = this.views[a.index];
      v.savePrev();
      if (t < down) {
        a.y = C.SPAWN_REST_Y + h - 0.5 * FALL_G * t * t;
        a.vy = -FALL_G * t;
        a.squish = -Math.min(0.3, 0.01 * FALL_G * t); // stretched as it falls
        a.grounded = false;
      } else {
        a.y = C.SPAWN_REST_Y;
        a.vy = 0;
        a.squish = 0.4 * Math.exp(-(t - down) * 9); // the landing
        a.grounded = true;
      }
    });
  },

  _onlineEvent(e) {
    const v = (i) => this.views[i];
    if (e[2] === "s") {
      if (v(e[3])) v(e[3]).onStomper(!!e[5]);
      if (v(e[4])) v(e[4]).onStomped(!!e[5]);
    } else if (e[2] === "o" && v(e[3])) {
      v(e[3]).eliminate();
    }
  },

  // The status line online, in any game: `alive` is the game's own (how
  // many are left) while a round's played. The link's pill is above it.
  _onlineStatus(alive) {
    const o = this.online;
    const room = o.room;
    if (o.view === "clouds") {
      const n = room ? room.p.filter((x) => !x.a).length : 1;
      return `${n} player${n > 1 ? "s" : ""}`;
    }
    if (o.lobbyLeft) return `get ready · ${o.lobbyLeft}`; // (its what-to-do up)
    return o.phase === "playing" ? alive : "";
  },
});
