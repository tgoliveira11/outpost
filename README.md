# Outpost

**A transactional outbox with pluggable transport for Next.js.**
Durable, fully auditable transactional email — with the sending
provider as a swappable detail.

[![provenance](https://img.shields.io/badge/npm-provenance-blue)](https://docs.npmjs.com/generating-provenance-statements)

```ts
import { createOutpost } from "@tgoliveira/outpost";

await outpost.send({
  idempotencyKey: "order-1234-receipt",   // dedupes retries
  to: "customer@example.com",
  template: { id: "receipt", version: 3, vars: { name, total } },
});
```

Outpost is **not an email client**. Libraries already send email. Outpost
guarantees a message is **never lost, fully auditable, and
provider-independent**. Enqueue is deduplicated on the idempotency key. A lost
send lease can still call the provider again, and SMTP has no idempotency key. It persists every message before dispatch, processes
it through a controlled pipeline (sanitization, rate limiting, domain
validation, encryption-at-rest), tracks its lifecycle via provider webhooks,
enforces a suppression list, and redacts/retains data per policy.

> 🤖 **Integrating with an AI agent?** Read **[AGENTS.md](./AGENTS.md)** — it's
> the fastest path to working code.

## Why

A naive `await resend.send(...)` in a request handler can lose the message if
the process dies, keep mailing an address after a hard bounce, and leave no
audit trail. Outpost persists the row first and keeps an audit trail. Enqueue
dedupe stops a repeated idempotency key. A lost send lease can still call the
provider again.

## Features (v1)

- ✅ **Durable outbox** — persist-before-dispatch; survives crashes.
- ✅ **Deduplicated enqueue** — idempotency key required. A lost send lease can still call the provider again. SMTP has no idempotency key.
- ✅ **Pluggable transport** — Resend, generic SMTP/Mailpit, in-memory fake; one `EmailProvider` interface.
- ✅ **Lifecycle tracking** — verified webhooks can move `sent` to `delivered`, `bounced`, or `complained`. A permanent provider error moves the row to `failed` with no webhook.
- ✅ **Suppression list** — hard bounces & complaints auto-suppress; matched by keyed HMAC.
- ✅ **Retry + Dead Letter Queue** — exponential backoff with jitter; inspect & replay failures.
- ✅ **Encryption at rest** — optional and off by default. `alg: "plain"` is base64, not a cipher. AES-256-GCM (symmetric) or RSA-hybrid (asymmetric, least-privilege split). Keys live outside the DB. The provider still receives readable content.
- **Opt-in ML-KEM-768** — `mode: "ml-kem-768"` in 2.1.0. Node.js 24.7.0+ `encapsulate` / `decapsulate`, no new crypto dependency, no new SQL. A backup from before a row is resealed is not the new envelope. See [docs/security.md](./docs/security.md), [ADR 0010](./docs/adr/0010-ml-kem-768-at-rest.md), and the git-only example [docs/examples/ml-kem-mcp](./docs/examples/ml-kem-mcp/README.md).
- ✅ **Append-only audit trail** — on. OpenTelemetry stays off unless a telemetry adapter is passed.
- ✅ **Configurable retention** — redact terminal outbox PII, keep audit; delete aged webhook rows.
- ✅ **Authenticated API** — opaque keys with scopes, expiry, and immediate revocation.
- ✅ **Clean Architecture + SOLID** — testable core, swappable everything.

See [the design record](./docs/tdr.md) for scope, security model, and non-goals.

## Quick start

```bash
npm i @tgoliveira/outpost drizzle-orm pg
```

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { createOutpost } from "@tgoliveira/outpost";
import { outpostSchema, DrizzleOutboxRepository, DrizzleSuppressionRepository,
         DrizzleAuditRepository, DrizzleApiKeyRepository,
         DrizzleWebhookEventRepository } from "@tgoliveira/outpost/drizzle";
import { ResendEmailProvider } from "@tgoliveira/outpost/adapters";

const db = drizzle(new Pool({ connectionString: process.env.DATABASE_URL }), { schema: outpostSchema });

export const outpost = createOutpost({
  repositories: {
    outbox: new DrizzleOutboxRepository(db),
    suppressions: new DrizzleSuppressionRepository(db),
    audit: new DrizzleAuditRepository(db),
    apiKeys: new DrizzleApiKeyRepository(db),
    webhookEvents: new DrizzleWebhookEventRepository(db),
  },
  providers: [new ResendEmailProvider({
    apiKey: process.env.RESEND_API_KEY!,
    from: "Acme <no-reply@acme.com>",
    webhookSecret: process.env.RESEND_WEBHOOK_SECRET!,
  })],
  recipientHmacKey: process.env.OUTPOST_HMAC_KEY!,
});
```

1. Generate & run the DB migration → [docs/database.md](./docs/database.md).
   An existing 1.x database also needs the webhook identity migration in
   [Upgrading an existing database](./docs/database.md#upgrading-an-existing-database).
   Agent actions add `outpost_agent_actions` and `outpost_inbox_messages`.
   That SQL is `drizzle/0003_agent_actions.sql` in the git tag. It is not in
   the npm tarball. Generate it from `@tgoliveira/outpost/drizzle`, then apply
   it before using the inbox. The sealed column is `body_sealed`. New rows
   expire after `inboxTtlDays` (default 30). Email that does not use agent
   actions does not need this migration.
2. Optional stdio MCP, Node.js 20 or newer, trusted host only:

```bash
npm i @tgoliveira/outpost @modelcontextprotocol/server@2.4.0
outpost-agent-mcp --host-module "$PWD/host.mjs"
```

A normal `npm i @tgoliveira/outpost` does not install the MCP SDK and does
not open a port. `host.mjs` must be absolute. See
[Opt-in stdio MCP](./docs/api.md#opt-in-stdio-mcp).
3. Wire the HTTP routes → [docs/nextjs.md](./docs/nextjs.md).
4. Run the send worker → [docs/workers.md](./docs/workers.md).

Upgrading from 1.x: [AGENTS.md — Upgrading from 1.x](./AGENTS.md#upgrading-from-1x).

## Documentation

| Doc | What's in it |
|---|---|
| **[AGENTS.md](./AGENTS.md)** | Agent-first integration guide + task recipes |
| [docs/getting-started.md](./docs/getting-started.md) | End-to-end setup, dev with Mailpit |
| [docs/architecture.md](./docs/architecture.md) | Clean Architecture layers, ports, SOLID |
| [docs/configuration.md](./docs/configuration.md) | Every `createOutpost` option |
| [docs/api.md](./docs/api.md) | Programmatic + HTTP API reference |
| [docs/providers.md](./docs/providers.md) | Provider adapters & writing your own |
| [docs/security.md](./docs/security.md) | Encryption, keys, webhooks, threat model |
| [docs/database.md](./docs/database.md) | Schema, migrations, indexing |
| [docs/nextjs.md](./docs/nextjs.md) | App Router route wiring |
| [docs/workers.md](./docs/workers.md) | Send & retention workers; deployment shapes |
| [docs/examples/ml-kem-mcp](./docs/examples/ml-kem-mcp/README.md) | Synthetic ML-KEM-768 outbox, inbox, and stdio host. Not in the npm tarball. |
| [docs/observability.md](./docs/observability.md) | OpenTelemetry & the audit trail |
| [docs/testing.md](./docs/testing.md) | In-memory repos, fakes, deterministic clock |
| [docs/adr/](./docs/adr/) | Architecture Decision Records |

[Custom MCP integration consulting with Thiago Goulart de Oliveira](https://www.tgoliveira11.tech/consulting/mcp-development)

## Status

v1 ships email only; the core is channel-agnostic by design. Phase 2 adds
automatic provider fallback, more adapters (SES/SendGrid/Postmark), scheduling,
template versioning, and a second transport to validate the abstraction.

## License

MIT
