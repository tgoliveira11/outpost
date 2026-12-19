# G2 · Published Secure Auth and deployment boundaries

**Follow-up after PR #44.** [B16 reopened for showcase delivery](SHOWCASE-CUTOVER.md). The later owner decision replaces the prior cancellation and two-person requirement with two independent credentials controlled by one owner. Earlier records below are historical.

**Closed by owner on 2026-12-19.** G3 development may proceed. The owner accepted the [available evidence](https://github.com/tgoliveira11/outpost/commit/2d6364b5174e3b7e4c147a411bdd2eed0e985e77) and deferred the remaining T15 comparison. B16 stays canceled. This decision leaves production admission, opening and dispatch blocked.

## Follow-up G2-T15

Keep this test on the backlog. Revisit when a published compatible verifier and representative authorized real traffic are available, or at the next readiness review. Recheck release provenance, guards, scopes, duplicate responses, replay, rotation, committed revocation and usage aggregation after relevant changes. Compare wall and CPU time, warm percentiles, event-loop delay, writes and revocation lag against the [original criteria](SECURE-AUTH-INTEGRATION.md#machine-credential-lifecycle). Preserve the real-data restriction. Record any unavailable evidence and obtain independent review before claiming performance acceptance. No synthetic load or alternative verifier was authorized.

## Decision history

 The owner approved G1 at `49d64146976a78b8b7406572a418142f29fa0545` with the recorded standalone HTTP status exception. It remains reproducible on that baseline. No standalone changes were authorized. For G2 the owner requires the published Secure Auth package and real evidence only. This supersedes earlier fixture instructions. Exploratory local prototypes using substitutes were withdrawn and are excluded from acceptance. The original hold on G3 was lifted by the subsequent decision above.

## Evidence by story

|Story|Observed on Node 26.14.0|Disposition|
|---|---|---|
|B13 / T13|[Release and guards](../../../apps/server/provenance/B13.md) passed with Secure Auth 0.15.0. Tag, archive and provenance match. Nine configurations showed independent host, module and release denials.|Passed. Keep upstream admin routes unmounted because the package list operation still reaches its repository when disabled.|
|B14 / T14|[Message authorization](../../../apps/server/provenance/B14.md) passed across all ten scopes for submit, status and incident replay. The database rejected expired bindings. Receipts exposed no message state.|Passed at the transaction boundary. No public HTTP activation.|
|B15 / T15|[Rotation and usage](../../../apps/server/provenance/B15.md) passed on development. Production panel revocation passed previously.|Accepted with T15 comparison deferred. The published release offers only bcrypt. No compatible comparative performance evidence.|
|B16 / T16|Historical owner MFA, session revocation and Service Vault passkey checks remain valid.|Canceled by owner on 2026-12-19. No dual-control recovery or prior-key restore verified.|
|B39 / T39|[PostForge showcase](../../../apps/showcase/README.md) combines public reading and protected editorial operations in one portal using the real upstream application with Secure Auth 0.15.0. It reads published articles at runtime. The G1 static export and simulated transcript are retired.|Production reader, DNS, public routes and responsive layout verified. Publisher authentication and Resend acceptance verified. Article workflow, remaining WEB checks and rollback verification are pending.|

The independent reviewer identified an authorization ordering issue and a gap between identity and command transactions. The coordinator moved resource checks before receipt comparison, masked inaccessible resources and kept locks and command writes on one connection. The reviewer confirmed the revisions by inspection and reran the installed-package check. Neither inspection nor package loading proves deployed behavior.

## Development credential lifecycle

The owner requires real evidence and initially kept G2 open. The [operator exercise](../../../apps/server/provenance/lifecycle.mjs) used the pinned Secure Auth 0.15.0 release, Node 26.14.0 and two direct TLS sessions on Neon development. No standalone, production key, password, provider or messaging records were used. The service had only metrics:read, no sender grant and no command permissions.

- Two early runs could not observe the lock using the client connection identifier. The revised check obtains the PostgreSQL backend PID inside the session. Two subsequent runs passed, including a final run with an independently pinned development target and natural API key expiry.
- The published service issued keys, validated each during rotation overlap and updated last use. The database resolver denied missing bindings, a different audience and a send scope. A shared resolution lock held up concurrent revocation until the reader committed. The next published verification and resolution denied the retired credential. The replacement remained valid until its binding expired. Resolution then failed while the key itself still verified. After key expiry the published verifier also rejected it.
- Final successful positive checks took 78, 95, 87, 151 and 129 ms including network and usage writes. These five observations do not measure the prescribed warm p95, throughput or comparative performance. No percentile acceptance is claimed.
- Independent aggregate inspection across four runs found eight touched keys, eight revoked keys, zero active bindings and zero enabled services. Production had no application keys during that earlier exercise. Both operator connections used the development database owner. Revocation updated the operator's own rows directly. No human administrator identity was invented to call revokeKey.
- Missing or false API key configuration left the service switch off and all four Server entry points closed. The published list method reached its repository with the switch off. The Server exposes no general-purpose key endpoint. No fallback verifier was added.

## Transaction-bound authorization

The [development exercise](../../../apps/server/provenance/messages.mjs) used the real published Secure Auth issuer and verifier, approved sender and recipient, the actual PostgreSQL resolver, and the [same policy and command path](../../../apps/server/src/bound-admission.ts) called by the Server. The operator staged temporary memberships, a namespace, provider binding, real grants and a single send allowance in one transaction. The resolver ran as op_identity and message access as op_api with forced RLS. This exercise began after transport validation. It did not exercise a public messaging API, traffic limiting or the production connection pool.

- The send grant accepted a real confirmation. Changing the sender or tenant was denied. An identical retry returned the original message and correlation IDs with a deduplication marker and no state. Another sender principal could not retrieve that receipt.
- Send-only could neither read status nor replay. Admin-only and read-only could not send. Unassigned reads were masked. A reader with an explicit message grant obtained the queued state.
- Immediate constraint checking and database readback found one message, one command, one audit event and a single quota debit. The published ML-KEM-768 opener recovered the original canonical bytes from the database envelope using an ephemeral development pair. The entire transaction was rolled back. No staged namespace, messages, commands or temporary memberships remained. No worker or provider was called.

## Production revocation

The owner authorized one operator-issued 50-minute metrics:read credential. The [one-time exercise](../../../apps/server/provenance/panel.mjs) validated the secret in memory and confirmed its binding denied message submission. In the owner's authenticated MFA session the [portal](../../../apps/server/portal/README.md) confirmed revocation. Secure Auth 0.15.0 executed revokeKey through the [restricted view](../../../apps/server/db/017.sql). The key, binding and single audit record shared a timestamp. The audit actor matched the revoking user. The same secret and resolver were rejected before expiry. Independent post-checks found one enrollment, one audit record and no unrevoked application keys. No key issuance or general management endpoint was exposed.

## First access and remaining gate

The owner approved restricted first access for one named identity held in Vercel. The [portal check](../../../apps/server/provenance/portal.mjs) verified the sign-up, sign-in, password request and second-factor forms, an anonymous redirect from admin, an empty session, closed key and messaging endpoints, and unchanged health behavior. Two initial 404 responses during rollout cleared on a full repeat. Type checking and the portal dependency audit passed. Independent review identified a swallowed registration error and insufficient development target pinning. Both were corrected before final verification.

The owner completed email verification, password setup and TOTP enrollment in production. An aggregate database check confirmed the prior enrollment session was revoked, a second-factor challenge was consumed and a fresh session was created after enrollment. No secrets or recovery codes were collected. One designated human does not establish dual control. Still required are a second independent custodian, separately enrolled factors, an independent alert path, mail-off recovery and session revocation evidence, and a versioned key reference for restore and decrypt-denial tests. No alternate verifier or load substitutes were authorized. Production admission and the remaining scope matrix, including operator replay, still need evidence. G3 remains blocked.

## Confirmed topology

One Neon project named `outpost` in São Paulo, PostgreSQL 18. The original Server and showcase now have two dedicated companion projects for Service Vault custody and Worker identity. Each database-backed project has a scoped production login.

|Vercel project|Database on main|Responsibility|
|---|---|---|
|outpost-server|outpost_server|[Server readiness](https://outpost-server.vercel.app/api/health) and [owner enrollment](https://outpost-server.vercel.app/register). Central messaging disabled.|
|outpost-key-broker|outpost_vault|[Service Vault](SERVER-KEY-CUSTODY.md) policy, WebAuthn and isolated key custody.|
|outpost-worker|None|[Worker identity](https://outpost-worker.vercel.app/api/health) and scoped policy checks. No dispatch.|
|outpost-showcase|outpost_showcase|[PostForge public reader](https://outpost.tgoliveira11.tech) with verified Cloudflare DNS|

The owner authorized migrations and scoped Vercel connections after the initial empty database setup. See the [installation record](../../../apps/server/db/README.md). PostgreSQL 18.7 was verified on development first, then main. Both journals matched the six Secure Auth and twelve PostForge migrations with zero hash or timestamp mismatches on each branch. Server has 19 published identity tables, two binding tables and 17 messaging tables under forced RLS. Showcase has 36 public-schema tables. At the initial Server inventory check, both branches had no application API keys, users, namespaces or service accounts. This limits the evidence to installation, grants and readiness.

Direct TLS connections succeeded for all three production logins before the secrets were stored. Catalog checks confirmed denied cross-database access, identity resolver and policy execution privileges and no resolver access for the API role. The reader saw its restricted projections and could not read base posts or API keys. The verifier could read keys and update usage time, with no hash update or user read privilege. The independent reviewer requested explicit schema and function checks. Both branches passed those checks.

At initial provisioning, Vercel listed only DATABASE_URL on outpost-showcase and DATABASE_URL plus SECURE_AUTH_DATABASE_URL on outpost-server, all hidden Production secrets. [Server connection composition](../../../apps/server/src/connections.ts) requires the same direct endpoint, distinct roles and TLS verification. Production uses restricted logins. No consumer has migrated.

## Deployment evidence and remaining verification

- **Server.** GET and HEAD on `/api/health` returned 200, POST returned 405 and `/v1/messages` returned 404. The [health handler](../../../apps/server/api/health.js) checks the installed Secure Auth release and reads PostgreSQL permissions for both production roles. A healthy result requires the activation gate to remain closed. The single authorized production metrics key was subsequently issued and revoked through the MFA panel. The G1 HTTP exception applies to the existing standalone package.
- **Reader.** The public PostForge 0.3.6 site passed live route and responsive checks at the approved hostname. The owner authorized the publisher and administration work separately. The reader retains read-only access. Public route checks provide no evidence of administrator permissions.
- **Portal.** Vercel built PostForge 0.3.6 with published Secure Auth 0.15.0 and the reviewed portal manifest. [Production checks](../../../apps/showcase/check-live.mjs) passed on the canonical host. The home page and ten guides link to PostForge, sign-in and registration. Both forms rendered. Anonymous requests to the dashboard and posts redirected to login, session returned an empty object, cron returned 401 and MCP returned 404.
- **Publisher.** A real registration resulted in one active verified account and an authenticated session. The dashboard rendered. The production publisher login passed TLS and access checks. On both Neon branches the publisher cannot connect to the Server database, read machine keys or update the user role. The reader cannot read users or the queue. See [authorized operations](../../../apps/showcase/README.md).
- **Mail.** Embedded Outpost 2.1.1 uses the editorial database and a domain-restricted Resend sending key. Two real messages reached `sent` with provider identifiers and no recorded errors. Provider acceptance alone does not establish inbox delivery. This evidence does not exercise Server admission or dispatch. Verify editorial publication, draft isolation, recovery and the remaining WEB criteria separately. No credentials or verification links belong in evidence.

The [44-story crosswalk](REQUIREMENTS-TRACEABILITY.md) and [milestone board](https://github.com/users/tgoliveira11/projects/2) track remaining scope. Financial analysis and consumer migration remain deferred.

[Storage and custody boundaries](SERVER-KEY-CUSTODY.md) apply independently of G2 acceptance.

The isolated production broker published v1 and the Server passed its pinned ML-KEM-768 storage check. Production recovery, opening and dispatch remain unvalidated and disabled.

Service Vault production OIDC and cross-project denials passed for the pinned Server and Worker. Owner WebAuthn enrollment and Worker authorization passed at revisions 0 and 1. The owner revoked access at revision 2. The panel and database confirmed the Worker was blocked. A subsequent [signed lease exercise](SERVER-KEY-CUSTODY.md#signed-lease-exercise) passed at revisions 2–4 with six replay denials. The [permanent policy path](SERVER-KEY-CUSTODY.md#permanent-message-policy) subsequently passed three committed production reservations and nine replay denials at revisions 4–6. The owner left the Worker revoked at revision 6. The [ordinary consumer exercise](SERVER-KEY-CUSTODY.md#ordinary-queue-and-failure-recovery) separately covered suppression and crash recovery before dispatch. Read the [release evidence](SERVER-KEY-CUSTODY.md). No dispatch, message opening or personal vault changes.

## Gate assessment on 2026-12-19

The [roadmap](ROADMAP.md) retains the four original identifiers. The owner canceled B16. No recovery change was made or approved as a substitute. Opening and dispatch stay blocked. B20 evidence does not authorize G3.

The extended B14 run used one real development confirmation and an operator cancellation. It denied wrong environment, scope, sender, tenant, expired binding, missing assignment and missing replay reason. Authorized replay preserved the sealed bytes and creator. Database readback showed generation two, two commands, four audit entries and zero provider attempts. Both duplicate operations returned their original identifiers without state. Rollback removed the namespace, commands, message and temporary permissions.

The B15 run created two ephemeral credentials and exercised migration 022 within a separate rollback. Independent readback showed the original eight keys, four services and eight bindings, no temporary role memberships and no telemetry table or function. Review recommended bounding usage timestamps. The final run passed with database time and validity checks. The earlier two-session revocation exercise remains separate from these observations. The B15 comparison moved to [follow-up](#follow-up-g2-t15). Activation requires a separate decision.
