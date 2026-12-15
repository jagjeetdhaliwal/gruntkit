#!/bin/sh
# Builds the site into web/dist-next, then swaps it in for web/dist in one step, so a preview serving web/dist never
# sees a half-built folder (a plain build empties web/dist first).
set -e
cd "$(dirname "$0")/.."
npm run catalog
npx vite build web --outDir dist-next --emptyOutDir
GRUNTKIT_DIST=dist-next node scripts/prerender.ts
rm -rf web/dist-old
# A fresh checkout has no web/dist to move aside. (Without this test the build ended with its pages left in
# web/dist-next, no web/dist, and the exit status of a build that worked.)
if [ -d web/dist ]; then mv web/dist web/dist-old; fi
mv web/dist-next web/dist
rm -rf web/dist-old
