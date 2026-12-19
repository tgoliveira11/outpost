# D01 · Consumer integration patterns

The [follow-up assessment](MIGRATION-PLAN.md) distinguishes embedded delivery from administration-only integration and direct transport.

Read-only inventory on 2026-12-19 found four embedded applications using Core 2.1.1 and an optional Secure Auth adapter. Owner-scoped GitHub search, dependency locks, pinned source inspection and deployment metadata informed this summary. Index coverage is limited to accessible repositories and sampled revisions. The private evidence appendix preserves the per-application matrix, paths, line references and deployment evidence. The table below groups patterns across consumers without mapping them to a specific installation.

|Integration surface|Observed patterns|Synthetic Server test|
|---|---|---|
|Producer|Local rendering, final HTML and text, authentication and notification events|T19 checks local commit rollback and stable occurrence replay|
|Identity|Embedded authorization, optional email provider integration and host-owned token issuance|T14 and T32 exercise binding, generation and revocation|
|Persistence|PostgreSQL with Drizzle and application-managed migrations|T08 and T09 bootstrap a fresh independent Server database and deny cross-namespace access|
|Delivery|Provider adapters, worker ticks, periodic scheduling and optional wake signals|T20 and T30 test lost signals, ambiguous outcomes and recovery|
|Lifecycle|Receipt reconciliation, suppression, retention and application-specific eligibility checks|T11, T21 and T37 exercise delayed callbacks, deletion and revoked bindings|

Dependency presence cannot establish actual invocation, domain ownership, feature flags, applied database revisions or business criticality. No consumer is selected for a pilot. See [deferred assessment](MIGRATION-PLAN.md) and [identity design](SECURE-AUTH-INTEGRATION.md).
