# Consumer migration decision deferred

**Owner decision** · Deliver and validate the centralized version first. No existing installation participates in the Server release train. A migration assessment may begin only after a separate owner decision following deployment and demonstrated readiness. No migration order, date, pilot consumer or retirement is selected.

## Central release boundary

Provision an independent Server environment only after authorization. Use fresh storage, credentials, callback endpoints, domains for synthetic fixtures, queue bindings and observability. Give Server no access to existing standalone data or control planes. Test using generated events and fake providers. Never mirror live traffic, modify consumers, reuse existing sender credentials, or import legacy data to validate Server.

- T25 exercises an isolated synthetic tenant. Roll back only the Server revision and reconcile accepted IDs in its ledger.
- T35–T37 model a lost response, an expiring authentication message and a revoked binding in a synthetic host. They require no consumer changes.
- T40 restores an isolated Server backup with its own keys. Confirm existing package, deployment and service configurations are unaffected. The release record must include scope, revision, smoke results, independent security review and rollback evidence.

## Reference for a later decision

The [inventory](CONSUMER-MATRIX.md) is historical evidence. If the owner later opens a separate assessment, reconfirm versions, operational ownership, event identity, schedules, sender verification, current suppression state, pending obligations, webhook horizon, key custody, residency, retention and business criticality. Preserve local user, token and session ownership.

A future proposal must address single-route ownership per occurrence, draining old queues in place, never resubmitting ambiguous or accepted work elsewhere, suppression continuity, legacy read-only audit access and deletion controls. Require explicit decisions about canary thresholds, rollback, reconciliation and retirement. No automatic database, job or credential removal. This reference provides no execution authority.

## G8 evidence

See [G8 results](G8-STATUS.md) for the isolated tests and [MCP machine credentials](MCP-SPEC.md) for the updated Server authorization decision. No existing consumer changes are required.
