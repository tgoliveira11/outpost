# ADR 0011: Let the hosted project queue sleep between admissions

- Status: Accepted
- Date: 2026-12-21

## Context

The [production configuration](../idle/production.md) enables this on the hosted Server. Standalone keeps ADR 0002. Hosted guarded mode makes an explicit exception to the ingestion queue-write rule for an opaque verification only. No change to the SDK, published artifacts, public enqueue schema, Standalone schedules, project quotas or provider policy. See the [evidence, economics and rollout](../idle/README.md).

### Existing deployment at f9184a4

```mermaid
flowchart LR
  Client -->|M2M and occurrence| API
  API -->|verify key, source, policy, seal| DB[(project_messages)]
  DB -->|commit then 202| API
  API -->|Next after, OIDC| Worker
  Cron -->|every minute| Worker
  Worker -->|legacy SQL| Old[(messages)]
  Worker -->|project_mail.claim| DB
  Worker -->|proof| Server
  Server -->|sign fence| DB
  Worker -->|one opening| Vault
  Vault --> Worker
  Worker -->|relay| Server
  Server -->|reserve, finish and receipt| DB
  Server -->|stable key| Resend
  Resend -->|signed webhook| Server
```

The client must supply its stable idempotency key. The hosted service does not share a transaction with the client's business database. Standalone callers keep their own transaction and polling contract. The precommit warm signal only prepares connections. It cannot claim work. The ordinary wake is postcommit, bounded to one claim, and can be lost. Both worker triggers already compete on one SQL authority. The current cron also services the legacy showcase. SQL 030 and src/wake.ts handle op.messages signal generations, not admissions into op.project_messages. Reusing that relay would leave the latter uncovered.

## Decision

```mermaid
sequenceDiagram
  participant A as Authenticated admission
  participant P as PostgreSQL
  participant Q as Vercel Queues
  participant C as Guard consumer
  participant W as Existing Worker
  A->>P: Enqueue fresh row and lock opaque ID in same transaction
  A->>Q: Schedule signed existence check for +10 s
  alt Missing positive scheduler receipt
    A->>P: Roll back, return 503
  else Durable receipt
    A->>P: COMMIT
    A-->>W: after callback with existing OIDC wake
  end
  Q->>C: Delayed or repeated verification
  C->>P: Try transaction lock, read fresh snapshot
  alt Busy or read failed
    C-->>Q: Retry
  else Absent after rollback or terminal
    C-->>Q: Acknowledge
  else Outstanding
    C->>W: Authenticated wake only
    C->>P: Read again
    C-->>Q: Acknowledge only if done, otherwise retry
  end
```

Fresh admission only. The advisory lock precedes scheduling and lives until commit or abort. SQL 053 takes the matching nonblocking lock and uses a second statement under READ COMMITTED. A premature check cannot mistake an uncommitted row for rollback. A hash collision adds contention. A queue timeout can leave a harmless orphan verification. The 1,200 ms application timeout covers the receipt wait, excluding SQL round trips, and cannot cancel an already submitted request. A transaction-local two-second idle timeout bounds abandoned sessions. Failure returns 503 before acceptance. Retry the same occurrence. No delivery signal on rollback. Shadow schedules after commit and observes without waking. Shadow cannot prove protection of the commit gap.

The delayed payload is an opaque random UUID and a topic-bound HMAC. Use a dedicated key per deployment environment. The Server checks proof before SDK processing and again inside the handler. The internal op_api function returns three states and no envelope or project fields. IDs are globally unique. It must never become a client status endpoint. The consumer releases its transaction before waking. It cannot select a recipient, project, lease, priority, secret or sender. The existing signed wake serves a shared FIFO. A check for A can cause eligible B to progress under B's own credentials. It cannot open B under A or mark A done from B's result. Loss of isolation or a requirement for dedicated tenant queues blocks rollout.

## Consequences

Claim SQL 043 sweeps expirations, locks one eligible row with SKIP LOCKED and grants up to 85 seconds. At most 12 project claims with work per cron round. The worker releases the claim transaction before network I/O. The relay keeps the existing source eligibility lock where mandatory. A signed or attempted lease becomes held on expiry. No provider attempt without a committed reservation. Resend receives the existing namespace/message idempotency key. Ambiguous acceptance, 429, 5xx, timeouts and permanent failures currently require receipt review when held. Never automatically reset them. No provider retry policy was loosened. Guard failures use bounded exponential delay plus jitter, pending rows retry at ten seconds subject to queue backoff, retention and visibility. Expiry or a hold ends automated checking, not operator responsibility. Alert before retention and restore polling if guards stop progressing.

## Alternatives considered

Choose the work-associated guard over slower global sweeps for the hosted **immediate** stream. Without a guard, a five-minute sweep may not allow any sleep and leaves no scheduling margin for five-minute notices. A fifteen-minute sweep permits at least fifteen minutes of worst-phase delay plus processing, beyond TTL. Event-only delivery cannot recover a process killed just after commit. LISTEN/NOTIFY needs a persistent listener and reconnect scan. A single external earliest-deadline alarm would require concurrent compare-and-replace, cancellation and durable repair. It may pay off with high volume. A per-admission verification avoids that shared pointer. No new index or cache of authorization state.

The old queue has due times. The hosted project table has no due-time or trustworthy generic critical flag. Never skip legacy polling with scheduled work or any writer present. Keep future schedules on their existing path. The [paired simulation](../idle/model.md) tests earlier deadlines and 3:1 weighted fairness as alternatives only. FIFO can exceed the proposed critical target. Neither urgency inferred from content nor untrusted caller priority is acceptable. Require server-classified urgency and measured capacity before a wider rollout if the pilot misses p95. Do not silently relax targets.
