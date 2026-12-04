---
name: transactional-outbox
description: Outpost enqueue, persistence, and transaction behavior. Use when changing send(), EnqueueMessage, outbox repositories, or a caller's business transaction.
---

# Transactional outbox

`outpost.send()` writes the outbox row and returns. It does not call the provider. `SendWorker` polls. There is no second queue.

`EnqueueMessage` inserts, then appends the `enqueued` audit as a later await. If the audit throws and the caller did not share a transaction, the row remains. `send()` has no transaction argument. A caller can pass Drizzle repositories built on the handle from `db.transaction`. That pattern is possible today. A new public parameter is not approved.

The idempotency key is required. Postgres has a unique index. The application checks then inserts. A concurrent duplicate on Postgres fails the extra insert. It does not automatically return `deduplicated: true`. The in-memory test repository does not enforce the unique index.

Do not describe `send()` as atomic with the caller's business write unless the caller built the repositories inside that transaction.

References: `docs/adr/0001-persist-before-dispatch.md`, `docs/adr/0003-idempotency-key-required.md`, `src/application/enqueue-message.ts`.
