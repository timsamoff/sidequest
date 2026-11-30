#!/bin/bash
# Deploys this working tree to the staging Worker at https://sidequest-staging.offware.io. Never production.
# Copies the working-tree version of tracked app, css, and assets files, as production staging does.
set -e
cd "$(dirname "$0")/.."
branch=$(git branch --show-current)
OUT=server/site
rm -rf "$OUT"
mkdir -p "$OUT"
git ls-files | grep -E '^(app/|css/|assets/)' | while IFS= read -r f; do
  [ -f "$f" ] || continue
  dest="${f#app/}"
  mkdir -p "$OUT/$(dirname "$dest")"
  cp "$f" "$OUT/$dest"
done
# The account pages and the landing files they share sit beside the app; their Home link opens the app.
for f in signin.html join.html forgot.html reset.html account.html admin.html account.js satchel.css satchel.js; do cp "$f" "$OUT/$f"; done
# The landing pages, at /sidequest/ as in production, with their app links pointed here.
git ls-files | grep -E '^((index|why|features|get-started|import|pricing|patch-notes|privacy)\.html|satchel\.(css|js)|welcome-splash\.js|app/[a-z-]+\.js|css/|assets/)' | while IFS= read -r f; do
  [ -f "$f" ] || continue
  mkdir -p "$OUT/sidequest/$(dirname "$f")"
  cp "$f" "$OUT/sidequest/$f"
done
sed -i 's#https://sidequest\.offware\.io/#https://sidequest-staging.offware.io/#g' "$OUT"/sidequest/*.html
# The account pages sit at the app's root, so their menu and footer links point into /sidequest/.
for f in signin join forgot reset account admin; do
  sed -i -E 's#href="(why|features|get-started|import|pricing|patch-notes|privacy)\.html#href="sidequest/\1.html#g' "$OUT/$f.html"
done
printf 'User-agent: *\nDisallow: /\n' > "$OUT/robots.txt"
printf '/*\n  X-Robots-Tag: noindex, nofollow\n' > "$OUT/_headers"
cd server
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
echo "Deployed branch '$branch' to https://sidequest-staging.offware.io"
