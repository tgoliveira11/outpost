# Current product surface

> Living inventory of what `@tgoliveira/outpost` ships today. Update this file
> when exports, routes, admin UI, workers, or published artifacts change.
> See [contributing.md](./contributing.md).

Package: `@tgoliveira/outpost` · current version in [`package.json`](../package.json)

## npm subpath exports

| Import | Purpose |
|---|---|
| `@tgoliveira/outpost` | `createOutpost`, `Outpost` client, domain types, use cases, `createAgentActionFacade` |
| `@tgoliveira/outpost/adapters` | Email providers (Resend, SMTP/Mailpit, Fake), encryptors, HMAC, rate limiters, logger, telemetry, template renderer |
| `@tgoliveira/outpost/drizzle` | `outpostSchema`, Drizzle repositories, `createDrizzleSendScope`, `createDrizzleAgentScope`, `OutpostDb` |
| `@tgoliveira/outpost/next` | `OutpostRouter` — Fetch-based HTTP handlers for App Router |
| `@tgoliveira/outpost/admin` | `createOutpostAdmin()` — lazy admin route handlers |
| `@tgoliveira/outpost/react` | Admin UI pages (`AdminPanelPage`, `AdminQueuePage`, `AdminConfigPage`, `AdminObservabilityPage`) |
| `@tgoliveira/outpost/react/client` | Client-only React entry (islands) |
| `@tgoliveira/outpost/styles.css` | Tailwind v4 scan target for admin UI |
| `@tgoliveira/outpost/workers` | `SendWorker`, `RetentionWorker` |
| `@tgoliveira/outpost/testing` | In-memory repos, `InMemoryAgentActionRepository`, `FakeEmailProvider`, `FakeClock`, test helpers |
| `@tgoliveira/outpost/agent-mcp` | `createAgentServer` for a trusted stdio host. Import only. Requires the optional peer `@modelcontextprotocol/server@2.4.0` and Node.js 20 or newer. |

Published tarball includes: `dist/`, `styles.css`, `README.md`, `AGENTS.md`, `LICENSE`, `agent-mcp/cli.mjs`, `agent-mcp/server.mjs`, `agent-mcp/contract.mjs`. The bin is `outpost-agent-mcp` (`agent-mcp/cli.mjs`).

## HTTP API (`OutpostRouter` / `@tgoliveira/outpost/next`)

Base path in docs: `/api/outpost` (host app chooses the prefix).

| Method | Path | Scope | Notes |
|---|---|---|---|
| `POST` | `/messages` | `messages:send` | Enqueue (202 / 200 deduped) |
| `GET` | `/messages` | `messages:read` | List with filters |
| `GET` | `/messages/:id` | `messages:read` | Single message view. Body and recipient address are omitted. Subject, metadata, and last error stay in the clear. |
| `POST` | `/messages/:id/replay` | `messages:replay` | DLQ replay |
| `POST` | `/suppressions` | `suppressions:write` | Add suppression |
| `GET` | `/suppressions/:hash` | `suppressions:read` | Check by recipient HMAC |
| `DELETE` | `/suppressions/:hash` | `suppressions:write` | Remove suppression |
| `POST` | `/webhooks/:provider` | *(signature)* | Provider webhook sink — no API key |

Auth: `Authorization: Bearer opk_...` or `x-outpost-key` (except webhooks).
Details: [api.md](./api.md), [nextjs.md](./nextjs.md).

## Admin API (`@tgoliveira/outpost/admin`)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/admin/queue` | Queue listing / filters |
| `POST` | `/admin/worker/send` | Manual send-worker tick |
| `GET` | `/admin/config` | Listed config. Non-secret keys resolve admin → env → default. Secret values are masked. POST of a secret key is refused. An older secret row, if one remains, is listed as admin until deleted; `resolveValue` does not return it. |
| `POST` | `/admin/config` | Set a non-secret override. A secret key is refused. |
| `DELETE` | `/admin/config` | Clear override |
| `GET` | `/admin/observability` | Queue depth, last worker run, OTel catalog |
| `GET` | `/admin/audit?messageId=` | Append-only audit timeline for one message |

Protected by host-provided `requireAdmin`. See [admin.md](./admin.md).

## Admin UI pages (`@tgoliveira/outpost/react`)

| Component | Typical route | Purpose |
|---|---|---|
| `AdminPanelPage` | `/admin` | Overview |
| `AdminQueuePage` | `/admin/queue` | Queue, pipeline config summary, last error, audit trail, run worker |
| `AdminConfigPage` | `/admin/config` | Vault/env overrides; exclusive loading, ready, and retryable error states prevent unavailable data from appearing as an empty configuration |
| `AdminObservabilityPage` | `/admin/observability` | Metrics / depth |

## Workers (`@tgoliveira/outpost/workers`)

| Worker | Role |
|---|---|
| `SendWorker` | Poll outbox, claim rows, dispatch via `EmailProvider` |
| `RetentionWorker` | Redact PII on terminal email rows past the retention window, delete webhook rows older than that cutoff, and redact expired inbox envelopes when an agent repository is configured. |

Host runs long-lived loops (`send_worker.start()`) or cron ticks (`tickSend()`).
See [workers.md](./workers.md).

## Email providers (v1 transport)

| Provider | Webhooks | Notes |
|---|---|---|
| Resend | Yes | Production default; provenance-friendly |
| SMTP / Mailpit | No | An accepted message stops at `sent`. A permanent rejection moves the row to `failed` and does not add a suppression. |
| Fake | No | Tests only — never in production |

## Database (Drizzle)

Tables via `outpostSchema`: outbox messages, suppressions, audit log, API keys,
webhook events (nullable `provider_event_id`, nullable `verified_at`, nullable
`disposition`, and a non-unique index on `(provider, provider_event_id)` from
the `0002` migration), admin config overrides (`0001` migration), optional
`outpost_agent_actions` and `outpost_inbox_messages`. Inbox `body_sealed` is
an authenticated envelope with `expires_at`. `drizzle/0003_agent_actions.sql`
and `drizzle/meta/0003_snapshot.json` are in the git tag. They are not in the
npm tarball. Generate the tables from the published
`@tgoliveira/outpost/drizzle` schema, or apply that SQL after `0002`. An
existing email database does not need `0003` until it uses agent actions. See
[database.md](./database.md).

The published package includes the stdio launcher as the `outpost-agent-mcp`
bin and the `@tgoliveira/outpost/agent-mcp` import. Those files are
`agent-mcp/cli.mjs`, `server.mjs`, and `contract.mjs`. Tests, fixtures, and
the private package manifest are not published. A normal install does not
include the SDK:

```bash
npm i @tgoliveira/outpost @modelcontextprotocol/server@2.4.0
outpost-agent-mcp --host-module "$PWD/host.mjs"
```

`@modelcontextprotocol/server@2.4.0` is an optional peer. The launcher
requires Node.js 20 or newer and a trusted host. The model cannot pass
tenant, recipient, or body. A synthetic ML-KEM-768 outbox and inbox
reproduction lives in
[`examples/ml-kem-mcp`](./examples/ml-kem-mcp/README.md). It is not in the
npm tarball and needs Node.js 24.7 or newer for the native KEM. Repo-local
details remain in
[`private/agent-mcp/README.md`](../private/agent-mcp/README.md).

## Programmatic client highlights

`Outpost` methods: `send`, `get`, `list`, `replay`, `suppress` / `unsuppress` /
`isSuppressed`, `keys.create` / `keys.revoke`, `webhook`, `tickSend`,
`migrateSeals`, `send_worker` / `retention_worker` controls. See [api.md](./api.md).

`createOutpost` encryption modes: `none` (default, `alg: "plain"` base64),
`symmetric`, `asymmetric`, opt-in `ml-kem-768`
(`activeKeyId`, `encapsulationKey`, optional `decapsulationKeys`), and a
bring-your-own `{ sealEncryptor, openEncryptor }` pair. `ml-kem-768` needs
`crypto.encapsulate` and `crypto.decapsulate` (Node.js 24.7.0 or newer) and
does not add a package dependency or a SQL column. `engines` stays
`>=18.17.0`. Admin config POST still refuses a secret key and does not
switch this mode. `get` / `list` still omit body and address. New webhook
rows still omit the recipient. Retention still redacts both sealed columns
to `{ alg: "redacted", ciphertext: "" }`.

This inventory is the intended surface of the local change. It does not
claim the quality session or a release.

## CI / release tooling (repo only — not published)

| Script / workflow | Role |
|---|---|
| `npm run validate` | Pre-PR and pre-publish gate |
| `npm run audit:security` | Core gate: `npm audit --omit=dev --audit-level=high`. `high` is the exit threshold and does not filter the report. PR and `main` CI run it on Node 20 after `validate`. The production dependency is `zod` 4.6.7, which is not a package export. |
| `npm run audit:security:integrations` | Node 24 profile. Temporary lock of `zod` plus the seven optional peers at the exact versions in `package-lock.json`, including `@modelcontextprotocol/server@2.4.0`, audited with `--package-lock-only`. Does not materialize `node_modules`. |
| `.github/workflows/ci.yml` | PR + push to `main` validation |
| `.github/workflows/publish.yml` | **Manual** npm publish + tag + GitHub Release |

## Hosted Server pilot

The private portal adds GET /api/live (process only) and POST /api/recovery
(disabled by default, signed queue callbacks only). See the
[isolated recovery pilot](idle/README.md). No SDK route or export changes.
