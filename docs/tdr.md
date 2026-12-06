# Technical Design Record: Outpost

**A transactional outbox with pluggable transport for Next.js**

| Field | Value |
|---|---|
| Document type | Technical Design Record (TDR) |
| Status | Draft — for review |
| Package name | `outpost` (scoped, e.g. `@tgoliveira/outpost`) |
| Version target | 1.0.0 |
| Tech stack | Next.js, Drizzle ORM, PostgreSQL, SMTP/provider adapters |
| Author | Engineering |
| Last updated | 2026-06-29 |

---

## 1. Summary

Outpost is **not an email client**. It is a **transactional outbox with a pluggable transport layer**, delivered as an npm package that any Next.js application can consume. Email is the first — and, in v1, only — transport. The architecture is deliberately channel-agnostic at its core so that SMS, push, or webhooks can be added later without redesign, but v1 ships email only to avoid premature abstraction.

The value of Outpost is not "sending email" (libraries already do that). The value is **guaranteeing that a message is never lost, is fully auditable, and that the sending provider is a swappable detail.** Enqueue is deduplicated on the idempotency key. A lost send lease can still call the provider again, and SMTP has no idempotency key. Outpost persists every message before it is dispatched, processes it through a controlled outbound pipeline (sanitization, rate limiting, domain validation, encryption-at-rest), tracks its full lifecycle via provider webhooks, enforces a suppression list, and retains or redacts data according to a configurable policy. The audit trail is on. OpenTelemetry stays off unless a telemetry adapter is passed. It ships with an administration panel for operators.

This document specifies the functional scope, the security model, the public API surface, the data model, the architecture (Clean Architecture + SOLID), and a two-phase implementation plan.

---

## 2. Goals and non-goals

### 2.1 Goals

- Durable delivery of transactional email via a persisted outbox. Enqueue is deduplicated. A lost send lease can still call the provider again.
- A provider-agnostic transport abstraction (Mailpit/SMTP for dev; Resend, SendGrid, Postmark, AWS SES, generic SMTP for prod).
- Full message lifecycle tracking driven by provider webhooks (delivered, bounced, complained).
- Automatic suppression list management fed by hard bounces and complaints.
- Idempotent ingestion (no duplicate sends under retry).
- Configurable encryption-at-rest of message payload (body + recipient).
- An append-only audit trail. OpenTelemetry traces and metrics stay off unless a telemetry adapter is passed.
- A configurable retention/purge worker enforcing data-minimization.
- Authenticated API surface: every call requires an API key that can be expired/revoked from the admin panel.
- An administration panel for operators (message inspection, key management, suppression list, retry/replay).
- Clean Architecture boundaries and SOLID throughout, so the core is testable and the transport/storage are swappable.

### 2.2 Non-goals (v1)

- **Not** end-to-end encryption against the email provider. The provider necessarily receives readable content; Outpost provides encryption *at rest*, not E2E. This boundary is stated explicitly to avoid a false privacy promise.
- **Not** a marketing/bulk email platform. Outpost targets transactional messages. Marketing-specific concerns (campaigns, segmentation, large-list compliance) are out of scope.
- **Not** mailbox-level address verification. Outpost validates syntax and MX records only; it does not probe whether an individual mailbox exists (unreliable and reputation-damaging).
- **Not** multi-channel in v1. SMS/push/webhook transports are deferred to a future major version; only the *core* is built channel-agnostic.
- **Not** a deliverability guarantee. Outpost reduces obvious errors and protects sender reputation; it cannot guarantee inbox placement.

---

## 3. Functional requirements

### 3.1 Message ingestion

- A consuming application enqueues a message via the public API. The message is **persisted to the outbox table before anything else happens** (durability is the first principle).
- Ingestion accepts an **idempotency key** (caller-supplied or derived from content). A repeated enqueue with the same key returns the original message rather than creating a duplicate.
- On ingestion, the recipient is checked against the **suppression list**; suppressed recipients are recorded as `suppressed` and never dispatched.
- Payload (body + recipient) MAY be encrypted at rest at this stage (see §5.4).

### 3.2 Outbound pipeline (the send worker)

A worker polls the outbox for messages in a non-terminal, ready state and processes each through the pipeline:

1. **Claim fence** — the row must still be `sending` with the claimed `updatedAt`. This is not a second idempotency-key lookup. A row past the lease can be claimed again.
2. **Suppression check** — `isSuppressed` on the stored recipient HMAC, before decrypt. If listed, move `sending` → `suppressed` and do not decrypt, sanitize, validate, rate-limit, or call the provider. The lookup is the list at that moment: a row inserted after it returns false can still be sent on that tick.
3. **Decryption** — if payload is encrypted, decrypt *only here*, in the send worker, immediately before dispatch (see §5.4).
4. **Recipient, subject, and size** — header checks and body size run again. HTML sanitization already ran at enqueue and is not repeated on the decrypted body.
5. **Domain validation** — syntax validation (always) + MX record check (optional, cached). No mailbox probing.
6. **Rate limiting** — layered: per provider, per recipient domain, and global.
7. **Dispatch** — hand the message to the selected `EmailProvider` adapter.
8. **State transition** — update lifecycle state and write an audit event.

### 3.3 Message lifecycle

```
                 ┌─────────────┐
   enqueue ─────▶│   queued    │
                 └──────┬──────┘
                        │ picked up by send worker
                        ▼
                 ┌─────────────┐   suppressed recipient
                 │  sending    │──────────────────────────▶┌────────────┐
                 └──────┬──────┘                            │ suppressed │
                        │ provider accepted                 └────────────┘
                        ▼
                 ┌─────────────┐
                 │    sent     │   (accepted by provider, not yet confirmed)
                 └──────┬──────┘
                        │ webhook ingestion
            ┌───────────┼───────────┬──────────────┐
            ▼           ▼           ▼              ▼
     ┌───────────┐┌──────────┐┌────────────┐┌──────────┐
     │ delivered ││ bounced  ││ complained ││  failed  │
     └───────────┘└──────────┘└────────────┘└──────────┘
                       │            │
                       └────────────┴──▶ feed suppression list (hard bounce / complaint)

  Transient error during dispatch → retry with exponential backoff + jitter
  Permanent error OR retries exhausted → failed (terminal) → Dead Letter Queue
```

- `queued → sending → sent` is the happy path through dispatch.
- `sent` means *accepted by the provider*, not *delivered*. Delivery confirmation arrives asynchronously via webhook.
- `delivered | bounced | complained | failed | suppressed` are terminal states.
- **Hard bounces and complaints automatically feed the suppression list.**

### 3.4 Retry policy and Dead Letter Queue

- Errors are classified as **transient** (timeout, 429, provider 5xx → retry with exponential backoff + jitter) or **permanent** (invalid address, content rejected → no retry, straight to failed).
- After exhausting the configured retry budget, a message enters `failed` (terminal) and is recorded in a **Dead Letter Queue** — inspectable and manually re-enqueueable from the admin panel.

### 3.5 Webhook ingestion (the webhook worker)

- A dedicated endpoint/worker ingests provider webhooks (delivered, bounced, complained, opened).
- Webhook payloads are verified (signature/secret per provider) before being trusted.
- A verified event updates lifecycle state and appends an audit event when that transition is allowed. A repeated event does not apply again. An event that arrives before the provider message id exists is applied once when that id is stored. A signed event with no lifecycle effect is acknowledged and not stored. A lifecycle timestamp more than five minutes from the clock is rejected and not stored.
- Hard bounces and complaints write to the suppression list when that transition is written.

### 3.6 Suppression list

- A table of addresses that must never receive email: hard bounces, complaints, unsubscribes, known-invalid addresses.
- Every outbound message is checked against it before dispatch.
- Because the recipient may be encrypted at rest, suppression matching uses a **searchable keyed HMAC of the address**, not the plaintext (see §5.4).
- Manageable from the admin panel (view, add, remove with reason and audit trail).

### 3.7 Templating

- Transactional messages are typically template-based with variables.
- Templates are versioned. Variable interpolation **escapes/sanitizes user-supplied data** to prevent injection.

### 3.8 Provider adapters

- A single `EmailProvider` interface with multiple implementations: Mailpit/SMTP (dev), Resend, SendGrid, Postmark, AWS SES, generic SMTP (prod).
- The environment selects the adapter via configuration.
- The interface is designed from day one to permit **provider fallback** (failover from a failing provider to a backup), even though automatic fallback ships in Phase 2.
- A test/in-memory fake adapter is provided for CI.

### 3.9 Retention / purge worker

- A worker enforces the retention policy: it acts on messages in a **terminal state, older than a configurable age, after the webhook window has closed** — never on `sent` alone (which would break bounce/complaint handling and idempotency). Webhook rows older than that same cutoff are deleted.
- The purge write repeats that select predicate against the cutoff for the cycle. A custom repository must implement `redactBatchIfEligible` and `deleteBatchIfEligible` or retention throws before an id-only write. `redactBatch` and `deleteBatch` stay id-only for existing callers.
- Default behavior is **redaction, not blind deletion**: the PII payload (encrypted body, encrypted recipient) is purged while the audit row (metadata + HMAC hash) is preserved. This satisfies data-minimization while keeping the audit trail.
- Operational data (short TTL) and audit data (longer TTL) have independent retention configuration.
- Deletes run in **batches** (e.g. 1,000 rows). After a full batch the worker waits `batchPauseMs` (default 50) before the next batch, so the pause can let the send worker in. A short batch does not wait. The worker does not redact or delete a non-terminal outbox row. It does delete webhook rows older than the cutoff, including pending rows. That webhook delete is one statement.
- The worker logs how many rows it purged/redacted per cycle (observability: detect both "stopped cleaning" and "cleaning too much").

### 3.10 Email authentication awareness

- Outpost does not configure DNS, but it documents and provides a **health check** that validates the sending domain has SPF / DKIM / DMARC configured, because their absence collapses deliverability.

### 3.11 Compliance

- Outpost does not add `List-Unsubscribe` headers. Transactional and marketing mail are different legal categories under CAN-SPAM, LGPD, and GDPR.
- PII handling: bodies and recipient addresses are PII. The audit trail and logs must not become a permanent plaintext PII store — hence configurable retention, redaction, and at-rest encryption.

### 3.12 Administration panel

- Operator-facing UI providing: message search and inspection (respecting encryption — operators see metadata; body access is gated and audited), lifecycle status, DLQ inspection and replay, suppression list management, **API key management (create, label, expire, revoke)**, retention policy configuration, and observability dashboards (throughput, success/bounce/complaint rates, queue depth).

---

## 4. API surface (for the consuming application)

All API calls are authenticated (see §5.1). The package exposes both a typed programmatic client (for server-side use within the same app) and HTTP endpoints (for cross-service use). Shapes below are illustrative and language-level (TypeScript), not final signatures.

### 4.1 Authentication

Every request carries an API key in the `Authorization: Bearer <key>` header (or `x-outpost-key`). Keys are created, labeled, and **expired/revoked from the admin panel**. A request with a missing, expired, or revoked key is rejected with `401`.

### 4.2 Core endpoints / client methods

| Operation | HTTP | Client method | Notes |
|---|---|---|---|
| Enqueue a message | `POST /api/outpost/messages` | `outpost.send(input)` | Requires idempotency key; persists then queues |
| Get a message | `GET /api/outpost/messages/:id` | `outpost.get(id)` | Returns lifecycle state + metadata |
| List messages | `GET /api/outpost/messages` | `outpost.list(query)` | Filter by state, recipient hash, date |
| Replay a failed message | `POST /api/outpost/messages/:id/replay` | `outpost.replay(id)` | Re-enqueues from DLQ |
| Check suppression | `GET /api/outpost/suppressions/:hash` | `outpost.isSuppressed(addr)` | Matches on HMAC |
| Add suppression | `POST /api/outpost/suppressions` | `outpost.suppress(addr, reason)` | |
| Remove suppression | `DELETE /api/outpost/suppressions/:hash` | `outpost.unsuppress(addr)` | Audited |
| Provider webhook sink | `POST /api/outpost/webhooks/:provider` | n/a | Signature-verified; not key-authenticated, verified per provider |

### 4.3 Example: enqueue

```ts
const result = await outpost.send({
  idempotencyKey: "order-1234-receipt",      // required; dedupes
  to: "customer@example.com",
  template: { id: "receipt", version: 3, vars: { name, total } },
  // or: subject + html/text for non-templated messages
  metadata: { orderId: "1234" },             // stored in clear, queryable
});
// → { id, state: "queued", idempotencyKey }
```

### 4.4 Configuration (at initialization)

```ts
const outpost = createOutpost({
  db: drizzleClient,                  // Drizzle + Postgres
  provider: resendAdapter({ ... }),   // or smtpAdapter, sesAdapter, mailpitAdapter...
  encryption: {                       // optional, off by default
    mode: "asymmetric",               // API encrypts with public key; worker decrypts with private
    publicKey, kms: { ... },          // key material lives in KMS/Vault, NOT in the DB
  },
  rateLimits: { global, perProvider, perRecipientDomain },
  retention: { operationalTtlDays, auditTtlDays, redactOnPurge: true },
  domainValidation: { syntax: true, mx: true, mailboxProbe: false },
});
```

---

## 5. Security design

The audit trail and suppression checks are on. Encryption and OpenTelemetry are opt-in. The following are the load-bearing decisions; each warrants an ADR.

### 5.1 API authentication and key lifecycle

- Every API call requires a key. Keys are **opaque, high-entropy secrets**. Only a **hash** of the key is stored (the plaintext is shown once at creation and never again).
- Keys carry: a label, creation timestamp, optional **expiry**, and a revoked flag. Both are enforced on every request.
- Expiry and revocation are managed from the admin panel and take effect immediately (revocation is not deferred by caching beyond a short, documented window).
- Keys are scoped to least privilege where practical (e.g. a send-only key cannot manage suppressions).

### 5.2 Webhook authentication

- Webhook endpoints are **not** API-key authenticated (the provider calls them). Each provider's webhook is verified by its own signature/secret scheme before the payload is trusted. Unverified webhooks are rejected and logged.

### 5.3 Input sanitization

- HTML sanitization against XSS for rendered bodies.
- **Header-injection prevention**: reject CRLF in `To`, `Subject`, and custom headers (a real spam/spoofing vector).
- Template variable escaping to prevent injection via user-supplied data.
- Attachment MIME-type and size validation.

### 5.4 Encryption at rest (configurable)

This protects data at rest (leaked dump, stolen backup, curious DBA, SQLi reading the table). It does **not** protect the moment of sending — the body is necessarily decrypted to be handed to the provider. This is encryption-at-rest, **not E2E**, and the documentation states so plainly.

Three conditions prevent this from becoming security theater:

1. **Key material lives outside the database** — in a KMS/Vault (AWS KMS, GCP KMS, HashiCorp Vault). The master key never touches the DB or the application code. Storing the key as an env var on the same service that reads the DB defeats the purpose.
2. **Asymmetric model honoring least privilege** — the ingestion API encrypts with the **public** key; only the **send worker** holds the **private** key to decrypt. By construction, the component that writes can never read back, and compromising the web API does not expose plaintext bodies. No shared secret between the two services.
3. **Searchable HMAC for the recipient** — because the recipient is encrypted, suppression matching and idempotency-by-recipient would break. A deterministic **keyed HMAC** of the address is stored as a separate searchable column alongside the encrypted value.

What is encrypted vs. clear:
- **Encrypted when a cipher mode is on**: body, recipient address (the PII payload).
- **Clear (queryable)**: status, timestamps, provider, idempotency key, recipient HMAC, subject, caller metadata, and the last error string. Encrypting the index would make the outbox unqueryable and the polling worker non-functional. The HMAC stays correlatable if its key leaks. `lastError` stays in the clear; the ML-KEM mode stores a fixed message there.
- **Not covered by the seal**: the provider's copy, the hop that delivers the readable body to the provider, a backup or WAL from before that row was resealed, and any row still on `plain`, AES, or RSA. `alg: "plain"` is base64, not a cipher.
- **Algorithm**: AEAD (AES-256-GCM) for symmetric, or a hybrid scheme (data key wrapped by the public key, payload sealed with the symmetric data key). No hand-rolled crypto.

Opt-in post-quantum key encapsulation (ADR 0010), decided after the original three modes:

- Default remains off (`mode: "none"`). `engines` stays `>=18.17.0`.
- `{ mode: "ml-kem-768" }` uses only `node:crypto`: ML-KEM-768 (FIPS 203), HKDF-SHA-256 with public salt `outpost/pq/hkdf/v1` and a 32-byte output, then AES-256-GCM. The KEM secret is not the AES key. Suite name `ml-kem-768-hkdf-sha256-aes-256-gcm`. Envelope fields `pqVersion: 1` and `kemCiphertext` live in the existing JSONB. No new SQL.
- The constructor requires `crypto.encapsulate` and `crypto.decapsulate` (documented on Node.js 24.7.0). If either is missing it throws before insert and does not select `none`, AES, or RSA.
- One `activeKeyId` seals. `decapsulationKeys` is the worker keyring. Omit it, or pass an empty array, and the process can only seal (same as a web tier). A non-empty keyring must hold the private key for `activeKeyId`, and that private key must match the encapsulation public key. Ids that are only whitespace are rejected. `mode: "ml-kem-768"` cannot share an object with `sealEncryptor` or `openEncryptor`. A retired private key opens its `keyId` and does not seal. The opener is strict: one `keyId`, one decapsulation, one GCM. It does not open legacy algorithms and does not scan keys.
- AES and RSA keep their current one-key and `bound` behavior, including unbound historical envelopes. That is not the new mode's guarantee.
- Transition is explicit. `LegacyAlgorithmOpenEncryptor` selects a reader by `alg`. `migrateSeals` reseals in pages (`batchSize` default 50, cap 100) and writes only after a round-trip, under compare-and-swap of `id`, `updatedAt`, and both JSON values. A row already on the active suite is skipped only after both seals authenticate. An audit failure after that swap counts `auditFailed` and still counts `migrated`; the seal stays. `send` and `tickSend` do not migrate. A repository without `OutboxSealMigration` still sends. This is not a 2.0.0 release claim and not a recorded validation result.
- A strict worker pointed at a `plain`, AES, or RSA row does not deliver it. Opening fails, both seals stay as stored, and the row returns to `queued` or `failed` under the retry policy. `tickSend` does not rewrite them. Dispatch moves to the strict opener only after migration pages finish cleanly. Restore of an older backup returns classical envelopes. A mid-migration backup is mixed and can be resumed.
- Retention still replaces both sealed documents with `{ alg: "redacted", ciphertext: "" }`. Message views still omit body and address. New webhook rows still omit the recipient.

This subsection is the intended contract. It does not assert that the quality session has run, and it is not a release note. Webhook signature verification stays in §5.2. ADR 0005 is unchanged and does not specify webhook signatures.

### 5.5 PII minimization and retention

- Bodies and recipients are PII; the audit trail and logs must not become a permanent plaintext PII store.
- The retention worker (§3.9) is the *executor* of this policy: redact the PII payload on purge, keep the audit metadata, and delete webhook rows older than the outbox cutoff. Encryption does not exempt data from expiry.

### 5.6 Supply-chain security (publishing)

Because Outpost is a security/privacy-branded package published to npm, it should be published in a way coherent with that promise. The npm ecosystem tightened sharply in 2025 in response to supply-chain attacks: 2FA, short-lived granular tokens, and **trusted publishing via OIDC** (which eliminates long-lived tokens in CI/CD and auto-generates provenance attestations). Outpost should adopt **trusted publishing + provenance** from its first release.

### 5.7 Threat-model notes (for ADRs)

- Dual-write hazard: writing to the DB and publishing to a queue in two operations can leave them inconsistent. **Mitigation: the send worker polls the outbox table** (or uses CDC) rather than the ingestion request publishing to a queue. The DB is the single source of truth; the queue is transport only.
- Double-send under retry: enqueue dedupe stops a repeated idempotency key. A lost send lease can still call the provider again.
- Reputation damage: mitigated by suppression list + bounce/complaint feedback loop + layered rate limiting.
- Key compromise: mitigated by KMS-held keys, asymmetric split, least-privilege API keys, and immediate revocation.

---

## 6. Architecture (Clean Architecture + SOLID)

Outpost is layered so the domain core has **zero dependency** on Next.js, Drizzle, Postgres, or any provider. Dependencies point inward only.

```
┌──────────────────────────────────────────────────────────────┐
│  Frameworks & Drivers (outermost)                              │
│  Next.js routes/handlers · Admin panel UI · Drizzle/Postgres   │
│  Provider SDKs (Resend, SES, SMTP...) · KMS client · OTel      │
└───────────────┬────────────────────────────────────────────────┘
                │ implements interfaces defined inward
┌───────────────▼────────────────────────────────────────────────┐
│  Interface Adapters                                            │
│  Repositories (DrizzleOutboxRepository) · EmailProvider impls  │
│  Encryptor impls (KmsEncryptor) · Controllers · Presenters     │
└───────────────┬────────────────────────────────────────────────┘
                │ depends on
┌───────────────▼────────────────────────────────────────────────┐
│  Use Cases (application)                                       │
│  EnqueueMessage · DispatchMessage · IngestWebhook              │
│  ManageSuppression · PurgeRetention · ManageApiKey             │
└───────────────┬────────────────────────────────────────────────┘
                │ depends on
┌───────────────▼────────────────────────────────────────────────┐
│  Entities / Domain (innermost, pure)                           │
│  Message · LifecycleState · SuppressionEntry · ApiKey          │
│  RetentionPolicy · Idempotency rules · domain invariants       │
└────────────────────────────────────────────────────────────────┘
```

How the SOLID principles land:

- **S (Single responsibility)** — each use case does one thing; the send worker, webhook worker, and retention worker are separate units with separate reasons to change.
- **O (Open/closed)** — adding a new provider or storage backend means adding an adapter, not modifying the core.
- **L (Liskov)** — every `EmailProvider` implementation is substitutable; the fake adapter behaves like a real one for tests.
- **I (Interface segregation)** — narrow ports: `EmailProvider`, `OutboxRepository`, `SuppressionRepository`, `Encryptor`, `RateLimiter`, `Clock`. A send-only consumer never depends on suppression-management methods.
- **D (Dependency inversion)** — use cases depend on interfaces (ports); concrete Drizzle/Resend/KMS implementations are injected at the edge.

Key ports (interfaces):

```ts
interface EmailProvider {
  send(msg: DispatchableMessage): Promise<ProviderReceipt>;
  verifyWebhook(req: RawWebhook): Promise<WebhookEvent | null>;  // null: signed, no lifecycle effect
}
interface OutboxRepository {
  insert(msg): Promise<Message>;
  findByIdempotencyKey(key): Promise<Message | null>;
  claimBatchForSending(limit): Promise<Message[]>;        // polling, lock-safe
  updateState(id, state, audit): Promise<void>;
  claimTerminalForPurge(olderThan, limit): Promise<Message[]>;
  redactBatchIfEligible?(ids, olderThan): Promise<number>;
  deleteBatchIfEligible?(ids, olderThan): Promise<number>;
}
interface Encryptor { seal(plaintext, context?): Promise<Sealed>; open(sealed, context?): Promise<string>; }
interface RateLimiter { acquire(scope): Promise<boolean>; acquireAll?(scopes): Promise<boolean>; }
```

The three workers (send, webhook, retention) are independent processes/loops, each driven by use cases, each safe to run concurrently (the retention purge write repeats the terminal, aged, not-yet-redacted select predicate, and retention throws before writing when a repository lacks `redactBatchIfEligible` and `deleteBatchIfEligible`; the send worker claims rows lock-safely).

---

## 7. Data model (Drizzle / PostgreSQL)

Tables (columns illustrative):

- **`outbox`** — `id`, `idempotency_key` (unique), `state`, `recipient_hmac` (searchable), `recipient_sealed`, `body_sealed`, `subject`, `template_id`, `template_version`, `provider`, `metadata` (jsonb, clear), `attempts`, `next_attempt_at`, `scheduled_for`, `created_at`, `updated_at`. PII columns (`*_sealed`) are encrypted when encryption is enabled; index columns stay clear.
- **`audit_events`** — append-only: `id`, `message_id`, `event_type`, `actor` (api key id / system), `provider_response` (redactable), `at`. Longer retention than `outbox`.
- **`suppressions`** — `recipient_hmac` (unique), `reason` (`hard_bounce` | `complaint` | `unsubscribe` | `invalid` | `manual`), `created_at`, `created_by`.
- **`webhook_events`** — raw verified provider events, kept until the retention cutoff and then deleted. New rows do not store the recipient address.
- **`api_keys`** — `id`, `label`, `key_hash`, `scopes`, `expires_at`, `revoked_at`, `created_at`, `last_used_at`. Only the hash is stored.

Indexing supports the polling worker (`state`, `next_attempt_at`), suppression lookups (`recipient_hmac`), and idempotency (`idempotency_key`).

---

## 8. Observability

- **OpenTelemetry** traces and metrics stay off unless a telemetry adapter is passed. When enabled, the port can cover enqueue, dispatch, and delivery spans, queue depth, throughput, success/bounce/complaint rates, retry counts, DLQ size, and purge counts per cycle.
- The append-only audit trail is the durable record of *who did what when*; OTel is the operational telemetry.

---

## 9. Implementation plan (two phases)

### Phase 1 — Core, MVP, single provider (blocking for a usable, honest v1)

Goal: a durable, auditable transactional email outbox that dedupes enqueue and does not damage sender reputation.

- Domain core + use cases (Clean Architecture skeleton, all ports defined).
- Drizzle/Postgres `OutboxRepository` and schema (outbox, audit, suppressions, api_keys, webhook_events).
- **Polling send worker** (no dual-write), with sanitization, layered rate limiting, syntax + MX domain validation.
- **Idempotency** at ingestion — *blocking*. Dispatch does not look the key up again.
- **Suppression list** + **bounce/complaint webhook ingestion** — *blocking* (these protect reputation; shipping without them is irresponsible).
- Retry with backoff + jitter, error classification, and **Dead Letter Queue**.
- Two provider adapters: **Mailpit/SMTP (dev)** and one production provider (**Resend** recommended first), plus the in-memory fake for tests.
- API surface + **API-key authentication with admin-managed expiry/revocation**.
- Append-only audit trail. OpenTelemetry stays off unless a telemetry adapter is passed.
- **Encryption-at-rest** of payload with KMS-held keys, asymmetric split, recipient HMAC.
- **Retention/purge worker** with redaction default and batched deletes.
- Minimal admin panel: message inspection, DLQ replay, suppression management, API-key management, retention config.
- Trusted publishing (OIDC) + provenance for npm release.

Rationale for what is blocking: idempotency, suppression, and bounce/complaint handling are the three features that separate a real transactional system from a duplicate-sending, reputation-burning script. Encryption-at-rest and the retention worker are included in Phase 1 because the package is explicitly security/privacy-branded and these are coherence requirements, not nice-to-haves.

### Phase 2 — Resilience, breadth, and channel-readiness

- **Automatic provider fallback** (failover across adapters on provider outage/5xx).
- Remaining production adapters: **SendGrid, Postmark, AWS SES, generic SMTP**.
- **Templating** with versioning and a template editor in the admin panel.
- **Scheduling** (`scheduled_for`) for future/windowed sends.
- Open-tracking and richer delivery analytics in the admin dashboard.
- SPF/DKIM/DMARC health-check tooling and setup guidance.
- Granular API-key scopes and per-key rate limits.
- Channel-agnostic generalization validated by a **second transport** (e.g. SMS) — only now, because the abstraction has been proven by a real second case rather than guessed.
- Cold-storage archival tier before hard delete; advanced compliance tooling (per-region retention).

---

## 10. Open questions / decisions to confirm

1. **Standalone vs. coupled** — is Outpost a fully standalone package (any Next.js app consumes it) or coupled to the privacy app discussed previously? (Affects packaging, config surface, and whether the admin panel ships embedded or standalone.)
2. **Worker runtime** — Next.js route handlers + a scheduler (cron/queue runner) vs. a separate long-running worker process? Postgres-based polling works in both, but deployment shape differs.
3. **Queue substrate** — pure Postgres polling (simplest, fewest dependencies, recommended for v1) vs. an external queue (Redis/SQS) behind the same port.
4. **Default encryption posture** — off by default (opt-in) vs. on by default. Given the brand, on-by-default is defensible but raises setup friction (KMS required).

---

## 11. Decision log (to be expanded as ADRs)

| # | Decision | Rationale |
|---|---|---|
| 1 | Persist-before-dispatch (transactional outbox) | Durability; survive crash/queue/provider failure |
| 2 | Send worker polls the outbox (no dual-write to a queue) | Avoids DB/queue inconsistency |
| 3 | Idempotency key required at ingestion | Prevents duplicate transactional sends under retry |
| 4 | Domain validation = syntax + MX only, no mailbox probing | Mailbox probing is unreliable and reputation-damaging |
| 5 | Encryption-at-rest, not E2E; keys in KMS; asymmetric split | Honest scope; key separated from data; least privilege |
| 6 | Recipient stored as encrypted value + searchable HMAC | Keeps suppression/idempotency working under encryption |
| 7 | Retention = redact PII, keep audit; act on terminal+aged only | Data-minimization without losing the audit trail |
| 8 | Channel-agnostic core, email-only v1 | Avoids premature abstraction; validate before generalizing |
| 9 | Trusted publishing (OIDC) + provenance | Coherence with the package's security promise |
| 10 | Opt-in ML-KEM-768 at rest; default stays off; no new SQL; strict opener; explicit `migrateSeals` | ADR 0010. Adds a KEM only where `node:crypto` already implements it. Does not claim the historical AES path or the provider hop. |
