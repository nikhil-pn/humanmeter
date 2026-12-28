#!/usr/bin/env bash
# Builds the website into site/dist. It has no server and no keys.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist && mkdir dist && cp index.html static/* dist/
npx esbuild main.ts --bundle --minify --format=iife --target=es2022 --outfile=dist/main.js \
  --define:process.env.CELO_RPC_URL=undefined --define:process.argv='[]' --define:import.meta.main=false
