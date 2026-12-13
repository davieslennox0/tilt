#!/usr/bin/env bash
# Publishes the newest successful GitHub Actions build of the website. Run on the server.
# The version it replaces is kept in /var/www/tilt.prev.
set -euo pipefail
cd "$(dirname "$0")"
RUN=$(gh run list --workflow site.yml --branch main --status success --limit 1 --json databaseId,headSha --jq '.[0] | "\(.databaseId) \(.headSha)"')
read -r ID SHA <<< "$RUN"
[ -n "$ID" ] && [ "$ID" != null ] || { echo "no successful build found"; exit 1; }
NEW=$(mktemp -d /var/www/tilt.new.XXXXXX)
gh run download "$ID" --name site --dir "$NEW"
[ -f "$NEW/index.html" ] || { echo "build $ID has no index.html"; exit 1; }
chmod -R u=rwX,go=rX "$NEW"
rm -rf /var/www/tilt.prev
mv /var/www/tilt /var/www/tilt.prev
mv "$NEW" /var/www/tilt
echo "published ${SHA:0:7} (build $ID)"
