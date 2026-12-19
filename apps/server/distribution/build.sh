#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
mkdir "$context"/api "$context"/db "$context"/src "$context"/distribution "$context"/provenance
for path in package.json package-lock.json api/health.js db/check-access.mjs src/*.mjs src/*.ts provenance/pins.mjs distribution/runtime.mjs; do
  test ! -L "$path"
  cp "$path" "$context/$path"
done
docker build --no-cache --provenance=false --build-arg SOURCE_DATE_EPOCH=0 -f distribution/Dockerfile --iidfile "$1" "$context"
