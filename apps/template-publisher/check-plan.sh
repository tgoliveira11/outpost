#!/bin/bash
set -euo pipefail
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
for folder in tools consumer previous; do
  git clone -q --local --no-hardlinks "$root" "$folder"
done
export SOURCE=apps/server/templates/gate-closed.json GOLDENS=apps/compiler/gate-closed.golden.json GITHUB_OUTPUT="$tmp/output"
export GITHUB_SHA=$(git -C consumer rev-parse HEAD)
node tools/apps/compiler/build.mjs "consumer/$SOURCE" "consumer/$GOLDENS" "$GITHUB_SHA" bundle
BASE='' PREVIOUS_LOCK='' node tools/apps/template-publisher/plan.mjs
grep -qx changed=true output
export BASE=$(git -C previous rev-parse HEAD)
export PREVIOUS_LOCK=$(shasum -a 256 bundle/lock.json | cut -d' ' -f1)
node tools/apps/template-publisher/plan.mjs
test "$(tail -1 output)" = 'changed=false'
echo 'PASS first build and reproduction of real local lock without publication'
