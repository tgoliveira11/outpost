# Database

> The Postgres schema, the indexes and why each exists, and how to generate and run migrations with drizzle-kit.

Outpost is database-of-record: the outbox table is the source of truth, and the
workers are stateless loops over it. Persistence ships as a Drizzle/Postgres
adapter (`@tgoliveira/outpost/drizzle`) that implements the repository ports. You
own the migration — Outpost provides the schema (`outpostSchema`), you generate
SQL from it with drizzle-kit and apply it.

## Schema overview

Tables (all prefixed `outpost_`), defined in
`src/adapters/drizzle/schema.ts`:

| Table | Purpose |
|---|---|
| `outpost_outbox` | The messages and their lifecycle state. |
| `outpost_audit_events` | Append-only audit trail. |
| `outpost_suppressions` | Reputation guardrail, keyed by recipient HMAC. |
| `outpost_webhook_events` | Raw verified provider webhooks. |
| `outpost_api_keys` | Authenticated API keys (hashes only). |
| `outpost_agent_actions` | Optional private agent actions. No email body. `canonical_key` is unique and null for refusals. |
| `outpost_inbox_messages` | Optional in-app inbox. `body_sealed` is an authenticated envelope. `expires_at` closes the body before the retention sweep. |

Two Postgres enums back the typed columns: `outpost_lifecycle_state` and
`outpost_suppression_reason`.

> **PII is encrypted at rest in JSONB.** The recipient and body live in
> `recipient_sealed` / `body_sealed` as a `Sealed` envelope (JSONB) — ciphertext
> when encryption is on, base64 plaintext (`alg: "plain"`) otherwise, so the
> column shape never changes. `alg: "plain"` is base64 of the UTF-8 body, not
> a cipher. Index columns (`state`, `next_attempt_at`,
> `recipient_hmac`, `idempotency_key`) stay clear so polling and suppression
> lookups keep working. Subject, metadata, and `last_error` stay clear too.
> See [security.md](./security.md).

### `outpost_outbox`

Key columns: `id` (uuid PK), `idempotency_key` (text), `state`
(`outpost_lifecycle_state`, default `queued`), `recipient_hmac` (text),
`recipient_sealed` / `body_sealed` (jsonb `Sealed`), `subject` (text),
`template_id` / `template_version`, `provider` (text), `metadata` (jsonb),
`attempts` (int), `next_attempt_at` (timestamptz), `scheduled_for` (timestamptz,
nullable), `provider_message_id` (text, nullable), `last_error` (text, nullable),
`created_at`, `updated_at`.

| Index | Columns | Why it exists |
|---|---|---|
| `outpost_outbox_idempotency_key_uq` (unique) | `idempotency_key` | Enforces one row per key. `send()` returns the existing row with `deduplicated: true` when a second insert hits this index. A direct `insert()` still throws the driver error. |
| `outpost_outbox_poll_idx` | `(state, next_attempt_at)` | **Drives the send worker's claim query** — find `queued` rows whose backoff has elapsed, cheaply. |
| `outpost_outbox_recipient_hmac_idx` | `recipient_hmac` | Recipient lookups / `list({ recipientHmac })` without exposing plaintext. |
| `outpost_outbox_provider_message_id_idx` | `provider_message_id` | **Webhook correlation** — map an inbound webhook back to its outbox row by the provider's message id. |

### `outpost_audit_events`

Append-only "who did what when". Columns: `id` (uuid PK), `message_id` (uuid,
nullable — null for non-message events like `key_created`), `event_type` (text),
`actor` (text), `detail` (jsonb, nullable — redactable, never raw PII bodies),
`at` (timestamptz).

| Index | Columns | Why |
|---|---|---|
| `outpost_audit_message_id_idx` | `message_id` | Fetch the timeline for one message. |
| `outpost_audit_at_idx` | `at` | Batched retention deletes by age. |

### `outpost_suppressions`

Keyed by HMAC so it keeps working under encryption. Columns: `recipient_hmac`
(text **PK**), `reason` (`outpost_suppression_reason`), `created_by` (text),
`note` (text, nullable), `created_at` (timestamptz). The HMAC primary key is the
suppression lookup index — `isSuppressed(hmac)` is a single primary-key probe,
and inserts are idempotent (`ON CONFLICT DO NOTHING`).

### `outpost_webhook_events`

Raw verified events, kept until the retention cutoff and then deleted. New
writes leave `recipient` null. A value already in that column stays until the
row is deleted. Columns: `id` (uuid PK),
`provider` (text), `type` (text), `provider_message_id` (text), `recipient`
(text, nullable), `is_hard_bounce` (boolean, nullable), `occurred_at`
(timestamptz, nullable), `raw` (jsonb), `received_at` (timestamptz),
`provider_event_id` (text, nullable), `verified_at` (timestamptz, nullable),
`disposition` (text, nullable). `disposition` holds `pending`, `applied`,
`rejected`, or other text. Rows from before that column existed stay null,
and a null disposition is not `pending`.

| Index | Columns | Why |
|---|---|---|
| `outpost_webhook_provider_message_id_idx` | `provider_message_id` | Correlate stored webhooks to messages. |
| `outpost_webhook_provider_event_id_idx` (non-unique) | `(provider, provider_event_id)` | Look up a provider's event id. Duplicate deliveries can share an id; the index does not enforce uniqueness. |

### `outpost_api_keys`

Columns: `id` (uuid PK), `label` (text), `key_hash` (text), `scopes` (jsonb
`ApiScope[]`), `expires_at` (timestamptz, nullable), `revoked_at` (timestamptz,
nullable), `created_at`, `last_used_at` (timestamptz, nullable). Only the hash is
stored — the plaintext secret is shown once at creation.

| Index | Columns | Why |
|---|---|---|
| `outpost_api_keys_key_hash_uq` (unique) | `key_hash` | O(1) auth lookup by hashed secret; uniqueness guards against collisions. |

## Drizzle config

Point `drizzle.config.ts` at the package's schema module so drizzle-kit can
introspect `outpostSchema`:

```ts
// drizzle.config.ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  // The compiled schema shipped in the package:
  schema: "./node_modules/@tgoliveira/outpost/dist/adapters/drizzle/schema.js",
  out: "./drizzle/outpost",
  dbCredentials: { url: process.env.DATABASE_URL! },
});
```

> If you prefer to keep the schema in your own source tree, re-export it from a
> local file and point `schema` there:
>
> ```ts
> // db/outpost-schema.ts
> export { outpostSchema, outbox, auditEvents, suppressions, webhookEvents, apiKeys } from "@tgoliveira/outpost/drizzle";
> ```

## Generate & run the migration

```bash
npx drizzle-kit generate   # emit SQL migration files from the schema into ./drizzle/outpost
npx drizzle-kit migrate    # apply pending migrations to DATABASE_URL
```

Inspect the generated SQL before applying it in production, and run it inside
your normal migration workflow. Construct the repositories with the same db
instance used for `drizzle(client, { schema: outpostSchema })`:

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { outpostSchema, DrizzleOutboxRepository /* … */ } from "@tgoliveira/outpost/drizzle";

const db = drizzle(new Pool({ connectionString: process.env.DATABASE_URL }), { schema: outpostSchema });
```

The `OutpostDb` type accepts `drizzle-orm/node-postgres`, `postgres-js`, Neon,
and the other pg drivers. Queries use the dialect builder. The enqueue unique-index
path also reads SQLSTATE `23505` and either `constraint` or `constraint_name`,
so both node-postgres and postgres-js return the existing row. See [getting-started.md](./getting-started.md) for the full wiring and
[configuration.md](./configuration.md#retention) for how retention prunes these
tables.

## Upgrading an existing database

A database created from the 1.x schema needs one more migration before 2.0
writes webhook rows. Generate it from `outpostSchema` (see above) and apply
the pending SQL. The repository copy of that diff is
[`drizzle/0002_webhook_event_identity.sql`](../drizzle/0002_webhook_event_identity.sql).
That file is not part of the npm tarball; regenerating from the published
schema produces the same change.

The migration adds nullable `provider_event_id` (text), `verified_at`
(timestamptz), and `disposition` (text) on `outpost_webhook_events`, plus a
non-unique btree index `outpost_webhook_provider_event_id_idx` on
`(provider, provider_event_id)`. Each clause is `IF NOT EXISTS`. It does not
rewrite outbox rows, sealed payloads, or suppression HMACs.

Agent actions add
[`drizzle/0003_agent_actions.sql`](../drizzle/0003_agent_actions.sql) after
[`drizzle/0002_webhook_event_identity.sql`](../drizzle/0002_webhook_event_identity.sql).
The Drizzle snapshot [`drizzle/meta/0003_snapshot.json`](../drizzle/meta/0003_snapshot.json)
follows [`drizzle/meta/0002_snapshot.json`](../drizzle/meta/0002_snapshot.json).
The SQL creates `outpost_agent_actions` and `outpost_inbox_messages` with
`body_sealed` jsonb and `expires_at`. It does not rewrite outbox rows. Apply
it once on a database that has `0002` and does not already have these tables.
`createAgentActionFacade` then writes sealed inbox rows. Give it
`outpost.deps.config.retention`. `inboxTtlDays` (default 30) is stored on
`expires_at` for that insert only. `tickRetention` redacts expired envelopes and keeps the row.
A backup, WAL, or replica copied before that redaction can still hold the
envelope. Keys used to open it must stay outside that backup.

An unpublished experimental `0003` that stored inbox `body` as text was never
part of the public schema. Do not `ALTER` that column into `body_sealed`.
Drop `outpost_inbox_messages` and `outpost_agent_actions` only when losing
those experimental rows is acceptable, then apply this `0003`. If the plaintext
column is still present, inbox reads fail closed and do not return that body.

`disposition` holds `pending`, `applied`, `rejected`, or other text. Rows
from before the column existed stay null, and a null disposition is not
`pending`. New webhook inserts leave `recipient` null. A recipient value
already stored remains until retention deletes that row.

Outbox envelopes written without a `bound` field, including `alg: "plain"`,
still open. New AES-GCM and hybrid envelopes are authenticated to the message
id and the column (`recipient` or `body`). Opening one of those with another
id or the other column fails. There is no seal rewrite to run for that
upgrade.

Integrator behavior that changed in the same release is listed in
[AGENTS.md](../AGENTS.md#upgrading-from-1x).

### Opt-in ML-KEM-768 envelopes

Selecting `encryption.mode: "ml-kem-768"` does not add a column, an enum,
or a SQL migration. The same JSONB values gain `pqVersion` (`1`) and
`kemCiphertext` (base64 of 1088 bytes) next to `alg`
(`ml-kem-768-hkdf-sha256-aes-256-gcm`), `ciphertext`, `iv`, `tag`,
`keyId`, and `bound: true`. Adapters that already store the sealed JSON
keep working. A custom outbox that does not implement `OutboxSealMigration`
still accepts `send`. `migrateSeals` is the call that reseals; it is not
implied by reading a row or by `tickSend`.

The use case skips a row in `sending`. It also skips a row when either
sealed column has `alg: "redacted"`. That tombstone is not read as an
empty body, and it is not rewritten. A row already on the new suite,
version 1, `bound: true`, and the requested `activeKeyId` in both columns
is skipped, so a second pass does not rewrite it.

`replaceSealsIfUnchanged` is the compare-and-swap. It writes only the two
sealed JSON values, and only when `id`, `updatedAt`, and both previous
JSON documents still match. It does not update state, the HMAC, subject,
metadata, the idempotency key, `last_error`, or attempts. If another
writer changed the row first, the swap writes nothing and the page counts
a conflict. The concurrent state and seals stay as that writer left them.
A failure before the swap also leaves the previous JSON and the previous
state.

Backup and restore:

- Back up the database, including the WAL or point-in-time strategy, before
  the first page. Copy encapsulation and decapsulation keys in a store that
  is not that backup.
- A restore from before a row's compare-and-swap returns `plain`, AES, or
  RSA for that row. Those envelopes open with the legacy readers, not with
  the strict ML-KEM opener.
- A backup or WAL segment taken in the middle is a mixed set. Resume
  `migrateSeals`; rows already on the active key are skipped.
- Restoring the database does not restore keys. Losing the private key for
  a `keyId` leaves those envelopes unopenable. The provider copy and the
  columns that were never sealed (subject, metadata, HMAC, `last_error`)
  are unchanged by the reseal.
- Retention still replaces the whole sealed JSON, including `kemCiphertext`
  and the tag, with `{ alg: "redacted", ciphertext: "" }`.

This section describes the compatible shape. It does not record that a
suite, a packed install, or a Node 24 job has passed.
