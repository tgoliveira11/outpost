# Synthetic dispatch sensitivity analysis

Run `node apps/server/ops/idle-model.mjs` from the repository root. Node 26.14 produced 52 JSON lines and all assertions passed. The script runs 26 paired discrete-event scenarios without network, SQL, wall-clock waits, credentials or real delivery. Each line includes the scenario, mode, counts and nearest-rank p50, p95, p99 and maximum in virtual milliseconds by class and stage. Groups below 20 also include individual observations in input order. Empty stages have n=0. Interpret small groups individually. Values are projections under fixed assumptions. Do not use them as production or implementation acceptance evidence.

## Assumptions

- Legacy mode has a global tick at second zero and every 60 seconds. Both modes signal 25 ms after commit. Guard mode removes cron, arms a delayed check before commit and rechecks busy or pending work every 10 seconds. The precommit step costs an assumed 40 ms and rejects admission if unavailable. The model assumes successful durable delivery thereafter. Real scheduler retention, outages, timing and retry limits need separate validation.
- One trigger allows one global FIFO claim. Eight synthetic consumers handle concurrent requests, queuing excess triggers. Atomic state changes serialize ties. The model follows the 85-second lease and signed/attempted hold semantics in `apps/server/db/043.sql:5–22,30–46`. It omits other claim paths, quota enforcement, authorization dependencies, SQL contention and process boot costs. Eight slots are an assumption. They do not grant capacity or override provider limits.
- Warm admission takes 50 ms. A forced cold sensitivity case adds 800 ms to both modes, even though minute polling would normally prevent suspension. Response overhead is 25 ms. Claim to sign takes 120 ms, then 80 ms to attempt. Provider response takes 100 ms or 8 seconds on timeout. Accepted messages receive a synthetic delivery event after 400 ms and normally persist a receipt after 20 ms. Scenarios run for five minutes unless overridden. Virtual callbacks are deterministic.
- Activity at time zero starts a five-minute idle window. An open panel adds one initial touch. The independent monitor case adds one touch per minute. Only the no-traffic cases should be used to interpret sleep. Different triggers can share an endpoint. The count of empty claims excludes guard checks and is unsuitable as a total SQL count.

## Results

Numbers below are virtual milliseconds unless marked otherwise. A single number applies to both modes. The full replay also splits HTTP to commit, commit to successful claim, claim to attempt, HTTP to attempt, due to attempt, attempt to result, attempt to acceptance, acceptance to durable receipt, acceptance to delivery and commit to resolution. A resolution may be a hold.

| Scenario | Legacy | Guard |
| --- | --- | --- |
| 60 minutes idle, closed, visible or hidden | 60 empty claims, zero minutes suspended | Zero claims or checks, 55 continuous minutes suspended |
| Same three cases with monitor | Zero minutes suspended | Zero minutes suspended despite no queue traffic |
| Warm, 100 per class at one per second, HTTP to response p50/p95/p99/max | 75/75/75/75 | 115/115/115/115 |
| Same, commit to attempt p50/p95/p99/max | 225/225/225/225 | 225/225/225/225 |
| Forced cold password reset, one HTTP to attempt | 1,075 | 1,115 |
| 100 simultaneous ordinary messages across two projects, commit to attempt p50/p95/p99/max | 2,025/3,525/3,825/3,825 | 2,025/3,525/3,825/3,825 |
| Single password reset 100 ms into that burst, FIFO | 3,725 | 3,725 |
| Same reset, hypothetical weighted selection | 425 | 425 |
| Lost immediate signal, one commit to attempt | 59,150 | 10,160 |
| Worker lost immediately after lease, one commit to attempt | 119,150 | 90,160 |
| 24-second transaction losing signal alongside rollback and duplicate triggers | 35,150 after commit, duplicate-trigger message attempted once at 205, rollback unsent | 6,160 after commit, duplicate-trigger message attempted once at 205, rollback unsent |
| Delayed service unavailable and immediate signal unavailable | Committed, recovered at 59,150 | Rejected before commit |
| Hypothetical future scheduling with earlier insertion, lateness in input order | 45,200 and 15,200 | 6,250 and 6,250 |
| Return to minute cron at second five with pending work | Three sent, one held | Three sent, one held |

At warm throughput the guard adds 100 checks per 100 admissions while removing five empty cron claims over five minutes. A dead leased worker incurs ten checks and eight empty claims before completion is observed. This overhead and cross-region latency must enter the cost and response-time decision. The idle benefit disappears with independent continuous database activity.

## Failure and scope boundaries

- Each provider error case (429, 5xx, timeout, permanent) attempts once at 225 ms, then holds. A crash after acceptance leaves one provider acceptance, no persisted receipt and a hold at lease recovery. A crash after signing leaves zero attempts and a hold. No automatic provider retry, receipt reconciliation or safe reprocessing was established. Retrying a scheduler check is different from retrying an email.
- Each run asserts terminal states, no duplicate attempt per scoped ID and matching simulated acceptances for recorded successes. The two-project case accepts two distinct project-scoped records using the same local ID and denies a mismatched owner. This does not exercise database roles, permission changes, cache isolation, logs, multi-session locks or replay authorization.
- FIFO under a burst can exceed the critical two-second objective. A single observation cannot measure p95. The 3:1 critical-to-ordinary comparison is hypothetical. With one slot, 80 critical and 20 ordinary arrivals, ordinary max reaches 23,925 ms despite bounded service. Priority cannot create capacity.
- Due time, cancellation and weighted fairness are model-only extensions to the project claim path. A cancelled record and one expiring before its deadline produced zero attempts. A ten-second grid plus processing can exceed ten seconds of lateness and repeated checks are costly for distant deadlines. Do not use this comparison to replace existing scheduling. The rollback simulation switches the trigger source over a shared ledger and retains future eligibility, with 85,200 ms lateness for the scheduled example. It does not exercise deployment rollback or drain a real worker.
- The scheduler is reliable after arming by assumption. Loss of a durable check, global backlog, denied eligibility or loss of the postcommit signal after the scheduler exhausts retries can invalidate recovery bounds. Neither the simulated sleep nor latency distributions verify production targets.
