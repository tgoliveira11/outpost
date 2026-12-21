# Queue polling evidence

Run `cd apps/server && node ops/idle-db.mjs` using Node 26, installed Server
dependencies, Docker and a cached postgres:16-alpine image. The local helper
uses tmpfs, no network, no ports, no production data and no provider.
PostgreSQL 16.16 ran the repository fixture through 030, then 034–052.
This baseline pins the SQL in 036 and 043. It does not evaluate later migrations.

## Counter deltas

Each call ran as op_showcase_worker on one connection. The script forces a
local stats flush at sample boundaries and subtracts pg_stat_user_tables
snapshots. Calls run sequentially back to back. A baseline tick models one
legacy call and three project calls from the original Worker. The grouped
replay measures SQL volume, excluding HTTP, connection setup and concurrency.
Columns in the raw delta arrays are table, sequential scans, index scans,
tuples read sequentially and updates.

| Fixture | Calls legacy / project | Claims | Sequential scans legacy / project | Index scans legacy / project | Updates legacy / project |
| --- | ---: | ---: | ---: | ---: | ---: |
| Empty, 60 baseline ticks | 60 / 180 | 0 | 60 / 540 | 0 / 0 | 0 / 0 |
| Empty, legacy only | 60 / 0 | 0 | 60 / 0 | 0 / 0 | 0 / 0 |
| Empty, project only | 0 / 60 | 0 | 0 / 180 | 0 / 0 | 0 / 0 |
| One eligible row each | 1 / 1 | 2 | 3 / 5 | 0 / 0 | 1 / 1 |
| History, 60 baseline ticks | 60 / 180 | 0 | 0 / 0 | 60 / 900 | 0 / 0 |
| History, project only | 0 / 60 | 0 | 0 / 0 | 0 / 300 | 0 / 0 |

History adds 10,000 synthetic sent rows to each table alongside the two
live claims. The legacy fixture copies ciphertext for sizing only, with
triggers skipped solely inside the history seed transaction. Both useful
claims precede that seed and use normal admission triggers. No decryption
or delivery was exercised.

At one tick per minute, uninterrupted polling implies 5,760 external claim
queries per day. A project claim includes three maintenance UPDATE statements
and a locking selection. Even with zero updates they can start multiple scans.
The observed project-to-legacy scan ratios of 9 and 15 make polling plausible
given the supplied cumulative ratio of 9.79. They cannot assign production
traffic to a source or recover the unknown measurement interval. Reducing
four probes to one would save only 75% of these requests and could miss a
queue. To allow suspension the idle scheduler must avoid connecting entirely
between recovery sweeps. These samples do not demonstrate Neon suspension.

## Plan checks

The helper extracts the maintenance and locking statements from migrations,
substitutes a null legacy target and runs EXPLAIN (ANALYZE, BUFFERS) in
rolled-back transactions as the fixture owner. These are isolated plan
checks. The counters above cover the real function invocations.

| Table | One eligible row | History without due work |
| --- | --- | --- |
| messages | Sequential selection, 124 shared hits and 3 reads including predicate work | messages_due index, 3 hits and 0 reads |
| project_messages | Three sequential maintenance scans plus selection, 1 hit each and 0 reads | project_due index for each, 4 / 3 / 4 / 2 hits and 0 reads |

The existing partial legacy due index and project state/creation index
already avoid scanning terminal history here. A new partial deadline index
would still wake the database. Revisit if representative delayed or expired
backlogs produce substantial filtered rows or reads. Cache conditions, plans
and scan counts can vary. No extension or periodic measurement query is needed.

## Admission guard (053)

Apply 053 in one transaction before enabling guard consumers. The security
definer fixes its search path and grants execution to op_api only. Use a
server-generated opaque message ID. Never expose this cross-project status
probe to a client. Inside the same transaction as admission, acquire
`pg_advisory_xact_lock(hashtextextended('watch:'||mid,0))` **before**
registering a guard. Keep the lock through commit or rollback. A guard
scheduled before lock acquisition could incorrectly see an absent row.

Call the function in a separate READ COMMITTED session, in a short transaction.
A conflicting lock, null ID or unsupported isolation returns busy. On lock
success a separate query in the volatile function takes a fresh snapshot.
Queued, leased, signed and attempted return pending. Missing and terminal
rows (including held for manual review) return done. Retry busy, errors and
pending until reconciliation. Done does not assert successful delivery.

The same local command applied 053 after the baseline. Two PostgreSQL
sessions verified busy before insert and before transaction completion,
pending after commit and done after rollback. All eight stored states passed
using fixture updates. Repeatable read returned busy. Worker execution and
direct API table reads were denied. These tests exercise the SQL contract,
independently of scheduler publication or callbacks.

Claim 043 selects the oldest eligible unlocked project row. A pending guard
cannot guarantee the next claim targets that message. A priority change
would need trusted classification and starvation bounds. No claim order or
delivery fence was changed. For rollback, resume prior recovery first,
drain or disable callbacks, then drop project_mail.guard_state(text) only
after all callers have stopped.

## Concurrent SQL drain

The same command also created 100 distinct sealed synthetic account messages
using project_mail.enqueue as op_api in a single transaction. The local
project had a 200/hour test allowance on the initial run (400/hour for the expanded paired run) and the 10,000 sent history rows were
one day old. Eight established connections raced through project_mail.claim
as op_showcase_worker, then project_mail.fence as outpost_control for sign,
reserve and finish, each with a synthetic receipt UUID at finish. A separate
connection confirmed 100 committed sent rows with the exact expected IDs
and 100 matching unique receipts. No ID was claimed twice.

One PostgreSQL 16.16 run measured client-observed commit acknowledgement
to claim response in milliseconds (nearest rank, n=100).

| p50 | p95 | p99 | Maximum |
| ---: | ---: | ---: | ---: |
| 52.76 | 86.04 | 88.89 | 89.20 |

This exercises SQL locking and state transitions with warm sessions. The
measurement excludes admission, cold start, wake transport, real Broker
authorization, decryption, provider and delivery. Synthetic receipts only
model success. The run cannot establish end-to-end latency, exactly-once
provider behavior, retry safety after crashes or fairness between projects.

## Alternating warm admissions

Expanded harness on the same disposable platform, 200 transactions alternating modes.
The test calls the actual armRecovery and checkRecovery functions with a pg
tag adapter. An immediate synthetic receipt replaces external publication.
One lost wake is isolated from the ordinary samples. The provider attempt
boundary is the acknowledgement of the SQL reserve fence. Values in ms.

| Mode | Stage | n | p50 | p95 | p99 | Maximum |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Baseline | BEGIN through commit | 100 | 1.76 | 2.01 | 2.45 | 3.12 |
| Guard | BEGIN through commit | 99 | 2.09 | 2.38 | 2.73 | 2.73 |
| Baseline | Commit to simulated attempt | 100 | 2.04 | 2.49 | 4.08 | 6.74 |
| Guard | Commit to simulated attempt | 99 | 2.01 | 2.21 | 2.38 | 2.38 |
| Baseline | BEGIN to simulated attempt | 100 | 3.81 | 4.75 | 6.09 | 8.36 |
| Guard | BEGIN to simulated attempt | 99 | 4.11 | 4.51 | 5.11 | 5.11 |

The last immediate wake was discarded. The guard read the committed row
and drove reserve in 2.28 ms excluding the scheduling delay, then observed
terminal state. The subsequent eight-session burst returned 100 distinct
receipts with 52.25/83.85/88.18/88.48 ms to claim. These runs exercise
database and guard logic only. The 0.37 ms increase in admission p95
excludes HTTP, signing infrastructure, credential validation and real queue
round trips. No production latency or improvement is established.
