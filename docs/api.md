# API reference

> The programmatic `Outpost` client and the Fetch-based HTTP API (`OutpostRouter`), with signatures, scopes, and request/response shapes.

There are two ways to drive Outpost. Server-side code in the same app calls the
**programmatic client** directly. Cross-service callers go through the **HTTP
API**, whose handlers call the exact same use cases under the hood.

---

## (a) Programmatic API

`createOutpost(options)` returns an `Outpost` instance. Its methods:

### `send(input, opts?)`

Enqueue a message (persist-then-queue). Idempotent on `idempotencyKey`. Does
**not** send — a worker dispatches it later.

```ts
send(input: EnqueueInput, opts?: { actor?: string }): Promise<EnqueueResult>
```

`EnqueueInput`:

| Field | Type | Notes |
|---|---|---|
| `idempotencyKey` | `string` | **Required.** Dedupe key — derive from the business event, not a random UUID. |
| `to` | `string` | Recipient address. |
| `template?` | `{ id: string; version?: number; vars: Record<string, unknown> }` | Render via the configured `TemplateRenderer`. Either `template` OR `subject` is required. |
| `subject?` | `string` | Overrides a template's subject if both are present. |
| `html?` / `text?` | `string` | Raw body (at least one of html/text non-empty). |
| `provider?` | `string` | Override the default provider for this message. |
| `metadata?` | `Record<string, unknown>` | Clear, queryable. **Never put PII here.** `outpostManagedEmail` is reserved. `send()` and HTTP `POST /messages` reject it. |
| `scheduledFor?` | `Date` | Phase 2 scheduling; the worker won't claim it until then. |

`EnqueueResult`: `{ id, state, idempotencyKey, deduplicated }`. `deduplicated` is
`true` when an existing message with the same key was returned, including when
a Postgres insert loses `outpost_outbox_idempotency_key_uq`.

```ts
const r = await outpost.send({
  idempotencyKey: "order-1234-receipt",
  to: "customer@example.com",
  subject: "Your receipt",
  html: "<p>Thanks!</p>",
});
// { id: "…", state: "queued", idempotencyKey: "order-1234-receipt", deduplicated: false }
```

### `sendWithin(input, scope, opts?)`

Same enqueue as `send`: persist `queued`, return `EnqueueResult`, do not call
the provider. `createOutpost` and `send` are unchanged. Clock, encryptor,
hasher, rate limiter, templates, and the rest of the client config stay on
this instance. The worker (`tickSend` or the poll loop) stays outside the
host transaction and runs after commit.

```ts
sendWithin(
  input: EnqueueInput,
  scope: EnqueuePersistenceScope,
  opts?: { actor?: string; managedActionId?: string },
): Promise<EnqueueResult>
```

`opts.managedActionId` is the host binding for one agent action the caller just
created. It is the only way to store `metadata.outpostManagedEmail`. A reserved
key already present on `input.metadata` is still rejected. `send()` and
`sendWithin` also reject an idempotency key in the `opact1.` namespace.
`send()` has no `managedActionId` option. Dispatch updates that action only
when the same write still sees this outbox id, the canonical occurrence, and a
state that this transition allows.

`EnqueuePersistenceScope` is exported from `@tgoliveira/outpost`:

```ts
interface EnqueuePersistenceScope {
  readonly outbox: OutboxRepository;
  readonly suppressions: SuppressionRepository;
  readonly audit: AuditRepository;
}
```

`scope` is required. All three ports are required. There is no fallback to
the repositories on the root client. A missing port throws
`sendWithin requires outbox, suppressions, and audit on the explicit scope`
before enqueue. The caller builds only `DrizzleOutboxRepository`,
`DrizzleSuppressionRepository`, and `DrizzleAuditRepository` on the host
transaction handle and passes them in.

Atomicity is the host transaction only when those three ports share that
handle. A nested Drizzle `db.transaction()` on that handle is a savepoint.
Outpost still only enqueues. It does not promise synchronous effects outside
that transaction, and it does not roll back application quota or other
caller-side side effects. A custom adapter or other integration must give
the three ports the same consistency the caller needs. Ports on different
handles are not one commit.

```ts
import {
  DrizzleAuditRepository,
  DrizzleOutboxRepository,
  DrizzleSuppressionRepository,
} from "@tgoliveira/outpost/drizzle";

await db.transaction(async (tx) => {
  await tx.update(tickets).set({ state: "closed" }).where(eq(tickets.id, ticketId));
  await outpost.sendWithin(
    {
      idempotencyKey: `support-agent:ticket-confirmation:1:${ticketId}`,
      to: "agent-notify@example.test",
      template: { id: "ticket-confirmation", version: 1, vars: { ticketId } },
    },
    {
      outbox: new DrizzleOutboxRepository(tx),
      suppressions: new DrizzleSuppressionRepository(tx),
      audit: new DrizzleAuditRepository(tx),
    },
  );
});
await outpost.tickSend();
```

### `get(id)`

Fetch a message's lifecycle and metadata. The view omits the decrypted body
and recipient address. `subject`, `metadata`, and `lastError` are in the clear,
and `lastError` can include provider response text. Throws `NotFoundError` if
missing.

```ts
get(id: string): Promise<MessageView>
```

`MessageView` fields: `id`, `idempotencyKey`, `state`, `recipientHmac`, `subject`,
`provider`, `templateId`, `templateVersion`, `metadata`, `attempts`,
`nextAttemptAt`, `providerMessageId`, `lastError`, `createdAt`, `updatedAt`
(timestamps are ISO strings).

```ts
const msg = await outpost.get(id); // { state: "failed", lastError, attempts, … }
```

### `list(query?)`

List messages, newest first.

```ts
list(query?: ListMessagesQuery): Promise<MessageView[]>
```

`ListMessagesQuery`: `{ state?, recipientHmac?, provider?, createdAfter?, createdBefore?, limit?, offset? }`
(`limit` defaults to 50 and is capped at 100; a non-finite or non-positive value uses the default).

```ts
const failures = await outpost.list({ state: "failed", limit: 20 });
```

### `replay(id, opts?)`

Re-enqueue a dead-lettered (`failed`) message from the DLQ. Resets the retry
budget and schedules an immediate retry. Throws `InvalidStateTransitionError` if
the message isn't in a replayable state.

```ts
replay(id: string, opts?: { actor?: string }): Promise<MessageView>
```

```ts
await outpost.replay(id);
```

### `isSuppressed(address)`

```ts
isSuppressed(address: string): Promise<boolean>
```

### `suppress(address, reason?, opts?)`

Add an address to the suppression list (audited). `reason` defaults to
`"manual"`; valid reasons are `hard_bounce | complaint | unsubscribe | invalid |
manual`.

```ts
suppress(
  address: string,
  reason?: SuppressionReason,
  opts?: { note?: string; actor?: string },
): Promise<SuppressionEntry>
```

```ts
await outpost.suppress("user@example.com", "unsubscribe");
```

### `unsuppress(address, opts?)`

Remove an address from the suppression list (audited). Returns whether a row was
removed.

```ts
unsuppress(address: string, opts?: { actor?: string }): Promise<boolean>
```

### `webhook(provider, raw)`

Ingest a provider webhook (used by the HTTP webhook sink). Verifies the
signature first. A signed event with no lifecycle effect returns
`{ accepted: true, messageId: null, note: "ignored" }` and is not stored. A
lifecycle event whose timestamp is more than five minutes from the clock is
rejected and not stored. A repeated provider event does not change state or
audit again.
A matching transition is applied once; a rejected transition does not change
state, suppress, or audit. Hard bounce and complaint feed suppression only when
that transition is written. An event that arrives before the provider message
id exists is applied once when that id is stored.

```ts
webhook(provider: string, raw: { headers: Record<string, string | string[] | undefined>; rawBody: string }): Promise<IngestWebhookResult>
```

`IngestWebhookResult`: `{ accepted, eventType?, messageId, note? }`. `eventType` is absent when a signed provider event has no lifecycle effect (`note: "ignored"`).

### `migrateSeals(input)`

Explicit reseal of one id-ordered page onto `ml-kem-768`. Not called by
`send` or `tickSend`. There is no HTTP route.

```ts
migrateSeals(input: {
  activeKeyId: string;
  legacyOpeners: {
    plain: SealReader;
    "aes-256-gcm": SealReader;
    "hybrid-rsa-aes-256-gcm": SealReader;
  };
  afterId?: string;
  batchSize?: number;
}): Promise<{
  scanned: number;
  migrated: number;
  skippedSending: number;
  skippedRedacted: number;
  skippedCurrent: number;
  failed: number;
  conflicts: number;
  auditFailed: number;
  lastId: string | null;
  done: boolean;
}>
```

`SealReader` is `{ open(sealed, context?): Promise<string> }`. Pass one
reader for each legacy `alg`. The use case selects that reader from the
column's `alg` and calls `open` again with `{ messageId, column }`.
`plain`, `aes-256-gcm`, and `hybrid-rsa-aes-256-gcm` are never opened by
the strict ML-KEM opener. The new suite is opened with the process
`openEncryptor`, which must be that strict opener. Any other `alg` throws
`sealed algorithm has no reader` for that row (counted as `failed`; the
stored JSON stays).

`batchSize` defaults to 50. A non-finite or non-positive value uses 50.
The cap is 100. Rows come back in stable `id` order, after `afterId` when
it is set. Repeat with `afterId` set to `lastId` until `done`. `done` is
true when the page is shorter than the limit. An empty page keeps
`lastId` as the `afterId` you passed, or `null` when you omitted it.

`sending` is not migrated. A column with `alg: "redacted"` is not migrated
and is not treated as an empty body (`skippedRedacted`). Both columns
already on the suite, `pqVersion: 1`, `bound: true`, and `activeKeyId`
are opened with the strict opener and `{ messageId, column }` before any
skip. Both opens must authenticate. Only then the row is `skippedCurrent`
and is not rewritten. If either open fails, the row counts as `failed`
and the stored JSON stays. Otherwise each column is opened, sealed again,
and opened once more. The row is written only when that plaintext matches
and the new envelopes are the suite, `bound: true`, and `activeKeyId`.

The write is `replaceSealsIfUnchanged`: same `id`, same `updatedAt`, and
the same JSON for both columns. It does not change state, HMAC, subject,
metadata, idempotency key, `lastError`, or attempts. A lost compare-and-swap
increments `conflicts` and leaves the concurrent writer's row, including
its state. An exception before that write increments `failed` and leaves
the previous JSON and state. `seal_migrated` is appended only after a
successful swap (`messageId`, `alg`, `keyId`). An audit failure does not
roll the seal back. That row still increments `migrated`, and it also
increments `auditFailed`. `auditFailed` counts only audit append failures
after the compare-and-swap. It does not count seal or swap failures.

If the outbox has no `listSealsForMigration` and
`replaceSealsIfUnchanged`, the call throws
`seal migration is not supported by this outbox` before it reads a page.
`send` on that repository still works. An `activeKeyId` that is empty or
only whitespace throws `ml-kem-768 active key id is required`.

Omit `decapsulationKeys`, or pass `[]`, on the web tier. Both mean the
process can seal only. A non-empty keyring must include the private key
for `activeKeyId`, and that private key must match `encapsulationKey`.
`createOutpost` rejects a missing or different active private key with
`ml-kem-768 key was rejected`. A keyring `keyId` that is empty or only
whitespace is rejected the same way. One object cannot set
`mode: "ml-kem-768"` and also `sealEncryptor` or `openEncryptor`. That
combination throws
`ml-kem-768 mode cannot include a custom encryptor pair`. Pass the
bring-your-own pair as its own object, without `mode`. This page describes
the contract. It does not report a validation run, and it does not put the
mode in the 2.0.0 release.

### `tickSend()` / `tickRetention()`

Run one cycle of the send or retention worker. Ideal for cron / route-handler
deployments.

```ts
tickSend(): Promise<SendTickReport>          // { claimed, outcomes }
tickRetention(): Promise<PurgeReport>        // { operationalProcessed, auditDeleted, redacted }
```

### Sub-clients

The client also exposes the underlying use cases directly:

| Property | Type | Use |
|---|---|---|
| `outpost.keys` | `ManageApiKey` | `create({ label, scopes, expiresAt? })` → `{ id, label, scopes, expiresAt, secret }` (secret shown once); `revoke(id)`; `list()`. |
| `outpost.auth` | `Authenticate` | `resolve(secret)`, `authorize(secret, scope)`, `Authenticate.extractKey(headers)`. |
| `outpost.suppression` | `ManageSuppression` | `getByHmac(hash)`, `unsuppressByHmac(hash, actor)`, `list(limit?, offset?)`. |
| `outpost.send_worker` | `SendWorker` | `start()`, `stop()`, `tick()`. |
| `outpost.retention_worker` | `RetentionWorker` | `start()`, `stop()`, `tick()`. |
| `outpost.enqueueMessage`, `outpost.ingestWebhook` | use cases | the objects backing `send()` / `webhook()`. |

```ts
const { secret } = await outpost.keys.create({ label: "ci", scopes: ["messages:send"] });
// `secret` (opk_…) is shown ONCE — store it now; only a hash is persisted.
await outpost.keys.revoke(keyId); // takes effect immediately
```

### Agent actions

`createAgentActionFacade` is exported from `@tgoliveira/outpost`. It does not
load an MCP SDK. The trusted host binds `principalId`, `tenantId`, `resolve`,
`authorize`, and `authorizeInbox`. The model-facing calls are
`requestAction({ action, reference })` and `getActionStatus({ id })`.

`resolve` returns `refuse`, `unavailable`, or `allow` with an occurrence id
and either an inbox body or email fields taken from trusted data. The
canonical key is `tenantId`, action, and occurrence id, so authorized actors
share one row. A refusal does not look up that key and does not return its id.
Status is `{ id?, state, channel? }` with no recipient, subject, or body.

The action row, the sealed inbox row, and the committed state are written
before `requestAction` returns. There is no cancel API after that commit.
Pass `outpost.deps.config.retention`, the policy `createOutpost` resolved.
That object's `inboxTtlDays` is the only inbox age. It is copied into
`expires_at` for the new row. A later change does not move a deadline already
stored. `readInbox` checks
`authorizeInbox` before it queries, then filters by the bound tenant and the
recipient ref. Inbox storage is `body_sealed`, an authenticated envelope from
the host `inboxSeal` encryptor, bound to the inbox id, tenant, and recipient.
`alg: "plain"` and a missing encryptor fail closed before any inbox row is
written. Email `{ mode: "none" }` is unchanged. `inboxOpen` is required to
read. A stdio write/status session omits it. `readInbox` opens only when the
action is `committed` for that tenant and recipient and `expiresAt` is still
in the future. A wrong key, a rotated key that is no longer on the ring, or a
mismatched context returns no body and no error detail. `createOutpost`
defaults `inboxTtlDays` to 30. At the stored `expires_at` the body is unreadable, before
`tickRetention` replaces the envelope with `{ alg: "redacted", ciphertext: "" }`.
The row stays, so a repeated action does not write a new body. A backup, WAL,
or replica from before that redaction can still contain the previous envelope.
Keep encryption keys outside that backup.

Email uses `enqueueEmail(input, { actionId })`. The host passes `actionId` to
`sendWithin(..., { managedActionId })` on `createDrizzleSendScope(tx)`, with
`createDrizzleAgentScope(tx)` from `@tgoliveira/outpost/drizzle` on that same
handle. Do not put `outpostManagedEmail` on `input.metadata`; `send()` and
`sendWithin` reject that key. Rollback of the handle removes the action, the
inbox row, and the outbox row. `sendWithin` still does not call the provider.

The occurrence key joins base64url encodings of `tenantId`, the action, and
the occurrence id. Managed enqueue stores `opact1.` plus that key as the
outbox idempotency key. `send()` and `sendWithin` reject every key in that
namespace. Version 2.0.0 accepted a caller-supplied idempotency key with that
prefix and a metadata field named `outpostManagedEmail`. 2.1.0 rejects both.
Documented enqueue examples that do not use those strings are unchanged. A repeated managed enqueue returns the existing message only when
that row already uses this reserved key and names this action. Any other row
is left unchanged, the new action is marked `failed`, and its `messageId`
stays null. A successful enqueue sets `messageId` only when it is still null
or already that message id.

On dispatch, the worker loads the action named by
`outpostManagedEmail: { actionId }` and continues only when that row's
`messageId` is this outbox id and `canonicalKey` is the occurrence key. Until
that match, it does not call `reauthorize` and it does not change any action.
A match re-runs `agentActions.reauthorize`. `refuse` and `unavailable` do not
call the provider. `unavailable` retries until the normal attempt cap. A
missing `reauthorize` on a matched row refuses that action and fails the
outbox closed. Resend sets `idempotentAcceptance`. Other providers are
uncertain: the action moves to `ambiguous` before send, a later claim does not
send, and a provider error leaves `ambiguous` instead of a blind retry. That
is not exactly-once. Unmarked mail ignores the gate.

The stdio MCP process, when used, is a trusted host. It is not a network
service and it does not accept tenant, recipient, or body from the model.

---

## (b) HTTP API

Exported at `@tgoliveira/outpost/next` as `OutpostRouter`, built on the Web Fetch
`Request`/`Response`, so it drops into the Next.js App Router, Remix, Hono, or any
Fetch runtime. Wiring is in [nextjs.md](./nextjs.md).

```ts
import { OutpostRouter } from "@tgoliveira/outpost/next";
const router = new OutpostRouter(outpost);
```

### Route table

Paths below assume a mount at `/api/outpost`. The router method is what you bind
in each route file; the path is determined by your file layout.

| Method | Path | `OutpostRouter` method | Scope | Request body | Success response |
|---|---|---|---|---|---|
| POST | `/messages` | `enqueue` | `messages:send` | `EnqueueInput` JSON | `EnqueueResult`; **202** Accepted (or **200** if `deduplicated`) |
| GET | `/messages` | `list` | `messages:read` | — (query: `state`, `recipientHmac`, `provider`, `limit`, `offset`) | `200 { messages: MessageView[] }` |
| GET | `/messages/:id` | `get` | `messages:read` | — | `200 MessageView` |
| POST | `/messages/:id/replay` | `replay` | `messages:replay` | — | `200 MessageView` |
| GET | `/suppressions/:hash` | `getSuppression` | `suppressions:read` | — | `200 SuppressionEntry` (404 if not suppressed) |
| POST | `/suppressions` | `suppress` | `suppressions:write` | `{ address, reason?, note? }` | `201 SuppressionEntry` |
| DELETE | `/suppressions/:hash` | `unsuppress` | `suppressions:write` | — | `200 { removed: boolean }` |
| POST | `/webhooks/:provider` | `webhook` | **none** (signature-verified) | raw provider payload | `200 IngestWebhookResult` |

> The `:hash` segment for suppression routes is the **recipient HMAC**, not a
> plaintext address (the API never receives plaintext addresses for lookup).

Method signatures (note: `enqueue`/`suppress` parse the JSON body; the rest
receive the path param and the auth context):

```ts
router.enqueue(req)            // POST /messages
router.list(req)               // GET /messages
router.get(req, id)            // GET /messages/:id
router.replay(req, id)         // POST /messages/:id/replay
router.getSuppression(req, hash)
router.suppress(req)           // POST /suppressions
router.unsuppress(req, hash)   // DELETE /suppressions/:hash
router.webhook(req, provider)  // POST /webhooks/:provider
```

### Authentication

Every endpoint except the webhook sink requires an API key. Two accepted forms:

```
Authorization: Bearer opk_...
```
or
```
x-outpost-key: opk_...
```

The key is hashed and looked up on **every** request (no caching), so revocation
and expiry take effect immediately. The required scope is enforced per route;
the `admin` scope implies all others. Scopes: `messages:send`, `messages:read`,
`messages:replay`, `suppressions:read`, `suppressions:write`, `keys:manage`,
`admin`.

The webhook sink is **not** API-key authenticated — trust is established by
verifying the provider's signature over the raw body.

### Error / status mapping

Domain errors are mapped to HTTP status codes by `errorResponse`. The body is
`{ error: <code>, message: <string> }` (validation errors also include
`details`).

| Error | `code` | HTTP status |
|---|---|---|
| `UnauthorizedError` | `unauthorized` | 401 |
| `WebhookVerificationError` | `webhook_unverified` | 401 |
| `ForbiddenError` | `forbidden` | 403 |
| `ValidationError` | `validation_failed` | 400 (+ `details`) |
| `NotFoundError` | `not_found` | 404 |
| `OutpostError` (any other, e.g. `InvalidStateTransitionError` → `invalid_transition`) | its `code` | 400 |
| anything else | `internal_error` | 500 |

Example error body:

```json
{ "error": "forbidden", "message": "API key lacks the required scope" }
```

## Opt-in stdio MCP

The package root stays on Node.js >=18.17.0 and does not load the MCP SDK.
Activating the launcher is a second install and Node.js 20 or newer:

```bash
npm i @tgoliveira/outpost @modelcontextprotocol/server@2.4.0
outpost-agent-mcp --host-module "$PWD/host.mjs"
```

`--host-module` is required, absolute, and read only from the process
arguments. The file default-exports an async factory that returns
`requestAction` and `getActionStatus`. This process speaks stdio only. It
does not open a port, send mail, or receive the inbox open key. The import
`@tgoliveira/outpost/agent-mcp` exposes `createAgentServer` for that same
trusted host. Without the optional peer, the bin exits non-zero and names
`@modelcontextprotocol/server@2.4.0`.

Inbox rows use `body_sealed` and `expires_at`. `inboxTtlDays` defaults to 30
for new rows. `drizzle/0003_agent_actions.sql` is in the git tag and is not
inside the npm tarball. Generate the same tables from the published
`@tgoliveira/outpost/drizzle` schema, or apply that SQL after `0002`. An
existing email database does not need `0003` until it uses agent actions.

A git checkout can run the synthetic split in
[examples/ml-kem-mcp](./examples/ml-kem-mcp/README.md). The stdio host seals
the outbox with `encryption.mode: "ml-kem-768"` and no decapsulation key.
The worker holds the matching private key. The inbox uses
`MlKem768SealEncryptor` and `MlKem768OpenEncryptor` with a different key id.
The inbox private key is only on the authorized reader. That directory is
not in the npm tarball. Node.js 24.7 or newer is required for the native KEM.
The launcher itself still starts on Node.js 20.
