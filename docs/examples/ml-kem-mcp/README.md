# ML-KEM-768 for the outbox, the inbox, and the stdio host

Synthetic reproduction for `@tgoliveira/outpost@2.1.0`. It is part of the git
checkout and is not in the npm tarball. Recipients stay on `example.test`.
Keys are generated in the process and are not written to disk.

The package still supports Node.js >=18.17.0. This example needs Node.js
24.7 or newer because ML-KEM-768 uses `crypto.encapsulate` and
`crypto.decapsulate`. The stdio launcher also needs the optional peer
`@modelcontextprotocol/server@2.4.0`. The client in this directory is
`@modelcontextprotocol/client@2.4.0`.

## Two key pairs

| Material | Where it is used |
|---|---|
| Email encapsulation key, id `example-pq-email` | stdio host, through `createOutpost({ encryption: { mode: "ml-kem-768" } })` with no `decapsulationKeys` |
| Matching email private key | send and retention worker only |
| Inbox encapsulation key, id `example-pq-inbox` | host `inboxSeal`: `MlKem768SealEncryptor` from `@tgoliveira/outpost/adapters` |
| Matching inbox private key | authorized reader only, as `inboxOpen`: `MlKem768OpenEncryptor` |

The host does not call the provider. A worker without the matching private
key cannot open the outbox. `createOutpost` rejects a private key that is
not the pair of the encapsulation key (`ml-kem-768 key was rejected`).
Omitting `decapsulationKeys` leaves a seal-only opener. Its `open()` throws
`ml-kem-768 seal encryptor cannot open` and does not send.

Both pairs use the published suite
`ml-kem-768-hkdf-sha256-aes-256-gcm`. ML-KEM-768 encapsulates a shared
secret, HKDF-SHA-256 derives 32 bytes, and AES-256-GCM encrypts the column.
The JSON stores `alg`, `pqVersion: 1`, `ciphertext`, `iv`, `tag`,
`kemCiphertext` (1088 bytes), `keyId`, and `bound: true`. `wrappedKey` is
the RSA-OAEP field and is not used. Subject, metadata, `lastError`, state,
and the recipient HMAC stay in the clear. The provider still receives the
address and the body. This is encryption at rest, not end-to-end encryption.

## What the run checks

1. `outpost_request_action` with `send_email` returns MCP `queued`.
2. Before `tickSend`, `recipient_sealed` and `body_sealed` are the suite
   above, with `pqVersion` 1, the email key id, `bound` true, a 1088-byte
   `kemCiphertext`, no `wrappedKey`, and no marker in those columns.
3. After the worker, MCP is `accepted` and the outbox row is `sent`. The
   local SMTP collector received the synthetic recipient and the exact text
   and HTML. `accepted` and `sent` are local acceptance. SMTP has no
   delivery webhook, so the row does not become `delivered`.
4. `post_notice` returns MCP `available`. The host maps the core state
   `committed` to that name. The published projector does not translate
   core names. SQL shows the inbox suite and the other key id. The reader
   recovers the body.
5. `inboxTtlDays` in this process is `20/86400` (about 20 seconds). The
   product default remains 30 days. At `expires_at`, `readInbox` is empty
   while the envelope is still stored. `tickRetention` then writes
   `{ alg: "redacted", ciphertext: "" }`, keeps the inbox id and the action
   link, and leaves the email audit rows. A second tick redacts nothing.
   Use a short positive value only to reproduce that order. Do not use it
   as a production retention policy.

SQL is `drizzle/0000` through `drizzle/0003` from this git checkout.
Annotated tag `v2.1.0` points at that commit, so those four files match the
tag. `0003` is not inside the npm tarball.

## Run

From this directory, on Node.js 24.7 or newer:

```bash
npm install
npm run check
```

`npm install` pins `@tgoliveira/outpost@2.1.0` and the peers in
`package-lock.json`. Postgres is a disposable local process. SMTP listens
on `127.0.0.1` and does not relay. Both are removed when the process exits.
The printed JSON has states and key ids. It does not include PEM, the HMAC,
or the database URL.
