# G7 · Optional wake and capacity

Closed for progression by owner decision with T30 and T31 deferred. Resume the remaining gate evidence below before rollout. This gate follows [G6 closure](G6-STATUS.md). T28 and T29 remain deferred. The owner authorized synthetic data for G7 and the remaining work through the 44-story roadmap. Label simulated traffic separately from live evidence. No provider, production database, standalone, hosted queue or cost projection is part of this exercise.

## R30 · B30 · T30

[Migration 030](../../../apps/server/db/030.sql) stores due signals with message changes. The [publisher and receiver](../../../apps/server/src/wake.ts) operate independently of the durable ACK. The [operator guide](../../../apps/server/provenance/B30.md) describes opt-in, rollback and the local adapter.

The [local exercise](../../../apps/server/provenance/g7.mjs) passed on disposable PostgreSQL 16 with migrations through 030. A rolled-back fixture insert left no signal. Two concurrent publishers marked separate signals. A failed consumer retained the ID. Forged, reversed and duplicate IDs produced no provider attempt. A failed publication became reclaimable after a real 30-second lease. A published but discarded hint was recovered by the ordinary scheduler. All four committed messages ended suppressed. Repeating the admitted command returned its original ID with one total debit. The other rows used fixture inserts. No real delivery or external wake service was tested.

The Server regression suite passed eight tests including the parent. The G1 fixture now includes the nullable destination column used by the current writer and passes only the ephemeral development public key and context to its crash child. This suite remains separate from the full migration exercise.

## R31 · B31 · T31

[Benchmark procedure](../../../apps/server/benchmarks/README.md) and [comparison criteria](COST-AND-CAPACITY-MODEL.md). Two comparison validation tests passed. Node 26.14.0 ran 27 synthetic SQLite trials with 549 commands. Each cell shows the range of first-attempt p95 in milliseconds over three repetitions. Cold starts used one event. Steady and burst loads lasted one second at 10 and 50 events per second respectively.

|Local strategy|Cold|Steady|Burst|
|---|---:|---:|---:|
|200 ms poll|200|199–200|490–523|
|10 ms continuous|9–12|9–12|353–356|
|Local hint and 200 ms fallback|2–4|3–4|534–538|

All 150 local burst hints were omitted. Scans reached all 150 first attempts with the last attempt 529–534 ms after the burst. The simulation used a delayed local receipt and direct SQLite lookup. It does not exercise the Server fair scheduler or external transport. Independent review prompted bounded atomic slots, explicit scope reporting and a full-profile coverage check.

## Remaining gate evidence

Before rollout, exercise independent least-privilege pools, overlapping processes and scheduler recovery on the target platform. Run three matched cold, 30-minute steady and 60-second burst trials per strategy on the actual Server with auth and standard lanes, multiple scopes, a controlled transport and reconciled ledgers. Check fairness, saturation, recovery and technical objectives. Keep optional wake loops disabled until reviewed. No production capacity conclusion follows from these local measurements.
