# Capacity validation and deferred cost analysis

**Owner decision** · Defer financial evaluation. Project-level meters cannot establish messaging-specific consumption. Keep historic raw observations private. Do not calculate projected charges, rank providers by price, assign savings, propose a budget or infer service activation from configured schedules. Cost analysis is outside the current discovery and Server readiness criteria.

## Technical scenarios for B31

Use one synthetic deployment with a controlled fake transport. Compare indexed polling, a continuous worker and optional wake adapters against identical clocks, payloads, routing and database capacity. Include the Vercel, Cloudflare and SQS adapter candidates where supported and separately authorized. Keep recovery independent of the wake path.

|Scenario|Input|Evidence to capture|
|---|---|---|
|Idle and cold|Resume an isolated idle environment with one eligible event|Connection wait, worker startup, acceptance and dispatch timestamps|
|Steady|10 synthetic commands per second for 30 minutes|Throughput, p50/p95/p99, queue age, saturation, errors and tenant fairness|
|Burst and failure|50 per second for 60 seconds, interrupt wake publication and delay provider responses|Backpressure, recovery interval, ambiguous attempts and unmatched ledger entries|

Repeat each case three times with the same pinned build. Report technical limits and variance against [operating objectives](OPERATIONS-AND-RECOVERY.md). Reject changes that lose committed work or weaken isolation. If technical evidence is inconclusive, retain the simplest passing configuration. T06 checks that no financial assumptions enter the roadmap. No managed resource or test environment is authorized by this document.

## G7 evidence

See [local wake recovery and shortened capacity trials](G7-STATUS.md) for the measured boundaries and remaining acceptance criteria.
