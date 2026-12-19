# Outpost Server · G1

Private transaction and storage components for B08–B12. There is no listening process, public API, sender, deployed database or consumer migration. The standalone package has no dependency on this directory.

## Run the checks

Use Node 24, npm and local PostgreSQL binaries including initdb and pg_ctl. Run as an unprivileged user from this directory with PGBIN set to the absolute PostgreSQL bin directory and TMPDIR set to a short local path without spaces.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

The suite starts a temporary cluster on a private Unix socket with TCP disabled, applies [001.sql](db/001.sql) twice, tests synthetic logins and removes the cluster. The bootstrap user creates roles for the fixture. Never apply this bootstrap to a shared cluster. The crash test intentionally exits a child before commit and after commit before the receipt reaches the caller. See the [compatibility procedure](compatibility/README.md) for the separate Node 20 packed consumer.

## Boundaries

- The host owns authentication, current grants, resource checks, namespace, sender, purpose, account mapping, canonical request bytes, recipient MACs and sealed content. Never forward client JSON as a grant, prepared snapshot, replay clearance or endpoint configuration. Fixtures use synthetic ciphertext placeholders.
- Use separate restricted NOINHERIT pools per capability. Transaction-local settings enforce row scope after the trusted host binds identity. Roles with arbitrary SQL access could set their own context. Do not expose pools or credentials to consumers.
- The command port stores a versioned HMAC, immutable correlation and message identity. Keep previous key versions readable through the retry window. An expired reservation fails closed pending cleanup. Retrying after an ambiguous commit requires the original key and request.
- The host supplies the verified provider adapter for each account and must enforce ingress limits before buffering. Reconcile pending callbacks after receipt insertion. The tests use a synthetic verifier. Real signature adapters, scheduler, retention jobs, identity lifecycle, dispatch and operations require later work.
- Roll back a local experiment by discarding its isolated cluster. For a future persistent installation freeze writes, preserve scoped readers and reconcile the ledger before changing revisions. This schema has no destructive down migration.

See [delivery evidence](../../docs/discovery/OUTPOST-DISC-001/DELIVERY-STATUS.md).
