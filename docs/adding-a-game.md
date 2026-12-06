# Adding a party game (and putting it online)

A 3D party game is three files in `modes/`, signed up with `PARTY3D.add`
(`arena3d.js`), plus a line or two in the shared lists below. Online, the
server runs the same rules file. Copy an existing game: Balance
(`modes/balance*.js`, `sims/balance.ts` on the server) for a game with a
lobby of its own (`Round(seed, levels)`, `lobby`, `start`, `step`: stump
sumo, Flap Clash, Keepy Uppy); timber! (`modes/timber*.js`,
`sims/timber.ts`) for one whose round counts itself in (`Round(seed, n,
count)` and a `Bot` class: VineTron).

Name the files after the game's id (`<id>.js`): a file named otherwise
(stump's is `sumo.js`) needs its mapping in `tools/fingerprints-check.js`,
`tools/quick-check.sh` (`id()`), `tools/release-status.js` and
`tools/engines-check.js`.

The games have one order, everywhere they're listed or their fingerprints
compared: **`royale, stump, timber, vine, bigapple, balance, copterclash,
juggle`** (`GAME_ORDER` in `royale.js`, `GAME_LIST` on the server). A new
one goes in at its place in that.

How online works, in short: [online.md](online.md) (and `online3d.js`'s
header).

## The three files

### `modes/<id>.js`: the rules and the bots

No Babylon and no page: it runs in node (`module.exports = Rules`), on the
server (which copies it) and in the page (`window.<Game> = { Rules }`), in
fixed steps. Do as `balance.js` does (including whatever shared helpers
it requires). Take `hypot`, `exp`, `sin`, `cos`, `atan2`, `acos`,
`mulberry32`, `knockOut` and `collideOne` from `modes/rules-util.js`, never
`Math.*` for those: browsers differ in the last digit, and the page's
prediction and the server must agree. Its `Rules` has:

- `Round`, `DT`, `N`, `LEVELS`, `mulberry32` and the game's constants.
- `fingerprint({ mix, press, pads })`: a round from a fixed seed, every
  apple played by `pads` (`{ x, z, b }` each; `press()` moves them on a
  step), `mix()`ing in each step's outcome and the winner.
  `modes/digest.js` hashes it; that's the game's fingerprint.
- `STATES` and `ME`: the online lists (an apple's states, by number on the
  wire; the fields of your own apple sent in full, `m3`, to predict from).
- Seats that can change hands at any step: the server hands any seat to a
  human or back to its bot (a human arrives in the lobby, leaves
  mid-round, comes back). Balance's rules can (`a.bot`, set or null);
  check yours, and what its bots do in the lobby.

A change to this file that changes how a round plays moves the
fingerprint: play a seeded headless round before and after, and compare
(`node tools/fingerprints-check.js`).

### `modes/<id>-view.js`: the drawing

The game's `Mode` (its scene, apples, camera, HUD words), adding itself to
`window.<Game>` with its `NAME`. It reads the rules from there and takes
input through the shared `Stick` (and `Tilt`). For online:

- `_newRound(seed = …)`: the round from a seed given (the server's), and
  whatever of the drawing is made from it.
- In the frame, `if (this.online) this.online.update(dt);` in place of
  every stepping of the round (playing, and after it's over); in the
  status line, `this.online.status()`. `Online3D` shows the countdown,
  "go!", and the winner's words. Use `words` for the game's own in-play
  messages.
- What `Online3D` expects of the game, unless its online part says
  otherwise (`paint`, `place`, `me`, `status`): `round.apples[i]` with
  `x`, `z` (`y`) and `alive`, apple 0 yours; `apples[i]` (the views) with
  `px`, `pz` (`py`), `colour`, `red` and `body`; `tags` (a `NameTags`),
  `stick`, `active`. (Whatever `me` gives still needs `x`, `z` and a true
  `alive` to be predicted; null when yours is out. `stick.read()` is sent
  as it's read: a game whose camera turns turns it there.)

### `modes/<id>-online.js`: the online part, and signing up

The `online` part (`mirror` and `event`, and whichever of the rest the game
needs: `online3d.js`'s header lists them), then
`PARTY3D.add({ id, name: NAME, Mode, Rules, online })`. A game with an
`online` part is offered online (`ONLINE_GAMES` in `royale.js`).

## Every place a new game is registered

In appleroyale:

| Where | What |
|---|---|
| `modes/<id>.js`, `<id>-view.js`, `<id>-online.js` | the game (above) |
| `index.html` | three `<script>` tags, rules, view, online, with the other games' (after `online3d.js`, before `room-panels.js`). `deploy.sh` uploads whatever `index.html` loads, and ESLint learns the page's globals from it. |
| `royale.js` `GAME_ORDER` | the id, at its place in the order (`ONLINE_GAMES` and `tools/release-status.js` read it) |
| `fingerprints.json` | `"<id>": "<its fingerprint>"`, from the AGENTS.md one-liner or `node tools/fingerprints-check.js` (which finds the rules file by itself) |
| `tools/engines-check.js` `GAMES` | its file and page global, so its fingerprint is compared in Safari's engine |
| `tools/online-check.js` `CHECKS` | its own checks online: `steer`, `look`, `checks`, `screen` (900 by 700 otherwise), `left` |
| `tools/thumbs.js` | `node tools/thumbs.js <id> random`; a `LOOK` entry if it's caught at a poor moment; commit `assets/thumbs/<id>.webp` and `random.webp` |
| `tools/quick-check.sh` | its practice check, if it has one (`tools/<id>-check.js`), in the `for m in $MODES` loop; `id()` if the file isn't named for the id |

In drawvidverse (`worldserver/src/games/appleroyale/`):

- **`sims/<file>.ts`**, named as the rules file is. In it:
  - `require('../vendor/modes/<file>.js')`, with types for what you use.
    (`vendor/` is laid out as appleroyale is, so the rules file's own
    `require('../core.js')` and `require('./rules-util.js')` work there.
    The sync script copies the files the sims require, plus `digest.js`
    and `rules-util.js`, so write this first.)
  - The game's `Sim` (`sims/sim.ts`): for a game with a lobby of its
    own, a `LobbySim` with its `events` (which of the rules' events the
    page is sent, and how many apples go with each) and its `snapshot`;
    otherwise the whole of `Sim`, as `sims/timber.ts`.
  - Its snapshot fields, declared on `SnapshotMessage` (`declare module
    '../protocol'`) and given their binary types in `wire`. Every game
    has `rc` (the round's clock), `m3` (your own apple in full, numbers
    only, to predict from: no `Infinity`) and `ev` (events, `[type,
    apple, other]`). A game's own names are its alone: taken so far `g k
    ph seed lt w you ack n c ev rc m3` (all), `rt sy ss cd tt a me`
    (royale), `sa` (stump), `ta tr lg` (timber), `va vv` (vine), `pa pt`
    (balance), `jb jw` (bigapple, which sends its apples in Royale's `a`,
    as the clouds do), `ca cp cx` (copterclash), `ka` (juggle). A snapshot
    can have 53 fields in all (34 are taken), so keep a game to four or
    so: a list of rows, not a field for each thing. The server won't start
    with a name used twice.
  - Keep it small: it goes to up to ten players 30 times a second.
    Stump sumo's is 270 bytes. Send what the drawing reads, rounded;
    what the page can work out from the rest (who's out, who won) needs
    no event.
  - `export const <id>: GameDef<'<id>'>` = its id, `digest`, `wire`,
    `make`.
- **`games.ts`**: import it, and add it to `GAME_LIST` at its place in
  the order. Expect a conflict there when two are merged, and keep both,
  in order.
- Nothing else: `engine.ts` (rooms, seats, inputs, bots for empty seats
  and leavers, idle players, rate limits, a failing room closed alone) and
  `protocol.ts` know no game by name. The protocol's version (`PROTOCOL`
  there, `NET_PROTOCOL` in `royale.js`) changes only when the messages
  every game shares do; a new game doesn't raise it (its fingerprint
  joining the list already tells an old page to reload).
- **`tools/scripts/sync-appleroyale.sh <path to appleroyale>`** copies the
  rules files into `vendor/` and prints every fingerprint: the new one
  must be the one in `fingerprints.json`, and the others must not have
  moved. Run it again after every change to the game's rules file, last
  thing before the tests.
- **Tests**, in `worldserver/src/__tests__/`: `appleroyale.<id>.test.ts`,
  after `appleroyale.balance.test.ts` (a match of humans and bots played
  through, every snapshot through the binary format; a human leaving
  mid-round and coming back; one joining late; the inputs of an apple
  that's out). The tests of the fingerprints, the order, the vendored
  files, a room whose rules throw and random rooms take in a new game by
  themselves. To run them in a worktree: link `node_modules` from the
  main checkout at the repo's root and in `worldserver/` (don't commit
  the links), then in `worldserver/`,
  `APPLEROYALE_DIR=<path to appleroyale> ../node_modules/.bin/jest`.

`tools/check-release-pair.sh` (run by `quick-check.sh --release`) compares
the vendored files with the page's by itself.

Syncing also rewrites `vendor/` for any other file changed in appleroyale
since the last sync: two branches synced from different appleroyale
commits conflict there, and the answer is always to run the script again
from the merged appleroyale. The page and the server must go out together:
each tells the other's old version to reload.

## Things learnt putting games online

- Putting leaf snatch on (a game since removed):
  - What's drawn is 67 ms behind the newest snapshot, and an event is
    shown when the drawing reaches its step. Take what changes at a
    stroke (a state, who has a leaf) from the older snapshot (`s0`), so it
    never changes before the event that explains it.
  - Yours is ahead of the rest (predicted, and `m3` is the newest). What
    the server alone decides about it (a dash landing, a shove) arrives a
    round trip late and is eased in.
  - Work out who's out from the snapshot (a row gone to 0), not from an
    event: events aren't sent again to someone back from a lost
    connection.
  - A game's own clocks that only run in its stepping (a drop-in's, a
    banner's) need running in `mirror`.
- And vine:
  - A round that counts itself in can have its own last seconds online
    (vine's gather to the starts): `start()` sets the round's `count` that
    far on, and the Sim's phase is `countdown` till play (the engine and
    the page take it as neither lobby nor play: nobody new seated, nothing
    predicted, no words but the game's own).
  - What only grows (a vine) needn't go whole in each snapshot, but a page
    does miss snapshots: all of them while it's still building the game,
    and whatever comes while its tab's hidden (`Online3D` keeps the last
    40). So what's new to each seat, and all of it again bit by bit; all
    at once to a seat just taken (`setBot(i, false)`: a player back).
  - The stick is sent as the screen has it: a game whose camera turns
    (vine's, on a wide screen) turns its stick's `read` to match.
  - `tools/online-check.js` plays at 900 by 700; a game's `screen` in its
    `CHECKS` says otherwise, and its `look` adds to what's seen.

## Check it

- For a paired release smoke test, install dependencies in both clean
  checkouts and run `bash tools/smoke-release-pair.sh ../drawvidverse`.
  It checks the shared files at both commits and starts a temporary local
  server for two Chrome clients to test public voting and a private invite.
- The server's tests (above), all of them, and `node tools/fingerprints-check.js`.
- For real: a dev server on a port of your own (copy
  `drawvidverse/games/appleroyale.config.json` somewhere, change its
  `port`, and in `worldserver/` run `GAME_CONFIGS_DIR=<that folder>
  GAME_KEY=appleroyale WORLD_ID=test-world ../node_modules/.bin/ts-node
  src/index.ts`), then `SERVER=ws://localhost:<port> node
  tools/online-check.js <id>`: two headless pages in a private room, a
  round played to its winner and on into the next, what each saw printed
  and checked. Again with 100 ms of lag each way (`… <id> 100`), in a
  public vote (`… public`), and the games already online once more
  (`… stump`, `… timber`). The server lets one address make
  six private rooms in ten minutes: start it with
  `APPLEROYALE_ROOMS_PER_ADDRESS=1000` for the checks to make more. By hand: the page with
  `?server=ws://localhost:<port>` (and `&lag=100`).
- Browser coverage (headless Chrome, sharing `tools/browser.js`; `SHOTS=dir`
  keeps pictures): `node tools/gesture-check.js` (real mouse and touch
  swipes, drags and Space in Stump Sumo practice),
  `node tools/one-finger-check.js` (one finger only, on a touch screen:
  Timber!'s hop and that tilt doesn't steer it, Branch Climber's and Big
  Apple's tilt, taps, charge, pound and ◀ ▶), `node tools/balance-touch-check.js`,
  `node tools/scene-fail-check.js` (a scene's asset failing to load: the
  menu, the next game built ahead, the rematch), and with a server
  `SERVER=… node tools/stall-check.js` (a swipe through a stalled
  connection and after a reconnect) and `SERVER=… node
  tools/mobile-check.js` (title, multiplayer, a private room's clouds and
  a match on an emulated phone, both ways up).
- Vs bots it must play as before: `node tools/thumbs.js <id>` still gets
  its picture (then `git checkout -- assets/thumbs`).
