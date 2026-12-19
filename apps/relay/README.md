# B19 · Application-owned durable relay

This private Node 26 module implements [Mode A](../../docs/discovery/OUTPOST-DISC-001/TEMPLATE-SPEC.md) and ADR-012 for a participating application. It depends on a PostgreSQL client, the [fetch SDK](../client/) and the host's dedicated ML-KEM-768 seal and open adapters. The application owns rendering, localization, consent, occurrence identity and deadlines. No consumer is migrated. No SDK credential, key material, scheduler or provider is installed here.

## Host transaction

Apply [001.sql](001.sql) once in the application's own database under an owner transaction. Use a dedicated database and principal per trusted application environment. The namespace field separates keys but provides no authorization by itself. Never give the Server access to the host ledger. Restrict the writer to schema usage, insert and fingerprint comparison. Give the relay schema usage, row reads and updates only on state, lease, due_at, attempts, snapshot, message_id and correlation_id. Keep the fingerprint key stable for the lifetime of the ledger. Use a separate key pair from Server storage and retain access to older private keys while snapshots still need them.

1. Begin a business transaction with one checked-out PostgreSQL client. Create or recover the immutable UUID of the specific business occurrence. Give each independent notification its own occurrence. Keep that identity through retries and reconciliation.
2. In that transaction call `stage(db,{namespace,occurrence,render,sealer,macKey})`. Use a lowercase UUID, a fixed trusted namespace and at least 32 random MAC key bytes. The local render function returns the final flat raw payload with a stable expiry in UTC seconds or milliseconds. Follow the Server's restricted raw profile. No templates, secrets in identifiers or caller-defined headers cross this boundary.
3. Commit the domain change and sealed event together. Roll back both on any error. The host owns transaction boundaries. Staging the same event and bytes again returns `duplicate`. A changed fingerprint raises `conflict`. A retry of a delivery reads the stored snapshot without rendering again.

## Delivery to Server

Run `relayOne({db,namespace,opener,client,signal})` with an autocommit PostgreSQL client and the SDK created for the same environment. Schedule bounded calls externally. Pin the SDK origin and service identity to that environment. Set the effective expiry within the Server's deduplication window. The SDK transmits the exact decrypted JSON string with the persisted occurrence as its idempotency key. The relay never sends through a local fallback. It does not implement revocable auth-token generation checks and must stay off those flows.

- Each call claims at most one due row under a 15-second lease. Separate statements commit before network use. On interruption another process may retry after expiry. The original claimant cannot settle a replaced or expired lease.
- A queued or duplicate receipt links the Server identifiers and removes the sealed snapshot. Acceptance only records durable Server admission. It does not prove provider delivery.
- Ambiguous or retryable outcomes preserve the exact payload until the deadline. Retries use a bounded exponential delay plus any longer SDK retry floor. An interrupted settlement can be resolved by repeating the same write. A permanent rejection or exhausted time budget moves the obligation to `hold` for reconciliation. A held snapshot is removed on an expiry sweep by the same loop. Investigate errors without copying payloads or credentials to logs.
- Preserve tombstones and MACs through the reconciliation horizon. Never rotate the occurrence on uncertainty. A host retention procedure, independent key custody, deployment approval and a real lost-response exercise are required before rollout.

## Evidence

`node --check apps/relay/relay.mjs` checks syntax. See [G3 status](../../docs/discovery/OUTPOST-DISC-001/G3-STATUS.md) for execution evidence, including whether rolled-back business work, a lost 202, duplicate submission, and single committed ciphertext were observed.
