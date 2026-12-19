# G2 · Published Secure Auth and deployment boundaries

**In progress, activation blocked.** The owner approved G1 at `49d64146976a78b8b7406572a418142f29fa0545` with the recorded standalone HTTP status exception. It remains reproducible on that baseline. No standalone changes were authorized. For G2 the owner requires the published Secure Auth package and real evidence only. This supersedes earlier fixture instructions. Exploratory local prototypes using substitutes were withdrawn and are excluded from acceptance. No G3 start or runtime approval follows.

## Evidence by story

|Story|Observed on Node 26.14.0|Exit still required|
|---|---|---|
|B13 / T13|[Release verification](../../../apps/server/provenance/README.md) matched the npm archive, verified signatures and workflow provenance. The installed 0.15.0 check loaded the real package and server entry, read its exported schema and six migrations. The restored annotated tag now resolves to the attested commit. The installed check verifies rejection with the API key flag absent.|Verify disabled flags at all service entry points before activation.|
|B14 / T14|[Server adapter](../../../apps/server/src/secure-auth.ts) calls the published API key service. [Admission](../../../apps/server/src/admission.ts) requires an active, scoped service binding, locks the key, binding and current policy, checks resource ownership before returning a duplicate or conflict, and keeps read and replay separate. Code review and typecheck passed.|Exercise actual grants, expiry, revocation races, sender, tenant and duplicate denials. The installed schemas and role switches passed access checks. No positive authentication was claimed.|
|B15 / T15|Inspection of the installed 0.15.0 verifier confirmed bcrypt, prefix lookup and per-match usage writes. No password or standalone key changes. The adapter requires rate limiting before lookup and after binding.|The proposed second verifier is absent from the published version. No synthetic benchmark, generated credentials, rotation or live traffic tests. Retain published behavior pending release support and authorized measurement.|
|B16 / T16|Published schema exports for passkeys, sessions, MFA settings, backup codes and audit events were checked. The public site excludes editorial administration.|Enrollment, dual approval, recovery with mail offline, session revocation and proof of key separation and restore remain unverified. Database credentials are separate. No recovery codes, user accounts or application API keys were created.|
|B39 / T39|[PostForge showcase](../../../apps/showcase/README.md) now builds both the public reader and private editorial application using the real upstream application with Secure Auth 0.15.0. It reads published articles at runtime. The G1 static export and simulated transcript are retired.|Database access verified. Pending rendered article acceptance, private editorial deployment, DNS binding, public release or rollback exercise. Full WEB checks remain pending.|

The independent reviewer identified an authorization ordering issue and a gap between identity and command transactions. The coordinator moved resource checks before receipt comparison, masked inaccessible resources and kept locks and command writes on one connection. The reviewer confirmed the revisions by inspection and reran the installed-package check. Neither inspection nor package loading proves deployed behavior.

## Confirmed topology

One Neon project named `outpost` in São Paulo, PostgreSQL 18. The owner selected two Vercel projects on Node 26.x. Both Vercel projects have production database secrets. No application deployment was performed.

|Vercel project|Database on main|Responsibility|
|---|---|---|
|outpost-server|outpost_server|Central identity and messaging in separate schemas|
|outpost-showcase|outpost_showcase|PostForge public reader, eventually at https://outpost.tgoliveira11.tech|

The owner authorized migrations and scoped Vercel connections after the initial empty database setup. See the [installation record](../../../apps/server/db/README.md). PostgreSQL 18.7 was verified on development first, then main. Both journals matched the six Secure Auth and twelve PostForge migrations with zero hash or timestamp mismatches on each branch. Server has 19 published identity tables, two binding tables and 17 messaging tables under forced RLS. Showcase has 36 public-schema tables. No application API keys were present.

Direct TLS connections succeeded for all three production logins before the secrets were stored. Catalog checks confirmed denied cross-database access, identity resolver and policy execution privileges and no resolver access for the API role. The reader saw its restricted projections and could not read base posts or API keys. The verifier could read keys and update usage time, with no hash update or user read privilege. The independent reviewer requested explicit schema and function checks. Both branches passed those checks.

Vercel listed only DATABASE_URL on outpost-showcase and DATABASE_URL plus SECURE_AUTH_DATABASE_URL on outpost-server, all hidden Production secrets. [Server connection composition](../../../apps/server/src/connections.ts) requires the same direct endpoint, distinct roles and TLS verification. No privileged owner URL, public routes, DNS binding, consumer migration, editorial login or deployment was provisioned. A deployed application request remains unverified.

The [44-story crosswalk](REQUIREMENTS-TRACEABILITY.md) and [milestone board](https://github.com/users/tgoliveira11/projects/2) track remaining scope. Financial analysis and consumer migration remain deferred.
