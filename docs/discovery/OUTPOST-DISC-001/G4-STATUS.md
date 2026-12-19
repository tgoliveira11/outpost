# G4 · Operations and controlled rehearsal

**Closed for progression by owner decision.** Remaining T22–T25 checks are deferred. The evidence below records the limits of that decision. G5 development can proceed without activating production. [PR #43](https://github.com/tgoliveira11/outpost/pull/43) integrated Discovery through G2 by squash at [ae9d84e](https://github.com/tgoliveira11/outpost/commit/ae9d84ee3c8afa91783353916e8890a2c35f3153). The merged tree matched the reviewed head. [G3](G3-STATUS.md) remains separate with deferred checks. G4 has no production deployment, persistent grants, scheduler, paging integration or delivery authorization.

## Evidence by story

| Story | Implemented and checked | Deferred acceptance |
| --- | --- | --- |
| B22 | [Owner overview](../../../apps/server/portal/app/admin/overview/page.tsx) and [scoped operations](../../../apps/server/portal/README.md#b22-scoped-operations). Aggregate queues, failures, quota, bindings, domains, service state, key counts and disable audit. Session-bound confirmation with reason and revision check. Empty scope summary and no-grant denial passed. | Exercise all views with a real grant. Revoke an operator during a request. Read back successful and stale decisions under lock. No owner existed in the isolated source. |
| B23 | [Routing and quotas](../../../apps/server/provenance/routing.md). Transactional admission, tenant, account and domain budgets, auth reservations, pinned route and shared scheduler cursor. Missing budget raised PZ503. The scheduler returned no turn. | No eligible work or funded routes. Concurrent debit, capacity and cross-tenant progress require authorized traffic on independent replicas. |
| B24 | [Operations](../../../apps/server/provenance/B24.md). The real empty snapshot separated sent and delivered, with both zero, and produced no alerts. The second copy had zero aggregate discrepancies. | No positive alert, scheduler heartbeat, live latency sample, independent backup restore or proven RPO/RTO. |
| B25 | [Local rollback](../../../apps/server/provenance/rollback.mjs). Started the previous revision, the G4 candidate and the previous revision again on loopback. Each served login with HTTP 200, reported messaging disabled with 503 health in the absence of credentials and returned 404 for message ingress. GET on the POST-only disable path returned 404, 405, 404. | The local processes had no database credentials. No authenticated end-to-end rehearsal, positive readiness or consumer cutover. Synthetic tenants remain excluded. |

## Isolation and recovery record

The [database operator](../../../apps/server/provenance/g4.mjs) ran only on an authorized disposable child of development and its recovery child. It applied migrations 022–027 in one transaction and registered the sole existing development scope from four disabled services. No account users, operator assignments, messages, routes or positive balances were created. The control role retained no usage on the message schema. The null-session query returned an empty grant list. It did not enter the mutation path.

The baseline snapshot preceded the drill start by 8.669 seconds. Reading the child snapshot took place 15.619 seconds after the drill started. These are observation intervals. A branch copied from the latest state does not measure recoverable WAL loss, restored application readiness or row identity. The owner authorized deletion of both branches. The final inventory contained only main and development.

## Reproduction boundaries

Run Node 26 type checking in apps/server. In apps/server/portal run npm run prepare:runtime, npm run typecheck and npm run build -- --webpack. Then run node provenance/rollback.mjs from apps/server. Use an unused loopback port and a clean portal with no environment files. The script checks the prior lockfile, uses only the installed modules and removes its staging directory. No production configuration is loaded.

The database procedure requires fresh authorization and reviewed pins for a new pair of disposable children. Never target a persistent branch. Supply a verified TLS owner connection for outpost_server on protected stdin. Run prepare once on the validation child. Capture the database clock at drill start, create its child, then use restore with the earlier snapshot and drill timestamp. Keep identifiers and connection data out of reports. Remove children in reverse dependency order.

Independent static review found no blocker for isolated development. The historical G3 exercise predates mandatory domain keys and route provisioning and must not be used to claim G4 acceptance.
