# Workers

> The SendWorker and RetentionWorker: long-running loops vs. cron ticks, their options, why concurrent workers are safe, and a Vercel Cron example.

Outpost separates *enqueue* from *send*. `outpost.send()` only persists a row;
the **SendWorker** is what actually delivers it. The **RetentionWorker** enforces
data minimization on aged terminal rows. Both are exported from
`@tgoliveira/outpost/workers` and are also reachable on the client as
`outpost.send_worker` and `outpost.retention_worker`.

> If no send worker is running (loop or cron tick), nothing leaves the building —
> messages just sit in `queued`.

## Two deployment shapes

Both workers expose the same surface: a long-running `start()` / `stop()` loop,
and a single `tick()` for cron / route-handler deployments.

### 1. Long-running loop (worker dyno / container)

```ts
import { outpost } from "@/lib/outpost";

outpost.send_worker.start();        // poll loop
outpost.retention_worker.start();   // hourly loop

// graceful shutdown:
process.on("SIGTERM", () => {
  outpost.send_worker.stop();       // in-flight dispatches finish; no new tick starts
  outpost.retention_worker.stop();
});
```

`start()` is idempotent (a second call is a no-op while running). `stop()` clears
the timer; in-flight dispatches complete but no new tick begins.

### 2. Cron / route handler (serverless)

Call `tick()` (or the client conveniences `tickSend()` / `tickRetention()`) once
per invocation:

```ts
// app/api/cron/outpost-send/route.ts
import { outpost } from "@/lib/outpost";
export const runtime = "nodejs";

export async function GET() {
  const report = await outpost.tickSend(); // { claimed, outcomes }
  return Response.json(report);
}
```

`tickSend()` returns a `SendTickReport`: `{ claimed: number, outcomes: DispatchOutcome[] }`.
Each outcome is one of `{ kind: "sent" }`, `{ kind: "retry" }`,
`{ kind: "rate_limited" }`, `{ kind: "failed" }`, `{ kind: "skipped" }`.
A recipient listed after enqueue finishes as `{ kind: "skipped", reason: "recipient suppressed" }` with state `suppressed`, and the provider is not called.
`tickRetention()` returns a `PurgeReport`:
`{ operationalProcessed, auditDeleted, redacted }`.

## SendWorker options

`new SendWorker(deps, options?)` — the client constructs one with defaults; supply
options only when constructing your own.

| Option | Default | Description |
|---|---|---|
| `intervalMs` | `1000` | Poll interval for the long-running loop. |
| `batchSize` | `config.sendBatchSize` (default `50`) | Max messages claimed per tick. |
| `concurrency` | `10` | Max concurrent dispatches within a tick. |

```ts
import { SendWorker } from "@tgoliveira/outpost/workers";
const worker = new SendWorker(outpost.deps, { intervalMs: 500, batchSize: 100, concurrency: 20 });
worker.start();
```

Within a tick, the worker claims up to `batchSize` rows and dispatches them with
bounded `concurrency`; a single message that throws unexpectedly is caught and
logged so it can't kill the whole tick.

## Why concurrent workers can share one outbox

The SendWorker polls the outbox and claims a batch with
`SELECT … FOR UPDATE SKIP LOCKED` inside a transaction, immediately flipping the
claimed rows to `sending`. Two workers polling at the same instant skip each
other's locked rows. The claim returns `state: "sending"` and the `updatedAt`
that this claim wrote. A later dispatch write lands only while the row is still
`sending` with that same `updatedAt`. You can run more than one instance.

That does not make a provider call exactly once. A `sending` row whose
`updatedAt` is older than the lease (`staleSendingLeaseMs`, default five
minutes, passed through `createOutpost`) can be claimed again. If the first
send is still in flight, the provider can be called a second time. The first
worker's later write does not change the row. Resend is given the message id as
`Idempotency-Key`. SMTP has no such key. Eligibility:

- state is `queued`, `next_attempt_at <= now`, and `scheduled_for` is null or in the past, or
- state is `sending` and `updated_at` is before `reclaimBefore`.

Rows are claimed oldest-`next_attempt_at`-first.

> The default `InMemoryRateLimiter` is per-process. If you run multiple send
> workers and need shared rate limits, implement the `RateLimiter` port against
> Redis. See [configuration.md](./configuration.md#rate-limits-ratelimitconfig).

## RetentionWorker

`new RetentionWorker(deps, options?)`.

| Option | Default | Description |
|---|---|---|
| `intervalMs` | `3_600_000` (1 hour) | Loop interval. Retention is not latency-sensitive. |

The worker runs `PurgeRetention`, governed by the `retention` config (see
[configuration.md](./configuration.md#retention)). It is deliberately
conservative:

- It selects rows in a **terminal** state (`delivered`, `bounced`,
  `complained`, `failed`, `suppressed`) whose `updatedAt` is strictly before
  the cutoff for that cycle (the more conservative of `operationalTtlDays` and
  the `webhookWindowHours` grace window) and whose body seal is not already
  `{ alg: "redacted" }`. The purge write repeats that predicate. A row replayed
  to `queued` after the select keeps its state and its sealed body and recipient.
- `PurgeRetention` calls `redactBatchIfEligible` or `deleteBatchIfEligible`
  with the cutoff it already computed. A custom repository must implement both
  methods or retention throws before it writes. `redactBatch` and `deleteBatch`
  remain id-only for existing callers.
- By **default it redacts, not deletes** (`redactOnPurge: true`): PII columns are
  overwritten with a `{ alg: "redacted" }` tombstone while the row, its metadata,
  and the recipient HMAC survive — satisfying data minimization without
  destroying the audit trail. Set `redactOnPurge: false` to hard-delete.
- Redaction is idempotent (already-redacted rows are skipped) and runs in
  batches of `batchSize` to keep table locks short. After a full outbox, inbox,
  or audit batch the worker waits `batchPauseMs` (default 50). An empty batch
  ends that loop, including when `batchSize` is not a positive finite number
  and the call returns no rows. A short batch does not wait.
- When `agentActions.repository` is set, the same cycle redacts inbox rows
  whose `expires_at` is at or before the clock. The body becomes unreadable at
  that instant even if this sweep has not run. Redaction keeps the row.
  The facade copies `inboxTtlDays` from `createOutpost`'s resolved retention
  policy into `expires_at` for that insert. The default is 30. A later policy
  change applies only to new rows. The age does not use the webhook window.
  The inbox loop uses the same empty-batch stop as the outbox loop. A
  repository without `redactExpiredInbox` makes the cycle throw before it
  writes. A backup taken before redaction can still hold the envelope.
  [examples/ml-kem-mcp](./examples/ml-kem-mcp/README.md) sets a short positive
  `inboxTtlDays` so that order can be observed without waiting 30 days. The
  default for other processes stays 30. That directory is not in the npm tarball.
- Audit events have an independent, longer TTL (`auditTtlDays`, default 365).
  The shipped audit repositories wait the same `batchPauseMs` after a full
  delete batch. A custom repository may ignore that optional argument. Webhook
  deletion is one statement, not a multi-batch loop.
- Webhook rows of every disposition, including `pending`, are deleted when
  `receivedAt` is strictly before the same outbox cutoff. A row at that instant
  stays. A custom webhook repository without `deleteOlderThan` keeps its rows,
  and the outbox purge still runs. New records store a null `recipient`. The
  raw payload is deleted with the row and is not rewritten in place.

### start / stop while a tick is in flight

This lifecycle applies to **RetentionWorker only**. Do not assume the same
serialization on `SendWorker`.

- `start()` is idempotent: a second call while already running is a no-op.
- `stop()` clears the scheduled timer and prevents a new tick from starting. It
  does **not** cancel a tick that is already in flight.
- If `stop()` then `start()` happen while that tick is still pending, the
  in-flight work finishes once. No second `execute()` runs for the same tick.
  When it completes and the worker is running again, a **single** timer is
  armed for the next interval.
- The follow-up is always `setTimeout` (including `intervalMs` 0 or negative,
  which follow `setTimeout` delay semantics) so the loop yields instead of
  stacking synchronous ticks.
- A thrown tick is logged and does not leave a second loop behind.
- Manual `tick()` for cron / route-handler deployments is unchanged.

## Vercel Cron example

Define two cron routes and schedule them in `vercel.json`. Both must run on the
Node.js runtime (`node:crypto` is used):

```ts
// app/api/cron/outpost-send/route.ts
import { outpost } from "@/lib/outpost";
export const runtime = "nodejs";
export async function GET() {
  return Response.json(await outpost.tickSend());
}
```

```ts
// app/api/cron/outpost-retention/route.ts
import { outpost } from "@/lib/outpost";
export const runtime = "nodejs";
export async function GET() {
  return Response.json(await outpost.tickRetention());
}
```

```json
// vercel.json
{
  "crons": [
    { "path": "/api/cron/outpost-send", "schedule": "* * * * *" },
    { "path": "/api/cron/outpost-retention", "schedule": "0 * * * *" }
  ]
}
```

Protect cron routes (e.g. verify a Vercel cron secret header) so they aren't
publicly triggerable. See [nextjs.md](./nextjs.md) for the rest of the App
Router wiring.
