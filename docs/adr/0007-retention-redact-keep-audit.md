# ADR 0007: Retention = redact PII, keep audit; act on terminal + aged only

- Status: Accepted
- Date: 2026-06-29

## Context

Bodies and recipients are PII; an outbox and audit trail that keep them forever
become a permanent plaintext-PII liability (and at-rest encryption does not
exempt data from expiry). But blindly deleting rows is dangerous: deleting a
message before its webhook window closes breaks bounce/complaint handling and
idempotency, and deleting the audit row destroys the "who did what when" record
that the system exists to provide. Data minimization and auditability pull in
opposite directions and must be reconciled.

## Decision

The retention worker **redacts rather than deletes by default**: it wipes the
PII payload (`*_sealed` columns) while keeping the audit row (metadata + HMAC).
It acts **only on rows in a terminal state that are past both the operational
TTL and the webhook grace window** — never on `sent` alone. Operational and
audit data have independent TTLs. Purges run in **batches** (default 1000).
After a full batch the worker waits `batchPauseMs` (default 50) before the next
batch. A short batch does not wait, and a non-finite or non-positive pause does
not wait. Realized by the
`RetentionPolicy` domain type (`src/domain/retention.ts`, `purgeCutoff` takes the
most conservative of the two cutoffs), the `RetentionWorker`, and
`OutboxRepository.claimTerminalForPurge`. The purge write repeats that select
predicate against the cutoff `PurgeRetention` already computed for the cycle:
the id is in the claimed batch, the state is one of `TERMINAL_STATES`,
`updatedAt` is strictly before the cutoff, and the body seal's `alg` is not
`redacted`. `PurgeRetention` calls `redactBatchIfEligible` or
`deleteBatchIfEligible` with that cutoff. A custom repository must implement
both methods or retention throws before it writes. `redactBatch` and
`deleteBatch` stay id-only for existing callers. The worker logs how many rows
it touched per cycle. The shipped audit repositories wait `batchPauseMs` after
a full delete batch. `purgeOlderThan` accepts that pause as an optional third
argument, and a custom repository may ignore it. Webhook deletion stays one
statement.

## Consequences

- PII expires on a policy while the audit trail survives — satisfies
  data-minimization without losing accountability.
- Safe to run concurrently with the send worker. The purge write repeats the
  terminal, aged, not-yet-redacted select, so a row that leaves that set after
  it was selected (a DLQ replay back to `queued`) is left unchanged.
- Batched deletes avoid long locks that would block dispatch.
- Per-cycle counts make both failure modes observable: "stopped cleaning" and
  "cleaning too much."
- Cost: redacted rows still occupy storage (audit metadata is retained for its
  own, longer TTL); true deletion requires opting out of `redactOnPurge`.

## Amendment (2026-12-09)

Inbox bodies join this worker. `createOutpost` resolves `retention.inboxTtlDays`
(default 30). The facade copies that resolved value into `expires_at` for the
new row only. That deadline does not wait for the email webhook window.
Changing the policy later does not move deadlines already stored.
The body is unreadable at the stored `expires_at`
even before the sweep. The sweep replaces `body_sealed` with
`{ alg: "redacted", ciphertext: "" }` and keeps the row so the action can still
deduplicate. A backup, WAL, or replica from before that write can still hold
the previous envelope. Encryption keys stay outside that backup.

## Alternatives considered

- **Hard-delete on expiry.** Loses the audit trail and risks purging before the
  webhook window. Rejected as default (available via `redactOnPurge: false`).
- **Never purge (rely on encryption).** Encryption protects at rest but does not
  satisfy data-minimization or limit blast radius over time. Rejected.
