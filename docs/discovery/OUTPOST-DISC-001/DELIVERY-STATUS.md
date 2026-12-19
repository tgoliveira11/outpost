# Delivery status · OUTPOST-DISC-001

The owner approved G0 and authorized Codex development of the 44-story roadmap and showcase against revision `17ac9aa8cd45068fb5622dcc0f586d96944cda43`. [Project 2](https://github.com/users/tgoliveira11/projects/2) tracks milestone epics. [Story definitions](CONSOLIDATED-BACKLOG.md) and [requirements](REQUIREMENTS-TRACEABILITY.md) remain the detailed record. G1 awaits the owner decision. Deployment, publication, migration and financial analysis remain out of scope.

|Stories|State|Evidence and remaining work|
|---|---|---|
|B01–B07|G0 approved|[Discovery verification](VALIDATION-REPORT.md) and [review](INDEPENDENT-REVIEW.md). Historical evidence limits still apply.|
|B08|Local pass|[Schema](../../../apps/server/db/001.sql) on a disposable PostgreSQL 19 cluster, bootstrapped twice. Equal keys across tenant, application and environment produce four distinct messages. No standalone connection.|
|B09|Local pass|[Integration suite](../../../apps/server/test/isolation.test.mjs) checks forced RLS on 17 tables, denied reads and writes, role separation, concurrent workers, cancellation and reuse, limited scheduling, admin and retention. Trusted host supplies context.|
|B10|Local pass at internal port|[Commands](../../../apps/server/src/commands.ts) tested with 50 concurrent attempts, altered input, replay, resource denial, key rotation, audit and quota failure, plus client process exit before and after commit. Each crash retry leaves one message, one debit and one audit record. External authorization and canonicalization remain separate.|
|B11|Local pass with synthetic provider|[Callbacks](../../../apps/server/src/callbacks.ts) tested for signature, account, size and event checks, shared receipt lock, pending event reconciliation, duplicate races, stale transitions, conflict preservation and suppression scope. Real provider and dispatch tests remain pending.|
|B12|Packed compatibility passed with HTTP exception|[Consumer checks](../../../apps/server/compatibility/README.md) passed native key, revocation, action, permanent failure, transactional rollback and committed retry scenarios. See exception below.|
|B13–B38|Queued by gate|Start authority work after G1 decision. No active consumer changes.|
|B39|First local slice|[Static showcase](../../../apps/showcase/README.md) for standalone 2.1.1. Eleven routes, two simulated delivery paths and two local Publisher draft payloads. No live editorial calls. Pending full WEB checks, central evidence, release synchronization, approved Vercel deployment, domain and rollback verification.|
|B40|Queued|Final release checks after dependencies.|
|B41–B44|Conditional|Separate decision per extension.|

## Verification and exceptions

The [Server checks](../../../apps/server/README.md) passed TypeScript and eight Node 24 test results including the parent suite. The disposable cluster was torn down and recreated on repeated runs. No operational rollback rehearsal has been performed on a deployed system.

On Node 20.20.2 the unchanged Core validation reported 288 passing and five skipped tests. The security audit reported no vulnerabilities. The 200-file package produced the same SHA-256 before and after including both application directories in the checkout, `2e930c417e58719ff829d98acebda3391e8f9e2019c534d360983e13ca6e1315`. The adapter error did not satisfy the root bundle's instanceof check. Permanent failure still reached the dead-letter queue on the first tick.

The additional packed HTTP diagnostic (`node apps/server/compatibility/verify.mjs --http`) failed on the unchanged baseline. Missing credentials, insufficient scope and revoked credentials returned 500 instead of 401, 403 and 401. Valid credentials returned 200. Keep the diagnostic visible. Decide whether to accept this baseline exception for centralized development. A standalone correction requires separate authorization.

Four showcase tests passed including executable Markdown examples. Local browser checks covered 320, 360, 768 and 1440 pixel widths and both demo paths. Browser checks do not certify production headers, accessibility conformance or field performance.

## Independent review

Separate Codex sessions handled schema, packed compatibility, showcase and review. The reviewer requested current resource checks on duplicate receipts, neutral handling of foreign replay targets, callback size and type validation, retention of original dispositions on conflict, scheduler isolation, stronger crash evidence and a shared receipt lock. The coordinator revised the code and regression tests and removed an unsupported HTTP status claim. The reviewer also checked the draft export for side effects. Review does not authorize deployment.
