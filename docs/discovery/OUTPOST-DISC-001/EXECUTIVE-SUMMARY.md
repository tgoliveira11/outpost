# OUTPOST-DISC-001 · Owner review

**G0 approved.** The owner authorized development. [Delivery status](DELIVERY-STATUS.md) records the implementation evidence and remaining decisions.

## Confirmed scope

- The [PostForge reader](https://outpost.tgoliveira11.tech) is live on Vercel. The [Server health endpoint](https://outpost-server.vercel.app/api/health) and [restricted owner enrollment](https://outpost-server.vercel.app/register) are live with central messaging disabled. Development authorization and the scoped production MFA revocation passed. New Server payloads require ML-KEM-768 at rest. [G2 closed with a deferred comparison](G2-STATUS.md). A verified publisher accessed the PostForge dashboard. Embedded Outpost Standalone recorded a Resend acceptance. Central messaging and editorial publication remain separate checks.
- Deliver Outpost Server independently. Leave the standalone package, its applications, databases, keys, queues and schedules unchanged. Use only authorized real evidence for further acceptance. Consider migrations only after the centralized version is deployed and its readiness has been demonstrated.
- Defer cost analysis. No pricing assumptions, financial projections, savings claims or proposed budget inform this decision.
- Maintain all new documentation, code, examples and repository updates in English. Keep each change aligned with its contracts, tests, release status and evidence in the repository.

## Recommendation

Compose the centralized service around the existing published Core through separate adapters. Begin with PostgreSQL as the durable ledger, isolated tenant policies, scoped authentication and recovery polling. Require evidence of verified identity, authorization, callback ownership and recovery before enabling any production sends. Retain application ownership of business intent and template source.

A published-package test reused the original row after the subject changed under the same key. Server should reject conflicting payloads. A stale lease can still lead to a second external call. The identity package is experimental. Registry provenance and the restored tag match the source commit. Runtime acceptance remains pending.

## Decisions requested

Review the [30 proposed ADRs](ADRS.md), particularly identity hardening, isolation, generation checks and the Server package boundary. G1 was approved with the existing standalone HTTP exception. Review [G2 evidence](G2-STATUS.md) before any activation. The [roadmap](ROADMAP.md), [backlog](CONSOLIDATED-BACKLOG.md) and [trace](REQUIREMENTS-TRACEABILITY.md) preserve the original IDs. Consult the [validation record](VALIDATION-REPORT.md) and [review findings](INDEPENDENT-REVIEW.md) for evidence limits. No consumer selection or financial decision is requested.
