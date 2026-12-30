# Apple Royale

A 2.5D battle royale of apples, drawn with Babylon.js. Jump between branches
as the screen scrolls up; last apple standing wins. Around it: 3D party
games for ten apples (vs bots, or online), and single-player games.

## Run

```
npm install
npx serve . -l 3000
```

Open http://localhost:3000. The page loads the engine from
`build/babylon.js`: Babylon.js trimmed to the classes the page uses, plus
its glTF loader, which `npm install` builds (`tools/build-babylon.js`;
`tools/quick-check.sh` rebuilds it too). `./deploy.sh` uploads it
compressed. To move to a newer engine: change the `@babylonjs/*` versions
in `package.json`, `npm install`, try the game, deploy. A page error
saying a `BABYLON.` feature is missing (it works through a method rather
than a class name) means its module goes in `EFFECTS` in the build script.

Online play needs the matching server: the `appleroyale` world in
`../drawvidverse` (`npm run dev:appleroyale` there, port 7781; for the
checks start it with `APPLEROYALE_ROOMS_PER_ADDRESS=1000`). On localhost
the page connects to `ws://localhost:7781`; `?server=ws://host:port`
overrides, `?lag=100` adds 100 ms each way. See [docs/online.md](docs/online.md).

## Where things are

One page, `index.html`, with one engine and one title. `royale.js` is Apple
Royale, the main game, and owns the page: the title, the render loop, and
the switch into and out of every other game. Each game is a scene of its
own, built on the page's engine the first time it's chosen, and only drawn
while it's being played.

| | |
|---|---|
| `core.js` | Branch Climber's rules (no graphics; fixed 1/60 s steps), shared by the page, the bot lab and the server |
| `royale.js`, `royale-*.js` | Branch Climber: drawing (`royale-views.js`), menus (`royale-menu.js`), online (`royale-online.js`), HUD (`royale-hud.js`) |
| `bots.js` | the champion bot, generated from `bots/policies/blue_g4.js` by `tools/gen-bots.sh` (don't edit) |
| `modes/<m>.js`, `<m>-view.js`, `<m>-online.js` | each party game: rules and bots (headless, also run by the server), drawing, online part. Games: sumo (Stump Sumo), timber, vine, bigapple, balance, copterclash, juggle (Keepy Uppy) |
| `modes/digest.js`, `modes/clouds.js` | the party games' rules fingerprints; the online lobby's clouds |
| `arena3d.js`, `online3d.js` | what the party games share (`PARTY3D`, input, name tags); their online mirror and prediction |
| `net.js`, `drawvid-net.js`, `wire.js`, `room-panels.js` | the server protocol, on drawvidverse's shared connection and binary codec (both copied from drawvidverse, don't edit), the room and vote panels |
| `toss.js`, `run.js`, `ninja.js`, `maze.js`, `copter.js`, `flight.js` | the single-player games |
| `common.js`, `logo.js`, `grass.js`, `sliceBurst.js` | shared scene setup, faces, `Quality`, `store`, `Jolt`; the logo and its apple; grass; slice bursts (each file's header lists its globals) |
| `common.css`, `index.css` | the font and shared controls; the page's own screens |
| `app/` | the iPhone and iPad app: this page in a native shell ([app/README.md](app/README.md)) |
| `bots/` | the bot lab ([bots/README.md](bots/README.md)) |
| `tools/` | checks, deploy helpers, asset builders (each file's header says how to run it) |
| `fingerprints.json` | each game's expected rules fingerprint |
| `toss.html`, `run.html` | redirect stubs for old links, sending you to the title (deployed alongside the page) |

More:

- [docs/games.md](docs/games.md): how each game plays and is drawn, and
  the models and frame-rate notes.
- [docs/online.md](docs/online.md): online play and how it works.
- [docs/adding-a-game.md](docs/adding-a-game.md): adding a party game and
  putting it online, with every place it's registered.
- [docs/releasing.md](docs/releasing.md): deploying, fingerprints, the
  page and server pair, rollback.

## Checks

```
npm run check            # tools/quick-check.sh: what the changed files need, side by side
npm run check:release    # …plus the page/server pair and the server's tests (deploy.sh runs it)
npm run lint             # ESLint: no-undef, no-unused-vars (eslint.config.js)
node bots/tools/core_check.js       # Branch Climber's rules: deterministic, and as fingerprints.json says
node tools/fingerprints-check.js    # every game's rules against fingerprints.json
node tools/engines-check.js         # the same fingerprints in Safari's engine (a Mac)
tools/gen-bots.sh [--check]         # bots.js from the champion policy
SERVER=ws://localhost:7781 node tools/online-check.js <id|public> [lag]
```

The browser checks (`tools/*-check.js`) drive headless Chrome through
`tools/browser.js`; `quick-check.sh` picks them by the files changed. CI
(`.github/workflows/checks.yml`) runs the browserless ones and lint.

## Deploying

`npm run deploy` (`./deploy.sh`): committed trees only, after the release
checks; see [docs/releasing.md](docs/releasing.md).
