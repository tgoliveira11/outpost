# D01 · Release truth

All standalone entries marked S ship in [2.1.1](AS-IS-INVENTORY.md). O means shipped opt-in with the indicated prerequisites. P is proposed only, U means unsupported or unresolved. Server versions denote candidate trains, independent of Core. [Detailed exports, endpoint and UI inventory](../../CURRENT_PRODUCT_SURFACE.md) and [package](../../../package.json) are part of this matrix.

| Surface and source | Standalone | Server / MCP delta |
|---|---|---|
| Root client, domain, ports and use cases, /drizzle | S send, explicit sendWithin, createDrizzleSendScope, get/list (default 50, cap 100), replay, suppress/check/remove, webhook, keys, tick, migrateSeals | P 0.2 namespace, 0.4 remote enqueue. U remote caller transaction |
| /next OutpostRouter, [API](../../api.md) | S messages POST 202 or duplicate 200, GET list/by ID, POST replay, suppression POST and GET/DELETE by hash, signed provider POST. Bearer or x-outpost-key except webhook | P 0.3 Secure Auth principal, 0.4 versioned API + fetch SDK |
| /adapters, [providers](../../providers.md) | S Resend lifecycle and provider key, SMTP authenticated TLS or local Mailpit, Fake for tests. SMTP acceptance ends at sent. U automatic fallback, SES, SendGrid, Postmark | P 0.5 constrained routing, no blind fallback on unknown outcomes |
| [Pipeline](../../../src/application/pipeline) and [config](../../configuration.md) | S header and body limits, HTML filtering, attachment validation helper, syntax and optional MX, mailbox probe disabled. Local global/provider/domain budgets. O template interpolation or custom renderer | P 0.5 shared quotas, 0.6 immutable registry, 0.7 publication. U editor, SPF/DKIM/DMARC tooling |
| /workers and [workers](../../workers.md) | S scheduling, poll/cron, leases, retry with jitter, permanent dead letter, replay, early webhook reconciliation, HMAC suppression, terminal redact/delete, aged webhook deletion and inbox expiry | P 0.4 recovery, 0.5 priority, 0.8 wake-up adapters. U regional retention and cold storage |
| [Security](../../security.md) and [ADR 0010](../../adr/0010-ml-kem-768-at-rest.md) | S package Node ≥18.17, default plain base64. O AES, hybrid RSA, custom ports, ML-KEM-768 requires native capabilities ≥24.7, explicit paged reseal and old readers for mixed data | P separate seal/open duties. U browser secrets, automatic key migration and end-to-end encryption |
| /admin, /react, /react/client, /styles.css, [admin](../../admin.md) | O host requireAdmin. Overview, queue, manual tick, config GET/POST/DELETE, observability, audit timeline. Secret override refused. Persisted overrides do not automatically drive workers | P 0.5 scoped operations and domain/quota management |
| /testing, [observability](../../observability.md) | S fake clock, in-memory repositories and provider, logger, no-op telemetry by default. O OpenTelemetry | P per-namespace service metrics |
| Root agent facade, createDrizzleAgentScope, [2.1 changelog](../../../CHANGELOG.md) | O canonical action, managed email gate, reserved namespace, ambiguous handling, sealed inbox read and expiry (default 30 days). No general second transport | P 0.9 authorized service adapter |
| /agent-mcp ESM and outpost-agent-mcp bin | O Node ≥20 with @modelcontextprotocol/server 2.4.0, trusted host. outpost_request_action and outpost_action_status only | P 0.9 direct send/status tools, Streamable HTTP, approvals. No current remote MCP |
| [Identity](SECURE-AUTH-INTEGRATION.md) | Local credentials remain supported. External starter maturity and flags require separate review | P service accounts, remote email adapter and gated federation |

No Server release inferred. Treat experimental integrations as evaluation-only until their separate gates pass.
