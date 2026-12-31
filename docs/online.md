# Online

The multiplayer screen's online buttons play the games the server runs
against people (all eight: Branch Climber, stump sumo, timber!, Vine
Line, Big Apple, Balance, Flap Clash and Keepy Uppy; see
[adding-a-game.md](adding-a-game.md)).
The screen connects as it opens (not before) and shows, behind its menu,
the public lobby Play online would join, its players moving on its clouds
(no public room yet: empty clouds, none made till someone joins one):
the server's watching (`w`), with no seat in the room, so a watcher is
never counted, never votes and gets no `rm`. Top right, opposite Back, the
link's pill: connecting… (a spinner), online (green), unstable (yellow) or
offline (red: tap it to try again; why, in red under Apple Royale online).
Online and unstable say the ping. It's in the same place in every online
lobby and game.
A name the server blocks (its `shared/names.ts`, on Dive Dave's lists) says
"try another name" under the box (`nb`), and the others see Apple.
For one it misses: in a lobby's clouds, tap "3 players" (top right) for who
they are, a name to be asked "Report it?", and again to report it (`rp`). It's
Apple to you from then on, and emailed to the game's owner, whose ban takes
hold within a minute (the server's `moderation.ts`).
Leaving Multiplayer for the title, or for a game vs bots, stops it. Its
buttons:

- **Play online** joins a public cloud lobby. Tap one of the three game
  cards to vote. The winning game starts after the vote closes.
- **Private lobby** opens the same clouds with a room code. The host picks
  one game and presses **Start**. Use **Invite** (or **Text**) or **Copy link**
  to bring friends in. The link opens multiplayer with **Join CODE**.
- **Join with code** lets you enter a friend's private lobby directly.

Your apple drops in from the top of the clouds watched as the menu fades
(or, connecting only then, from character select). Move left or
right, hold jump to charge it, and release to jump, just as in Branch Climber.
All players fall into the match when it starts. Bots fill empty match seats.
After the match, players return to the same clouds for another public vote
or for the private host to start again. The server holds your place for
30 seconds if your connection drops. **Menu** in the clouds brings
Multiplayer's menu back over them, watched from then on.

- Server: the `appleroyale` world in `../drawvidverse` (port 7781;
  `npm run dev:appleroyale` there). On localhost the page connects to
  `ws://localhost:7781`, elsewhere to `wss://apple-world.drawvid.com`;
  `?server=ws://host:port` overrides, `?lag=100` adds 100 ms each way.
- `net.js` speaks the protocol; `royale.js` mirrors the server's round in a
  core `Round`, predicts your apple with the core and draws the others
  67 ms behind, blended between snapshots (30 a second). The 3D games do
  the same through `online3d.js` (each game's `online`), with your seat
  turned round to be its apple 0.
- Snapshots come as binary, in drawvidverse's shared format: `wire.js` is
  its codec, and `drawvid-net.js` (DrawvidNet) its connection (the socket,
  join, reconnects, a page out of date or a full world), which `net.js`
  is built on; both are copied from `../drawvidverse` by its
  `tools/scripts/copy-wire.sh ../appleroyale` (don't edit them here); the
  server sends the snapshot's schema in its welcome.
- After changing `core.js` (or the bot), `modes/digest.js`, `modes/rules-util.js`,
  `modes/clouds.js`, or the rules file of any 3D game that's online
  (`modes/<m>.js`, which the server keeps a copy of), run
  `../drawvidverse/tools/scripts/sync-appleroyale.sh` so the server plays
  by the same rules; its tests fail until you do. Each game has a rules
  fingerprint (`core.js` `rulesDigest`, `modes/digest.js` for the 3D
  ones), which that script prints; a page whose fingerprints differ from
  the server's is told to reload, so the page and the server go out
  together when one changes.

## How it works

One game core per game, run in three places: the page offline (vs bots),
the page online (to predict your own apple), and the drawvidverse server,
which is the authority. Clients send only their inputs (a stick and a
button, one per 1/60 s step); every outcome is decided on the server, so
there is nothing to cheat with. The server keeps a short queue of inputs
per seat and takes one a step (the last again when it runs dry; the oldest
dropped when a client gets too far ahead). Bots fill empty seats and take
over a seat whose player leaves.

For the party games (`online3d.js`'s header has the rest): the server
plays the round, 60 steps a second, and sends each player a snapshot 30
times a second. The page builds the game's own round from the server's
seed and never steps it: every frame `Online3D` sets it from the two
snapshots either side of 67 ms ago (so the others move smoothly), plays
your own apple ahead with the rules from your stick (so it moves at
once), and eases it to where the server says it is. Your seat is turned
round to be the game's apple 0, so the drawing's "you" needs no change.

Royale works the same way through `royale-online.js` and `net.js`, with
`core.js` as its rules: the server's snapshot carries the seed, so the
page builds the identical branch field, and each snapshot's `m3` (your
apple in full) and `ack` (the last input it applied) let the page reset
yours, replay the inputs since and blend out any difference.

The page and the server must run the same rules: each game's fingerprint
(`fingerprints.json`, checked by `node tools/fingerprints-check.js`) is
compared when a page joins, and a page whose fingerprints differ from the
server's is told to reload. See [releasing.md](releasing.md).
