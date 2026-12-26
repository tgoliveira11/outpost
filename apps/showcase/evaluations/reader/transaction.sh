#!/bin/sh
set -eu
: "${PG_BIN:?}" "${OP_LAB:?}"
test -z "${VERCEL:-}"
export OP_SOCKET=$(mktemp -d "$PWD/pg-XXXXXX")
"$PG_BIN/initdb" -D "$OP_SOCKET" -U postgres -A trust --no-locale -E UTF8 >/dev/null
"$PG_BIN/pg_ctl" -D "$OP_SOCKET" -l "$OP_SOCKET/log" -o "-k $OP_SOCKET -p 54991 -h ''" start
trap '"$PG_BIN/pg_ctl" -D "$OP_SOCKET" -m fast stop' EXIT
if [ "${1:-}" = bridge ]; then
  node_modules/.bin/vitest run src/op-bridge/bridge.test.ts
  exit 0
fi
if [ "${1:-}" = proof ]; then
  node_modules/.bin/vitest run src/proof-lab.test.ts
  exit 0
fi
node --input-type=module -e 'import postgres from "postgres"; const q=postgres({host:process.env.OP_SOCKET,port:54991,user:"postgres",database:"postgres"});await q.unsafe("create database outpost_showcase");await q.end()'
node_modules/.bin/vitest run src/op-oidc-local
