# B43 · Advanced MCP and channel evaluation

**Defer all extensions.** Keep the current [MCP contract](../../../../docs/discovery/OUTPOST-DISC-001/MCP-SPEC.md) unchanged. No new tool, provider, scope or dispatch path is enabled. Each extension requires its own ADR and owner approval.

Run `node --test apps/server/evaluations/channels/channels.test.mjs` from the repository root. All 12 local T43 tests passed. Each channel accepts an exact synthetic match for review, rejects missing facts, rejects all other channels' grants and consent including email, and checks revocation, suppression, version mismatch and identity substitution.

|Candidate|Proposed capability|Evidence still required before adoption|
|---|---|---|
|Advanced MCP|Exact project and client grant for one channel|Live admin-issued Secure Auth M2M verification, negotiated tool discovery, revocation, bounded approval and replay under shared quotas|
|In-app|sealed-inbox-v1|Independent reader keys, recipient isolation, unread state and erasure|
|Webhook|verified-endpoint-v1|Endpoint ownership, egress policy, signed deliveries, retry deduplication and key rotation|
|SMS|opt-out-v1|Number ownership, opt-out handling, quiet hours and provider receipts|
|Push|registered-device-v1|Device ownership, token invalidation, lock-screen privacy and receipt semantics|

The [test-only model](channels.test.mjs) accepts just a channel and version from the tool. The host supplies the principal, registered adapter, resolved destination, consent and current policy. Consent is scoped to tenant, project, environment, recipient, purpose, destination and channel. Recheck at execution. Neither transport access nor a send scope alone grants a channel. No bulk operation, arbitrary endpoint or caller-supplied authorization is accepted.

All facts are synthetic. No Secure Auth verifier, MCP session, persistence, channel-specific provider control or external network is exercised. A positive result only establishes that the candidate could proceed to review. Existing inbox and email behavior remains unchanged.
