// Private-room controls, public vote cards, and who's here (to report a name).
// Game owns room and network
// state and passes a view of it into render().
"use strict";

const escapeHtml = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

class RoomPanels {
  constructor({ games, colour, inviteUrl, onPick, onStart, onInvite, onVote, onReport }) {
    this.games = games;
    this.colour = colour;
    this.inviteUrl = inviteUrl;
    this.room = document.getElementById("room");
    this.vote = document.getElementById("vote");
    this.who = document.getElementById("who");
    this.asked = null; // the name tapped once: tapped again, it's reported
    this.reported = false; // one was, since the list was opened

    this.room.addEventListener("click", (e) => {
      const el = e.target.closest("[data-pick], [data-room]");
      if (!el) return;
      if (el.dataset.pick) onPick(el.dataset.pick);
      else if (el.dataset.room === "go") onStart();
      else if (el.dataset.room === "share") onInvite(true);
      else if (el.dataset.room === "copy") onInvite(false);
    });
    this.vote.addEventListener("click", (e) => {
      const el = e.target.closest("[data-vote]");
      if (!el || el.disabled) return;
      el.blur(); // Space should jump, rather than press a focused card again.
      onVote(+el.dataset.vote);
    });
    this.who.addEventListener("click", (e) => {
      const el = e.target.closest("[data-name]");
      if (!el) return;
      const name = el.dataset.name;
      const sure = this.asked === name;
      this.asked = sure ? null : name;
      if (sure) {
        this.reported = true;
        onReport(name);
      } else this.render(this.view);
    });
  }

  // Drawn when what it shows changes (Game._renderRoom), and again as a
  // new vote's apple stops being new.
  render(view) {
    const { room, copied, voteVisible, myVote, secondsLeft, whoOpen } = (this.view = view);
    clearTimeout(this.newTimer);
    this._update(this.room, this._privateHtml(room, copied), "roomHtml");
    this._update(this.vote, this._voteHtml(room, voteVisible, myVote, secondsLeft), "voteHtml");
    if (!whoOpen || !room) Object.assign(this, { asked: null, reported: false });
    this._update(this.who, whoOpen && room ? this._whoHtml(room) : "", "whoHtml");
  }

  // Everyone else in the room, each name a button to report it (one without
  // a name is Apple: nothing to report).
  _whoHtml(room) {
    const others = room.p.filter((x, k) => k !== room.i && !x.a);
    const rows = others.map((x) => {
      const dot = `<i style="background:${this.colour(x.c)}"></i>`;
      if (x.n === "Apple") return `<li>${dot}Apple</li>`;
      const name = escapeHtml(x.n);
      return this.asked === x.n
        ? `<li><button data-name="${name}" class="sure">Report “${name}”?</button></li>`
        : `<li><button data-name="${name}">${dot}${name}</button></li>`;
    });
    const say = this.asked ? "Tap again to report it" : this.reported ? "Reported. You won't see that name." : !others.length ? "Nobody else is here yet" : "Tap a name to report it";
    return `<ul>${rows.join("")}</ul><p>${say}</p>`;
  }

  // When each vote in our room was cast (its apple pops in, new): from
  // each of the room's changes.
  trackVotes(room) {
    if (!room.vo) return;
    const now = performance.now();
    const was = this.voted || [];
    this.voted = room.p.map((x, k) => (was[k]?.v === x.v ? was[k] : { v: x.v, at: now }));
  }

  _update(el, html, cache) {
    if (html === this[cache]) return;
    this[cache] = html;
    el.innerHTML = html;
    el.hidden = !html;
  }

  _privateHtml(room, copied) {
    let html = "";
    if (room && !room.pub) {
      const picks = this.games.map((m) => [m.id, m.name]);
      const who = room.p.map((x) => `<li${x.a ? ' class="away"' : ""}><i style="background:${this.colour(x.c)}"></i>${escapeHtml(x.n)}${x.h ? " ★" : ""}</li>`).join("");
      const name = (picks.find(([id]) => id === room.pick) || ["", ""])[1];
      const pick = room.host && !room.on
        ? `<div class="radio picks">${picks.map(([id, n]) => `<button data-pick="${id}" role="radio" aria-checked="${id === room.pick}">${n}</button>`).join("")}</div>`
        : `<p class="game">${escapeHtml(name)}</p>`;
      const text = `Come play Apple Royale with me: ${this.inviteUrl(room.r)}`;
      const invite = navigator.share
        ? `<button data-room="share">Invite</button>`
        : `<a class="button" href="sms:?&body=${encodeURIComponent(text)}">Text</a>`;
      const go = room.host && !room.on ? `<button data-room="go" class="on">Start</button>` : "";
      const now = room.wait ? "a match is on: you're in the next one" : room.on ? "starting…" : room.host ? "" : "waiting for the host to start";
      html =
        `<p>Lobby <b>${escapeHtml(room.r)}</b></p><ul>${who}</ul>${pick}` +
        `<div class="acts">${invite}<button data-room="copy">${copied === room.r ? "Copied" : "Copy link"}</button>${go}</div>` +
        (now ? `<p>${now}</p>` : "");
    }
    return html;
  }

  _voteHtml(room, voteVisible, myVote, secondsLeft) {
    let html = "";
    if (room && room.pub && voteVisible) {
      if (room.wait) html = `<p class="head">a match is on: you're in the next one</p>`;
      else if (room.vo) {
        const won = room.won ?? -1;
        const mine = won < 0 && myVote >= 0 ? myVote : room.p[room.i]?.v ?? -1;
        const name = (id) => this.games.find((m) => m.id === id).name;
        // A vote new for 400 ms (its apple pops in): drawn again as the
        // first of them isn't.
        const now = performance.now();
        const age = (k) => now - (this.voted?.[k]?.at ?? -Infinity);
        const young = room.p.map((x, k) => age(k)).filter((a) => a < 400);
        if (young.length) this.newTimer = setTimeout(() => this.render(this.view), 400 - Math.max(...young));
        const cards = room.vo
          .map((id, i) => {
            const voters = room.p
              .map((x, k) => (x.v === i && !x.a ? `<i${age(k) < 400 ? ' class="new"' : ""}><img src="assets/thumbs/apple-${APPLE_COLOURS[x.c] ? x.c : 0}.webp" alt=""></i>` : ""))
              .join("");
            const cls = won < 0 ? (i === mine ? "mine" : "") : i === won ? "won" : "out";
            return `<button data-vote="${i}" class="${cls}"${won >= 0 ? " disabled" : ""}><div class="pic"><img src="assets/thumbs/${id}.webp" alt=""><div class="voters">${voters}</div></div><span>${name(id)}</span></button>`;
          })
          .join("");
        const head = won >= 0 ? `${name(room.vo[won])}!` : `vote for the next game${secondsLeft !== undefined ? ` · ${secondsLeft}` : ""}`;
        html = `<p class="head">${head}</p><div class="cards">${cards}</div>`;
      }
    }
    return html;
  }
}
