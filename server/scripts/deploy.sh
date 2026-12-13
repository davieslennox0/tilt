#!/usr/bin/env bash
# Run on the VPS. Builds server/dist in the codespace (the VPS is too small to
# build), copies it here, installs prod deps and reloads pm2.
# Usage: server/scripts/deploy.sh [codespace-name]
set -euo pipefail
CS=${1:-${TILT_CODESPACE:-tilt-vj7rq7pwq7jhww7r}}
HERE=$(cd "$(dirname "$0")/.." && pwd)
cd "$HERE"
git pull -q
gh codespace ssh -c "$CS" -- 'bash -lc "cd /workspaces/tilt && git pull -q && cd server && npm ci --no-fund --no-audit >/dev/null && npm run -s typecheck && npm test --silent && rm -rf dist && npm run -s build"'
rm -rf "$HERE/dist.new"
gh codespace cp -r -e -c "$CS" remote:/workspaces/tilt/server/dist "$HERE/dist.new"
rm -rf "$HERE/dist" && mv "$HERE/dist.new" "$HERE/dist"
npm ci --omit=dev --no-fund --no-audit >/dev/null
pm2 startOrReload ecosystem.config.cjs --update-env >/dev/null
pm2 save >/dev/null
for i in $(seq 1 15); do
  sleep 2
  curl -sf http://127.0.0.1:8790/health >/dev/null && { echo "tilt-api healthy"; exit 0; }
done
echo "health check failed"; pm2 logs tilt-api --lines 30 --nostream; exit 1
