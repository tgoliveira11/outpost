# G2 · Published Secure Auth and deployment boundaries

**In progress, activation blocked.** The owner approved G1 at `49d64146976a78b8b7406572a418142f29fa0545` with the recorded standalone HTTP status exception. It remains reproducible on that baseline. No standalone changes were authorized. For G2 the owner requires the published Secure Auth package and real evidence only. This supersedes earlier fixture instructions. Exploratory local prototypes using substitutes were withdrawn and are excluded from acceptance. No G3 start or runtime approval follows.

## Evidence by story

|Story|Observed on Node 26.14.0|Exit still required|
|---|---|---|
|B13 / T13|[Release verification](../../../apps/server/provenance/README.md) matched the npm archive, verified signatures and workflow provenance. The installed 0.15.0 check loaded the real package and server entry, read its exported schema and six migrations. The expected GitHub tag and release returned 404.|Upstream release owner reconciles the tag with the attested commit. Confirm disabled and absent flags through the configured service before opening admission.|
|B14 / T14|[Server adapter](../../../apps/server/src/secure-auth.ts) calls the published API key service. [Admission](../../../apps/server/src/admission.ts) requires an active, scoped service binding, locks the key, binding and current policy, checks resource ownership before returning a duplicate or conflict, and keeps read and replay separate. Code review and typecheck passed.|Authorize schema installation and roles, then exercise actual grants, expiry, revocation races, sender, tenant and duplicate denials. The database procedures have not run. No positive authentication was claimed.|
|B15 / T15|Inspection of the installed 0.15.0 verifier confirmed bcrypt, prefix lookup and per-match usage writes. No password or standalone key changes. The adapter requires rate limiting before lookup and after binding.|The proposed second verifier is absent from the published version. No synthetic benchmark, generated credentials, rotation or live traffic tests. Retain published behavior pending release support and authorized measurement.|
|B16 / T16|Published schema exports for passkeys, sessions, MFA settings, backup codes and audit events were checked. The public site excludes editorial administration.|Enrollment, dual approval, recovery with mail offline, session revocation and proof of key separation and restore remain unverified. No recovery codes, users, keys or secret stores were provisioned.|
|B39 / T39|[PostForge showcase](../../../apps/showcase/README.md) now builds both the public reader and private editorial application using the real upstream application with Secure Auth 0.15.0. It reads published articles at runtime. The G1 static export and simulated transcript are retired.|No connected database, rendered article acceptance, private editorial deployment, DNS binding, public release or rollback exercise. Full WEB checks remain pending.|

The independent reviewer identified an authorization ordering issue and a gap between identity and command transactions. The coordinator moved resource checks before receipt comparison, masked inaccessible resources and kept locks and command writes on one connection. The reviewer confirmed the revisions by inspection and reran the installed-package check. Neither inspection nor package loading proves deployed behavior.

## Confirmed topology

One Neon project named `outpost` in São Paulo, PostgreSQL 18. The owner selected two Vercel projects on Node 26.x. Each project is empty and has default framework settings. The following mapping is intended, with no live connection.

|Vercel project|Database on main|Responsibility|
|---|---|---|
|outpost-server|outpost_server|Central identity and messaging in separate schemas|
|outpost-showcase|outpost_showcase|PostForge public reader, eventually at https://outpost.tgoliveira11.tech|

Both database names also exist on development. Verification found zero application tables in both main databases. Separate database names alone do not enforce access isolation. The owner declined permission changes and migrations. No roles, grants, service credentials, domain, Git deployment hooks or deployment were configured. Keep both projects disconnected. Before serving traffic, independently verify database access limits, separate secret sets, restricted editorial access, framework/build roots and domain routing. Never expose mail, administrative or publisher endpoints on the public reader. Independent deployments allow the public site and Server to roll back separately.

The [44-story crosswalk](REQUIREMENTS-TRACEABILITY.md) and [milestone board](https://github.com/users/tgoliveira11/projects/2) track remaining scope. Financial analysis and consumer migration remain deferred.
