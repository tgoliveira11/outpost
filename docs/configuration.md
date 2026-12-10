# Configuration

> Every `createOutpost` option, the encryption variants, rate-limit budgets, and the tunable config overrides with their defaults.

`createOutpost(options)` is the composition root. It validates the options,
resolves config defaults, wires the adapters, and returns the `Outpost` client.
`OutpostOptions` extends `ConfigOverrides`, so the tuning fields (`retry`,
`retention`, `sanitize`, `attachments`, `domainValidation`, `sendBatchSize`,
`staleSendingLeaseMs`, `rateLimits`) sit at the top level alongside the wiring fields.

## `OutpostOptions`

| Field | Type | Default | Description |
|---|---|---|---|
| `repositories` | `{ outbox, suppressions, audit, apiKeys, webhookEvents }` | — (required) | The five persistence ports. Build from Drizzle (`@tgoliveira/outpost/drizzle`) or use `inMemoryRepositories()` from `@tgoliveira/outpost/testing`. |
| `providers` | `EmailProvider[]` | — (required, ≥1) | Transport adapters. The first is the default unless `defaultProvider` is set. Empty array throws. |
| `defaultProvider` | `string` | first provider's `name` | Which provider name to use when a message doesn't specify one. Must be present in `providers` or `createOutpost` throws. |
| `recipientHmacKey` | `string \| Buffer` | — (required) | Key for the deterministic recipient HMAC. Backs suppression matching and recipient-keyed lookups even with encryption off. The constructor requires at least 16 bytes and does not measure entropy. Keep it outside the DB. |
| `encryption` | `EncryptionOptions` | `{ mode: "none" }` | Encryption-at-rest posture (see below). |
| `rateLimits` | `RateLimitConfig` | `{}` (unlimited) | Layered rate-limit budgets (see below). |
| `templates` | `TemplateRenderer` | `undefined` | Template renderer (e.g. `InMemoryTemplateRenderer`). Required only if you send with `template`. |
| `telemetry` | `Telemetry` | `NoopTelemetry` | Pre-built telemetry. For OTel: `telemetry: await OtelTelemetry.create()`. See [observability.md](./observability.md). |
| `logger` | `Logger` | `ConsoleLogger` (JSON lines, min level `info`) | Structured logger port. |
| `clock` | `Clock` | `SystemClock` | Injectable clock. Pass `FakeClock` in tests for determinism. |
| `ids` | `IdGenerator` | `UuidGenerator` | Id generator (UUID v4). |
| `rateLimiter` | `RateLimiter` | `InMemoryRateLimiter` if `rateLimits` set, else `UnlimitedRateLimiter` | Override the limiter (e.g. a Redis-backed one for multi-worker setups). |
| `mxResolver` | `MxResolver` | `DnsMxResolver` if `domainValidation.mx` is on, else `undefined` | MX lookup adapter. |
| `sanitizeHtml` | `(html: string) => string` | built-in `stripDangerousHtml` fallback | A strong HTML sanitizer (e.g. `sanitize-html` / DOMPurify). Strongly recommended for production. |
| `random` | `() => number` | `Math.random` | Random source for retry jitter. Pass a fixed value in tests. |
| `defaultActor` | `string` | `"programmatic"` | Audit actor label for programmatic calls. The HTTP layer overrides this with `key:<id>`. |
| `retry` | `Partial<RetryConfig>` | see [Retry](#retry) | Retry/backoff overrides. |
| `retention` | `Partial<RetentionPolicy>` | see [Retention](#retention) | Retention policy overrides. |
| `sanitize` | `Partial<SanitizeLimits>` | see [Sanitize limits](#sanitize-limits) | Size ceilings overrides. |
| `attachments` | `Partial<AttachmentPolicy>` | see [Attachments](#attachments) | Attachment policy overrides. |
| `domainValidation` | `Partial<Omit<DomainValidationConfig, "mailboxProbe">>` | see [Domain validation](#domain-validation) | Recipient-domain checks. `mailboxProbe` is forced to `false` and cannot be enabled. |
| `sendBatchSize` | `number` | `50` | Max rows the send worker claims per poll. |
| `staleSendingLeaseMs` | `number` | `300000` | How long a `sending` row may stay untouched before another poll may claim it. `SendWorker` uses `reclaimBefore = now - staleSendingLeaseMs`. Keep it longer than a real dispatch. |

## Encryption (`EncryptionOptions`)

A discriminated union. The default remains `{ mode: "none" }`. See
[security.md](./security.md) and ADR
[0010](./adr/0010-ml-kem-768-at-rest.md).

```ts
type EncryptionOptions =
  | { mode: "none" }
  | { mode: "symmetric"; key: Buffer | string; keyId?: string }
  | { mode: "asymmetric"; publicKey: string; privateKey?: string; keyId?: string }
  | {
      mode: "ml-kem-768";
      activeKeyId: string;
      encapsulationKey: MlKem768KeyMaterial;
      decapsulationKeys?: readonly { keyId: string; privateKey: MlKem768KeyMaterial }[];
    }
  | { sealEncryptor: Encryptor; openEncryptor: Encryptor };
```

| Variant | Behavior |
|---|---|
| `{ mode: "none" }` | **Default.** Encryption disabled — `NoopEncryptor` stores base64 plaintext with `alg: "plain"`. Decoding that base64 returns the UTF-8 body. There is no confidentiality claim. The JSONB column shape stays the same when you enable a cipher later. No SQL migration is required. |
| `{ mode: "symmetric", key, keyId? }` | AES-256-GCM. One 32-byte key seals and opens. `key` is a `Buffer` or a base64 string (decoded to 32 bytes). Simplest single-process posture. Key must come from KMS/secrets. Unbound envelopes and a missing `keyId` still follow the historical reader. |
| `{ mode: "asymmetric", publicKey, privateKey?, keyId? }` | RSA-hybrid least-privilege split. The web tier seals with `publicKey` and physically cannot read back; the send worker opens with `privateKey`. **Omit `privateKey` in the web tier** — the opener then refuses, preserving the "web cannot read" invariant. |
| `{ mode: "ml-kem-768", activeKeyId, encapsulationKey, decapsulationKeys? }` | Opt-in ML-KEM-768 (FIPS 203) plus HKDF-SHA-256 plus AES-256-GCM. Suite `ml-kem-768-hkdf-sha256-aes-256-gcm`, `pqVersion: 1`, `kemCiphertext`, `bound: true`, and `keyId` required. **Omit `decapsulationKeys`, or pass `[]`, on the web tier.** Both are seal-only: `open()` throws `ml-kem-768 seal encryptor cannot open` and does not decapsulate. A non-empty keyring must contain `activeKeyId` with the private key that matches `encapsulationKey`. Anything else is `ml-kem-768 key was rejected`. `activeKeyId` and keyring ids that are only whitespace are rejected. One `activeKeyId` seals. Rotation changes `activeKeyId` and `encapsulationKey` and keeps the matching new private key on the keyring; the retired private key opens that old `keyId` and does not seal. Do not add `sealEncryptor` or `openEncryptor` to this object. That combination is rejected. The bring-your-own pair is a separate object with no `mode`. The strict opener does not read `plain`, AES, RSA, or `redacted`. A legacy row on a strict worker is not delivered: open fails, both seals stay, and the row returns to `queued` or `failed`. `createOutpost` requires `crypto.encapsulate` and `crypto.decapsulate` (Node.js 24.7.0 or newer) and throws `ml-kem-768 is not available in this runtime` before insert when they are missing. It does not fall back to another mode. `engines` stays `>=18.17.0`. |
| `{ sealEncryptor, openEncryptor }` | Bring-your-own KMS, or an explicit transition pair. Supply objects implementing the `Encryptor` port. During migration, `openEncryptor` may be the per-`alg` legacy reader while `sealEncryptor` is the ML-KEM sealer. A process left on `symmetric` or `asymmetric` does not open the new suite. |

```ts
// Symmetric:
createOutpost({ /* … */, encryption: { mode: "symmetric", key: process.env.OUTPOST_AES_KEY! } });

// Asymmetric, web tier (seal only — no privateKey):
createOutpost({ /* … */, encryption: { mode: "asymmetric", publicKey: PUB } });

// Asymmetric, send-worker tier (can open):
createOutpost({ /* … */, encryption: { mode: "asymmetric", publicKey: PUB, privateKey: PRIV } });

// ML-KEM-768, web tier (encapsulation key only):
createOutpost({
  /* … */,
  encryption: {
    mode: "ml-kem-768",
    activeKeyId: "pq-2026-12",
    encapsulationKey: publicKeyMaterial,
  },
});

// ML-KEM-768, worker (active public key plus every private key still needed):
createOutpost({
  /* … */,
  encryption: {
    mode: "ml-kem-768",
    activeKeyId: "pq-2026-12",
    encapsulationKey: publicKeyMaterial,
    decapsulationKeys: [
      { keyId: "pq-2026-11", privateKey: retiredPrivateKey },
      { keyId: "pq-2026-12", privateKey: activePrivateKey },
    ],
  },
});
```

`encapsulationKey` and each `privateKey` are a `KeyObject` with
`asymmetricKeyType === "ml-kem-768"`, a SPKI or PKCS#8 PEM string, a DER
`Buffer`, or `{ der, encoding: "spki" | "pkcs8" }`. A private key passed as
`encapsulationKey` is rejected and is not retained. An `activeKeyId` or
keyring `keyId` that is empty or only whitespace is rejected. Invalid
material, a duplicate `keyId`, a non-empty keyring without the active
private key, or an active private key that is not the pair of
`encapsulationKey` fails with `ml-kem-768 key was rejected` (the blank
active id uses `ml-kem-768 active key id is required`). An object that
sets `mode: "ml-kem-768"` and also `sealEncryptor` or `openEncryptor` throws
`ml-kem-768 mode cannot include a custom encryptor pair`.

`outpost.migrateSeals({ activeKeyId, legacyOpeners, afterId, batchSize })`
is the only reseal. `batchSize` defaults to 50 and is capped at 100. Each
page returns `lastId` and `done`. Call again with `afterId` until `done`.
`legacyOpeners` supplies one reader each for `plain`, `aes-256-gcm`, and
`hybrid-rsa-aes-256-gcm`. The new suite is opened with the process
`openEncryptor`, which must be the strict opener. A row already on that
suite, version 1, `bound: true`, and `activeKeyId` is skipped only after
both seals authenticate. The written envelope must be that suite,
`bound: true`, and `activeKeyId`, or the row is not stored. After a
successful compare-and-swap, an audit failure increments `auditFailed`
and still increments `migrated`. The new seal stays. `send` and `tickSend` do not migrate. Take a database backup
(including WAL or PITR) and store the keys outside the database before
the first page. Stop the send worker for the run. Switch dispatch to the
strict opener only after a completed pass with no failures, conflicts, or
skipped `sending` rows, and after an extra pass that migrates zero rows.
Restoring an older backup returns classical envelopes. A mid-run backup
is mixed and can be resumed. Details: [security.md](./security.md) and
[database.md](./database.md).

Subject, metadata, `lastError`, state, timestamps, provider, the
idempotency key, and the recipient HMAC stay in the clear in every mode.
The provider still receives the address and the body in the clear. A
backup from before a row is resealed is not covered by the new suite.
A synthetic stdio split, with a separate inbox pair, is
[examples/ml-kem-mcp](./examples/ml-kem-mcp/README.md). That directory is not
in the npm tarball. Its short `inboxTtlDays` applies only to rows that process
inserts. The default remains 30.

## Rate limits (`RateLimitConfig`)

Layered token-bucket budgets. Each budget is `{ max, windowMs }` — at most `max`
sends per `windowMs` window. Any layer left unset is unlimited.

```ts
interface RateLimitConfig {
  global?:             { max: number; windowMs: number }; // ceiling across everything
  perProvider?:        { max: number; windowMs: number }; // per provider name
  perRecipientDomain?: { max: number; windowMs: number }; // per recipient domain
}
```

When a layer is over budget at dispatch, the message is **re-queued with a short
1–5s jittered backoff** — it is never dropped, and the attempt is not counted
against the retry budget. A refused attempt does not consume a token from a
scope that still had budget. A custom limiter that only implements `acquire`
can still debit each scope separately. The default `InMemoryRateLimiter` is correct for a
single process; for multiple send workers implement the `RateLimiter` port
against Redis (shared counters).

```ts
createOutpost({
  // …
  rateLimits: {
    global: { max: 100, windowMs: 1000 },          // 100/s overall
    perProvider: { max: 80, windowMs: 1000 },      // 80/s per provider
    perRecipientDomain: { max: 10, windowMs: 1000 }, // 10/s per domain
  },
});
```

## Config overrides

These are partial overrides merged onto built-in defaults via `resolveConfig`.

### Retry

`Partial<RetryConfig>` — exponential backoff with full jitter for transient
failures (`DEFAULT_RETRY`).

| Field | Default | Description |
|---|---|---|
| `maxAttempts` | `5` | Max dispatch attempts before dead-lettering to `failed`. |
| `baseDelayMs` | `30_000` (30s) | Base backoff; first retry waits ~this before jitter. |
| `maxDelayMs` | `3_600_000` (1h) | Cap on the backoff. |

Backoff for the next attempt is `min(maxDelayMs, baseDelayMs * 2^(attempts-1))`,
then full-jitter (random in `[0, that]`).

### Retention

`Partial<RetentionPolicy>` — data minimization (`DEFAULT_RETENTION`). See
[workers.md](./workers.md) and [database.md](./database.md).

| Field | Default | Description |
|---|---|---|
| `operationalTtlDays` | `30` | Age after which a terminal outbox row's PII may be purged. |
| `inboxTtlDays` | `30` | Resolved by `createOutpost` and passed to the facade as `deps.config.retention`. The value is copied into `expires_at` for rows inserted after that. A later edit does not move deadlines already stored. The body is unreadable at the stored instant. The worker redacts from `expires_at`. It does not use the webhook window. A non-positive value is rejected. |
| `auditTtlDays` | `365` | Age after which audit events may be deleted. |
| `redactOnPurge` | `true` | When true, purge **redacts** PII (keeps the row + metadata + HMAC); when false it deletes the row. |
| `webhookWindowHours` | `72` | Grace window after a terminal state during which an outbox row is NOT purged, so late delivery/bounce webhooks can still arrive. The same cutoff deletes webhook rows of every disposition. |
| `batchSize` | `1000` | Rows redacted/deleted per batch, to avoid long table locks. |
| `batchPauseMs` | `50` | Wait after a full outbox, inbox, or audit batch before the next one. A short batch does not wait. A non-finite or non-positive value does not wait. |

### Sanitize limits

`Partial<SanitizeLimits>` — size ceilings (`DEFAULT_SANITIZE_LIMITS`). CRLF/NUL
header-injection rejection is always on regardless of these.

| Field | Default | Description |
|---|---|---|
| `maxSubjectBytes` | `2_000` | Max subject size. |
| `maxBodyBytes` | `5_000_000` (5 MB) | Max combined html+text body size. Empty body is rejected. |
| `maxRecipientBytes` | `320` | Max recipient address (RFC 5321 limit). |
| `maxHeaderValueBytes` | `4_000` | Max custom header value size. |

### Attachments

`Partial<AttachmentPolicy>` (`DEFAULT_ATTACHMENT_POLICY`).

| Field | Default | Description |
|---|---|---|
| `allowedMimeTypes` | `["application/pdf", "image/png", "image/jpeg", "image/gif", "text/plain", "text/csv"]` | MIME allow-list. |
| `maxSizeBytes` | `10_000_000` (10 MB) | Max single-attachment size. |

### Domain validation

`Partial<Omit<DomainValidationConfig, "mailboxProbe">>`
(`DEFAULT_DOMAIN_VALIDATION`).

| Field | Default | Description |
|---|---|---|
| `syntax` | `true` | RFC-5322-ish address syntax check. Always enforced at enqueue. |
| `mx` | `false` | Optional, cached MX lookup at dispatch. Requires an `MxResolver`. |
| `mxCacheTtlMs` | `3_600_000` (1h) | TTL for a fulfilled MX lookup, including an empty host list. A resolver rejection is not stored. |
| `mailboxProbe` | `false` (**forced**) | Per-mailbox existence probing is never supported — it is unreliable and damages sender reputation. The override type omits it and `resolveConfig` forces `false`. |

### Send batch size

| Option | Default | Description |
|---|---|---|
| `sendBatchSize` | `50` | Max rows the send worker claims per poll cycle. The `SendWorker` `batchSize` option can override this per worker. |

## Worked example

```ts
const outpost = createOutpost({
  repositories,
  providers: [resend],
  recipientHmacKey: process.env.OUTPOST_HMAC_KEY!,
  encryption: { mode: "symmetric", key: process.env.OUTPOST_AES_KEY! },
  rateLimits: { global: { max: 200, windowMs: 1000 } },
  retry: { maxAttempts: 8, baseDelayMs: 15_000 },
  retention: { operationalTtlDays: 14, redactOnPurge: true },
  sendBatchSize: 100,
  sanitizeHtml: (html) => sanitizeHtml(html), // a real sanitizer
});
```
