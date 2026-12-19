# Delivery status · OUTPOST-DISC-001

The owner approved G0 and authorized Codex development of the 44-story roadmap and showcase against revision `17ac9aa8cd45068fb5622dcc0f586d96944cda43`. [Project 2](https://github.com/users/tgoliveira11/projects/2) tracks milestone epics. [Story definitions](CONSOLIDATED-BACKLOG.md) and [requirements](REQUIREMENTS-TRACEABILITY.md) remain the detailed record. The owner approved G1 with the existing HTTP exception. See [G2 evidence](G2-STATUS.md). The owner authorized scoped production deployments and work on the showcase publisher. Consumer migration, package publication and financial analysis remain deferred.

|Stories|State|Evidence and remaining work|
|---|---|---|
|B01–B07|G0 approved|[Discovery verification](VALIDATION-REPORT.md) and [review](INDEPENDENT-REVIEW.md). Historical evidence limits still apply.|
|B08|Local pass|[Schema](../../../apps/server/db/001.sql) on a disposable PostgreSQL 19 cluster, bootstrapped twice. Equal keys across tenant, application and environment produce four distinct messages. No standalone connection.|
|B09|Local pass|[Integration suite](../../../apps/server/test/isolation.test.mjs) checks forced RLS on 17 tables, denied reads and writes, role separation, concurrent workers, cancellation and reuse, limited scheduling, admin and retention. Trusted host supplies context.|
|B10|Local pass at internal port|[Commands](../../../apps/server/src/commands.ts) tested with 50 concurrent attempts, altered input, replay, resource denial, key rotation, audit and quota failure, plus client process exit before and after commit. Each crash retry leaves one message, one debit and one audit record. External authorization and canonicalization remain separate.|
|B11|Local pass with synthetic provider|[Callbacks](../../../apps/server/src/callbacks.ts) tested for signature, account, size and event checks, shared receipt lock, pending event reconciliation, duplicate races, stale transitions, conflict preservation and suppression scope. Real provider and dispatch tests remain pending.|
|B12|Packed compatibility passed with HTTP exception|[Consumer checks](../../../apps/server/compatibility/README.md) passed native key, revocation, action, permanent failure, transactional rollback and committed retry scenarios. See exception below.|
|B13–B14|Passed|[Release, independent guards, scoped message authorization and incident replay](G2-STATUS.md) passed. Production message admission remains closed.|
|B15|[G2 closed with follow-up](G2-STATUS.md#follow-up-g2-t15)|[Usage aggregation and lifecycle](../../../apps/server/provenance/B15.md) passed development rollback checks. Comparative performance remains unverified.|
|B16|[Reopened](SHOWCASE-CUTOVER.md)|Historical [owner MFA](G2-STATUS.md) and [Vault controls](SERVER-KEY-CUSTODY.md) remain in place. Recovery remains unverified.|
|B17–B18|[G3 closed with deferred checks](G3-STATUS.md)|Local raw HTTPS, installed SDK and Edge preflight passed. Full deployed parity remains open.|
|B19|T19 passed in isolation|[Atomic rollback and lost 202](G3-STATUS.md#execution-record) passed using the encrypted host ledger.|
|B20–B21|Implemented, partial evidence|[Queue and retention](G3-STATUS.md) passed bounded pre-dispatch checks and erasure replay on a temporary copy. Provider and independent backup exercises remain open.|
|B22–B25|[G4 closed with deferred checks](G4-STATUS.md)|Scoped controls, distributed routing, metrics and isolated rollback implemented. Active grants, traffic, positive alerts and independent recovery remain unverified.|
|B26–B27|[G5 closed with deferred checks](G5-STATUS.md)|Private registry and registered rendering. Acceptance remains partial.|
|B28–B29|[G6 closed with deferred checks](G6-STATUS.md)|Compiler and protected publisher implemented. Live provenance pending.|
|B30–B31|[G7 closed with deferred checks](G7-STATUS.md)|Local wake recovery passed. Full capacity trials remain open.|
|B32–B37|[G8 closed with deferred checks](G8-STATUS.md)|Synthetic fault checks, MCP compatibility, approval and project key lifecycle tested locally.|
|B38|G9 closed · Distribution locally exercised|[G9 evidence and remaining work](G9-STATUS.md)|
|B39|G9 closed · Portal promoted with metrics deferred|[G9 evidence and remaining work](G9-STATUS.md)|
|B40|G9 closed · Local restore exercised|[G9 evidence and remaining work](G9-STATUS.md)|
|B41|G10 closed|[Publisher federation deferred](G10-STATUS.md)|
|B42|G10 closed|[Inline declined](G10-STATUS.md)|
|B43|G10 closed|[Advanced MCP and four channels deferred](G10-STATUS.md)|
|B44|G10 closed|[Draft automation deferred](G10-STATUS.md)|

## Historical G1 verification and exceptions

The [Server checks](../../../apps/server/README.md) passed TypeScript and eight Node 24 test results including the parent suite. The disposable cluster was torn down and recreated on repeated runs. No operational rollback rehearsal has been performed on a deployed system.

On Node 20.20.2 the unchanged Core validation reported 288 passing and five skipped tests. The security audit reported no vulnerabilities. The 200-file package produced the same SHA-256 before and after including both application directories in the checkout, `2e930c417e58719ff829d98acebda3391e8f9e2019c534d360983e13ca6e1315`. The adapter error did not satisfy the root bundle's instanceof check. Permanent failure still reached the dead-letter queue on the first tick.

The additional packed HTTP diagnostic (`node apps/server/compatibility/verify.mjs --http`) failed on the unchanged baseline. Missing credentials, insufficient scope and revoked credentials returned 500 instead of 401, 403 and 401. Valid credentials returned 200. Keep the diagnostic visible. The owner accepted this exception for centralized development. A standalone correction requires separate authorization.

Four showcase tests passed including executable Markdown examples. Local browser checks covered 320, 360, 768 and 1440 pixel widths and both demo paths. Browser checks do not certify production headers, accessibility conformance or field performance.

## Independent review

Separate Codex sessions handled schema, packed compatibility, showcase and review. The reviewer requested current resource checks on duplicate receipts, neutral handling of foreign replay targets, callback size and type validation, retention of original dispositions on conflict, scheduler isolation, stronger crash evidence and a shared receipt lock. The coordinator revised the code and regression tests and removed an unsupported HTTP status claim. The reviewer also checked the draft export for side effects. Review does not authorize deployment.

### Service Vault

The [production integration](SERVER-KEY-CUSTODY.md) verifies project-specific access and keeps delivery off. After initial enrollment and revocation, three real development leases produced one decision each and six replay denials through temporary production identities. Both original deployments were restored. The [permanent controls](SERVER-KEY-CUSTODY.md#permanent-message-policy) then passed three production reservations with nine replay denials. The Worker is revoked at revision 6. G2 closed with the comparison deferred.
