# AGENTS.md — using `@tgoliveira/outpost`

> This file is written for AI coding agents (and humans) integrating Outpost into
> an application. It is the fastest path from "I need to send transactional
> email reliably" to working code. Read this top-to-bottom once; then jump to the
> task recipe you need.

## What Outpost is (and is not)

Outpost is a **transactional outbox with a pluggable transport layer**. Email is
the only provider transport in v1. Optional agent actions may also store an
in-app inbox. That inbox body is an authenticated envelope from the existing
encryptors. `{ mode: "none" }` still sends email and is rejected for an inbox
write. Inbox retention defaults to 30 days. A stdio MCP process is a trusted
host and does not receive the inbox open key. It is an opt-in bin,
`outpost-agent-mcp`, plus the `@tgoliveira/outpost/agent-mcp` import. A normal
install does not include `@modelcontextprotocol/server`. The launcher requires
Node.js 20 or newer and a trusted host module. The package itself stays on
Node.js >=18.17.0.
It is **not** an email client and **not** a marketing
platform. Its job is to guarantee a message is **persisted before it is sent**,
**deduplicated on the idempotency key**, **auditable**, **lifecycle-tracked** via provider
webhooks, **reputation-safe** (suppression list), and **provider-agnostic**
(swap Resend ↔ SMTP ↔ SES without touching your code).

If you only need "fire an email", a raw provider SDK is simpler. Reach for
Outpost when losing or duplicating a message is unacceptable (receipts, password
resets, invoices) and you need an audit trail + delivery tracking.

## The one mental model you need

```
your app ──outpost.send()──▶ [outbox table]  (persisted FIRST, state=queued)
                                   │
                      SendWorker polls & claims (FOR UPDATE SKIP LOCKED)
                                   │  suppression (stored HMAC) → decrypt → sanitize → validate → rate-limit
                                   ▼
                            EmailProvider.send()  → state=sent
                                   │
                  provider webhook (verified) → delivered | bounced | complained
                                   │
                       hard bounce / complaint ──▶ suppression list
```

Three rules that explain almost every design choice:

1. **Persist before dispatch.** `send()` writes a row, then returns. Nothing is
   sent synchronously. A separate worker sends it later by polling. (No queue is
   written at ingestion — that would risk a dual-write inconsistency.)
2. **The DB is the source of truth.** State lives in Postgres. Workers are
   stateless loops over it. You can run many workers. Row claiming keeps one
   worker on a live row. A stale lease can still call the provider again.
3. **PII is encrypted at rest and matched by HMAC.** The recipient and body are
   sealed; suppression/idempotency-by-recipient use a keyed HMAC of the address,
   never plaintext.

## Install

```bash
npm i @tgoliveira/outpost
# peer deps you actually use:
npm i drizzle-orm                      # if using the Postgres adapter
npm i nodemailer                       # if using the SMTP/Mailpit provider
npm i @opentelemetry/api               # only if enabling OTel telemetry
npm i @modelcontextprotocol/server@2.4.0  # only for the opt-in stdio MCP launcher
```

Requires Node ≥ 18.17 (uses global `fetch` and the Web `Request`/`Response`).
The MCP launcher requires Node ≥ 20 and a trusted host. It does not open a
port. Install the SDK only when you launch it:

```bash
npm i @tgoliveira/outpost @modelcontextprotocol/server@2.4.0
outpost-agent-mcp --host-module "$PWD/host.mjs"
```

`host.mjs` must be an absolute path and default-export the host factory. The
model cannot pass tenant, recipient, or body. Migration `0003` is not in the
tarball. Generate it from the published Drizzle schema, or apply the copy in
the git tag at `drizzle/0003_agent_actions.sql`. See
[docs/database.md](./docs/database.md#upgrading-an-existing-database) and
[docs/api.md](./docs/api.md#opt-in-stdio-mcp). The git checkout includes a
synthetic reproduction at [docs/examples/ml-kem-mcp](./docs/examples/ml-kem-mcp/README.md).
It is not in the published tarball. It uses two ML-KEM-768 key pairs: the
outbox public key on the stdio host and the matching private key only on the
worker, and a different inbox pair whose private key stays on the authorized
reader.

## Entry points (subpath exports)

| Import from | What you get |
|---|---|
| `@tgoliveira/outpost` | `createOutpost`, the `Outpost` client, domain types, ports, use cases |
| `@tgoliveira/outpost/adapters` | Providers (Resend/SMTP/Fake), encryptors, HMAC hasher, rate limiters, logger, telemetry, template renderer |
| `@tgoliveira/outpost/drizzle` | `outpostSchema`, `DrizzleOutboxRepository` & friends, `OutpostDb` type |
| `@tgoliveira/outpost/next` | `OutpostRouter` — Fetch-based HTTP handlers for the Next.js App Router |
| `@tgoliveira/outpost/admin` | Admin route handlers and services |
| `@tgoliveira/outpost/react` | Admin UI pages |
| `@tgoliveira/outpost/react/client` | Client entry for the admin UI |
| `@tgoliveira/outpost/styles.css` | Admin UI stylesheet |
| `@tgoliveira/outpost/workers` | `SendWorker`, `RetentionWorker` |
| `@tgoliveira/outpost/testing` | In-memory repos, `FakeEmailProvider`, `FakeClock`, `inMemoryRepositories()` |
| `@tgoliveira/outpost/agent-mcp` | Opt-in stdio server factory. Needs Node ≥ 20, a trusted host, and optional peer `@modelcontextprotocol/server@2.4.0`. The bin is `outpost-agent-mcp`. |

## Minimal working example (zero infra — for tests / prototypes)

```ts
import { createOutpost } from "@tgoliveira/outpost";
import { inMemoryRepositories, FakeEmailProvider } from "@tgoliveira/outpost/testing";

const outpost = createOutpost({
  repositories: inMemoryRepositories(),
  providers: [new FakeEmailProvider()],
  recipientHmacKey: "a-key-with-at-least-16-bytes-of-entropy",
});

await outpost.send({
  idempotencyKey: "welcome-user-42",   // REQUIRED — dedupes retries
  to: "user@example.com",
  subject: "Welcome",
  html: "<h1>Hi!</h1>",
});

await outpost.tickSend();              // run one send-worker cycle
```

## Production wiring (Postgres + Resend)

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { createOutpost } from "@tgoliveira/outpost";
import {
  outpostSchema,
  DrizzleOutboxRepository,
  DrizzleSuppressionRepository,
  DrizzleAuditRepository,
  DrizzleApiKeyRepository,
  DrizzleWebhookEventRepository,
} from "@tgoliveira/outpost/drizzle";
import { ResendEmailProvider } from "@tgoliveira/outpost/adapters";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema: outpostSchema });

export const outpost = createOutpost({
  repositories: {
    outbox: new DrizzleOutboxRepository(db),
    suppressions: new DrizzleSuppressionRepository(db),
    audit: new DrizzleAuditRepository(db),
    apiKeys: new DrizzleApiKeyRepository(db),
    webhookEvents: new DrizzleWebhookEventRepository(db),
  },
  providers: [
    new ResendEmailProvider({
      apiKey: process.env.RESEND_API_KEY!,
      from: "Acme <no-reply@acme.com>",
      webhookSecret: process.env.RESEND_WEBHOOK_SECRET!,
    }),
  ],
  recipientHmacKey: process.env.OUTPOST_HMAC_KEY!,   // from your secret manager
  rateLimits: {
    global: { max: 100, windowMs: 1000 },
    perRecipientDomain: { max: 10, windowMs: 1000 },
  },
});
```

Then run the migration (see `docs/database.md`) and start a worker (see below).

## Task recipes

### Send a templated message
```ts
import { InMemoryTemplateRenderer } from "@tgoliveira/outpost/adapters";
const templates = new InMemoryTemplateRenderer([
  { id: "receipt", version: 1, subject: "Receipt {{order}}", html: "<p>Total: {{total}}</p>" },
]);
// pass `templates` to createOutpost, then:
await outpost.send({
  idempotencyKey: "order-1234-receipt",
  to: "customer@example.com",
  template: { id: "receipt", version: 1, vars: { order: "1234", total: "$9.99" } },
});
```
Template variables are HTML-escaped automatically.

### Run the send worker
- **Long-running process** (a worker dyno/container):
  ```ts
  outpost.send_worker.start();   // poll loop; outpost.send_worker.stop() to halt
  ```
- **Serverless / cron** (e.g. Vercel Cron hitting a route every minute):
  ```ts
  export async function GET() { const r = await outpost.tickSend(); return Response.json(r); }
  ```

### Expose the HTTP API in Next.js (App Router)
```ts
// app/api/outpost/messages/route.ts
import { OutpostRouter } from "@tgoliveira/outpost/next";
import { outpost } from "@/lib/outpost";
const router = new OutpostRouter(outpost);
export const POST = (req: Request) => router.enqueue(req);  // scope: messages:send
export const GET  = (req: Request) => router.list(req);     // scope: messages:read
```
Full route table in `docs/nextjs.md`. Every endpoint needs an API key
(`Authorization: Bearer opk_...`) except the webhook sink.

### Receive provider webhooks
```ts
// app/api/outpost/webhooks/[provider]/route.ts
export async function POST(req: Request, { params }: { params: { provider: string } }) {
  return new OutpostRouter(outpost).webhook(req, params.provider);
}
```
The handler reads the **raw body** and verifies the provider signature before
trusting anything. Configure `webhookSecret` on the provider.

### Manage API keys
```ts
const { secret } = await outpost.keys.create({ label: "ci", scopes: ["messages:send"] });
// `secret` is shown ONCE — store it now, it is never recoverable.
await outpost.keys.revoke(keyId);   // takes effect immediately
```

### Manage the suppression list
```ts
await outpost.suppress("user@example.com", "unsubscribe");
await outpost.isSuppressed("user@example.com");  // true
await outpost.unsuppress("user@example.com");
```

### Inspect / replay a dead-lettered message
```ts
const msg = await outpost.get(id);          // { state: "failed", lastError, attempts, ... }
await outpost.replay(id);                    // re-enqueue from the DLQ
```

### Turn on encryption at rest
See `docs/security.md` and ADR `docs/adr/0010-ml-kem-768-at-rest.md`.
The default stays `{ mode: "none" }`: `alg: "plain"` is base64 of the UTF-8
body, not a cipher. Quick reference:
- `encryption: { mode: "symmetric", key: <base64 32 bytes> }` — one key, simplest.
- `encryption: { mode: "asymmetric", publicKey, privateKey }` — least-privilege
  split (web tier seals with public key, worker opens with private key). Omit
  `privateKey` in the web tier so it physically cannot read bodies back.
- `encryption: { mode: "ml-kem-768", activeKeyId, encapsulationKey, decapsulationKeys? }`
  — opt-in only. Suite `ml-kem-768-hkdf-sha256-aes-256-gcm`, `pqVersion: 1`,
  `kemCiphertext` on the existing JSONB. No new SQL and no new crypto
  dependency. `engines` stays `>=18.17.0`. The process needs
  `crypto.encapsulate` and `crypto.decapsulate` (Node.js 24.7.0 or newer) or
  `createOutpost` throws `ml-kem-768 is not available in this runtime` before
  insert and does not store `plain`. Omit `decapsulationKeys`, or pass `[]`,
  on the web tier. Both are seal-only. A non-empty keyring must include the
  private key for `activeKeyId`, and that private key must match the
  encapsulation key. Ids that are only whitespace are rejected. Do not put
  `sealEncryptor` or `openEncryptor` on the same object as
  `mode: "ml-kem-768"`. One `activeKeyId` seals. Rotation replaces that id
  and the encapsulation key and keeps the matching private key; the retired
  private key stays on the worker keyring, opens that `keyId`, and does not
  seal. The strict opener does not open `plain`, AES, or RSA.
- Bring-your-own KMS: pass `{ sealEncryptor, openEncryptor }` implementing the
  `Encryptor` port. During an explicit transition, the opener may select a
  legacy reader by `alg`. A `symmetric` or `asymmetric` process does not
  open the new suite.
- `outpost.migrateSeals({ activeKeyId, legacyOpeners, afterId, batchSize })`
  is the only reseal. Signature, page counts, legacy readers, and the
  missing-port error are in [docs/api.md](./docs/api.md#migratesealsinput).
  `batchSize` defaults to 50 and caps at 100. Repeat with `afterId` until
  `done`. A row already on the active suite is skipped only after both
  seals authenticate. After a successful compare-and-swap, an audit failure
  increments `auditFailed` and still increments `migrated`. `send` and
  `tickSend` do not migrate. A strict worker does not deliver a legacy row:
  opening fails, both seals stay, and nothing is sent. Back
  up the database (WAL or PITR included) and store keys outside that backup
  before the first page. Stop the send worker. Point dispatch at the strict
  opener only after a clean pass. Restoring an older backup returns
  classical envelopes. A mid-migration backup is mixed and can be resumed.
- Subject, metadata, `lastError`, state, timestamps, provider, the
  idempotency key, and the recipient HMAC stay in the clear. The provider
  still receives the address and the body. A backup from before that row's
  reseal is not covered by the new suite. AES and RSA keep their historical
  unbound-envelope behavior. That is not the ML-KEM guarantee.

```ts
createOutpost({
  /* repositories, providers, recipientHmacKey, … */
  encryption: {
    mode: "ml-kem-768",
    activeKeyId: "pq-2026-12",
    encapsulationKey, // public SPKI / KeyObject; required
    decapsulationKeys: [
      // worker only; omit this array on the web tier
      { keyId: "pq-2026-11", privateKey: retiredPrivateKey },
      { keyId: "pq-2026-12", privateKey: activePrivateKey },
    ],
  },
});
```

## Upgrading from 1.x

2.0 keeps the same entry points. Before you deploy it over a 1.2.2 database,
apply the webhook migration and check the integrator behavior below. The
detailed release notes stay in `CHANGELOG.md`.

### Database

Generate a new migration from `outpostSchema` and apply it before this version
writes webhook rows. In the git repository, that change is
`drizzle/0002_webhook_event_identity.sql`. It adds nullable
`provider_event_id`, `verified_at`, and `disposition` on
`outpost_webhook_events`, and a non-unique index
`outpost_webhook_provider_event_id_idx` on `(provider, provider_event_id)`.
It does not rewrite outbox rows, seals, or suppression HMACs. See
[docs/database.md](./docs/database.md#upgrading-an-existing-database).

Envelopes stored without a `bound` field, including `alg: "plain"`, still
open. New AES-GCM and hybrid envelopes are authenticated to the message id
and the column (`recipient` or `body`).

### Behavior that affects integrators

- Install `drizzle-orm` when you use `@tgoliveira/outpost/drizzle`. It is an
  optional peer. The adapters entry does not import it. A TypeScript consumer
  needs `@types/node` because published types use `Buffer`.
- A custom `OutboxRepository` must implement `updateStateWhileSending`.
  Dispatch throws before it calls the provider when that method is missing.
  The shipped Drizzle and in-memory repositories implement it.
  `staleSendingLeaseMs` still defaults to `300000`.
- A custom outbox used for retention must implement `redactBatchIfEligible`
  and `deleteBatchIfEligible`. Purge throws before it writes when either is
  missing. `redactBatch` and `deleteBatch` remain id-only, and retention does
  not call them.
- A custom webhook repository without `deleteOlderThan` keeps its webhook
  rows. The outbox purge still runs. With the shipped repository, webhook
  rows of every disposition whose `receivedAt` is strictly before the cutoff
  are deleted. New webhook rows store a null recipient.
- `list` caps `limit` at 100. The default stays 50. A non-finite or
  non-positive value uses that default.
- A message view omits the body and the recipient address. Subject, metadata,
  and last error stay in the clear.
- Replay and requeue clear the provider message id. `queued` does not move
  to `failed`.
- A verified lifecycle webhook whose timestamp is more than five minutes from
  the clock is rejected and not stored. A repeated provider event does not
  change state or append the lifecycle audit twice.
- Signed Resend events `email.sent`, `email.clicked`, and
  `email.delivery_delayed` return HTTP 200 with `note: "ignored"`. They do
  not change state or store a webhook row. A bad signature is still 401.
- A permanent provider failure (`errorClass: "permanent"` and
  `code: "provider_permanent"`) is dead-lettered on the first dispatch. A
  transient pair (`provider_transient`) still retries. Class identity across
  package entries is not required.
- SMTP with `auth` requires `secure: true`. Mailpit without `auth` can omit
  TLS. `transportOptions` cannot replace `host`, `port`, `secure`, or `auth`,
  and cannot set `tls.rejectUnauthorized` to false or pass a truthy `url` or
  `service`.
- Admin config POST refuses a key marked secret and does not store it.
- The shipped rate limiter does not consume a token from a scope that still
  had budget when another configured scope refuses the send.

## Hard rules / gotchas (read before you ship)

- **`idempotencyKey` is required and is your dedupe key.** Derive it from the
  business event (`order-1234-receipt`), not a random UUID, or retries duplicate.
- **`send()` does not send.** It enqueues. A worker must be running (loop or
  cron) or nothing leaves the building.
- **SMTP has no webhooks.** An accepted message stops at `sent`. A permanent
  SMTP rejection moves the row to `failed` and does not add a suppression.
  There is no `delivered`, `bounced`, or `complained` from SMTP. Use
  Resend/SES/SendGrid for delivery tracking.
- **`recipientHmacKey` is mandatory and must be stable.** Changing it orphans
  every existing suppression entry and breaks recipient lookups. Keep it in a
  secret manager, never in the DB.
- **Encryption at rest is NOT end-to-end.** The provider receives readable
  content. Outpost protects sealed columns in the database. It does not
  protect the hop to the provider, what the provider stores, subject,
  metadata, `lastError`, or the recipient HMAC. A backup, WAL, or replica
  from before a row is resealed still has that row's previous envelope.
  `mode: "ml-kem-768"` is opt-in. Rows left on `plain`, AES, or RSA stay
  on those algorithms until `migrateSeals`. Unbound AES envelopes still
  open on the legacy reader. That open is not the new mode's guarantee.
- **The retention worker redacts outbox PII by default**, it does not delete
  those rows: PII columns are wiped, the audit row survives. Outbox redaction
  is limited to terminal rows past the webhook window. Webhook rows of every
  disposition older than that same cutoff are deleted. A new webhook row does
  not store the recipient address.
- **Delivery semantics.** Enqueue is deduped on `idempotencyKey`. The
  suppression check on the stored HMAC sits before decrypt. A dispatch
  write leaves `sending` only while the row's `updatedAt` is still the one
  returned by that claim. A worker whose claim is stale does not change the
  row, including when an audit write fails after the row is already `sent`.
  A `sending` row past the lease (`createOutpost({ staleSendingLeaseMs })`,
  default `300000`) can be claimed again, and the provider can be called again.
  Resend is given the message id as `Idempotency-Key`. SMTP has no such key, so
  a lost lease can deliver twice. Keep the lease longer than a real dispatch.
- **Never use `FakeEmailProvider` or `inMemoryRepositories()` in production** —
  they hold everything in RAM and verify nothing.
- **API keys are shown once.** Only a hash is stored; there is no "reveal key".

## Where to look in the source (Clean Architecture, deps point inward)

| Layer | Path | Rule |
|---|---|---|
| Domain (pure) | `src/domain/` | No imports outward. Entities, lifecycle state machine, errors. |
| Ports (interfaces) | `src/ports/` | Imports domain only. The seams to implement. |
| Application (use cases) | `src/application/` | Imports domain + ports. Orchestration + pipeline. |
| Adapters (concrete) | `src/adapters/` | Implement ports. Providers, Drizzle, crypto, rate-limit, OTel. |
| HTTP / Client / Workers | `src/http`, `src/client`, `src/workers` | Edge wiring. |
| Composition root | `src/create-outpost.ts` | The ONLY place adapters are assembled. |

To **add a provider**: implement `EmailProvider` (`src/ports/email-provider.ts`),
pass it in `providers: [...]`. Nothing in the core changes.

To **swap storage**: implement the repository ports
(`src/ports/repositories.ts`). The Drizzle adapter is one implementation.

## Developing Outpost (agents working in this repo)

The sections above tell an application how to **use** Outpost. This section is
for agents **changing** this repository. One primary Grok Build conversation is
the engineering orchestrator. Do not add an orchestration framework, a custom
task engine, or a second documentation tree.

### Context

- Product shape and ADRs: `docs/architecture.md`, `docs/adr/`, `docs/tdr.md`.
  Code and tests are the current behavior. ADRs and the design record are the
  intended behavior. When they disagree, say so and escalate. Do not treat a
  proposal as an approved requirement.
- Open work and lessons: `docs/backlog.md`, `docs/engineering-memory.md`.
- Detailed discovery evidence stays outside this repo, under the local
  discovery workspace. Do not copy credentials, raw logs, or exploit detail
  into git.

### Commands

CI and the discovery baseline use Node 20. The machine default may differ.
Run `npm run validate` with Node 20 (`fnm exec --using=20 -- npm run validate`
when fnm is installed). `npm test` is the source-graph suite. `npm run lint`
is `tsc --noEmit`. A change that can ship must also be checked on the built
package (`npm run build`, then a local `npm pack` install). See
`.agents/skills/artifact-validation/SKILL.md`. Do not publish.

### Delegation

Simple, local edits stay in the primary conversation. For cross-cutting,
security, provider, or release-sensitive work, delegate to the project
subagents in `.cursor/agents/`. Specialists:

| Agent | Use |
|---|---|
| `architect` | Read-only design and invariant analysis |
| `core-engineer` | Domain, application, and worker behavior |
| `security-engineer` | Read-only review, or an explicitly assigned security change |
| `integration-engineer` | Providers, webhooks, HTTP, Next.js, admin UI |
| `platform-engineer` | Package, CI proposal, release process. Do not dispatch publish |
| `quality-engineer` | Tests and coverage, including `test/post-quantum.test.ts` and the repository cases. Writing those files is not a finished run. Does not rewrite the implementation it is checking. |
| `technical-reviewer` | Read-only review of a finished change, including docs, links, and acceptance evidence |

Give each subagent the task, the allowed paths, and the acceptance check.
Do not give two agents write access to the same files. Parallelize only
independent paths. Use a separate isolated copy only when concurrent edits
would otherwise collide. `model: inherit` means the parent model. It is not
proof of which model ran. Use Grok 4.7. If a delegation would select another
model, stop and report that.

Skills in `.agents/skills/` are procedures, not permissions. `implement-task`
is the default workflow for a product change. Load a skill by name when its
description matches. Do not auto-load every skill for a one-file edit.

Documentation stays with the change. The orchestrator makes sure it happens
and assigns the files. The agent that implements the change updates the docs
that change made false. The `technical-reviewer` is the independent reader
of the docs: it audits the claims, the links, and the gaps, and it reports
them before the task is done. Writing a doc, a test, or a plan is not
evidence. The session that owns the change presents each approved acceptance
criterion with the scenario, the command, and the observed result, and it
states what was not run and what that evidence does not cover. Do not mark
a criterion green from this file. Consult the `architect` when the change
touches a contract or an ADR. A pull request maps each approved acceptance
criterion to the scenario, the command, and the observed result, and states
the limits of that evidence.

### Human approval

Ask the human before architectural changes, new security or privacy behavior,
public API or package-export changes, dependency changes, CI or release
changes, and any commit, push, pull request, or publish. Branch creation
follows `docs/contributing.md`. Commits and pull requests happen only when
asked.

### Learning

After a verified surprise (a test that passed in source and failed in `dist/`,
a doc that contradicts code), add a short lesson to `docs/engineering-memory.md`
when the human agrees. Do not record session ids, host paths, or secrets there.

`.cursor/` and `.agents/` are not in the npm `files` list. `AGENTS.md` is
published. Keep consumer instructions accurate and keep private evidence out
of this file.

## Contributing to this repo (agents & humans)

If you are **changing Outpost itself** (not integrating it), read these before
you branch:

- [docs/contributing.md](./docs/contributing.md) — branch/PR workflow, Conventional
  Commits, pre-PR checklist, changelog rules
- [docs/publishing.md](./docs/publishing.md) — **manual-only** npm releases (never
  automatic; user must dispatch the workflow)
- [docs/CURRENT_PRODUCT_SURFACE.md](./docs/CURRENT_PRODUCT_SURFACE.md) — exports,
  routes, and admin UI inventory (update when the surface changes)
- [CHANGELOG.md](./CHANGELOG.md) — note user-visible changes under
  `## [Unreleased]`
- [docs/repo-settings.md](./docs/repo-settings.md) — GitHub branch protection
  and `npmjs` environment
- [docs/backlog.md](./docs/backlog.md) — open product work. Current behavior is not a promise to change it
- [docs/engineering-memory.md](./docs/engineering-memory.md) — verified lessons
- [.cursor/agents/](./.cursor/agents/) — project subagents
- [.agents/skills/](./.agents/skills/) — task skills
- [.cursor/rules/](./.cursor/rules/) — Cursor guardrails when present

Hard rules: branch from `main` with `feature/`/`fix/`/`docs/`/`chore/` prefixes;
no direct commits or pushes to `main` unless the user explicitly asks; commits and
PRs only when the user asks; never run the publish workflow without explicit
approval.

## Verifying your integration

```bash
npm test          # runs the in-memory end-to-end suite (no infra needed)
```
The suite in `test/outpost.test.ts` is also the best worked example of every
flow: ingestion, idempotency, dispatch, retry/DLQ, webhooks, suppression,
encryption round-trips, retention, and auth.
