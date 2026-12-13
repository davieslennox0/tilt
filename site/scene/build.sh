#!/usr/bin/env bash
# Bundles scene.js with three.js into site/src/js/scene.js. Run in the Codespace, then commit the result.
set -euo pipefail
cd "$(dirname "$0")"
NODE_PATH=../../app/node_modules npx --yes esbuild@0.25.0 scene.js --bundle --minify --format=esm --target=es2020 --outfile=../src/js/scene.js
