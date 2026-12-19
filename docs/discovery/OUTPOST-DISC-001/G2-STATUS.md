# G2 · Published Secure Auth and deployment boundaries

**In progress, activation blocked.** The owner approved G1 at `49d64146976a78b8b7406572a418142f29fa0545` with the recorded standalone HTTP status exception. It remains reproducible on that baseline. No standalone changes were authorized. For G2 the owner requires the published Secure Auth package and real evidence only. This supersedes earlier fixture instructions. Exploratory local prototypes using substitutes were withdrawn and are excluded from acceptance. No G3 start or runtime approval follows.

## Evidence by story

|Story|Observed on Node 26.14.0|Exit still required|
|---|---|---|
|B13 / T13|[Release verification](../../../apps/server/provenance/README.md) matched the npm archive, verified signatures and workflow provenance. The installed 0.15.0 check loaded the real package and server entry, read its exported schema and six migrations. The restored annotated tag now resolves to the attested commit. The installed check verifies rejection with the API key flag absent.|Verify disabled flags at all service entry points before activation.|
|B14 / T14|[Server adapter](../../../apps/server/src/secure-auth.ts) calls the published API key service. [Admission](../../../apps/server/src/admission.ts) requires an active, scoped service binding, locks the key, binding and current policy, checks resource ownership before returning a duplicate or conflict, and keeps read and replay separate. Code review and typecheck passed.|Exercise actual grants, expiry, revocation races, sender, tenant and duplicate denials. The installed schemas and role switches passed access checks. No positive authentication was claimed.|
|B15 / T15|Inspection of the installed 0.15.0 verifier confirmed bcrypt, prefix lookup and per-match usage writes. No password or standalone key changes. The adapter requires rate limiting before lookup and after binding.|The proposed second verifier is absent from the published version. No synthetic benchmark, generated credentials, rotation or live traffic tests. Retain published behavior pending release support and authorized measurement.|
|B16 / T16|Published schema exports for passkeys, sessions, MFA settings, backup codes and audit events were checked. The portal protects editorial administration with a separate identity store.|Enrollment, dual approval, recovery with mail offline, session revocation and proof of key separation and restore remain unverified. Database credentials are separate. No Server recovery codes, user accounts or application API keys were created.|
|B39 / T39|[PostForge showcase](../../../apps/showcase/README.md) combines public reading and protected editorial operations in one portal using the real upstream application with Secure Auth 0.15.0. It reads published articles at runtime. The G1 static export and simulated transcript are retired.|Production reader, DNS, public routes and responsive layout verified. Publisher authentication and Resend acceptance verified. Article workflow, remaining WEB checks and rollback verification are pending.|

The independent reviewer identified an authorization ordering issue and a gap between identity and command transactions. The coordinator moved resource checks before receipt comparison, masked inaccessible resources and kept locks and command writes on one connection. The reviewer confirmed the revisions by inspection and reran the installed-package check. Neither inspection nor package loading proves deployed behavior.

## Confirmed topology

One Neon project named `outpost` in São Paulo, PostgreSQL 18. The owner selected two Vercel projects on Node 26.x. Both Vercel projects have scoped production database secrets and serve the approved production surfaces.

|Vercel project|Database on main|Responsibility|
|---|---|---|
|outpost-server|outpost_server|[Server readiness](https://outpost-server.vercel.app/api/health) only. Central messaging disabled.|
|outpost-showcase|outpost_showcase|[PostForge public reader](https://outpost.tgoliveira11.tech) with verified Cloudflare DNS|

The owner authorized migrations and scoped Vercel connections after the initial empty database setup. See the [installation record](../../../apps/server/db/README.md). PostgreSQL 18.7 was verified on development first, then main. Both journals matched the six Secure Auth and twelve PostForge migrations with zero hash or timestamp mismatches on each branch. Server has 19 published identity tables, two binding tables and 17 messaging tables under forced RLS. Showcase has 36 public-schema tables. At the Server inventory check, both branches had no application API keys, users, namespaces or service accounts. This limits the evidence to installation, grants and readiness.

Direct TLS connections succeeded for all three production logins before the secrets were stored. Catalog checks confirmed denied cross-database access, identity resolver and policy execution privileges and no resolver access for the API role. The reader saw its restricted projections and could not read base posts or API keys. The verifier could read keys and update usage time, with no hash update or user read privilege. The independent reviewer requested explicit schema and function checks. Both branches passed those checks.

At initial provisioning, Vercel listed only DATABASE_URL on outpost-showcase and DATABASE_URL plus SECURE_AUTH_DATABASE_URL on outpost-server, all hidden Production secrets. [Server connection composition](../../../apps/server/src/connections.ts) requires the same direct endpoint, distinct roles and TLS verification. Production uses restricted logins. No consumer has migrated.

## Deployment evidence and remaining verification

- **Server.** GET and HEAD on `/api/health` returned 200, POST returned 405 and `/v1/messages` returned 404. The [health handler](../../../apps/server/api/health.js) checks the installed Secure Auth release and reads PostgreSQL permissions for both production roles. A healthy result requires the activation gate to remain closed. No real application key was available for an authenticated request. The G1 HTTP exception applies to the existing standalone package.
- **Reader.** The public PostForge 0.3.6 site passed live route and responsive checks at the approved hostname. The owner authorized the publisher and administration work separately. The reader retains read-only access. Public route checks provide no evidence of administrator permissions.
- **Portal.** Vercel built PostForge 0.3.6 with published Secure Auth 0.15.0 and the reviewed portal manifest. [Production checks](../../../apps/showcase/check-live.mjs) passed on the canonical host. The home page and ten guides link to PostForge, sign-in and registration. Both forms rendered. Anonymous requests to the dashboard and posts redirected to login, session returned an empty object, cron returned 401 and MCP returned 404.
- **Publisher.** A real registration resulted in one active verified account and an authenticated session. The dashboard rendered. The production publisher login passed TLS and access checks. On both Neon branches the publisher cannot connect to the Server database, read machine keys or update the user role. The reader cannot read users or the queue. See [authorized operations](../../../apps/showcase/README.md).
- **Mail.** Embedded Outpost 2.1.1 uses the editorial database and a domain-restricted Resend sending key. Two real messages reached `sent` with provider identifiers and no recorded errors. Provider acceptance alone does not establish inbox delivery. This evidence does not exercise Server admission or dispatch. Verify editorial publication, draft isolation, recovery and the remaining WEB criteria separately. No credentials or verification links belong in evidence.

The [44-story crosswalk](REQUIREMENTS-TRACEABILITY.md) and [milestone board](https://github.com/users/tgoliveira11/projects/2) track remaining scope. Financial analysis and consumer migration remain deferred.
