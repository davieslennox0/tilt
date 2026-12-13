#!/usr/bin/env bash
# Run on the VPS. Downloads server/dist as built and tested by GitHub Actions for the current commit
# (the VPS is too small to build), installs prod deps and reloads pm2.
# Usage: server/scripts/deploy.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
cd "$HERE"
git pull -q
# the newest build at or before this commit that covers every server change
SHA=$(git log -1 --format=%H -- . ../.github/workflows/server.yml)
ID=$(gh run list --workflow server.yml --limit 50 --json databaseId,headSha,conclusion \
  --jq '.[] | select(.conclusion=="success") | "\(.databaseId) \(.headSha)"' |
  while read -r id sha; do
    if git merge-base --is-ancestor "$SHA" "$sha" 2>/dev/null && git diff --quiet "$SHA" "$sha" -- .; then echo "$id"; break; fi
  done)
[ -n "$ID" ] || { echo "no successful GitHub build for ${SHA:0:7} yet"; exit 1; }
rm -rf "$HERE/dist.new"
gh run download "$ID" --name server-dist --dir "$HERE/dist.new"
[ -f "$HERE/dist.new/index.js" ] || { echo "build $ID has no index.js"; exit 1; }
rm -rf "$HERE/dist" && mv "$HERE/dist.new" "$HERE/dist"
# npm can leave a partial install behind on this small machine, so check every package loads before restarting
deps_ok() { node --input-type=module -e "
import { readFileSync } from 'node:fs'
for (const d of Object.keys(JSON.parse(readFileSync('package.json')).dependencies)) await import(d)"; }
npm ci --omit=dev --no-fund --no-audit >/dev/null
deps_ok || { echo "install incomplete, retrying"; npm ci --omit=dev --no-fund --no-audit >/dev/null; deps_ok; }
pm2 startOrReload ecosystem.config.cjs --update-env >/dev/null
pm2 save >/dev/null
for i in $(seq 1 15); do
  sleep 2
  curl -sf http://127.0.0.1:8790/health >/dev/null && { echo "tilt-api healthy"; exit 0; }
done
echo "health check failed"; pm2 logs tilt-api --lines 30 --nostream; exit 1
