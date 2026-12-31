#!/bin/bash
# Deploy the Apple Royale page (static site) to S3 + CloudFront.
# Bucket + distribution are provisioned by the drawvidverse CDK stack
# (appleroyale.drawvid.com). Usage: ./deploy.sh
#
# It deploys only a committed tree (FORCE=1 deploys a dirty one, marked
# -dirty in the page's release), and only once `tools/quick-check.sh
# --release` passes (SKIP_CHECKS=1 skips it). See docs/releasing.md.
set -euo pipefail

cd "$(dirname "$0")"

if [ -n "$(git status --porcelain)" ] && [ "${FORCE:-}" != 1 ]; then
  git status --short >&2
  echo "!! Uncommitted changes: commit them first (or FORCE=1 ./deploy.sh)." >&2
  exit 1
fi
if [ "${SKIP_CHECKS:-}" != 1 ]; then
  echo "==> tools/quick-check.sh --release"
  tools/quick-check.sh --release || { echo "!! Checks failed: not deploying (SKIP_CHECKS=1 to skip them)." >&2; exit 1; }
fi

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET="appleroyale-drawvid-frontend-${ACCOUNT}"

echo "==> Target bucket: s3://${BUCKET}"

# Assets aren't content-hashed: serve with revalidation (cheap 304s via ETag).
echo "==> Syncing assets (no-cache, ETag-revalidated)"
aws s3 sync assets "s3://${BUCKET}/assets" --delete --cache-control "no-cache" --exclude "*.glb"

command -v brotli >/dev/null || { echo "!! brotli not found: brew install brotli" >&2; exit 1; }

# S3 serves GLBs as octet-stream, which CloudFront won't compress: upload
# them pre-compressed (stable bytes/ETag), brotli as the engine: smaller
# than gzip -9 (title.glb by a third, apple.glb a fifth, the Draco trees a
# little).
echo "==> Uploading GLBs (brotli)"
find assets -name "*.glb" | while read -r f; do
  brotli -q 11 -c "$f" | aws s3 cp - "s3://${BUCKET}/$f" --only-show-errors \
    --content-encoding br --content-type model/gltf-binary --cache-control "no-cache"
done

# The engine, build/babylon.js (tools/build-babylon.js, which npm install
# runs): big and very compressible, so it goes up brotli-compressed, at
# about a sixth of the size.
echo "==> Uploading the engine (brotli)"
npm install --silent # node_modules matches package-lock.json, and the engine's built
for f in build/babylon.js; do
  brotli -q 11 -c "$f" | aws s3 cp - "s3://${BUCKET}/$f" --only-show-errors \
    --content-encoding br --content-type application/javascript --cache-control "no-cache"
done
# The tree models' Draco decoder, beside it (build-babylon.js puts it there).
aws s3 sync build "s3://${BUCKET}/build" --exclude "babylon.js" --cache-control "no-cache"

# The page and its scripts: no-cache, so a release shows up on the next load.
# The scripts and stylesheets are every local one index.html loads (but the
# engine, above), as tools/stamp-assets.js finds them, and the old
# addresses' redirect stubs (toss.html, run.html). They go up before the
# page, so a page from this release never asks for a file older than it.
# index.html goes up stamped (tools/stamp-assets.js): each script's URL
# carries its content's hash, and the page its commit.
RELEASE=$(git rev-parse --short=12 HEAD)$([ -z "$(git status --porcelain)" ] || echo -dirty)
echo "==> Uploading scripts + styles (no-cache), release ${RELEASE}"
FILES=$(node tools/stamp-assets.js --list index.html | grep -vE '^(node_modules|build)/')
[ -n "$FILES" ] || { echo "!! index.html lists no scripts" >&2; exit 1; }
for f in $FILES toss.html run.html; do
  aws s3 cp "$f" "s3://${BUCKET}/$f" --only-show-errors --cache-control "no-cache"
done
echo "==> Uploading the page (no-cache)"
# The page at /singleplayer and /multiplayer too (royale-menu.js MENU_PATHS).
for key in index.html singleplayer multiplayer; do
  node tools/stamp-assets.js index.html "$RELEASE" | aws s3 cp - "s3://${BUCKET}/$key" --only-show-errors \
    --content-type "text/html; charset=utf-8" --cache-control "no-cache"
done

# The app's list of all that, last: it fetches what changed (app/README.md).
node tools/app-manifest.js "$RELEASE" | aws s3 cp - "s3://${BUCKET}/app.json" --only-show-errors \
  --content-type application/json --cache-control "no-cache"

# Discover the distribution by its alias so no id needs hardcoding.
DIST_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Aliases.Items && contains(Aliases.Items, 'appleroyale.drawvid.com')].Id | [0]" \
  --output text)
if [ -n "$DIST_ID" ] && [ "$DIST_ID" != "None" ]; then
  echo "==> Invalidating CloudFront ${DIST_ID}"
  aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths '/*' >/dev/null
else
  echo "!! No CloudFront distribution for appleroyale.drawvid.com found — run the CDK deploy first."
fi

echo "==> Done: https://appleroyale.drawvid.com"
