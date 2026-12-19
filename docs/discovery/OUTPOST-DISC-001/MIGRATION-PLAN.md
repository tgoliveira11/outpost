# OUTPOST-MIG-001 · Embedded mail migration plan

> Release decision. The owner waived the observation delay and approved full migration for all four projects, including the multi-purpose streams. Emergency codes remain mandatory. The owner accepted a central outage dependency and operator rollback. See the [release record](MIGRATION-REPORT.md) for the scope of actual checks. The staged plan below preserves the original baseline.


**Decision** — Implementation approved for future events only. No historical dispatch or replay. See the [implementation record](MIGRATION-REPORT.md). Maintain the checklist here in Git. The [original deferral](MIGRATION-BASELINE.md) records the earlier release boundary. The [Outpost showcase](SHOWCASE-CUTOVER.md) is a reference implementation and is already central.

## Evidence and scope

A read-only owner inventory examined 39 default-branch trees and 93 dependency and lock files, including archived projects and forks. Four application repositories declare Core 2.1.1. Three have embedded delivery paths. The fourth uses embedded administration and a delivery check alongside a separate direct authentication transport. An optional authentication adapter, documentation, examples, test hosts and the package itself are outside the four cutovers. No fifth independent application was identified. The private appendix maps the evidence to deployments. A deployment revision and variable names do not prove effective settings, live traffic or backlog size. Refresh these observations before each wave.

## Prerequisites shared by all waves

The production exception is currently specific to one namespace, service, owner, recipient, grant, delivery policy and Worker release. The general HTTP service remains gated. The existing project must never act as a shared tenant. Do not copy its operator permit, sender, quota, destination or service key.

|ID|Work and owner|Required evidence before a pilot|
|---|---|---|
|M01|Server and identity maintainers provision application and environment namespaces, independent Secure Auth machine credentials, MFA owner grants and revocation.|A key for A cannot submit, inspect, replay, configure or decrypt B. A revoked key fails immediately. Preview cannot address production. Rotation preserves occurrence IDs.|
|M02|Provider operator registers verified domains and project-specific provider accounts, default From, custom From and Reply-To policy, suppression scopes and quotas.|Prove exact domain ownership, sender rejection and recipient eligibility. Migration 040 makes a domain unique globally. Resolve collisions before onboarding, including staging. Never grant a parent domain implicitly.|
|M03|Server maintainers replace showcase-only admission and relay assumptions with project-bound template, recipient, callback, quota and dispatch controls.|Bind namespace, service, message, generation and expiry to every Vault opening. Reject wrong-project access, expired reservations, replay and stale deployment IDs. Demonstrate key recovery and revocation.|
|M04|Application teams define versioned templates, verified origins, locale, token lifetime, recipient authority and a durable event ID per purpose.|Compare HTML, text, links, expiry and branding in isolated runs. Verify one request per occurrence across process crashes, credential rotation and lost responses. No secrets, recipient addresses or tokens in logs.|
|M05|Reliability owner validates load, retention, provider reconciliation, audit visibility and rollback.|Record baseline peak arrivals, oldest age, time to provider receipt and expiry margin per stream. The current one-claim-per-minute showcase worker and five-minute lifetime are not a shared capacity commitment. Demonstrate headroom at twice observed peak in isolation and drain before expiry.|
|M06|Privacy and operations owners reconcile suppressions and erasure workflows.|Do not copy messages, auth tokens or legacy HMAC secrets. Use an approved suppression bridge or recompute identifiers under the new scope from authorized source data. Block the wave when suppression parity cannot be demonstrated.|

## Proposed sequence

|ID|Consumer profile|First transition|Exit condition|
|---|---|---|---|
|M10|Publisher showcase|Change only the hosted profile. Start with the verified publisher, then account links. Keep template defaults for downstream installations.|One authorized delivery per test occurrence. Stop the local cron at cutover and retain prior work without replay. A fresh independent installation still supports Standalone.|
|M20|Personal site|Test the central path separately, move direct account mail, then retire the embedded console and check job.|No direct fallback. Verification and reset work. Historical support access remains available.|
|M30|Security-sensitive account service|Move notifications before short-lived authentication messages. Preserve strict encryption and recovery independence.|Negative recovery tests, correct localization, expiry and no duplicate on interrupted submission.|
|M40|Multi-purpose event service|Move one low-risk event type, then account email. Require additional approval for alerts, incidents and emergency workflows.|Dispatch-time eligibility, suppression, callback routing, replay and privacy controls pass per stream. No unrelated jobs removed.|

## Runbook per stream

1. **Baseline.** Pin the deployed SHA, approved rollback build, effective delivery route, provider account, DNS, schedules, key versions, queue depth by state, suppression digest and callback window. Record owner, thresholds and decision in a restricted change record. Freeze routing changes for this stream.
2. **Prove.** Use isolated fixtures and a capture provider. Exercise permitted and unauthorized senders, revocation, concurrency, stale tokens, duplicate callbacks, worker loss after provider acceptance, suppression during a lease and application transaction rollback. No mirrored live traffic.
3. **Switch.** Persist an opaque occurrence ID and route generation with the originating business transaction. Use a durable submission intent where atomicity requires it. The Server exclusively owns provider delivery for central occurrences. Stop legacy wakes for switched purposes and freeze older IDs. Never send directly after a timeout. Reconcile uncertain requests by their original project and key before retrying.
4. **Canary.** With explicit approval, use one designated account first. For larger streams expand through stable 5%, 25% and 100% cohorts. For single-owner streams use purpose-by-purpose rollout. Require at least one complete business cycle and 24 hours of observation at each stage, plus positive evidence for each rare path. No progression by elapsed time alone. Require zero duplicate, cross-project, unapproved, suppressed or expired deliveries, zero unaccounted outcomes and latency within the approved budget.
5. **Stop and roll back.** Stop expansion on any integrity failure, unexplained provider mismatch or missed latency budget. Freeze admissions, fence retries and reconcile each occurrence. Route only newly created events back to the reviewed prior build. Keep accepted work on its original route. Hold ambiguous sends for provider review. Maintain both callback paths through their retry windows. Rehearse this before production.
6. **Retire.** Fence prior work without dispatch, reconcile in-flight attempts and review callback retention. Disable local wakes, schedules and mutation routes selectively. Remove private provider access and embedded runtime dependencies only where exclusive. Retain read-only evidence and decryption access through lawful retention. Destructive cleanup requires a separate decision. Verify clean builds, route absence, authentication and unrelated jobs.

## Git checklist

- [x] M00 — Inventory and plan.
- [ ] M01–M06 — Deployment evidence recorded. Independent recovery, production rollback drills and real traffic outcomes remain unproven.
- [x] M10 — Hosted publisher production cutover.
- [x] M20 — Personal site production cutover.
- [x] M30 — Account service production cutover.
- [x] M40 — Multi-purpose service production cutover with operator rollback accepted.

For each row record the approved scope, revision, owner, test evidence, cutover time, old and new counts, exceptions, rollback result and final disposition. Keep customer mappings and sensitive operational details outside the public repository. No dates or costs are assumed.
