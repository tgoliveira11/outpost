---
name: transactional-outbox
description: Outpost enqueue, persistence, and transaction behavior. Use when changing send(), EnqueueMessage, outbox repositories, or a caller's business transaction.
---

# Transactional outbox

`outpost.send()` writes the outbox row and returns. It does not call the provider. `SendWorker` polls. There is no second queue.

`send()` takes no transaction argument. Shipped Drizzle and in-memory repositories commit the outbox row and the `enqueued` or `suppressed` audit together. If that audit write throws, no row remains. A custom repository without `insertWithEnqueueAudit` keeps two steps, and a failed audit append can leave the row. A Postgres insert that loses `outpost_outbox_idempotency_key_uq` returns the existing row with `deduplicated: true` (HTTP 200). The in-memory repository does not emulate that index. A caller can still pass Drizzle repositories built on a transaction handle. A new public transaction parameter is not approved.

The idempotency key is required. The application checks for an existing key, then inserts.

Do not describe `send()` as atomic with the caller's business write unless the caller built the repositories inside that transaction.

References: `docs/adr/0001-persist-before-dispatch.md`, `docs/adr/0003-idempotency-key-required.md`, `src/application/enqueue-message.ts`.
