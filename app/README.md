# The iPhone and iPad app

The page, unchanged, in a [Capacitor](https://capacitorjs.com) shell. There
is no second copy of the game: `build.js` gathers the same files `deploy.sh`
uploads into `www/` (not committed) and adds a small layer on top.

| | |
|---|---|
| `build.js` | gathers the page into `www/` |
| `native.js`, `native.css` (`native.html`, their tags) | what the app adds: `navigator.vibrate` as haptics, and the page kept clear of the notch and home bar |
| `capacitor.config.json` | the app's id and name. `hostname` is the site's, so the page finds the live server and makes the site's invite links |
| `ios/` | the Xcode project: icon, launch screen, signing |

A fix the web wants too goes in the page; only what a browser hasn't goes
in the layer.

```
npm install              # in the repo's root, then here
npm run ios              # build, then pick a phone or simulator to run it on
npm run open             # build, then open it in Xcode
```

## Updates

The server turns away a page whose rules differ from its own
(docs/releasing.md), so the app keeps its page up to date from the site
(`ios/App/App/GameViewController.swift`). `deploy.sh` leaves a list of the
site's files and their hashes there, `app.json` (`tools/app-manifest.js`).
As the app opens or comes back, it fetches whichever changed, checks them
against the list, and shows the new page: at once if it's on the title, else
at the next load. Offline, or if a file doesn't match (the site's
mid-release), it plays the copy it has.

- Of the app's own copy and the one fetched, the later made is played: so a
  build you've just put on your phone stays, till the next `./deploy.sh`.
- `native.*`, the Swift code and plugins come only with a new build: a page
  that needs a new one of those must also work without it.
- To try an update from elsewhere (a debug build): launch it with
  `-site http://localhost:8099`.

The icon is `assets/apple-touch-icon.png` (180 px) scaled up: the
App Store wants a true 1024.
