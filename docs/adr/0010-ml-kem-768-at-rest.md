# ADR 0010: Opt-in ML-KEM-768 at rest

- Status: Accepted
- Date: 2026-12-06

## Context

ADR [0005](./0005-encryption-at-rest-not-e2e.md) keeps encryption at rest
optional and explicitly not end-to-end. AES-256-GCM and the RSA hybrid still
seal the recipient and the body. A record or backup taken before a row is
resealed, the provider, and the columns that stay in the clear are outside
that seal.

ML-KEM-768 (FIPS 203) is available from `node:crypto` on Node.js 24.7.0
(`crypto.encapsulate` / `crypto.decapsulate`). The package `engines` field
stays `>=18.17.0`. Turning the new mode on must not add a cryptographic
dependency, must not rewrite historical AES or RSA rules, and must not change
`send()` or a send tick into a migration.

## Decision

`encryption.mode` defaults to `"none"`. A fifth option,
`{ mode: "ml-kem-768" }`, is opt-in.

The suite name is `ml-kem-768-hkdf-sha256-aes-256-gcm`. Encapsulation uses
ML-KEM-768. HKDF-SHA-256 (salt `outpost/pq/hkdf/v1`, 32-byte output) derives
the AES-256-GCM key. The KEM shared secret is not the AES key. The
authenticated associated data is separate from the HKDF `info`. Both use
length-prefixed UTF-8 segments. The JSON envelope adds `pqVersion: 1` and
`kemCiphertext`. It does not reuse `wrappedKey`. `bound` must be true and
`keyId` is required. There is no new SQL column: the existing JSONB absorbs
the fields.

`createOutpost` accepts one encapsulation key and `activeKeyId`.
`decapsulationKeys` is optional. Omit it, or pass an empty array, on the
web tier and the opener is the sealer, which throws
`ml-kem-768 seal encryptor cannot open` and does not decapsulate. A
non-empty keyring is a worker. It must include the private key whose
`keyId` is `activeKeyId`, and that private key must be the pair of
`encapsulationKey`. A missing or non-matching active private key is
rejected with `ml-kem-768 key was rejected` before any row is sealed.
`activeKeyId` and every keyring `keyId` that is empty or only whitespace
is rejected (`ml-kem-768 active key id is required` for the active id,
`ml-kem-768 key was rejected` for a keyring id). The worker keyring opens
only the `keyId` on the envelope. A retired private key opens and does
not seal. There is one active seal key. Rotation replaces `activeKeyId`
and the encapsulation key and leaves the previous private key on the
worker keyring next to the new active pair.

`mode: "ml-kem-768"` and `{ sealEncryptor, openEncryptor }` are separate
variants. One object that carries both is rejected with
`ml-kem-768 mode cannot include a custom encryptor pair` and does not
build either encryptor. The bring-your-own pair stays the object that has
no `mode`.

The ML-KEM opener is strict. It does not open `plain`, AES, RSA, or
`redacted`, and it does not scan other keys or fall back to the active key.
`LegacyAlgorithmOpenEncryptor` is a separate object. It selects a reader by
`alg` for an explicit transition. A worker configured with
`mode: "ml-kem-768"` opens only the new suite. During transition, a caller
who must dispatch legacy rows passes the per-algorithm reader through the
bring-your-own pair.

`outpost.migrateSeals({ activeKeyId, legacyOpeners, afterId, batchSize })`
is the only reseal. It does not run inside `send` or `tickSend`.
`OutboxSealMigration` is its own port. A repository that does not implement
it keeps sending. Pages are stable by `id`. `batchSize` defaults to 50 and
caps at 100. The caller repeats with `afterId` until `done`. A row is
written only after both columns round-trip, and only when `id`,
`updatedAt`, and both JSON values still match. The compare-and-swap does
not touch the HMAC, subject, metadata, state, idempotency key, `lastError`,
or attempts. `sending` and `redacted` rows are skipped. A row already on
the active suite, version 1, `bound: true`, and `activeKeyId` in both
columns is not rewritten only after the strict opener authenticates both
seals with `{ messageId, column }`. If either open fails, the row counts
as failed and the JSON stays. Audit event `seal_migrated` is appended
after the write and records `messageId`, `alg`, and `keyId` only. An audit
failure does not roll the seal back. The row still counts as `migrated`,
and the page also increments `auditFailed`. `auditFailed` does not count
failures before the compare-and-swap. This record does not claim a suite
has passed, and it does not place the mode in the 2.0.0 release.

Failures in this mode use fixed messages. They do not include plaintext,
key material, or a raw `err.message`. Decapsulation success does not
authenticate; the AES-GCM tag does. ML-KEM implicit rejection means a
wrong ciphertext of the right length yields a different shared secret.

Node 20 does not provide `encapsulate` or `decapsulate`. Selecting this
mode throws `ml-kem-768 is not available in this runtime` before any row
is inserted. It does not fall back to `none`, AES, or RSA. The written
floor for the opt-in mode is Node.js 24.7.0. The constructor checks the
two functions. It does not compare `process.version`.

Admin config POST still refuses a secret key. `createOutpost` does not
read an admin override of `encryption.mode`.

Take a database backup, including the WAL or PITR strategy, and copy keys
outside the database before the first page. Stop the send worker for the
migration. Load the old openers and the new keyring, including the active
private key. Continue until `done` with `failed === 0`,
`conflicts === 0`, and `skippedSending === 0`. An extra pass migrates
nothing. Only then point dispatch at the strict opener. Restoring an
earlier backup returns classical envelopes. A backup or WAL from before
that row's compare-and-swap stays `plain`, AES, or RSA. A mid-migration
backup is mixed; already migrated rows are skipped if migration resumes.

## Consequences

- Default installs stay on `alg: "plain"`. That value is base64 of the
  UTF-8 body. It is not confidential.
- AES and RSA keep one key and the current `bound` and missing-`keyId`
  rules. An unbound AES envelope, or one whose `keyId` was removed, still
  opens on the legacy reader. That is not the new mode's guarantee.
- Subject, metadata, `lastError`, state, timestamps, provider, idempotency
  key, and the recipient HMAC stay in the clear. A leaked HMAC key still
  lets someone test known addresses. The provider still receives the body
  and the address in the clear. Transport to the provider, and what the
  provider stores, stay outside this ADR.
- A row that has not been migrated, and any backup, WAL, or replica from
  before that row's reseal, stay outside the new suite.
- Retention still replaces both sealed columns with
  `{ alg: "redacted", ciphertext: "" }`. `get` and `list` still omit the
  body and the address. New webhook rows still store no recipient.
- `engines` does not rise. Operators who select the mode need a runtime
  that exposes the two functions.
- No cryptographic library is added. Evidence for the acceptance criteria
  is not this record. A quality session runs the named commands. An
  independent review reads the diff and these docs. This ADR does not
  claim those checks passed, and it is not a release.

## Alternatives considered

- **A new KEM library.** Rejected. The authorization is `node:crypto` only.
- **Using the KEM shared secret as the AES key.** Rejected. SP 800-227
  feeds the KEM secret into a KDF. HKDF-SHA-256 is already in Node 20 and
  Node 24.
- **Joining AAD fields with `:`.** Rejected. `keyId` may contain `:`. The
  historical AAD `messageId:column` stays on AES and RSA only.
- **Reusing `wrappedKey`.** Rejected. That field is the RSA-OAEP block.
- **Letting the new opener fall back to legacy algorithms or the active
  key.** Rejected. Transition is an explicit reader selected by `alg`.
- **Resealing inside `send` or `tickSend`.** Rejected. Migration is a
  separate use case so a third-party outbox that lacks the port still
  sends.
- **Raising `engines` or making the mode the default.** Rejected. The mode
  is opt-in. Node 20 must keep constructing the three existing modes.
- **Closing the historical unbound AES path in this change.** Rejected.
  Absence of the old authentication is not the new guarantee.
