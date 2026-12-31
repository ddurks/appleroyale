# Releasing

## Deploying the page

`./deploy.sh` (or `npm run deploy`) puts the page on S3 behind CloudFront
(appleroyale.drawvid.com). It:

1. refuses a tree with uncommitted changes (`FORCE=1` deploys it anyway,
   its release marked `-dirty`);
2. runs `tools/quick-check.sh --release` and stops if it fails
   (`SKIP_CHECKS=1` skips it): the checks the changes since origin/main
   need, the page and server pair (`tools/check-release-pair.sh`), and the
   server's tests of the games whose rules changed;
3. uploads `assets/` (GLBs brotli-compressed), the engine,
   `build/babylon.js` (brotli; `npm install` builds it), then every local script and stylesheet
   `index.html` loads (`node tools/stamp-assets.js --list index.html`) and
   the old addresses' redirect stubs (`toss.html`, `run.html`), and only
   then the page itself, so a page never asks for a file older than it;
4. uploads `app.json`, the list the iPhone app updates from
   ([app/README.md](../app/README.md));
5. invalidates CloudFront (`/*`).

Everything goes up `no-cache` (revalidated by ETag). CloudFront's cache
policy is Managed-CachingOptimized, which leaves query strings out of the
cache key: the `?v=<hash>` on each script is for the browser's cache, not
CloudFront's, which relies on the invalidation and the upload order.

The page and the server release as a pair (see [online.md](online.md)).
`deploy.sh` uploads `index.html` stamped by `tools/stamp-assets.js`: each
script URL carries its content hash, and `<meta name="release">` carries
the page commit. The server reports its commit at
`https://apple-world.drawvid.com/stats` (`revision`). After a rollout, run
`node tools/release-status.js`. It prints both commits and exits nonzero
if the live server would turn away this checkout's page.

To roll back, check out the previous pair in both repos, confirm it with
`bash tools/check-release-pair.sh ../drawvidverse <page-sha> <server-sha>`,
then redeploy both. Run `./deploy.sh` here (`SKIP_CHECKS=1` once the pair
checks out: the release checks would test everything since origin/main),
and in a clean server checkout
run `bash tools/scripts/deploy-to-lightsail.sh ubuntu@3.142.214.211`.
Then run `node tools/release-status.js` again.

## Fingerprints

Each game's rules have a fingerprint: a seeded headless round, hashed
(`core.js` `rulesDigest` for Branch Climber, `modes/digest.js` for the
rest). `fingerprints.json` holds the expected ones; `node
tools/fingerprints-check.js` (and, for Branch Climber, `node
bots/tools/core_check.js`) fail when one moves. A rules change that's
meant: update the value there, run the server's sync script
(`../drawvidverse/tools/scripts/sync-appleroyale.sh`, which prints the
fingerprints the server will report: they must match), and release the page
and the server together. `node tools/release-status.js` compares the live
server's fingerprints with this checkout's.

## A paired smoke test

Install dependencies in both clean checkouts and run `bash
tools/smoke-release-pair.sh ../drawvidverse`. It checks the shared files
at both commits and starts a temporary local server for two Chrome clients
to test public voting and a private invite.
