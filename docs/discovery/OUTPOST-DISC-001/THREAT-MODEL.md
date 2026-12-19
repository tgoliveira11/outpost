# STRIDE and abuse analysis

Assets include delivery authority, business intent, identities, recipient privacy, secrets, sender reputation, audit continuity and budget. Boundaries are drawn in [architecture](TARGET-ARCHITECTURE.md). Assume malicious authenticated tenants, compromised agents, hostile content and compromised build inputs. Assume networks duplicate, delay and drop requests. Cloud admin or key-store compromise remains a residual risk requiring organizational controls. Listed controls are proposals, with no guarantee of current protection.

|Class and boundary|Scenario and impact|Control and negative test|Residual / owner|
|---|---|---|---|
|S/E internet to ingress|Stolen bearer or spoofed tenant accesses another sender|Bind grant, N and sender. Rotate during request, deny wrong audience and expired key T14–16|Bearer reuse before revocation, identity|
|E/I app to SQL|Pooled stale context leaks inbox or admin counts|FORCE RLS, role separation, scoped FK. Cancel then reuse pool across N and compare list, metrics and jobs T09|Privileged migrations, DB owner|
|T/R business to relay|New key on timeout doubles financial notice|Atomic ledger and digest conflict. Simulate lost ACK T10/19|Incorrect host event taxonomy, host|
|S/T provider to callback|Replayed, forged or cross-account event suppresses victim|Verify original bytes, bounded timestamp, unique account event, receipt lookup and quarantine T11|Compromised provider account, SRE|
|T/D workers to provider|Lease expires in flight, stale mutation triggers retry|Fence and isolate ambiguity. Delay response past lease and issue concurrent replay T20|SMTP uncertainty, dispatch|
|I message to telemetry|Reset token in subject, diagnostics, backup or preview|Seal, minimize, redact, restore tombstones. Scan synthetic markers T21|External recipient mailbox, privacy|
|D shared policy|Burst drains account tokens or amplifies bcrypt|Pre-auth throttling, fair lanes and backpressure. Saturate two pools T15/23|Distributed abuse, platform|
|S/E operator to control|Compromised session elevates via recovery or CSRF|Independent factors, no self grants, dual review and offline exercise T16/22|Collusion, identity|
|T/I CI to registry|Malicious dependency changes markup or steals publisher|No publisher on build, pinned actions and verified provenance. Tamper digest T29/38|Trusted signer misuse, release|
|I/D renderer|URL fetch, HTML injection or expansion exposes data|No I/O or code, allowlisted AST, hard limits. T27 asserts zero network|Raw layouts, application owner|
|S/T/E agent to tools|Injected prompt, tool poisoning or raw override exfiltrates data|Pinned server and schemas, reference default, scoped approval. Replay changed intent and revoke actor T33/34|Human approval errors, security|
|D/R agent to API|Bulk loop splits traffic between ingress paths|Shared counters and occurrence key. Race protocols and inspect audit T34|Many valid actors, platform|
|I/T restore boundary|Stale keyring resurrects revoked access or deleted data|Separate key escrow, restore isolation, erasure ledger and signoff T24/40|Unavailable keys block recovery, DB owner|
|T/I showcase automation|Release text changes workflow or reveals internal data|Path allowlist, isolated build, synthetic fixtures, owner preview. Feed hostile changelog T39/44|Reviewer oversight, docs|

S spoofing, T tampering, R repudiation, I disclosure, D denial of service, E elevation. Reject residual high risks before rollout unless control verified and accepted by accountable reviewer. Cross-tenant disclosure and unauthorized send always stop deployment.

## G8 evidence

See [G8 results](G8-STATUS.md) for the isolated tests and [MCP machine credentials](MCP-SPEC.md) for the updated Server authorization decision. No existing consumer changes are required.
