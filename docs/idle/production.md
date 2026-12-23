# Hosted recovery cutover — 2026-12-21 UTC

This supersedes the isolated pilot configuration for the hosted deployment only.
The original investigation, price sensitivities and open targets remain in
[the evidence report](README.md). [ADR 0011](../adr/0011-hosted-idle-recovery.md)
describes why a verification is registered before commit and the ordinary
wake runs after commit.

## Live configuration

- Neon outpost_server received migration 053 atomically. op_api can execute guard_state and op_showcase_worker cannot. No data was moved. Both existing endpoint ranges stayed at 0.25–1 CU in São Paulo.
- The Server uses OUTPOST_RECOVERY=guarded and OUTPOST_LEGACY_QUEUE=disabled-and-drained. The latter blocks new requests to the obsolete showcase-mail ingress. A fresh admission in this configuration fails closed if the guard is switched off. Duplicate receipts remain available. The Server owns OUTPOST_RECOVERY_MAC. Preserve that secret through outstanding callbacks.
- The Server manifest registers the outpost-recovery-v1 queue consumer. The signed delayed check contains an opaque ID and proof only. Default delivery begins immediately after commit. The scheduler receipt has a 1,200 ms failure timeout inside the two-second idle transaction limit. This ceiling allows for cold transport startup and does not change the p95 objective of +200 ms. A scheduler refusal, deferred receipt or timeout aborts admission with 503. Clients must retry the same occurrence. An orphan check cannot send a rolled-back message.
- The Worker manifest explicitly declares zero cron jobs. No dated attestation or temporary bypass is required. The existing authenticated GET and original claim implementation are retained for rollback. Keep SERVER_DEPLOYMENT_ID on the Worker and SERVICE_RELEASE_SERVER and SERVICE_RELEASE_WORKER on the Broker pinned to the matching production pair, together with the singleton outpost_leases.showcase_release in Neon. The Broker still verifies policy and controls message opening. No private key went into Vercel Queues.
- Existing Standalone installations, other applications, service regions and Resend policy remain unchanged. There is no new hosted scheduled-message API. Never re-enable old ingress without its scheduler.

## Evidence

A single authorized MCP message used the production adapter. The first production release kept cron recovery and withheld the immediate wake only for the specific test occurrence and administrator. That exception has been removed. Event times below are from the Server, Vercel invocation aggregates and provider webhooks. No message bodies, addresses or credentials are retained here.

| UTC | Observation |
| --- | --- |
| 15:03:06.594 | HTTP admission, 202 |
| 15:03:07.811 | Row created, not a commit timestamp |
| 15:03:07.862 | Connection warmup only |
| 15:03:18.384 | Queue recovery callback, 200 |
| 15:03:19.238 | Worker POST, 204 |
| 15:03:19.533 | Server project claim, 200 |
| 15:03:21.351 | Existing cron GET, after the claim |
| 15:03:22.054 | Server relay, 200 |

One receipt, sent +15.566 s, delivered +16.842 s and opened +19.448 s
relative to row creation. An open can be an image proxy. This measures
recovery with a deliberate delay, not ordinary delivery p95. No second
message was sent. Before the final promotion there were zero active project
rows and the old showcase had only four sent and one expired. A second
coordinated release removed the exception and minute schedule. All three
active deployment IDs matched the release, Vercel returned empty cron
definitions and the final Server deployment metadata included both the outpost-recovery-v1 topic and /api/recovery route. GET /api/live returned 204 and both deep health checks returned
200. The final release ran the same recovery implementation but did not
repeat the intentionally interrupted email test.

## Queue redelivery and release verification

The v2beta consumer accepts inline signed guards and empty notifications
that identify a queued message. For an empty notification the SDK retrieves
the message with deployment credentials. Both paths verify the topic and
guard MAC before reading PostgreSQL or waking the Worker. A pending guard
requests another delivery. A terminal message needs no further wake.

Check that the active Server and Worker deployment IDs match the Neon
singleton as well as the Vercel pins. Health endpoints alone do not prove
the claim path. Verify a 200 claim and relay, a single receipt per message,
and signed delivery events. Measure ordinary and delayed dispatch separately.
Report webhook ingestion lag separately from provider delivery time.

### Production retest on 2026-12-21 (UTC)

The release included a deployment-only exercise restricted to one MCP
occurrence until 16:19 UTC. The source branch omits that exception. For
this message the Server withheld the immediate wake and requested a retry
on delivery one. The two callbacks at 16:10:25.849 and 16:10:37.355 both
returned 200. The Worker claimed the message after the second callback.

| Path | Row to sent | Sent to delivered | Row to delivered | HTTP ingress to delivered |
| --- | ---: | ---: | ---: | ---: |
| Forced retry | 29.460 s | 1.212 s | 30.672 s | 37.203 s |
| Ordinary wake | 3.041 s | 1.025 s | 4.066 s | 5.865 s |

Each message had one receipt and three signed events (sent, delivered,
opened). All six webhook requests returned 204. The ordinary guard callback
returned 200 after delivery. An older release still received a 403 on an
earlier guard. Group logs by deployment when checking a cutover. These
samples measure from row creation and HTTP request arrival respectively.
Neither measures a latency percentile. An open can be an image proxy.

## Operations and rollback

Check queue delivery age, callback errors and repeated delivery counts on
Vercel. A 200 alone cannot prove the receipt was acknowledged. Alert on
admission failures, delayed or missing callbacks, abnormal holds and
increasing eligible age. Never poll /api/health to measure sleep. GET
/api/live does not query the database. Use Neon control-plane history for
suspensions and branch consumption. The queue has a 24-hour verification
retention limit. There is no independent minute scan to rescue a misbound or
exhausted consumer. Existing project expiries still apply. Act before the
shortest expiry and revert if recovery is impaired.

Before another promotion, drain prior guards and leases. Vercel Queues binds
callbacks to deployments and old OIDC pins cannot authorize new work. If
there is a loss, duplicate, isolation failure, repeated missed wake, sustained
latency regression or unrecovered eligible message, pause affected admissions.
Use the last matched pre-test Server, Worker and Broker release with minute recovery (never restore the test exception),
restoring both Broker pins, the Worker pin and the Neon singleton together.
Alternatively restore the crons array from apps/server/ops/restore-minute-cron.json
in the Worker manifest and publish a coordinated release. Unset OUTPOST_CRON_MODE and both OUTPOST_GUARDS_VERIFIED timestamps on the Worker. Clear Worker legacy retirement before reopening old ingress. Verify the cron GET
and the ability to claim before changing Server recovery mode. Clear the
legacy retirement setting before switching recovery off only after the
old polling route works. Do not reset held leases. Reconcile pending receipts
by namespace and stable provider key. Preserve scheduled work and the guard
function while callbacks drain. Broker publication requires explicit approval.

The earlier $7.15/month computation scenario assumes all other observed
invocations touch PostgreSQL, 174 incremental admissions per month and 0.25 CU
while active. Removal of the cron also removes its estimated 43,200 monthly
invocations. Actual invoice effects depend on shared traffic, autoscaling,
transfer, queue retries, plan credits and monitoring. Compare matched full
UTC days after 72 hours and seven days. The changeover hour is excluded.

## First automatic suspension

From 15:07:05 to 15:12:25 UTC the Vercel production function summaries
reported no invocations in Server, Worker, Broker or showcase. The Neon
control plane subsequently reported production idle, last_active 15:06:31
and suspended_at 15:14:16. Development remained idle. No manual suspension
was requested. The observed 465 seconds spans rollout, connection cleanup
and control-plane sampling. It is not a measured per-request timeout or a
steady-state average. No post-cutover SQL probe was used to verify sleep.

For sensitivity only, assigning that entire gap to each historical request
gives 12.2388 hours/day after overlap. Running
`node apps/server/ops/idle-cost.mjs 12.2388 0 465` gives $10.34 monthly
compute with 174 additional messages, compared with $7.15 using the
original five-minute assumption. Neither value is an invoice or a cap.
At the minimum size, $7.00 requires at most 8.805 active hours per day on
average across the project, less when scaling. If measured spend exceeds
this, separate genuine editorial DB reads from cached traffic before
considering a shorter suspension interval. Do not weaken delivery recovery.

## Open incident — rejected admissions on 2026-12-23

The supplied 19:00–23:12:35 UTC observation window had 11 shared compute
activations and no reported new project messages or provider events.
The last activation overlapped nine Node POSTs to /api/v1/messages returning
403. They started at 22:40:01, 22:43:11, 22:46:11, 22:50:11, 22:53:11,
22:57:12, 23:01:11, 23:05:12 and 23:09:11 UTC. Another eight rejections
appeared through 23:38:11 UTC. A separate 202 at 23:14:08 is evidence of
admission only. No delivery was inferred from that response.

**Delivery risk remains open.** The first refusal started 692 ms after a
LIqSense RPC incident queue invocation began. That invocation returned 500.
The next eight followed the start of risk recovery by 0–1.2 seconds within
clock precision (one timestamp differs by 3 ms in the opposite direction).
Other consumers had no corresponding sequence of account or cron routes.
The leading hypothesis is a legitimate administrative incident notice.
The production client source at 8d6b390 uses a 180-second lease on a catalog
notice. A failed send leaves it pending for the next recovery pass. Compare
that with the [eligibility function](../../apps/server/provenance/event-source.sql),
which requires a matching open incident with notification time in SQL and
an authorized administrator. A catalog-only entry or an already resolved
incident could fail this check. The timestamps do not prove a common
request identity, recipient, incident state or exact denial reason.

The [admission route](../../apps/server/portal/app/api/v1/messages/route.ts)
can request warmup after machine authentication and before source approval.
The Worker may check connectivity and Broker health and return 204 without
claiming anything. A revision lookup may precede a rejected source proof.
Local route simulations reproduced policy, source and database denials
after warmup. Only fresh committed work scheduled delivery. Keep the
pre-commit recovery guard, post-commit wake and live sender checks.

Pending owner review in LIqSense, compare the catalog and SQL eligibility
state under restricted access. Reconcile notification claims and stable
occurrence keys before allowing a retry. Do not discard, replay, suppress
or mark an incident delivered from these logs. Do not bypass source checks.
No LIqSense changes were authorized. The showcase rollout cannot stop this
external retry pattern.

For the shared endpoint, compare matching weekdays and traffic volumes using
Neon control-plane active seconds, activations and CU-seconds. Separate
showcase, Server, Worker and Broker timings. Flag overlap, operator checks,
deployments and legitimate work. Avoid SQL polling. The [reader comparison](../../apps/showcase/README.md#prevent-unnecessary-reader-and-editorial-work)
measures local reads only. The monthly compute target below USD 2 remains
unverified until representative billing windows are available.
