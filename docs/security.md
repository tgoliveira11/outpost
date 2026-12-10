# Security

> How Outpost protects message content, authenticates callers and webhooks, and
> minimizes PII. This page is the operator's reference; the rationale for
> each decision lives in the [ADRs](./adr/).

## Threat model at a glance

| Threat | Mitigation |
|---|---|
| Leaked DB dump / stolen backup / curious DBA / SQLi reading the table | Encryption at rest (bodies + recipients sealed); keys held outside the DB. A backup, WAL, or replica from before that row was resealed is still the old envelope. |
| Web tier compromise reading historical bodies | Asymmetric split or ML-KEM seal-only — the web tier holds only the encapsulation key, cannot decrypt |
| Duplicate transactional sends under retry | Enqueue dedupes on the idempotency key. Dispatch does not look that key up again. Resend receives the message id as `Idempotency-Key`. SMTP has no such key. A lost send lease can call the provider again. |
| Sender-reputation damage | Suppression list + bounce/complaint feedback + layered rate limiting |
| Header injection / spoofing (`\r\nBcc:`) | CRLF rejected in To/Subject/headers before dispatch |
| XSS in rendered bodies | HTML sanitization (pluggable strong sanitizer; built-in fallback) |
| Forged provider webhooks | Per-provider signature verification before any trust |
| Stolen/old API key | Opaque hashed keys, scopes, expiry, immediate revocation |
| PII accumulating forever in logs/audit | Configurable retention with redaction default |

## Encryption at rest

**This is encryption at rest, not end-to-end.** The provider necessarily
receives readable content to deliver it; Outpost protects the database and
backups, not the wire to the provider. Stated plainly so there is no false
privacy promise (ADR [0005](./adr/0005-encryption-at-rest-not-e2e.md),
ADR [0010](./adr/0010-ml-kem-768-at-rest.md)).

At rest is the database row after it has been sealed with the mode you
configured. It is not the SMTP or HTTPS hop to the provider, not the copy
the provider stores, and not a backup taken before that row was resealed.
`alg: "plain"` is base64 of the UTF-8 plaintext. Decoding it returns the
body. It is not a cipher.

### What is encrypted vs. clear

- **Sealed when a cipher mode is on:** recipient address, message body.
  Stored in the `recipient_sealed` / `body_sealed` JSONB columns.
- **Clear (queryable):** state, timestamps, provider, idempotency key,
  recipient **HMAC**, subject, caller metadata, and `lastError`. These stay
  clear so the polling worker and suppression lookups keep working. The HMAC
  remains correlatable if `recipientHmacKey` leaks. A new-mode `lastError`
  is a fixed message, still stored in the clear.

### Modes (`encryption` option)

```ts
// 1. Off (dev default). Columns hold base64 plaintext, alg "plain".
encryption: { mode: "none" }

// 2. Symmetric — one AES-256-GCM key seals and opens. Simple, single-process.
encryption: { mode: "symmetric", key: process.env.OUTPOST_AES_KEY! /* base64, 32 bytes */ }

// 3. Asymmetric — least-privilege split (recommended for the security brand).
//    Web/ingestion tier: public key only (omit privateKey → it cannot read back).
//    Send worker: include privateKey so it alone can decrypt.
encryption: { mode: "asymmetric", publicKey, privateKey }

// 4. Opt-in ML-KEM-768. Not the default. Needs crypto.encapsulate and
//    crypto.decapsulate (Node.js 24.7.0 or newer). engines stays >=18.17.0.
//    Omit decapsulationKeys, or pass [], on the web tier: that process can seal only.
encryption: {
  mode: "ml-kem-768",
  activeKeyId: "pq-2026-12",
  encapsulationKey: publicKeyMaterial,
  decapsulationKeys: [{ keyId: "pq-2026-12", privateKey: privateKeyMaterial }],
}

// 5. Bring your own — back the Encryptor port with AWS KMS / GCP KMS / Vault,
//    or pass a legacy-by-alg opener beside the strict ML-KEM opener during
//    an explicit transition.
encryption: { sealEncryptor, openEncryptor }
```

`MlKem768KeyMaterial` is a `KeyObject` whose `asymmetricKeyType` is
`ml-kem-768`, a SPKI or PKCS#8 PEM string, a DER `Buffer`, or
`{ der, encoding: "spki" | "pkcs8" }`. FIPS 203 sizes for ML-KEM-768 sit
inside SPKI (encapsulation, 1184-octet key) and PKCS#8 (decapsulation,
2400-octet key). The ciphertext is 1088 bytes and the shared secret is 32.
The constructor rejects a private key used as the encapsulation key and
does not keep it on the sealer.

Generate AES and RSA keys outside the database:

```bash
# Symmetric AES-256 key (base64, 32 bytes):
openssl rand -base64 32

# RSA keypair for asymmetric mode:
openssl genrsa -out outpost_private.pem 2048
openssl rsa -in outpost_private.pem -pubout -out outpost_public.pem
```

ML-KEM-768 key objects come from `node:crypto` `generateKeyPair` with
`asymmetricKeyType` `ml-kem-768` on a runtime that exposes
`encapsulate` and `decapsulate`. This package does not add a KEM library
and does not generate that key pair in the admin UI. Selecting
`mode: "ml-kem-768"` on a runtime without those two functions throws
`ml-kem-768 is not available in this runtime` before any row is inserted.
It does not fall back to `none`, AES, or RSA.

### ML-KEM-768 envelope, rotation, and strict open

The suite string is `ml-kem-768-hkdf-sha256-aes-256-gcm`. HKDF-SHA-256
derives 32 bytes from the KEM shared secret. The salt is the public UTF-8
string `outpost/pq/hkdf/v1`. The HKDF `info` and the AES-GCM associated
data are different length-prefixed segment strings. The JSON envelope is
`alg`, `pqVersion: 1`, `ciphertext`, `iv`, `tag`, `kemCiphertext`,
`keyId`, and `bound: true`. A missing or false `bound`, a missing
`keyId`, a `pqVersion` other than `1`, or any other `alg` fails closed on
this opener. `wrappedKey` stays the RSA-OAEP field and is not reused.

One `activeKeyId` seals. Omit `decapsulationKeys` or pass `[]` and the
process stays seal-only. A non-empty keyring must include the private key
for that `activeKeyId`, and that private key must be the pair of
`encapsulationKey`. A missing or different key is rejected with
`ml-kem-768 key was rejected`. `activeKeyId` and keyring ids cannot be
empty or only whitespace. Rotation replaces `activeKeyId` and
`encapsulationKey` and includes the matching new private key. The previous
private key stays on the worker keyring under its old `keyId`. That entry
opens envelopes stamped with it and does not seal. Unknown `keyId` does
not try another key. The strict opener does not open `plain`,
`aes-256-gcm`, `hybrid-rsa-aes-256-gcm`, or `redacted`.

`mode: "ml-kem-768"` and `{ sealEncryptor, openEncryptor }` are not fields
of one object. Combining them throws
`ml-kem-768 mode cannot include a custom encryptor pair`. Transition still
uses the bring-your-own object alone, with no `mode`.

AES and RSA keep one key and their current `bound` rules. An envelope
without `bound`, including `alg: "plain"`, still opens on its own reader.
An AES envelope whose `keyId` was removed still opens on that reader.
That historical path is not the ML-KEM guarantee.

Fixed failure strings (`ml-kem-768 open failed`, `ml-kem-768 seal failed`,
and the other messages in ADR 0010) are what `lastError` may store. They
do not include the body or key bytes. Decapsulation of a wrong ciphertext
of the right length returns a different shared secret and does not throw.
The GCM tag is the check.

The stdio host and the inbox use separate pairs. The host passes only the
email encapsulation key to `createOutpost`. The worker passes
`decapsulationKeys` for that same `activeKeyId`. Inbox `inboxSeal` is a
`MlKem768SealEncryptor` with another key id, and `inboxOpen` is a
`MlKem768OpenEncryptor` held by the authorized reader. A short reproduction
is [examples/ml-kem-mcp](./examples/ml-kem-mcp/README.md). It is not in the
npm tarball.

### Explicit transition

`migrateSeals` is the only reseal. `send` and `tickSend` do not rewrite
`alg`. A repository without `OutboxSealMigration` throws
`seal migration is not supported by this outbox` from `migrateSeals` and
continues to accept `send`.

```ts
const page = await outpost.migrateSeals({
  activeKeyId: "pq-2026-12",
  legacyOpeners: {
    plain: plainReader,
    "aes-256-gcm": aesReader,
    "hybrid-rsa-aes-256-gcm": rsaReader,
  },
  afterId: cursor,
  batchSize: 50, // default 50, cap 100
});
// page.lastId, page.done — repeat with afterId until done
```

The use case picks the reader from the column `alg`. Legacy envelopes
without `bound` open under that reader's historical rule, which does not
authenticate the old context. Both columns are sealed again, opened, and
compared before `replaceSealsIfUnchanged`. The compare-and-swap requires
the same `id`, `updatedAt`, and both JSON values. It does not write the
HMAC, subject, metadata, state, idempotency key, `lastError`, or attempt
count. `sending` rows are skipped. A `redacted` column is skipped and is
not treated as an empty body. A row already on the new suite, version 1,
`bound: true`, and the requested `activeKeyId` in both columns is opened
with the strict opener before it is skipped. Both seals must authenticate
under `{ messageId, column }`. Only then the row is left unchanged. If
either open fails, the row is not skipped: it counts as failed and the
JSON stays. A conflict leaves the concurrent writer's JSON. A failure
before the compare-and-swap leaves the previous JSON. Audit
`seal_migrated` is appended after the write, with `messageId`, `alg`, and
`keyId` only. If that audit write fails, the new seal stays, `migrated`
still increases, and `auditFailed` increases with it. `auditFailed` does
not count failures before the swap.

Until `done` with `failed === 0`, `conflicts === 0`, and
`skippedSending === 0`, keep dispatch on readers that can open the rows
you still have. A worker built with `mode: "ml-kem-768"` opens only the
new suite. Opening a `plain`, AES, or RSA row fails. Both seals stay
as stored, the provider is not called for that row, and the row returns
to `queued` or `failed` under the retry policy. The tick does not rewrite
the seals. To dispatch legacy rows during the transition, pass the
per-algorithm reader on the bring-your-own `openEncryptor`. A process
configured only as `symmetric` or `asymmetric` does not open the new
suite.

Backup the database, including the WAL or point-in-time strategy, and
copy the encapsulation and decapsulation keys outside the database before
the first page. Stop the send worker so a page does not observe a
`sending` row mid-flight. Load the old readers and the new keyring, with
the active private key present. Restoring a backup from before a row's
compare-and-swap returns that classical envelope. A backup taken in the
middle is mixed. Migration can continue: a row already on the active key
is skipped. Retention later replaces either seal shape with
`{ alg: "redacted", ciphertext: "" }`.

Admin POST of a secret key is still refused. An admin override does not
change the `encryption` object passed to `createOutpost`.

### Three rules that keep it from being theater

1. **Keys live outside the database.** Pull them from a KMS/Vault/secret
   manager. Never store a key in a column or in the same dump as the data. The
   bundled local-key classes are the reference and the dev default — for
   production, implement the `Encryptor` port against your KMS (envelope
   encryption).
2. **Seal-only tiers hold no decapsulation key.** For RSA, omit `privateKey`
   on the web tier: `HybridSealEncryptor.open()` throws by construction.
   For ML-KEM-768, omit `decapsulationKeys` or pass an empty array: `open()` throws
   `ml-kem-768 seal encryptor cannot open` and does not decapsulate. The
   worker holds the private keys. Compromising the web process does not
   hand it those keys. AES remains one shared key, so it does not give
   this split.
3. **Searchable HMAC for the recipient.** Because the recipient is sealed,
   suppression and idempotency-by-recipient would break. A deterministic keyed
   HMAC of the normalized address is stored as a separate searchable column
   (ADR [0006](./adr/0006-recipient-encrypted-plus-hmac.md)).

A new AES-GCM or hybrid envelope is authenticated to `messageId + ":" + column`
(`recipient` or `body`) and stamped `bound: true` in the existing JSON value.
`open` with that context checks `keyId` when the envelope has one, then
requires the same id and column. An envelope without `bound` still opens, so
rows sealed before this binding stay readable, including if they are copied.
`alg: "plain"` ignores the context. A bring-your-own encryptor that ignores
`SealContext` still produces ciphertext that can be copied between rows.
The ML-KEM opener does not use that historical AAD. Its associated data
binds the suite, `pqVersion` label `1`, `keyId`, message id, and column.
Copying that body onto another row makes `open` fail with
`ml-kem-768 open failed`. The provider is not called for that row.

### `recipientHmacKey` (required)

A keyed HMAC-SHA256 of the recipient address. It is **mandatory** even with
encryption off, because suppression matching and recipient lookups depend on it.

- The constructor requires a key at least **16 bytes** long. It does not measure entropy. Generate one with `openssl rand -base64 32`.
- Must live **outside the DB** (a leaked dump + the key would let an attacker
  confirm whether a known address is present).
- Must be **stable forever.** Changing it orphans every existing suppression
  entry and breaks recipient lookups for existing rows.

## API key authentication

- Keys are opaque, high-entropy secrets prefixed `opk_`. Only a **SHA-256 hash**
  is stored; the plaintext is shown **once** at creation and is unrecoverable.
- Each key carries a label, scopes, optional expiry, and a revoked flag —
  expiry and revocation are enforced on **every** request (no long-lived
  caching), so revocation is effectively immediate.
- Scopes implement least privilege:
  `messages:send`, `messages:read`, `messages:replay`, `suppressions:read`,
  `suppressions:write`, `keys:manage`, and `admin` (implies all).
- Present the key as `Authorization: Bearer opk_...` or `x-outpost-key: opk_...`.
  Missing/expired/revoked → `401`; valid key without the required scope → `403`.

```ts
const { secret } = await outpost.keys.create({ label: "ci", scopes: ["messages:send"] });
// store `secret` now — it is never shown again
await outpost.keys.revoke(keyId); // immediate
```

## Webhook authentication

Webhook endpoints are **not** API-key authenticated — the provider calls them.
Trust is established by verifying the provider's signature against the raw
request body **before** the payload is parsed or trusted
([TDR §5.2](./tdr.md#52-webhook-authentication)):

- **Resend** uses the Svix scheme (`svix-id` / `svix-timestamp` /
  `svix-signature`, HMAC-SHA256 over `id.timestamp.body`). Set `webhookSecret`
  on the provider. A secret that decodes to zero bytes after the `whsec_`
  prefix is rejected before the HMAC. Tampered or unsigned payloads are
  rejected and logged.
- The HTTP handler reads the **raw body** (`req.text()`) so the signature is
  verified over the exact bytes the provider signed — never re-serialize first.

Implementing a custom provider? `verifyWebhook(raw)` must throw
`WebhookVerificationError` on any signature failure.

## Input sanitization

Header checks run before dispatch. HTML sanitization runs at enqueue. It is
not run again on the decrypted body at dispatch:

- **Header-injection prevention** — CRLF / control characters rejected in `To`,
  `Subject`, and custom headers. This is the primary spam/spoofing defense.
- **HTML sanitization** — a built-in conservative stripper removes
  `<script>`/`<iframe>`/`on*=`/`javascript:` etc. For production, plug a hardened
  sanitizer via `createOutpost({ sanitizeHtml })` (e.g. `sanitize-html` or
  DOMPurify) — the built-in is a fallback, not a full sanitizer.
- **Template variable escaping** — variables are HTML-escaped on render.
- **Size + attachment limits** — configurable; oversized payloads rejected.

## PII minimization and retention

Bodies and recipients are PII; logs and the audit trail must not become a
permanent plaintext PII store. The retention worker (ADR
[0007](./adr/0007-retention-redact-keep-audit.md)):

- Inbox writes require a real encryptor. `{ mode: "none" }` still applies to
  email and is rejected before an inbox row is stored. The envelope is bound
  to the inbox id, tenant, and recipient. `readInbox` opens only after those
  checks, expiry, and a committed action. Open failures omit the body. The
  retention worker redacts `body_sealed` after `expires_at` (default 30 days)
  and keeps the row. A backup from before that redaction can still hold the
  envelope.
- Acts on rows that are still terminal, with `updatedAt` strictly before the
  cycle cutoff (operational TTL and webhook window), and whose body is not
  already redacted. The purge write repeats that select predicate. `sent` is
  outside the predicate, so a late bounce can still be recorded.
- A custom repository must implement `redactBatchIfEligible` and
  `deleteBatchIfEligible` or retention throws before it writes. `redactBatch`
  and `deleteBatch` remain id-only.
- **Redacts by default** (wipes `*_sealed` PII, keeps the audit row + HMAC),
  rather than deleting. Set `retention.redactOnPurge: false` to hard-delete.
- Operational TTL and audit TTL are independent (audit is kept longer).
- Webhook rows older than the outbox cutoff are deleted, including a stored
  recipient and the raw payload. New webhook records do not store the
  recipient. Bounce and complaint suppression uses the outbox HMAC.
- Runs in batches to avoid long table locks; logs counts per cycle so you can
  detect both "stopped cleaning" and "cleaning too much".

Encryption does **not** exempt data from expiry — sealed data is still purged on
schedule.

## Dependency audit

Two checks cover different trees. Neither one is a promise that every
install, or every later advisory, is empty.

The core gate is `npm audit --omit=dev --audit-level=high`
(`npm run audit:security`). `--audit-level=high` is only the process exit
threshold: the command fails when a finding is high or critical. The report
still lists info, low, and moderate. Verify with a JSON count, and keep that
file out of git:

```bash
npm audit --omit=dev --json > "$TMPDIR/outpost-audit-omit-dev.json" || true
node --input-type=module -e 'import { readFileSync } from "node:fs"; const counts = JSON.parse(readFileSync(process.argv[1], "utf8")).metadata.vulnerabilities; console.log(counts);' "$TMPDIR/outpost-audit-omit-dev.json"
```

`metadata.vulnerabilities` has `info`, `low`, `moderate`, `high`, `critical`,
and `total`. The exit status is not that count. `--audit-level` does not
remove keys from it.

`--omit=dev` audits production dependencies of this repository. The required
one is `zod@4.6.7`. A check of the lockfile runtime closure and of a minimal
packed tarball reported no advisories in that closure. Optional peers are
not installed by that command, so the same check does not speak for them.

`npm run audit:security:integrations` is the supplementary profile. Pull
request CI runs it on Node 24. It generates a temporary lock of `zod` and
these seven optional peers at the exact versions in this repository's
`package-lock.json`: `@opentelemetry/api`, `drizzle-orm`, `next`,
`nodemailer`, `react`, `react-dom`, and `@modelcontextprotocol/server`
at `2.4.0`. The audit of that lock passes
`--package-lock-only` and does not materialize `node_modules`.

The audited reference baseline is `next@16.5.0` and `nodemailer@10.6.3`.
Updating only those two versions, with scripts disabled, reported zero in
every `metadata.vulnerabilities` category, including `postcss@8.5.23` and
`sharp@0.35.6` pulled in by Next. This page does not record a run of
`npm run audit:security:integrations`.

Published ranges stay `next` `>=14.0.0`, `nodemailer` `>=9.0.1`,
`drizzle-orm` `>=0.45.2`, `@opentelemetry/api` `^1.9.0`, `react` `>=18.0.0`,
and `react-dom` `>=18.0.0`. `@modelcontextprotocol/server` is the exact
optional peer `2.4.0`. Before that baseline, a production-style install
of the six peers at the previous lock pins reported `next@16.2.9` (critical),
`nodemailer@9.0.1` (high), and `postcss` and `sharp` (high, via Next). The
lockfile of each application is what selects the versions in that
application's production.

## Supply-chain (publishing)

Outpost is published with **trusted publishing (OIDC) + provenance** — no
long-lived npm token in CI. See [publishing.md](./publishing.md) and ADR
[0009](./adr/0009-trusted-publishing-provenance.md).

## Email authentication (SPF / DKIM / DMARC)

Outpost does not configure DNS, but their absence collapses deliverability. Make
sure your sending domain has SPF, DKIM, and DMARC records before going live;
provider dashboards (Resend/SES) walk you through it. (A built-in health check
is planned for Phase 2.)
