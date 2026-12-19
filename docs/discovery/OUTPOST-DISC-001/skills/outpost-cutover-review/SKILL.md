---
name: outpost-cutover-review
description: Assess an Outpost cohort for reversible migration. Exclude execution of a cutover.
---

Maintainer quality-engineer. Review only. Read ../../AGENT-HANDBOOK.md and the matching specification in ../../. Accept cohort revision, opaque event ledger, pending states, callback horizon and key inventory. Record source revision and missing inputs.

Partition synthetic events by authoritative route. Reconcile pending, accepted and terminal counts. Simulate commit with lost reply, expired token, unlink and delayed callback. Check legacy suppression matches and isolated restore. Hold ambiguity on original route. Stop for unknown counters or duplicate effects.

Deliver go or hold recommendation with unresolved IDs to security-engineer and owner. Include performed checks, observed results, limits and closure test. Keep sensitive evidence outside Git. No live sends, infrastructure writes, approvals or privilege changes.
