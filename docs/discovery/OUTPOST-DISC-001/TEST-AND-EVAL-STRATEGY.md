# Acceptance catalogue

The [G3 decision](G3-STATUS.md) defers outstanding T17–T21 scenarios. Only observed checks count as passed.

[G2 evidence](G2-STATUS.md) supersedes previous fixture instructions. The later owner amendment permits synthetic tests through B44. Record live evidence separately.

Use the [baseline](AS-IS-INVENTORY.md) for executed checks. Product gates below are prospective. Start with fixed clock, two tenants × two applications × two environments, identical keys, overlapping recipients, distinct sender grants and an isolated fake or Mailpit with outbound traffic denied. Include one revoked key and an expired grant. Exercise direct, HTTP, SDK and MCP paths wherever exposed, including equivalent denials. Save digest, revision, runtime, command, expected and actual state, DB counts, fake calls, timing, trace redaction and reviewer. Reject tests silently skipped on required environments.

For concurrency use actual PostgreSQL with two independent pools, transaction reuse and cancellation. Interleave send, callback, retention, replay and lease expiry. Inject failure before and after business commit, service commit, response, queue publish, provider call, state write and audit. Assert each durable occurrence is recoverable, closed or explicitly held. Count external effects separately from stored rows. Mirror auth checks across workers, UI, direct resource access and transport. Test fresh Server schema creation and rollback between Server revisions. Run the synthetic capacity scenarios. Verify no write access to standalone databases. A representative smoke cannot substitute for the fault matrix.

|Case|Procedure and oracle|Evidence status|
|---|---|---|
|T01|Compare tag, pack and npm and exercise identical key with changed subject on installed build|See validation report|
|T02|Bind each lock, route, sendWithin usage and deployment to a revision or explicit blocker|See validation report|
|T03|Record https://outpost.tgoliveira11.tech as target, verify current evidence and define WEB-1–5|See validation report|
|T04|Walk six sequences through failure and compare all platform ADRs to baseline|See validation report|
|T05|Run API-SPEC fixture block and reject identity fields on eight tools|See validation report|
|T06|Verify technical scenarios and exclude financial assumptions from release decisions|See validation report|
|T07|Check all artifact names, eleven project drafts, proposed statuses and private separation with fresh reviewer|See validation report|
|T08|Bootstrap a clean database twice, isolate equal keys in two namespaces and verify no standalone connection|[Local pass](DELIVERY-STATUS.md)|
|T09|Run isolation matrix through pooled connections and two workers including privileged controls, require zero leaks|[Local pass](DELIVERY-STATUS.md)|
|T10|Pass API-1 at the command port with altered target, audit failure and concurrent callers|[Local pass](DELIVERY-STATUS.md)|
|T11|Race signed duplicate, wrong account, early and late callback, verify one disposition and no opt-out leakage|[Local pass](DELIVERY-STATUS.md)|
|T12|Install tarball with no Server dependency, roll back local transaction and verify no row or send|[Pass with HTTP exception](DELIVERY-STATUS.md)|
|T13|Match attestation, tag and archive then show disabled or missing flags deny without local fallback|[Passed release and independent guard checks](G2-STATUS.md)|
|T14|Require state-free duplicate receipts. Deny each wrong scope, sender, tenant and expired binding including admin-as-sender|[Passed message scope and incident replay checks](G2-STATUS.md)|
|T15|Benchmark prescribed matrix, reject revoked secrets immediately and confirm no password changes|[Rotation, revocation and rollups passed, comparison deferred](G2-STATUS.md)|
|T16|Take mail offline, recover with two independent owner credentials, verify no decrypt grant on API and test prior key restore|[Reopened · production recovery unverified](SHOWCASE-CUTOVER.md)|
|T17|Pass raw API-1/2 with suppressed, expired, malformed and unauthorized input|[HTTPS passed locally, API-1/2 gaps](G3-STATUS.md)|
|T18|Pass API-3 including cancellation and identical retry bytes|[Installed SDK and Edge preflight passed](G3-STATUS.md)|
|T19|Roll back local change then simulate lost 202 and verify one sealed committed snapshot by stable key|[Atomic rollback and lost 202 passed](G3-STATUS.md)|
|T20|Interrupt at each commit and provider boundary, verify recovery or hold and no stale write|[Pre-dispatch checks passed, provider pending](G3-STATUS.md)|
|T21|Search synthetic markers after retention and restored backup, verify erasure replay and hold exemptions|[Erasure and branch replay passed, backup pending](G3-STATUS.md)|
|T22|Exercise every dashboard view, revoke operator in flight and reject stale mutation with reason recorded|[Dashboard built, active grant pending](G4-STATUS.md)|
|T23|Flood one namespace across replicas, enforce account limit and demonstrate progress for another and auth|[Missing budget and idle scheduler checked](G4-STATUS.md)|
|T24|Observe alerts, restore under RPO/RTO and show distinct sent and delivered counts with no PII|[Empty snapshot compared](G4-STATUS.md)|
|T25|Exercise one synthetic tenant and roll back Server without touching existing routes|[Loopback rollback passed](G4-STATUS.md)|
|T26|Pass TPL-1 and TPL-4 with concurrent publication and an old deployment|[Deferred](G5-STATUS.md)|
|T27|Pass registered API-1 and TPL-2/3, assert zero outbound I/O and identical retry content with registry offline|[Deferred](G5-STATUS.md)|
|T28|Compare two clean builds and reject unrepresentable dynamic slots with local rendering guidance|[Deferred](G6-STATUS.md)|
|T29|Reject fork, tampered provenance and partial locale set before deployment, prove publisher cannot send|[Deferred](G6-STATUS.md)|
|T30|Drop, duplicate and reorder ID-only signals, reconcile orphans without changing durable ACK|[Deferred](G7-STATUS.md)|
|T31|Run cold, steady and burst scenarios with lost wakes and compare technical SLOs|[Deferred](G7-STATUS.md)|
|T32|Race revocation and resolver timeout per T32. Two resets create two keys, old generation fails at dispatch, recovery succeeds with central offline|[Local evidence and deferrals](G8-STATUS.md)|
|T33|Pass MCP-1 through MCP-3 and retain legacy stdio transcripts with two real client versions|[Local evidence and deferrals](G8-STATUS.md)|
|T34|Race approvals, revoke initiator, change digest and loop through REST, require one debit at most and no bypass|[Local evidence and deferrals](G8-STATUS.md)|
|T35|Crash after HTTP acceptance and verify one command with no duplicate submission|[Local evidence and deferrals](G8-STATUS.md)|
|T36|Measure OTP latency and reject expired generations and weaker TLS routes|[Local evidence and deferrals](G8-STATUS.md)|
|T37|Revoke a synthetic binding during dispatch and reconcile the delayed webhook without a second send|[Local evidence and deferrals](G8-STATUS.md)|
|T38|Verify SBOM, signatures, reproducibility, Docker smoke, rollback, wire diff and unchanged standalone package|[Distribution locally exercised](G9-STATUS.md)|
|T39|Pass WEB-1 to WEB-5 with isolated demos and verify the approved production hostname and rollback|[Portal promoted with metrics deferred](G9-STATUS.md)|
|T40|Restore Server with independent keys and confirm zero writes to standalone systems|[Local restore exercised](G9-STATUS.md)|
|T41|Reject forged repo, wrong ref, expiry and concurrent jti reuse before adopting|[Local evaluation · Publisher federation deferred](G10-STATUS.md)|
|T42|Document measured advantage over A/B and sandbox tests or decline|[Local evaluation · Inline declined](G10-STATUS.md)|
|T43|Require separate channel consent, capability negotiation and denial tests per adapter|[Local evaluation · Advanced MCP and four channels deferred](G10-STATUS.md)|
|T44|Replay release twice, inject hostile changelog and verify one path-limited review draft and zero publishing|[Local evaluation · Draft automation deferred](G10-STATUS.md)|
