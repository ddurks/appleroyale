# The iPhone and iPad app

The page, unchanged, in a [Capacitor](https://capacitorjs.com) shell. There
is no second copy of the game: `build.js` gathers the same files `deploy.sh`
uploads into `www/` (not committed) and adds a small layer on top.

| | |
|---|---|
| `build.js` | gathers the page into `www/` |
| `native.js`, `native.css` | what the app adds: `navigator.vibrate` as haptics, and the page kept clear of the notch and home bar |
| `capacitor.config.json` | the app's id and name. `hostname` is the site's, so the page finds the live server and makes the site's invite links |
| `ios/` | the Xcode project: icon, launch screen, signing |

A fix the web wants too goes in the page; only what a browser hasn't goes
in the layer.

```
npm install              # in the repo's root, then here
npm run ios              # build, then pick a phone or simulator to run it on
npm run open             # build, then open it in Xcode
```

The app carries the rules it was built with, and the server turns away a
page whose rules differ (docs/releasing.md). So after a rules release,
installed apps can't play online until they're rebuilt; offline play still
works. The icon is `assets/apple-touch-icon.png` (180 px) scaled up: the
App Store wants a true 1024.
