# Platform decision records

Every record is **PROPOSED** for owner review. Numbers are local to DISC-001, separate from [Core ADRs](../../adr/README.md). Sources link to the relevant baseline or analysis. Review triggers require a new decision and trace update.

## ADR-001 · Centralized messaging infrastructure

**Context** · Repeated worker setup. [Evidence and constraints](CONSUMER-MATRIX.md).

**Recommendation and impact** · Share transport operations while retaining domain events locally. **Alternative** · embedded only leaves duplicated operations.

**Risk and exit** · shared outage → isolate Server and pause its admission. **Review** · revisit if operational goals are missed.

## ADR-002 · Independent cores and composition root

**Context** · Existing Core exports have independent consumers. [Evidence and constraints](AS-IS-INVENTORY.md).

**Recommendation and impact** · Compose ports in Server, test both cores without the other installed. **Alternative** · bundled identity would enlarge runtime graph.

**Risk and exit** · adapter drift → versioned conformance suite, swap port. **Review** · review on peer conflict.

## ADR-003 · Secure Auth authority

**Context** · Principal lacks effective namespace. [Evidence and constraints](SECURE-AUTH-INTEGRATION.md).

**Recommendation and impact** · One central authority with mandatory binding and hardened flags. **Alternative** · mirrored keys create revocation races.

**Risk and exit** · identity outage → fail closed, retain embedded installation. **Review** · review after provenance and denial tests.

## ADR-004 · Tenant isolation and scopes

**Context** · Global key and partially scoped actions. [Evidence and constraints](TARGET-ARCHITECTURE.md).

**Recommendation and impact** · Composite namespace, scoped repositories, forced RLS and ownership grants. **Alternative** · payload tenancy is forgeable, DB per app multiplies operations.

**Risk and exit** · pool contamination → isolate dedicated DB or disable route. **Review** · review on any foreign row.

## ADR-005 · Decentralized template ownership

**Context** · Layouts evolve with consumer logic. [Evidence and constraints](CONSUMER-MATRIX.md).

**Recommendation and impact** · Consumer owns source, locales, tests and local render. **Alternative** · central editor splits ownership.

**Risk and exit** · layout drift → lock snapshots and revert app revision. **Review** · review on repeated incompatible releases.

## ADR-006 · Immutable template registry

**Context** · Old deployments still render. [Evidence and constraints](TEMPLATE-SPEC.md).

**Recommendation and impact** · Pin version and locale with digest and provenance verification. **Alternative** · mutable latest breaks rollback.

**Risk and exit** · unbounded history → reference-based GC, restore old lock. **Review** · review at retention cap.

## ADR-007 · Render before enqueue

**Context** · Core renders at ingestion. [Evidence and constraints](AS-IS-INVENTORY.md).

**Recommendation and impact** · Freeze sealed content once in transaction. **Alternative** · render per attempt couples recovery to registry.

**Risk and exit** · sensitive snapshot → redact, quarantine faulty digest. **Review** · review on TTL or storage breach.

## ADR-008 · Event-driven recovery

**Context** · Polling and stale claims already exist. [Evidence and constraints](OPERATIONS-AND-RECOVERY.md).

**Recommendation and impact** · Indexed polling first, optional transactional wake and periodic scan. **Alternative** · broker as sole ledger creates loss window.

**Risk and exit** · duplicate wake → fence and disable publisher. **Review** · review on orphan or dispatch SLO miss.

## ADR-009 · Edge-compatible SDK

**Context** · Core graph includes server adapters. [Evidence and constraints](API-SPEC.md).

**Recommendation and impact** · Independent fetch client for trusted runtimes. **Alternative** · shipping Core risks Node dependency.

**Risk and exit** · bundler drift → pin or use documented wire directly. **Review** · review with actual Edge matrix.

## ADR-010 · No cycles and emergency access

**Context** · Administration can need mail during outage. [Evidence and constraints](SECURE-AUTH-INTEGRATION.md).

**Recommendation and impact** · Separate recovery factors and audited time-limited elevation. **Alternative** · mail-only recovery deadlocks.

**Risk and exit** · privilege misuse → revoke emergency sessions and re-enrol. **Review** · review after every drill.

## ADR-011 · Credential lifecycle

**Context** · bcrypt and touch amplify hot-path load. [Evidence and constraints](SECURE-AUTH-INTEGRATION.md).

**Recommendation and impact** · Benchmark versioned HMAC for random machine keys and aggregate usage. **Alternative** · unconditional switch lacks migration proof.

**Risk and exit** · pepper compromise → revoke and replace affected Server credentials. **Review** · review on latency, false accept or audit loss.

## ADR-012 · Critical event consistency

**Context** · HTTP cannot join a local transaction. [Evidence and constraints](MIGRATION-PLAN.md).

**Recommendation and impact** · Atomic event and durable relay for critical flow. **Alternative** · after-response callback may disappear.

**Risk and exit** · ledger lag → pause new routing and reconcile original target. **Review** · review on any unmatched event.

## ADR-013 · No arbitrary template execution

**Context** · Consumer builds may run source code. [Evidence and constraints](TEMPLATE-SPEC.md).

**Recommendation and impact** · Server interprets bounded inert grammar in isolation. **Alternative** · dynamic TSX on server expands trust.

**Risk and exit** · less expressivity → use local HTML under policy. **Review** · review before dynamic URL support.

## ADR-014 · Cryptographic secret isolation

**Context** · Worker opens sealed payloads. [Evidence and constraints](SECURE-AUTH-INTEGRATION.md).

**Recommendation and impact** · External purpose-specific references and versioned recovery. **Alternative** · API key table cannot enforce decrypt separation.

**Risk and exit** · key loss → stop worker and recover prior version. **Review** · review on restore failure.

## ADR-015 · Compatible embedded mode

**Context** · Installed 2.x has native keys and migrations. [Evidence and constraints](FEATURE-MATRIX.md).

**Recommendation and impact** · Local defaults unchanged, separate scoped adapter opt-in. **Alternative** · forced Server dependency strands users.

**Risk and exit** · two compatibility profiles → keep previous locked Core. **Review** · review before breaking exports.

## ADR-016 · MCP as guarded ingress

**Context** · Existing host tools use references. [Evidence and constraints](MCP-SPEC.md).

**G8 owner decision** · Use a separate Secure Auth machine key per MCP client and project. Server administrators manage scopes and revocation after MFA. The Server derives project identity from a live binding. [Isolation evidence](G8-STATUS.md). Opt-in local and remote tools share authorized commands. **Alternative** · direct provider tool bypasses durable checks.

**Risk and exit** · prompt abuse → disable new capability and retain references. **Review** · review after protocol or policy change.

## ADR-017 · Topology and cost

**Context** · Capacity and latency require evidence. Financial analysis is deferred. [Evidence and constraints](COST-AND-CAPACITY-MODEL.md).

**Recommendation and impact** · Single regional Node deployment plus PG, measure container and queue. **Alternative** · multi-cloud default complicates secrets and metering.

**Risk and exit** · residual lag → revert optional wake and test recovery. **Review** · review at saturation or auth SLO miss.

## ADR-018 · Routing and suppression

**Context** · Provider identities and dedupe differ. [Evidence and constraints](OPERATIONS-AND-RECOVERY.md).

**Recommendation and impact** · Pin account per attempt, shared safety deny and purpose-local opt-outs. **Alternative** · unconditional failover risks duplicate send.

**Risk and exit** · false suppression → reviewed correction with audit, restore route revision. **Review** · review after complaint or provider change.

## ADR-019 · Showcase truth

**Context** · Public claims exceed evidence. [Evidence and constraints](SHOWCASE-AUDIT-AND-SPEC.md).

**Recommendation and impact** · Build a new Vercel showcase at https://outpost.tgoliveira11.tech with a versioned feature matrix, reviewed previews and gated copy. **Alternative** · automatic release copy risks invented claims.

**Risk and exit** · stale docs → revert static artifact and mark unknown. **Review** · review every release.

## ADR-020 · Repository and release trains

**Context** · Core already at 2.1.1 with root packaging. [Evidence and constraints](AS-IS-INVENTORY.md).

**Recommendation and impact** · Keep Core at root, propose isolated Server workspace in same repo and separate client build. Defer template package pending reuse. **Alternative** · separate repos complicate initial atomic contract changes.

**Risk and exit** · tarball contamination → enforce file allowlist or extract workspace. **Review** · review on divergent permissions or cadence.

## ADR-021 · Migration and legacy queues

**Context** · Different legacy clocks and suppression stores. [Evidence and constraints](CONSUMER-MATRIX.md).

**Recommendation and impact** · Leave consumers, legacy queues and history in place. Revisit only by separate request after a ready Server deployment. **Alternative** · bulk requeue risks duplicates and unnecessary data transfer.

**Risk and exit** · accidental coupling → isolate Server access and restore Server only. **Review** · review only after central readiness and a new mandate.

## ADR-022 · Data and control planes

**Context** · Admin requires powerful mutations. [Evidence and constraints](API-SPEC.md).

**Recommendation and impact** · Separate grants, entry points and budgets within one deployment. **Alternative** · shared admin token expands exposure, early services add coordination.

**Risk and exit** · admin saturation → throttle or isolate control process. **Review** · review after interference test.
