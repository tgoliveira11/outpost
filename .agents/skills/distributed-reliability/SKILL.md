---
name: distributed-reliability
description: Outpost dispatch, leases, retries, and worker overlap. Use when changing SendWorker, DispatchMessage, claim, updateState, or retry classification.
---

# Dispatch and leases

Claim uses `FOR UPDATE SKIP LOCKED`, then the transaction commits before `provider.send`. The claim returns the `updatedAt` it wrote. Dispatch transitions out of `sending` use `updateStateWhileSending` and write only while that timestamp still matches. `updateState` stays an unfenced primary-key write for webhook and replay.

A row left in `sending` past `staleSendingLeaseMs` (default five minutes, honored from `createOutpost`) can be claimed again. If the first send is still running, both can call the provider. The stale worker's later write does not change the row. `SendWorker` does not serialize overlapping ticks. `RetentionWorker` does.

`DispatchMessage` treats an error that is not a recognized permanent provider failure as a retry only when it is thrown by the pipeline or by `provider.send` and the claim still matches. A throw or a zero-row result from the fenced write is not a provider retry. An audit failure after `sent` is committed does not requeue. Recognition is the public pair `errorClass: "permanent"` and `code: "provider_permanent"`, not class identity across bundles. A process kill before the state write is a different case. Do not collapse them.

Resend receives the message id as `Idempotency-Key`. That is a provider guarantee, not a database guarantee. SMTP has no such key. Do not claim at-most-once for SMTP.

Rate limits, when set, are in-process. Do not describe them as cluster-wide.

References: `docs/adr/0002-send-worker-polls-outbox.md`, `src/application/dispatch-message.ts`, `src/workers/send-worker.ts`, `docs/backlog.md`.
