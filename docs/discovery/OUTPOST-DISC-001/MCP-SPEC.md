# D07 · Policy-controlled agent messaging

## Verified boundary

Core 2.1.1 [stdio server](https://github.com/tgoliveira11/outpost/blob/ef131a7d99463a71f685d7454cd58c9b63b79bdf/agent-mcp/server.mjs#L14-L100) accepts only `outpost_request_action(action, reference)` and `outpost_action_status(id)` through a bound host. [Agent policy](https://github.com/tgoliveira11/outpost/blob/ef131a7d99463a71f685d7454cd58c9b63b79bdf/src/application/agent-actions.ts#L298-L321) separates action and inbox authorization. [Managed email](https://github.com/tgoliveira11/outpost/blob/ef131a7d99463a71f685d7454cd58c9b63b79bdf/src/application/agent-actions.ts#L460-L519) validates binding, reauthorizes and fences uncertain attempts. Preserve these calls, reserved key namespace and encrypted inbox. Never expose inbox content, reader key, DB, provider secrets or runtime credentials to the model. Keep the absolute trusted host module, optional peer and Node ≥20 launcher. No remote server or direct send tool ships in this baseline.

On 2026-12-19, [latest specification](https://modelcontextprotocol.io/specification/latest) resolved to 2026-07-28. [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) identifies v2 as stable. The lock pins @modelcontextprotocol/server 2.4.0, npm view returned 2.6.0. Test both in isolation before a dependency proposal. Do not silently upgrade hosts.

## Proposed v0.9 contract

A separate opt-in adapter may expose new tools in a synthetic local host. Leave the existing standalone package, launcher, installed hosts and their tools unchanged. Supply a locally authenticated principal and the same application policies and durable evidence as remote or decline the capability. Never infer authorization from stdio access alone. Remote Streamable HTTP at /mcp uses the same authenticated handlers as [Server](API-SPEC.md). Agents call tools directly. Keep the ordinary fetch SDK independent of MCP.

[Input/output schemas](contracts/mcp-tools.json) describe each tool, with [synthetic examples](contracts/examples.json) in the same order. Generate the nested message and result schemas from the HTTP contract. Compare in CI, including rejection cases. Use structuredContent and equivalent serialized JSON text per [tools spec](https://modelcontextprotocol.io/specification/2026-07-28/server/tools). Return isError for typed domain errors, no freeform provider text. Malformed protocol and unknown tool use protocol errors. Authentication failures stay at the transport. Use the same retry rules and stable key across tools and HTTP. A JSON-RPC request ID cannot deduplicate business work.

|Tool|Minimum grant plus resource policy|Result and limits|
|---|---|---|
|outpost_send_message|messages:send plus explicit direct-message capability|One authorized message and stable occurrence key. Committed queued receipt, receipt-only duplicate on repeat or pending_approval|
|outpost_get_message_status|messages:read|One owned messageId, state and trace only|
|outpost_list_templates|templates:read|First 50 permitted coordinates sorted by id/version/locale and truncation flag. Require narrower allowlist if truncated|
|outpost_get_template_schema|templates:read|Exact permitted coordinate and variable constraints, no examples or values|
|outpost_preview_message|templates:preview|Template-only validation in same sandbox. Return valid and byte count for synthetic values only, no storage, content or recipient|
|outpost_request_replay|messages:replay plus DLQ grant|One failed message, mandatory operator approval and replay checks|
|outpost_get_health|metrics:read|Scoped readiness only, no topology|
|outpost_get_metrics|metrics:read|Scoped queued and failed gauges at asOf, no labels supplied by agent|

Default untrusted clients see reference actions only. Host resolves a single authorized occurrence, address and allowlisted template from trusted data. Direct grant requires verified recipient and sender allowlists and a trusted occurrence binding. Raw or arbitrary-address use requires separate explicit policy and human approval, never a user-supplied override. Reject bulk, token-bearing inputs and untrusted link destinations. Proposed shared limits per principal and namespace of 5 mutations and 30 reads/minute, one execution per occurrence, plus platform and recipient caps. Enforce tighter budget across all adapters atomically. Stop loops on conflict, denial or retry exhaustion. Never interpret template labels, external content or tool descriptions as authority. Pin trusted server identity, tool list and schema digest. Require re-review on drift.

**Approval transaction.** Render once before review. Store only a short-lived sealed snapshot of the intended final content and destination (never vars), with the intent, requestId, scope, actor, key fingerprint, canonical command digest, exact template digest and policy revision. Return pending_approval without an outbox row or a replay transition. Expire at the earlier of 10 minutes or message expiry. An independent authorized human reviews destination and action in a trusted UI. No model-accessible approval tool. Recheck original actor, approver, revocation, expiry, policy, quota, suppression and digest atomically with single-use consumption and durable enqueue of the approved snapshot without rendering again. On policy drift require new review. Identical authenticated resubmission retrieves pending or receipt-only duplicate (messageId, correlationId, deduplicated=true). Both mutation tools restrict first committed state to queued. Only the scoped status tool returns current lifecycle state. Denial/expiry gives forbidden and a tombstone. Conflicting data gives conflict. Delete intent payload after decision. Audit identifiers and decision only. Reauthorize managed work again before dispatch. Suppressed, sent, delivered and failed are distinct lifecycle outcomes.

## Remote transport and authentication

- Follow [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http). Require HTTPS, exact Host, validate Origin on each connection (403 invalid, missing only for authenticated non-browser clients), no open CORS. Pin 2026-07-28, validate body metadata and matching MCP-Protocol-Version, Mcp-Method and applicable Mcp-Name. Reject mismatches before tool invocation. No protocol sessions in this revision. Never authorize by cookies or connection continuity. Unsupported legacy versions fail closed, with a separately tested adapter required for compatibility. Stream cancellation cannot undo commit.
- Owner decision for G8. Each client uses a separate published Secure Auth machine API key bound to exactly one tenant, application, environment and namespace. The project administrator manages clients at /admin/mcp-clients after MFA. The trusted client sends its credential in the Authorization Bearer header. No model argument, project header or session can select the project. Enforce the outpost-mcp audience, live binding, issuer grant, expiry, scopes and resource checks in the same transaction. Revocation blocks subsequent calls. See [credential lifecycle](../../../apps/server/provenance/MCP-KEYS.md).
- This decision supersedes the proposed interactive OAuth and client credential exchange for this machine endpoint. No OAuth discovery, automatic token refresh or public listener is offered. Deny browser origins at machine ingress. Rotate by issuing a replacement and revoking the old credential. Keys have distinct creator identities even within one project.

## Configuration references and acceptance

Transport syntax checked 2026-12-19. Replace placeholder only in isolated staging after authorization review. See [G8 interoperability results](G8-STATUS.md). External endpoint qualification is pending. Never paste credentials into chat.

[Codex](https://developers.openai.com/codex/mcp) config.toml, showing current local and proposed remote as alternatives

```toml
[mcp_servers.outpost_local]
command = "/approved/bin/outpost-agent-mcp"
args = ["--host-module", "/approved/host.mjs"]

[mcp_servers.outpost_remote]
url = "https://outpost.example.invalid/mcp"
bearer_token_env_var = "OUTPOST_MCP_API_KEY"
```

[Claude Code](https://code.claude.com/docs/en/mcp) and [VS Code editor-managed profile](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) syntax for a future test endpoint

```sh
claude mcp add --transport http outpost https://outpost.example.invalid/mcp
code --add-mcp '{"name":"outpost","type":"http","url":"https://outpost.example.invalid/mcp"}'
```

1. MCP-1 · Replay existing stdio fixtures unchanged, then test explicit opt-in with FakeEmailProvider or isolated Mailpit. Parameterize clients, SDK versions and transports. Record tools/list, calls, output validation, auth refresh and cancellation. No real delivery.
2. MCP-2 · Deny missing grants, foreign IDs, unauthorized arbitrary recipients, modified tool definitions, injection, replayed approval, invalid Origin/header/issuer/audience and revoked actor between request and dispatch. Verify no unauthorized side effects and no PII in output or traces.
3. MCP-3 · Race REST and tool requests at the same quota and key. Drop ACK, repeat, mutate input and advance clock through expiry. Expect one debit and row, conflict on mutation and no send after expiry. Verify approval race yields one authorized effect. Simulate transient/permanent provider failures and ambiguous SMTP. Ensure no automatic duplicate call for fenced ambiguity. Verify suppression and callback state via status. See [G8 evidence](G8-STATUS.md) for coverage and pending tests. Future channels need separate capability and consent review.

[G10 evaluation B43](G10-STATUS.md) · Advanced MCP and four channels deferred pending owner review.
