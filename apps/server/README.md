# Outpost Server · [G10 closed](../../docs/discovery/OUTPOST-DISC-001/G10-STATUS.md) · [G9 closed with deferred checks](../../docs/discovery/OUTPOST-DISC-001/G9-STATUS.md)

[G3 work](../../docs/discovery/OUTPOST-DISC-001/G3-STATUS.md) covers [raw HTTPS](src/http.ts), the [private client](../client/), [relay](../relay/) and [queue and retention](provenance/b20-b21.md). Run `node provenance/b17.mjs` to check the error and state vocabulary and closed response. The historical G3 probe covers the original closed route.

Private transaction, storage and authentication components for B08–B21. The [databases](db/README.md) are configured. Vercel serves health and [restricted owner enrollment](portal/README.md). The [production project directory](portal/README.md#mail-projects) controls authenticated delivery through POST /api/v1/messages. The standalone package has no dependency on this directory.

## Production health

On the production portal, GET and HEAD on `/` indicate process availability only. GET keeps the 200 JSON shape and omits the storage header. POST returns 405. Use `/api/live` for a bodyless 204 probe. Neither route opens a database connection. Use `/api/health` for explicit readiness checks that may wake PostgreSQL. The legacy non-portal deployment configuration still maps its root to readiness.

[GET /api/health](https://outpost-server.vercel.app/api/health) and HEAD returned 200. POST returned 405 and the messaging path `/v1/messages` returned 404. The [handler](api/health.js) checks the published Secure Auth version, closed activation gate and [restricted database access](db/check-access.mjs) with the Server and verifier logins. The warm instance reuses a successful result for up to 60 seconds or a failure for 15 seconds. An unavailable dependency returns 503.

A healthy response includes `messaging: disabled`. It demonstrates package loading and database permissions only. The health response alone cannot establish credential verification, message admission, dispatch, recovery or failover. The [showcase publisher](../showcase/central-mail.md) queues mail centrally. The Server holds separate delivery credentials per project.

## G2 operator evidence

[B13 release and flags](provenance/B13.md) and [B14 message authorization](provenance/B14.md) passed. [B15 rotation and usage](provenance/B15.md) includes development-only migration validation. The owner deferred its comparison. The owner canceled B16. Keep opening and dispatch disabled.

Run `npm run check:flags` for local fail-closed entry checks and `npm run check:portal` for public access boundaries. [Lifecycle verification](provenance/lifecycle.mjs) is a privileged manual operation for the pinned Neon development branch only. It is excluded from deployment. Use Node 26 with `--conditions=react-server` and supply one protected JSON line with url, development and project from the scoped database connector. Never use shell arguments, shell history or a checked-in file for the URL. This command issues two real short-lived metrics credentials and retains their revoked database records. Verify cleanup independently after interruption. The automated issuer has no human actor and revokes its own credentials by SQL. The separate [portal revocation exercise](provenance/panel.mjs) used the MFA panel to retire one operator-enrolled production key. It is single-use. See [observations and limits](../../docs/discovery/OUTPOST-DISC-001/G2-STATUS.md).

## G2 published-package checks

Use Node 26.14.0 and npm 11.21.3 from this directory. Use only the published package and authorized real environments.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run check:published
npm run check:release
```

The restored Git tag and npm attestation resolve to the same commit. See [verification details](provenance/README.md). The installed check loads the actual Secure Auth root and Next server exports, verifies package integrity against the lock, inspects the published schema and counts migration files. TypeScript checks application code with skipLibCheck for upstream optional driver and Next declarations. Use the Node react-server condition and CommonJS export of the Next entry. Plain Node ESM failed to resolve next/server and the default CommonJS condition triggered the server-only guard.

[Authority composition](src/secure-auth.ts) stays closed by code pending separate activation approval. The published service owns verification, password handling and the usage touch. No alternate verifier or fallback. The host must provide a verified TLS context, authenticated source, two-stage rate limiter, real Secure Auth configuration and a dedicated transaction pool. Require config.db and that pool to point to the same Server database. A successful key lookup alone cannot establish tenancy.

[Binding DDL](db/013.sql) and [policy DDL](db/014.sql) are applied to development and main. The former requires the six official Secure Auth migrations and an authority owner permitted to lock the key row. The latter requires the G1 schema. Before activation review managed Postgres role creation and grants. Use a restricted NOINHERIT login allowed to switch to op_identity and op_api. The former needs only schema usage and execute on outpost_identity.resolve. Never grant it authority table access. The adapter locks binding and key, then changes local role and locks policy in the same transaction as the message. No credentials or role grants are bundled. A later integration check must prove lock behavior and credential revocation on the actual deployment.

[Admission](src/admission.ts) covers internal send, replay and status only. Policy data must include a verified sender domain, service, enabled revision, allowed scopes, provider account, purpose, recipient MAC, template digest or explicit null, expiry in epoch milliseconds and explicit message grants where required. Replay also requires an operator grant and reason. The deployed health route exposes none of these operations. See [gate evidence](../../docs/discovery/OUTPOST-DISC-001/G2-STATUS.md).

## Mandatory Server message protection

[Sealing](src/seal.mjs) uses the published Outpost 2.1.1 ML-KEM-768 adapter. The trusted host must supply the full canonical request including recipient, subject and body. The writer creates the envelope itself and binds it to namespace and message ID. Never supply a caller-selected snapshot. The API needs only OUTPOST_MLKEM_PUBLIC_V1, a canonical base64 DER SubjectPublicKeyInfo. Missing or incorrect material stops new writes. The public health header X-Outpost-Storage reports either blocked or ml-kem-768. This status does not certify recovery or enable traffic.

[Development authorization](provenance/messages.mjs) is a manual rollback-only exercise with the verified operator, authorized recipient and ephemeral development key. Run it using the protected operator input protocol, never as a Vercel function. It stages roles and grants within one transaction. No provider is called. The command path uses the same [bound checks](src/bound-admission.ts) as admission. Do not export them as a user-facing endpoint. See [G2 evidence](../../docs/discovery/OUTPOST-DISC-001/G2-STATUS.md).

## Historical G1 checks

For the approved G1 snapshot only, use Node 24, npm and local PostgreSQL binaries including initdb and pg_ctl. Run as an unprivileged user from this directory with PGBIN set to the absolute PostgreSQL bin directory and TMPDIR set to a short local path without spaces.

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

## Service Vault integration

The [owner panel](portal/README.md) and [Worker](worker/README.md) have separate deployment-bound OIDC identities. Coordinate promotions with the [Service Vault](../../docs/discovery/OUTPOST-DISC-001/SERVER-KEY-CUSTODY.md). Run node provenance/service-vault.mjs and node provenance/broker.mjs against production. No personal vault or Standalone participates.

The permanent [message policy caller](src/message-policy.ts) requests a one-use [database reservation](db/019.sql), then submits the capability to the [Server endpoint](portal/app/api/message-policy/route.ts). [Worker verification](worker/README.md) and Broker enforcement remain independent of permission to send. See the [production evidence](../../docs/discovery/OUTPOST-DISC-001/SERVER-KEY-CUSTODY.md#permanent-message-policy).

## Ordinary queue consumer

[processOne](src/queue.ts) runs a single bounded tick against a trusted namespace using a restricted pool and transaction-local op_worker. It recovers stale leases first, then checks due standard and auth rows with SKIP LOCKED. The caller supplies no message ID. Account and purpose suppression are checked before reservation and again in the Server ticket path. The database commit precedes the network request. A completion must match the live generation, fence and exact deadline. An uncertain result leaves recovery to the [ticket reconciler](db/021.sql).

This consumer stops at the policy decision. A denial or a positive decision with delivery disabled leaves a failed row with an audit reason. No provider adapter, opening key or recurring production schedule is enabled. The Worker database role and the Vercel Worker identity are separate. A trusted host selects namespace context. The database login alone is not a per-tenant security boundary.

[G5 evidence](../../docs/discovery/OUTPOST-DISC-001/G5-STATUS.md) covers the private registry and registered admission. Publication and delivery remain disabled.

[G6](../../docs/discovery/OUTPOST-DISC-001/G6-STATUS.md) adds a private compiler and a protected registry adapter. Neither the manual check nor the Server currently enables publication.

[G7](../../docs/discovery/OUTPOST-DISC-001/G7-STATUS.md) includes a private optional wake path and local measurement tools. Scheduled recovery remains mandatory.

[G8 evidence](../../docs/discovery/OUTPOST-DISC-001/G8-STATUS.md) covers the [machine credential panel](portal/README.md), [opt-in MCP](../mcp/README.md), approval transaction and isolated fault exercises. This evidence does not establish a live MCP listener.
