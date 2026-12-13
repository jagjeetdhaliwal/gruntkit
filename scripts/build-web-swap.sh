#!/bin/sh
# Builds the site into web/dist-next, then swaps it in for web/dist in one step, so a preview serving web/dist never
# sees a half-built folder (a plain build empties web/dist first).
set -e
cd "$(dirname "$0")/.."
npm run catalog
npx vite build web --outDir dist-next --emptyOutDir
GRUNTKIT_DIST=dist-next node scripts/prerender.ts
rm -rf web/dist-old
mv web/dist web/dist-old && mv web/dist-next web/dist
rm -rf web/dist-old
