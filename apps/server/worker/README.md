# Outpost Worker policy decisions

Deploy only this directory to the isolated Node 26 production project. Pin SERVER_DEPLOYMENT_ID to the reviewed production Server deployment, and configure the Broker with both matching production deployment IDs. Coordinate every release with the [custody contract](../../../docs/discovery/OUTPOST-DISC-001/SERVER-KEY-CUSTODY.md). Run `npm ci --ignore-scripts`, `npm run validate` and `npm audit`. Validation checks syntax and module load. A real policy decision requires the live Server and Broker.

## Routes

GET /api/health exchanges Worker OIDC tokens with request-specific audiences and body hashes. Success requires a verified workload response, rejection by both Server-only routes and delivery disabled. It does not establish a message authorization.

POST /api/decision accepts only application/json containing claim and proof, without query parameters. The Server signs its message-policy claim through Vercel OIDC for the Broker's /claim audience. The Worker checks the team issuer, signature, exact production project and deployment, audience, validity and SHA-256 digest of the serialized claim. It requires the pinned key, a 64-character lowercase hexadecimal binding, a nonnegative integer revision, an expiry within 90 seconds and a boolean exercise flag. The Server handles lease and suppression checks. The Worker cannot read the ledger.

The Worker forwards the claim and Server proof to the fixed Broker workload endpoint with a fresh nonce and a separate Worker OIDC proof bound to that entire request. The Broker owns the authoritative decision and replay records. A regular decision makes one call. A Server-signed exercise sends the same request concurrently twice, requires one decision and one request conflict, then requires a lease conflict for a fresh nonce. Invalid, stale, repeated or inconclusive requests fail closed. An uncertain network result may have consumed the binding. Reconcile against the audit before considering another lease.

Only the revision, authorization boolean, disabled delivery state and applicable exercise outcomes are returned. Never log proof tokens or request bodies. The policy decision route never schedules mail or returns plaintext.

Use the repository checkout with project root `apps/server/worker`, Node 26, Other framework and public output. Source access outside this directory is disabled. Git previews remain enabled. The checked-in configuration disables automatic deployments from main once merged. Keep the production deployment pin exclusive to production. Never inherit the portal environment.


## Showcase delivery

The independent showcase consumer uses a dedicated outpost_mail_worker connection with EXECUTE on showcase_claim only. GET /api/showcase requires the production cron secret. Each invocation leases at most one eligible ordinary message. A separate operator POST selects a single message ID and requires a different credential. The regular schedule excludes manual validation. Each claim is fenced for at most 85 seconds. Lost responses require operator reconciliation.

The Server validates the pinned Worker deployment and signs the row, namespace, active key, policy revision, binding, snapshot digest and deadline. The Broker validates both OIDC proofs under its policy lock, consumes the binding and returns the opened payload to this Worker. Relay the opaque base64 string only to the authenticated Server over TLS. The Server verifies the payload digest with the Broker, consumes confirmation, checks the recipient, intent, lease, manual permission and suppression, renders the template and sends using its existing Resend credential. Neither the Worker nor the showcase receives that credential. A receipt indicates acceptance only. Never retry a held or uncertain delivery automatically.

Deploy the Server first, then set SERVER_DEPLOYMENT_ID on the Worker. Pin both IDs in outpost_leases.showcase_release and on the Broker through SERVICE_RELEASE_SERVER and SERVICE_RELEASE_WORKER. Set the Broker project root to service-keys and stage only that directory under a clean parent. Confirm API functions are present before promotion. Global policy health remains decision-only.

### Immediate project delivery

After a fresh 202 commit on the Server project endpoint, Next.js schedules a best-effort POST to the production Worker at /api/showcase. Only the pinned production Server signs the short-lived OIDC hint. It carries an expiry and optionally a project slug, revision, short deadline and keyed digest bound to a message ID. It contains no recipient or message content. The Server starts reading the revision during authenticated admission and waits at most 100 ms for that result after commit. The claim route verifies the ten-second hint against the actual leased ID and project key. A missing, expired or mismatched hint falls back to a live revision read. The Broker still checks current authorization and revision at opening and confirmation. A concurrent policy change can leave signed work on hold for review. Each valid delivery invocation polls once for the oldest eligible project message. A repeated hint can trigger another poll during its lifetime. It cannot select a message, bypass the database lease or grant Vault access.

A separate OIDC-bound warm request may run during authenticated admission, at most once per 45 seconds per Server instance. The only permitted warm operations are a constant database read and a Broker workload health check. This path cannot claim, open or send mail. Reuse depends on platform instance placement. No queue operation depends on a successful warmup.

The minute cron keeps running independently. Both paths call project_mail.claim() with SKIP LOCKED and use the same relay. Lost hints, duplicate admissions and unavailable Workers leave pending rows for cron. Existing expiry, suppression and ambiguous-attempt holds still apply. Never replay a held message to measure latency. Compare project message creation with the corresponding Resend sent and delivered event timestamps. Delivery measures receiving server acceptance.

The Server stops waiting after 25 seconds. A timeout gives no evidence of send failure. Check the durable state and provider events before intervening. Do not resubmit on timeout.

Production observation on 2026-12-19: the first PostForge sign-in notice measured after promotion took 8.817 s from creation to Resend sent and 1.009 s from sent to delivered (9.826 s total). Outpost also recorded the first image load. The prior three PostForge notices averaged 35.4 s end to end. One observation does not establish steady-state percentiles or a five-second service target. These timestamps do not distinguish Worker startup from Vault and relay time.

### Production delivery measurements (2026-12-19)

The original PostForge example spent 8.817 s between admission and the Resend sent event. The Worker started after 0.306 s and the claim route began 1.320 s later. The claim took 2.291 s including a 1.579 s Vault revision request. Workload opening took 2.087 s. The relay took 2.572 s including a 0.928 s confirmation. The remaining 0.241 s includes gaps between requests and event timestamps. Nested durations must not be added again. Function metadata showed iad1 for all three services, with the central database in São Paulo. The production regions were preserved.

Measurements below use distinct owner-approved MCP messages. They are a different workload from a PostForge sign-in notice.

| Configuration | Queue to sent | Sent to delivered | Queue to delivered |
| --- | ---: | ---: | ---: |
| Pools and parallel verification | 9.037 s | 1.298 s | 10.335 s |
| Revision hint and combined Vault queries, first | 6.825 s | 1.134 s | 7.959 s |
| Revision hint and combined Vault queries, next | 4.767 s | 1.083 s | 5.850 s |
| Authenticated warmup and prepared queries, first | 5.037 s | 1.131 s | 6.168 s |
| Authenticated warmup and prepared queries, next | 3.991 s | 0.974 s | 4.965 s |

One of two final deliveries met five seconds after admission. The final two requests spent approximately 5.712 and 5.240 seconds from API invocation to row creation, for 11.880 and 10.205 seconds from API invocation to receiving-server acceptance. Local MCP startup and mailbox rendering are outside those intervals. The final claim route took 0.579 s and workload opening took 0.593 s. The relay remained at 2.187 s including confirmation and provider handoff. These intervals come from function metadata, queue creation and signed provider timestamps with separate clocks. They cannot isolate time spent inside the Secure Auth verifier, TLS setup or individual queries. Measure those separately before changing authentication. Do not infer a percentile or a service guarantee from these observations.
