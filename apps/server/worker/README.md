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

After a fresh 202 commit on the Server project endpoint, Next.js schedules a best-effort POST to the production Worker at /api/showcase. Only the pinned production Server signs the short-lived OIDC hint. It carries an expiry, no message or routing data. Each valid invocation polls once for the oldest eligible project message. A repeated hint can trigger another poll during its lifetime. It cannot select a message, bypass the database lease or grant Vault access.

The minute cron keeps running independently. Both paths call project_mail.claim() with SKIP LOCKED and use the same relay. Lost hints, duplicate admissions and unavailable Workers leave pending rows for cron. Existing expiry, suppression and ambiguous-attempt holds still apply. Never replay a held message to measure latency. Compare project message creation with the corresponding Resend sent and delivered event timestamps. Delivery measures receiving server acceptance.

The Server stops waiting after 25 seconds. A timeout gives no evidence of send failure. Check the durable state and provider events before intervening. Do not resubmit on timeout.

Production observation on 2026-12-19: the first PostForge sign-in notice measured after promotion took 8.817 s from creation to Resend sent and 1.009 s from sent to delivered (9.826 s total). Outpost also recorded the first image load. The prior three PostForge notices averaged 35.4 s end to end. One observation does not establish steady-state percentiles or a five-second service target. These timestamps do not distinguish Worker startup from Vault and relay time.
