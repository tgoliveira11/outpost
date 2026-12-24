# Central project mail release procedure

This branch stages new events only. The existing showcase remains on its own service, recipient policy and release pins. There is no import, retry of historical work or dual write.

## Adding another project

The [admin project list](../portal/app/admin/projects/page.tsx) manages existing projects. It adds the original Outpost showcase separately. Its Senders and Machine keys screens use the dedicated showcase service. Delivery controls are rendered only for registered project rows with a supported release state.

For a new client, provision a disabled project with a verified domain, owner, isolated keys, source eligibility checks and provider access as described below. Configure only that project's verified sender domains in Senders and issue its own machine key. Registering a domain in Resend alone does not create a project.

The original pilot action expects exactly four registered clients and pilot mode. A fifth client requires a separate, project-scoped pilot flow before normal release. Keep existing clients live and preserve the MFA, recipient and reconciliation checks in [the canary procedure](../db/047.sql) and [full delivery procedure](../db/049.sql).

## Preparation

1. Run database migrations 041–044 together after 040 in one owner transaction. They install no customer records. For an isolated rehearsal use a disposable database or the freshly created, uncommitted schema only. Pass the same pg client to exercise() in project-rollback.mjs, then always roll back and exit the test process. The fixture selects the existing operator ID internally and uses an inert credential row. It does not log in or prove MFA. Never run against a populated queue.
2. Create a fresh op.namespaces record and disabled project_mail.projects row per production service. Set owner_id to the verified operator, origins to exact HTTPS origins, streams to reviewed purposes and limit_hour to the approved budget. Register only provider-verified exact domains in op.sender_domains and the project domains array. They cannot be assigned to two projects. Configure settings through /admin/projects with a fresh MFA session. Include a defaultFrom, domains, custom and replies. Any revision change fences old work. Review before changing policy.
3. Generate a separate ML-KEM-768 pair for each service, verify independent recovery and pin key_id to v1- plus the SHA-256 hex digest of SPKI DER. Use uppercase slugs with hyphens mapped to underscores. On the Broker set SERVICE_<SLUG>_PRIVATE_V1 and SERVICE_<SLUG>_RECOVERED_KEY_ID only after recovery. On Server set PROJECT_<SLUG>_PUBLIC (base64 SPKI DER), PROJECT_<SLUG>_MAC (32 independent random bytes in base64) and PROJECT_<SLUG>_RESEND_KEY (send only, exact domain). No client receives any of these. Check OIDC deployment pins, database release IDs and WebAuthn approval together. Keep the showcase running during rollback.
4. From the trusted eligibility source run replaceEligibility from project-eligibility.mjs inside a READ COMMITTED transaction using an operator connection, never the sending credential. Pass a complete snapshot per project and stream with an increasing positive source revision, up to 10,000 entries containing email and until in epoch milliseconds, and the decoded project MAC key. Expiry must cover the entire message lifetime and be within 24 hours. An empty snapshot withdraws access. Refresh on source changes, including signup and withdrawal. Serialize updates, keep inputs out of logs and fail closed when freshness is uncertain. This repository provides the import function. Live source scheduling and cancellation guarantees must be proven for each application.
5. Issue a dedicated messages:send key in /admin/machine-keys for the selected project. Install OUTPOST_SERVER_KEY and an independent stable OUTPOST_EVENT_KEY only in that production client. Rotate with overlap, validate and revoke. Maintain separate verification and writing connections on Server. Enable PROJECT_MAIL=enabled on Server and Worker only after deployment checks. Enable individual projects and streams independently.
6. Verify [Resend callbacks](resend-events.md). Schedule op.purge_project_mail() under op_retention. Review held outcomes against provider receipts. Never retry a timeout through another transport.

## Submission

POST /api/v1/messages over HTTPS with Bearer authentication, Idempotency-Key (8–128 letters, digits, underscores or hyphens), X-Outpost-Stream and compact JSON with Content-Length. Supported streams are account (default), waitlist, incident and emergency. Supply kind raw, to, subject, html or text, optional from and replyTo, and UTC expiresAt within 15 minutes. Clients use five minutes. Only approved link origins are accepted. A queued 202 or duplicate 200 includes messageId and correlationId. Neither implies delivery. Use a durable occurrence ID for retry. Investigate conflicts (409), quota limits (429) and ambiguous failures before retrying. Revocation, stale policy, invalid destination or suppression must stop delivery.

## Operations

Measure oldest age and outcomes per namespace without exporting bodies. The project loop has three lanes, at most four attempts per lane per wake and a time budget. Measure real latency and peak load before selecting a quota. Stop admissions on integrity failures. Keep confirmed, held and pending history isolated. Roll back the route for future occurrences only. Never wake old queues on rollback.

## Offline project verification

Run the local recovery tool with the --projects flag on the trusted owner machine. Keep the original owner credentials, public manifest and original archive untouched. Store a private project-pins.json array of slug, keyId and archive (SHA-256 hex of the complete sealed file) with each corresponding `<slug>-v1.sealed.json` in the existing recovery directory. Compare pins with the independently retained generation record. The command requires two hidden passwords once and rejects duplicate key IDs or project names. It performs an offline challenge for every recovered key and writes one receipt only after all challenges succeed. Verify the receipt against the original generation record before setting Broker recovery markers. Preserve the complete directory on offline media. Never commit recovery files or passwords.

## Restricted owner pilot

Apply migrations 045 and 046 after 044. Migration 046 prevents new credential bindings during the window and checks active pilot status in the database. Revocation remains available. Enroll only the four operator-reviewed production projects in project_mail.pilots. Use verified, exclusive sender domains. Require one live scoped credential, account as the only stream, an hourly quota of one, custom senders and replies off, no prior messages or recipient imports and a disabled project. The pilot release uses PROJECT_MAIL=pilot on Server and PROJECT_MAIL=enabled on Worker. All three release pins must match. The pilot release rejects all ordinary project requests, including during the approval window.

On /admin/projects use a fresh owner MFA session and authorize the four listed projects together. A database transaction enforces one authorization per enrollment. The Server computes the verified owner address MAC separately for each namespace. The 30-minute clock starts at transaction time. The input lifetime must fit entirely within the remaining window. The recipient trigger rejects substitutions and deadline extensions. The existing one-per-hour admission lock spans the window. The API accepts only the exact approved text and HTML for the current slug. A Server response establishes admission only. Verify queue state, Worker authorization, provider receipt and signed events separately.

Run the isolated adapter once per authorized project. Do not promote client pilot deployments. Remove any temporary automation credential immediately after one invocation and confirm access is protected again. On uncertainty inspect the ledger and do not resubmit. Remove temporary deployments by verified deployment ID. Disable the pilot projects and withdraw the pilot recipient entries after reconciliation. Leave authorization history intact. The deadline independently prevents new dispatch even before cleanup. Full enrollment requires separate review of recipient authority, provider readiness and source synchronization. Never reuse a pilot grant for ordinary account traffic.

Closing a pilot leaves the enrollment lock in place. The trigger in 045 intentionally rejects ordinary recipient imports even after expiration. Before any ordinary enrollment, archive the closed pilot record, retain the immutable audit trail and explicitly remove that project from pilot enrollment in an operator-reviewed transaction while admissions are disabled. Never clear the deadline to make the pilot reusable. Verify that the normal eligibility source is active and the owner-only route is retired before enabling ordinary traffic.

## Designated account release after a closed pilot

Migration 048 exposes the current MFA-guarded account cohort state. Migration 047 adds an explicit transition for the previously verified pilot owner. It does not activate any project. This path uses a live account check instead of importing a recipient list. Do not run the snapshot importer for this cohort. Use the [client source definition](account-source.sql) with a dedicated login and a production-only sensitive PROJECT_<SLUG>_SOURCE_URL in the Server. Check that no application table, unrelated privileged routine or role membership is available. Confirm the approved account, another address and a different project before promotion.

With PROJECT_MAIL=enabled and the three release pins aligned, sign in with fresh MFA and use the individual account canary controls in /admin/projects. Starting archives the pilot deadline and recipient MAC, removes the closed enrollment, increments the policy revision and limits submissions to six per rolling hour including recent pilot messages. The Server checks the designated account at authorization, admission and immediately before the provider reservation. It refreshes only the preapproved MAC for 16 minutes. A disabled source, suspension, unverified address or ambiguous match fails closed. An in-flight provider request cannot be recalled.

Keep each client on its previous ordinary configuration until the matching authorization is confirmed. Route only new account events for the designated address. Keep all other streams on the previous deployment path. Never resend through another provider after an ambiguous response. For rollback, stop central routing in the client, reconcile outstanding receipts and use Stop account canary with fresh MFA before reverting the Server. Stopping removes eligibility, fences old work and prevents reuse of the original authorization. Do not return an active cohort to pilot mode. New enrollment requires a separate review.

Record the first ordinary occurrence and its signed delivery callback for each client. Observe at least 24 hours and one business cycle before reviewing expansion. A successful owner check does not authorize pending signups, other accounts, alerts or emergency recovery.

An origins entry containing a full HTTPS profile path permits only the exact canonical URL in anchors and plain text. Images still require a trusted origin. Never whitelist an entire third-party social host for a single profile.

## Full production release

The owner waived the 24-hour observation period for these four clients and authorized the full cutover. This supersedes the observation step above for this release only. Prior test receipts remain separate from ordinary traffic.

1. Apply 049 after 048. Installation leaves delivery scope unchanged. Add only the explicitly approved multi-purpose project to project_mail.event_sources. Apply [live-source.sql](live-source.sql) on each approved client database as owner in one transaction. Substitute trusted project and reader names from the deployment manifest. For the multi-purpose source, insert [event-source.sql](event-source.sql) at the extra marker and populate the admin digest list from its production allowlist. Refresh this list whenever the allowlist changes. No source login receives direct table grants. Retain the previous owner-only function for rollback.
2. Confirm no unresolved prior dispatch, verify the three pinned releases, then use a fresh MFA session and choose **Authorize full delivery** for each project. The control checks ownership, active credentials and outstanding work. The policy revision changes and sets the initial limit to 60 messages per rolling hour per project. This is a ceiling, not a throughput guarantee. Inspect the persisted live state before changing the corresponding client.
3. Switch the client's production routing and remove its account canary selector. Reject missing source proofs and do not fall back after central submission. Check the production alias, login route and retired worker routes. Preserve old rows and the previous release IDs, including their previous environment settings. Do not dispatch historical work.
4. Reconcile message, receipt and signed callback totals by project and release revision. Record delivery, expiration, suppression and held outcomes separately. On an outage, restore the central services first. If a client rollback becomes necessary, stop affected submissions, reconcile uncertain outcomes and prevent any historical backlog from running before reactivating a previous transport. Do not weaken emergency authentication. A prior deployment alone does not guarantee independent recovery.

### Request and delivery checks

An account message with a Secure Auth action token includes tokenDigest, the matching opaque token digest generated in the client using its local Secure Auth configuration. The authentication secret stays inside the application. A link must resolve to a current, unconsumed, unexpired token for the matching user and address. Verification supports pending accounts. Notifications require an active verified user. The project checks authorization both before admission and at relay. The token digest and non-account source descriptor are inside the signed encrypted mail payload. Neither is forwarded to the provider.

Other streams carry a source object with kind and ref. The waitlist uses the applicant ID and current queue state. Administrators must be on the pinned list. An incident must remain open with a notification claim. Emergency challenges must match the current nonce digest, expiration, attempt count and non-deleted record. Alert requests identify a lending or LP binding and the intended address. Each relay holds a source transaction through provider acceptance. An unlink committed first denies delivery. A conflicting change during a live source transaction waits for the lock. This does not provide atomic delivery across the provider and both databases. Failed or uncertain external outcomes require reconciliation.

The owner accepted operator rollback as the contingency when central delivery is unavailable. The emergency code remains mandatory wherever configured. An outage can delay emergency exit even with a recovery phrase. Incident records remain visible locally while mail notifications depend on the central service. Independent recovery has not been proven. Do not claim independent readiness or set a flag asserting it.

### LIqSense RPC notice admission

The old external_provider_limit proof requires a matching administrator digest,
an open SQL mirror with last_notified_at set and the SHA-256 of its incident key.
An earlier Blob write alone cannot satisfy it. A 403 may also come from other
policy checks. Temporal overlap does not identify a historical request.

For incident / rpc_incident_v2 the producer issues a row in
public.rpc_notice_authorizations before submission, independent of the mirror.
Use hex SHA-256 of liqsense/rpc/v2: followed by the stable pending ID as
occurrence_ref, a nonempty incident_key, issued_at and expires_at at most 24h
apart and a nullable revoked_at. Only trusted producer writes are allowed.
Use a stable per-recipient HMAC idempotency key and identical mail on retry.
Keep the authorization after admission. Revoke before resolution and never
reuse or reactivate a reference. Both admission and relay require the configured
administrator digest and an active row with over 25 seconds remaining.
The relay holds a share lock through the provider call. Resolution must serialize
with issuance and wait for any in-flight relay. A new occurrence needs a new row.

Deploy producer storage and revocation first with issuance disabled. Install
the reviewed eligible function under its existing owner in the source database,
preserving the administrator list and execute-only reader. Deploy compatible
Server admission and relay before enabling the producer. Stop new v2 issuance
first on rollback and keep verification until outstanding messages reconcile.
Never convert ambiguous historical attempts to fresh keys.

403 blocks until authoritative state changes. Investigate 409 conflicts.
Bound retries for 429, 503 and lost responses with jitter and durable state.
202 means queued and 200 with deduplicated true proves prior admission only.
Neither proves provider acceptance or delivery. Reconcile held or ambiguous
attempts against receipts and verified webhooks without blind replay.

Run node ops/live-source.mjs from apps/server with networkless local Docker
and node --test test/*.test.mjs from portal. The SQL test simulates provider
acceptance, not a delivered webhook or a cross-service latency measurement.
