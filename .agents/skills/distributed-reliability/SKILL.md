---
name: distributed-reliability
description: Outpost dispatch, leases, retries, and worker overlap. Use when changing SendWorker, DispatchMessage, claim, updateState, or retry classification.
---

# Dispatch and leases

Claim uses `FOR UPDATE SKIP LOCKED`, then the transaction commits before `provider.send`. `updateState` writes by primary key with the current time. It does not check the expected state or a lease owner.

A row left in `sending` past `staleSendingLeaseMs` (default five minutes) can be claimed again. If the first send is still running, both can call the provider. `SendWorker` does not serialize overlapping ticks. `RetentionWorker` does.

`DispatchMessage` treats an error that is not a recognized permanent provider failure as a retry, including a throw from the state write after the provider has already accepted. Recognition is the public pair `errorClass: "permanent"` and `code: "provider_permanent"`, not class identity across bundles. A process kill before that catch is a different case. Do not collapse them.

Resend receives the message id as `Idempotency-Key`. That is a provider guarantee, not a database guarantee. SMTP has no such key. Do not claim at-most-once for SMTP.

Rate limits, when set, are in-process. Do not describe them as cluster-wide.

References: `docs/adr/0002-send-worker-polls-outbox.md`, `src/application/dispatch-message.ts`, `src/workers/send-worker.ts`, `docs/backlog.md`.
