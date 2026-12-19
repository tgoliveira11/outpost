#!/bin/bash
set -euo pipefail
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for v in 2.4.0 2.6.0; do
  mkdir "$tmp/$v"
  cd "$tmp/$v"
  npm install --prefix "$PWD" --ignore-scripts --no-fund --no-audit "@modelcontextprotocol/client@$v" "@modelcontextprotocol/server@$v" zod@4.6.7
  cp -R "$root/agent-mcp" .
  cp "$root/apps/server/fixtures/stdio/"*.mjs .
  echo "SDK $v"
  node check.mjs
  node remote.mjs "$root"
done
