# Requirement crosswalk

[G2 evidence](G2-STATUS.md) supersedes previous fixture instructions. The later owner amendment permits synthetic tests through B44. Record live evidence separately.

Source line numbers in the frozen owner handoff (hash in [manifest](EVIDENCE-MANIFEST.md)). Each R groups related obligations with the detailed clauses and subtests in its specification. Milestone line appended per row. Global constraints lines 3–15, 132, 148, 152, 156 and 160–175 apply throughout. [Requirements](PRODUCT-SPEC.md), [decision log](ADRS.md), [stories](CONSOLIDATED-BACKLOG.md), [checks](TEST-AND-EVAL-STRATEGY.md). Static means a bounded inspection only. Partial rows and unverified subclaims are detailed in [findings](FINDINGS-REGISTER.md). Mapping does not establish completeness of external evidence.

|Lines|Requirement|Specification|Decisions|Story|Test|Target|Evidence|
|---|---|---|---|---|---|---|---|
|11-15,19-21,26-31,70, 136|R01|[AS-IS-INVENTORY](AS-IS-INVENTORY.md)|ADR-015|B01|T01|v0.1 · G0|STATIC + baseline|
|22-23,32-35,70, 136|R02|[CONSUMER-MATRIX](CONSUMER-MATRIX.md)|ADR-021|B02|T02|v0.1 · G0|PARTIAL|
|120-122,148, 136|R03|[SHOWCASE-AUDIT-AND-SPEC](SHOWCASE-AUDIT-AND-SPEC.md)|ADR-019|B03|T03|v0.1 · G0|OWNER DECISION|
|39-64,132,152,160-171, 136|R04|[TARGET-ARCHITECTURE](TARGET-ARCHITECTURE.md)|ADR-001, ADR-002, ADR-020, ADR-022|B04|T04|v0.1 · G0|PARTIAL|
|74,84,88,90,102-116, 136|R05|[MCP-SPEC](MCP-SPEC.md)|ADR-016|B05|T05|v0.1 · G0|STATIC + baseline|
|94-98,128, 136|R06|[COST-AND-CAPACITY-MODEL](COST-AND-CAPACITY-MODEL.md)|ADR-017|B06|T06|v0.1 · G0|OWNER DECISION|
|3-15,156,162-175, 136|R07|[AGENT-HANDBOOK](AGENT-HANDBOOK.md)|ADR-020|B07|T07|v0.1 · G0|PARTIAL|
|39,64,74, 137|R08|[TARGET-ARCHITECTURE](TARGET-ARCHITECTURE.md)|ADR-004, ADR-015|B08|T08|v0.2 · G1|[Local pass](DELIVERY-STATUS.md)|
|74,128, 137|R09|[TARGET-ARCHITECTURE](TARGET-ARCHITECTURE.md)|ADR-004|B09|T09|v0.2 · G1|[Local pass](DELIVERY-STATUS.md)|
|21,74,84, 137|R10|[API-SPEC](API-SPEC.md)|ADR-004, ADR-007|B10|T10|v0.2 · G1|[Local pass](DELIVERY-STATUS.md)|
|74,94,128, 137|R11|[TARGET-ARCHITECTURE](TARGET-ARCHITECTURE.md)|ADR-018|B11|T11|v0.2 · G1|[Local pass](DELIVERY-STATUS.md)|
|19,39,64,74, 137|R12|[FEATURE-MATRIX](FEATURE-MATRIX.md)|ADR-015|B12|T12|v0.2 · G1|[Pass with HTTP exception](DELIVERY-STATUS.md)|
|23,78,80, 138|R13|[SECURE-AUTH-INTEGRATION](SECURE-AUTH-INTEGRATION.md)|ADR-003|B13|T13|v0.3 · G2|[Passed release and independent guard checks](G2-STATUS.md)|
|74,78, 138|R14|[SECURE-AUTH-INTEGRATION](SECURE-AUTH-INTEGRATION.md)|ADR-003, ADR-004|B14|T14|v0.3 · G2|[Passed message scope and incident replay checks](G2-STATUS.md)|
|78,80, 138|R15|[SECURE-AUTH-INTEGRATION](SECURE-AUTH-INTEGRATION.md)|ADR-011|B15|T15|v0.3 · G2|[Rotation, revocation and rollups passed, comparison deferred](G2-STATUS.md)|
|78,80,128, 138|R16|[SECURE-AUTH-INTEGRATION](SECURE-AUTH-INTEGRATION.md)|ADR-010, ADR-014|B16|T16|v0.3 · G2|[Reopened · production recovery unverified](SHOWCASE-CUTOVER.md)|
|64,84, 139|R17|[API-SPEC](API-SPEC.md)|ADR-022|B17|T17|v0.4 · G3|[HTTPS passed locally, API-1/2 gaps](G3-STATUS.md)|
|64,84, 139|R18|[API-SPEC](API-SPEC.md)|ADR-009|B18|T18|v0.4 · G3|[Installed SDK and Edge preflight passed](G3-STATUS.md)|
|88,96,128, 139|R19|[TEMPLATE-SPEC](TEMPLATE-SPEC.md)|ADR-005, ADR-007, ADR-012|B19|T19|v0.4 · G3|[Atomic rollback and lost 202 passed](G3-STATUS.md)|
|74,94-96, 139|R20|[OPERATIONS-AND-RECOVERY](OPERATIONS-AND-RECOVERY.md)|ADR-008, ADR-012|B20|T20|v0.4 · G3|[Pre-dispatch checks passed, provider pending](G3-STATUS.md)|
|84,128, 139|R21|[DATA-RETENTION-AND-PRIVACY](DATA-RETENTION-AND-PRIVACY.md)|ADR-014, ADR-021|B21|T21|v0.4 · G3|[Erasure and branch replay passed, backup pending](G3-STATUS.md)|
|74,84,128, 140|R22|[API-SPEC](API-SPEC.md)|ADR-022|B22|T22|v0.5 · G4|[Dashboard built, active grant pending](G4-STATUS.md)|
|74,94-98, 140|R23|[OPERATIONS-AND-RECOVERY](OPERATIONS-AND-RECOVERY.md)|ADR-018|B23|T23|v0.5 · G4|[Missing budget and idle scheduler checked](G4-STATUS.md)|
|94-98,128, 140|R24|[OPERATIONS-AND-RECOVERY](OPERATIONS-AND-RECOVERY.md)|ADR-017, ADR-021|B24|T24|v0.5 · G4|[Empty snapshot compared](G4-STATUS.md)|
|96,128,148, 140|R25|[MIGRATION-PLAN](MIGRATION-PLAN.md)|ADR-021|B25|T25|v0.5 · G4|[Loopback rollback passed](G4-STATUS.md)|
|88-90, 141|R26|[TEMPLATE-SPEC](TEMPLATE-SPEC.md)|ADR-005, ADR-006|B26|T26|v0.6 · G5|[DEFERRED](G5-STATUS.md)|
|88,90, 141|R27|[TEMPLATE-SPEC](TEMPLATE-SPEC.md)|ADR-007, ADR-013|B27|T27|v0.6 · G5|[DEFERRED](G5-STATUS.md)|
|64,88-90, 142|R28|[TEMPLATE-SPEC](TEMPLATE-SPEC.md)|ADR-005, ADR-013, ADR-020|B28|T28|v0.7 · G6|[DEFERRED](G6-STATUS.md)|
|78,90, 142|R29|[TEMPLATE-SPEC](TEMPLATE-SPEC.md)|ADR-006, ADR-011|B29|T29|v0.7 · G6|[DEFERRED](G6-STATUS.md)|
|94-96, 143|R30|[OPERATIONS-AND-RECOVERY](OPERATIONS-AND-RECOVERY.md)|ADR-008|B30|T30|v0.8 · G7|[DEFERRED](G7-STATUS.md)|
|94-98, 143|R31|[COST-AND-CAPACITY-MODEL](COST-AND-CAPACITY-MODEL.md)|ADR-017|B31|T31|v0.8 · G7|[DEFERRED](G7-STATUS.md)|
|23,80,96, 144|R32|[SECURE-AUTH-INTEGRATION](SECURE-AUTH-INTEGRATION.md)|ADR-010, ADR-012|B32|T32|v0.9 · G8|[DEFERRED](G8-STATUS.md)|
|20,102-116, 144|R33|[MCP-SPEC](MCP-SPEC.md)|ADR-016|B33|T33|v0.9 · G8|[DEFERRED](G8-STATUS.md)|
|108-116, 144|R34|[THREAT-MODEL](THREAT-MODEL.md)|ADR-016, ADR-004|B34|T34|v0.9 · G8|[DEFERRED](G8-STATUS.md)|
|22,96,128, 144|R35|[MIGRATION-PLAN](MIGRATION-PLAN.md)|ADR-021|B35|T35|v0.9 · G8|[DEFERRED](G8-STATUS.md)|
|22,96,128, 144|R36|[MIGRATION-PLAN](MIGRATION-PLAN.md)|ADR-021|B36|T36|v0.9 · G8|[DEFERRED](G8-STATUS.md)|
|22,96,128, 144|R37|[MIGRATION-PLAN](MIGRATION-PLAN.md)|ADR-021|B37|T37|v0.9 · G8|[DEFERRED](G8-STATUS.md)|
|39,64,128,148, 145|R38|[SECURITY-REQUIREMENTS](SECURITY-REQUIREMENTS.md)|ADR-002, ADR-015, ADR-020|B38|T38|v1.0 · G9|[Distribution locally exercised](G9-STATUS.md)|
|120-124,148, 145|R39|[SHOWCASE-AUDIT-AND-SPEC](SHOWCASE-AUDIT-AND-SPEC.md)|ADR-019|B39|T39|v1.0 · G9|[Portal promoted with metrics deferred](G9-STATUS.md)|
|128,148, 145|R40|[MIGRATION-PLAN](MIGRATION-PLAN.md)|ADR-021|B40|T40|v1.0 · G9|[Local restore exercised](G9-STATUS.md)|
|78,146, 146|R41|[SECURE-AUTH-INTEGRATION](SECURE-AUTH-INTEGRATION.md)|ADR-011, ADR-023|B41|T41|v1.x · G10|[Local evaluation · Publisher federation deferred](G10-STATUS.md)|
|88,146, 146|R42|[TEMPLATE-SPEC](TEMPLATE-SPEC.md)|ADR-013, ADR-024|B42|T42|v1.x · G10|[Local evaluation · Inline declined](G10-STATUS.md)|
|116,146, 146|R43|[MCP-SPEC](MCP-SPEC.md)|ADR-016, ADR-025, ADR-026, ADR-027, ADR-028, ADR-029|B43|T43|v1.x · G10|[Local evaluation · Advanced MCP and four channels deferred](G10-STATUS.md)|
|124,146, 146|R44|[RELEASE-SYNC-SPEC](RELEASE-SYNC-SPEC.md)|ADR-019, ADR-030|B44|T44|v1.x · G10|[Local evaluation · Draft automation deferred](G10-STATUS.md)|

## Clause-level verification index

The following rows disambiguate compound source paragraphs. Each test number inherits its R, ADR, B and milestone row above. Additional checks below are required within that test. The discovery outcome for unimplemented checks is PLANNED.

|Handoff|Verification split|
|---|---|
|§1 and §2|T01 remote, clean base, release and npm evidence. T02 aliases, transaction search, flags and deployment evidence. T07 separate worktrees, source trust, English documentation and code, private evidence, absence of feature changes, independent review and owner gate.|
|§3|T04 direction of dependency edges, C4, deployment and versioning. T12 local package without Server. T18 standalone SDK import graph. T38 packaging and distribution.|
|D01|T01 exports, migrations, CI, docs, backlog and evidence limits. T02 versioned paths and missing operational proof. T13 authority release. T03 new site scope.|
|D02|T08 scope keys and fresh Server schema. T09 each row of isolation matrix including admin, metrics and worker. T10 race and conflict. T11 callbacks and deny boundaries. T12 backward compatibility. T23 fairness and noisy neighbor.|
|D03|T13 flags and maturity. T14 every scope by resource and environment. T15 verifier candidate collisions, touch, revocation, rotation and benchmark. T16 MFA, emergency access and key lifecycle. T29 publisher separation. T32 generation and expiry. T41 federated claims and replay.|
|D04|T17 API-1/2 responses, retries, auth and suppression. T18 API-3 runtime and bundling. T21 retention and telemetry. T22 control views, redaction, CSRF and audit. T38 wire compatibility and artifact review.|
|D05|T19 mode A. T26 immutable coordinates, digest and rollback. T27 mode B, validation, denial and retry snapshots. T28 dynamic compatibility. T29 diff, compile, provenance, scan, publish, receipt and deploy order. T42 conditional C.|
|D06|T06 deferred financial scope and technical scenarios. T19 local commit and ambiguous ACK. T20 claim, expiry, retry, provider window and SMTP. T21 retention. T23 thresholds and backpressure. T24 SLO measurement. T30 recovery independence. T31 technical capacity comparison.|
|D07 lines 102–114|T05 static fixtures for each of eight tools. T33 MCP-1 host and remote negotiation, send and status, list/schema/preview, replay and scoped health/metrics. Verify each against structured outputs and limits. T34 approval, replay and transport parity.|
|D07 line 116|T33 MCP-2/3 issuer, audience, Origin, poisoning, exfiltration, retries, revocation, legacy compatibility and fake E2E. T34 loop control, forged identity, quotas and bound confirmation. T43 optional channels.|
|D08|T03 current evidence and claim corrections. T39 every navigation row plus WEB-1–5 for screenshots, quality, performance and deployment. T44 release automation abuse and idempotency. Release sync applies to all gates.|
|D09|T21 deletion, backups and privacy. T24 incident, monitoring and DR. T25/32/35–37 synthetic central checks. T38 supply chain and security review. T40 isolated Server restore. Each STRIDE row names its negative checks.|
|§5–9|Milestone and ADR references above. T04 proposed decisions and alternatives, T07 artifacts and independent review, T06/24/39 technical criteria, T38 release gate. Every future gate requires approval, tests, rollback and documented variance.|

## Owner amendment to the original handoff

The owner superseded the earlier scope. R03/R39 now require a new English Vercel site at https://outpost.tgoliveira11.tech. R06/R31 cover technical measurement only. R08–12 and R38 require an unchanged standalone distribution. R25, R35–37 and R40 now test isolated Server readiness. Original migration and retirement activities are deferred beyond the Server release with no dates or assumed consent. R07 includes English-only documentation, examples and code, kept current in the repository.
