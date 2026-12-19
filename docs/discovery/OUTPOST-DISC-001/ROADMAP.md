# Platform release train

[Delivery status](DELIVERY-STATUS.md) records G1 approval with the HTTP exception. [G2 evidence](G2-STATUS.md) covers the published package and the dynamic PostForge showcase.

Track new work and decisions in this repository. The [consumer migration plan](MIGRATION-PLAN.md) is the current checklist for OUTPOST-MIG-001. Historical board references are archival only. No dates, implementation approval or issue publication implied. Use [stories](CONSOLIDATED-BACKLOG.md) and [trace](REQUIREMENTS-TRACEABILITY.md) for scope. Evidence at each exit includes corresponding T rows, reviewed revision, failure log, rollback rehearsal and owner decision. Require previous gate before next build. No gate permits external side effects automatically.

|Server target|Epic|Stories|Exit|Rollback|
|---|---|---|---|---|
|v0.1|Discovery and evidence|B01–B07|G0 · Owner reviews the revised scope and signs a named revision|Retain prior approved baseline|
|v0.2|Tenant isolation|B08–B12|G1 · Fresh Server schema, standalone immutability and adversarial isolation pass|Freeze scoped writes, keep scoped readers|
|v0.3|Authority and key lifecycle|B13–B15 active scope, B16 reopened|[G2 closed](G2-STATUS.md) · B13 and B14 passed, B15 comparison deferred|Keep message opening and dispatch blocked|
|v0.4|REST, SDK and durable polling|B17–B21|[G3 closed for progression](G3-STATUS.md) · Remaining validation deferred by owner|Pause relay and reconcile|
|v0.5|Operations and controlled rehearsal|B22–B25|[G4 closed with deferred checks](G4-STATUS.md) · Dashboards, restore and approved real-data rehearsal|Revert Server revision, reconcile its ledger|
|v0.6|Registry and remote rendering|B26–B27|[G5 closed with deferred checks](G5-STATUS.md) · Immutable pinning, safe rendering and snapshot retry pass|Disable new registry renders|
|v0.7|Compiler and CI|B28–B29|[G6 closed with deferred checks](G6-STATUS.md) · Provenance, partial release and rollback drills pass|Restore previous deployment lock|
|v0.8|Optional wake and capacity|B30–B31|[G7 closed with deferred checks](G7-STATUS.md) · Recovery remains independent of queue under synthetic load|Disable wake and keep scheduler|
|v0.9|MCP, remote auth adapter and synthetic resilience|B32–B37|[G8 closed with deferred checks](G8-STATUS.md) · Interop, approval and synthetic fault cases pass|Disable capabilities and stop new assignments|
|v1.0|Stable Server distribution and new Vercel showcase|B38–B40|[G9 closed with deferred checks](G9-STATUS.md) · Stable contracts, reproducible builds, independent security review and verified site|Restore previous compatible artifacts and retain forward readers|
|v1.x|Conditional extensions|B41–B44|[G10 closed](G10-STATUS.md) · Separate ADR and explicit approval per extension|Disable each optional capability|

Discovery has no package release. Candidate Server tags start at 0.2.0-rc.1 and follow each numeric row with .0-rc.1 through 1.0.0-rc.1. Pin published Core 2.1.1 for compatibility checks. Reuse public ports where sufficient. A missing extension point requires an explicit scope review. No Core release or change is scheduled. Require an independently reviewed Secure Auth candidate after 0.15.0, proposed 0.16.0-rc.1, pin exact peer matrix. Proposed client 0.1.0-rc.1 at G3 and 1.0.0 after wire freeze. CLI internal first. No package, branch or release automation implied by the proposals.

The owner amendment replaces the original consumer migration and cost evaluation milestones with isolated central readiness tests. After G0 and separate implementation approval, start B39 with standalone documentation in a new Vercel showcase at https://outpost.tgoliveira11.tech. Add verified content at each release. At G3 compare API and MCP contracts. G4 uses synthetic tenants exclusively. G9 closed for progression with Server certification and showcase checks still pending. Production deployment requires distinct authorization. Only after Server is live and ready may the owner open a new migration assessment. G10 does not imply consumer changes. No financial analysis is scheduled.
