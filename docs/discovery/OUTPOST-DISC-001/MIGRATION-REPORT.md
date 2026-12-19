# OUTPOST-MIG-001 implementation record

The owner approved implementation and restricted the migration to future events. No historical dispatch, replay, import or deletion. The production control plane and a four-project owner delivery pilot are verified. Ordinary client traffic remains on the existing release. Temporary pilot authorizations have been closed. The checklist in [the plan](MIGRATION-PLAN.md) tracks live acceptance. Source changes and rehearsals are recorded separately below.

|Item|Implemented and exercised|Outstanding evidence|
|---|---|---|
|M01|MFA project selector, Secure Auth 0.15.0 key operations, separate verifier and writer. Database privilege checks passed. In disposable PostgreSQL 16 with a fixture session, ops/project-native.mjs exercised the published package through issuance, rotation, cross-project rejection, verification and revocation.|Live issuance verified. Production rotation and denial evidence remain per service.|
|M02|Exact domain registration checks, scoped senders, recipient snapshot replacement, hourly quota. Stale snapshots and recipient withdrawal tested.|Verified four exclusive sender domains and four restricted sending keys. Connect authoritative recipient sources.|
|M03|Encrypted queue, HMAC-bound content, one-use claim and relay, Worker, Broker and signed callback endpoint. Replay rejected in rollback.|Active Worker authorization and four real receipts verified. Ordinary template and traffic gates remain.|
|M04|Four gated adapters preserve application templates and bound submission lifetime. No fallback on uncertain submission.|Full template/origin coverage and durable identity across crashes where upstream auth exposes no occurrence ID.|
|M05|Lease expiry, held outcomes, retention function, signed facts and receipt matching. Callback before receipt exercised.|Schedule retention. Measure peak, recovery, provider reconciliation and live rollback.|
|M06|Scoped suppression, withdrawal and hard bounce verified. All four source suppression tables empty at inspection.|Repeat comparison at activation and verify erasure and provider suppression parity.|
|M10|Hosted-only central profile, cron guard and retirement builder. 1,121 tests passed, 15 skipped.|Hosted owner account flow and production observation window. Preserve package consumers.|
|M20|Central account provider and retirement builder. 1,283 passed, 16 skipped.|Replace direct authentication transport and embedded admin together after ordinary account tests and observation.|
|M30|Account adapter and central-only artifact. 1,859 passed.|Live recovery, token and outage checks.|
|M40|Account, waitlist, incident and emergency selectors plus partial retirement artifact. 3,118 passed, 46 skipped on Node 24.|Alerts still require the application binding lock through provider acceptance. Prove an equivalent bridge and independent recovery channel before removing the remaining embedded worker.|

Full suite figures describe development runs. Focused provider and cron checks passed after the forward-only change. Clean artifact checks are local, separate from production. No external mail was sent during that rehearsal. The Server build and type checks passed. The database rehearsal used an encrypted synthetic fixture on Neon in a rolled-back transaction. Privileges were inspected for real roles. The operator cannot assume op_api and no role was granted. The subsequent production pilot below covers owner MFA and fixed test messages only.

## Event diagnosis

At inspection the only provider webhook targeted a legacy application and was disabled. No central endpoint was registered at the provider. Tracking was unconfigured on all three observed sending domains. Existing standalone code ignored clicks and the previous Server handler lacked engagement processing. These are independent gaps. No historical backfill is planned. The new signed receiver separates provider facts from dispatch state. Keep tracking off until the privacy and link-rewriting decision is recorded. Do not interpret opens as proof of reading.

See the [release procedure](../../../apps/server/provenance/project-mail.md) and [callback evidence](../../../apps/server/provenance/resend-events.md). Customer mappings remain outside this public repository.

## Production control plane checkpoint

- Applied migrations 041 through 044 atomically after a full rollback rehearsal. A second savepoint exercised an early bounce and a temporary receipt for a sent showcase message. The fixture and suppression were rolled back before commit. No prior item was sent or requeued.
- Registered four disabled project namespaces. Each private ML-KEM-768 key is a sensitive production variable on the Broker. Only public encryption keys and independent MAC secrets were added to Server. No private key went to a client or Worker.
- The owner completed the local two-password challenge for each encrypted archive. The operator compared each receipt, archive digest, namespace and pinned fingerprint. This proves local recovery. Off-device storage remains an owner action.
- Promoted Server, Worker and Broker after checking active releases and an empty showcase queue. Updated the release pins. GET /api/vault/health, /login and /api/auth/session returned 200. An unauthenticated request for /admin/projects redirected with 307. These checks do not prove project delivery.
- The new webhook endpoint is deployed. An unsigned probe initially returned 503 while the signing secret was absent. After registration and redeployment the same probe returned 401. Signed delivery events were verified separately.
- Ran the Server production build, portal typecheck, three envelope tests, three callback tests including PGlite and the local recovery self-test. Accepted only the fixed UTF-8 content-type metadata and exact branding marker required by existing templates. Redirect metadata remains disallowed.

After privacy review the originating adapter removes its internal branding marker before submission. The pilot used the rebuilt adapter and Server.

The owner issued one messages:send credential per project after MFA. The local installer verified each credential through Secure Auth against its project before sending it to its own hosting project. Metadata inspection confirmed one active key per namespace and two sensitive production-only variables per client. No tenant was enabled by issuance. The default branch was not changed.

## Production owner pilot

The owner confirmed offline recovery of all four keys, issued separate M2M credentials and authorized four fixed tests using MFA. Each used the real hosted client adapter in an isolated production deployment, never promoted to the public client domain. The original showcase was excluded. The pilot window was 30 minutes with a maximum of one admission per project. The Worker retained its existing WebAuthn authorization. No passkey was enrolled or changed.

|Wave|Admitted|Distinct provider receipts|Signed events|Seconds from queue creation to delivered webhook receipt|
|---|---:|---:|---|---:|
|M10|1|1|sent, delivered|30|
|M20|1|1|sent, delivered|17|
|M30|1|1|sent, delivered|57|
|M40|1|1|sent, delivered|39|

The first M30 HTTP request failed before admission. A rollback diagnostic using the deployed database driver confirmed that passing an already serialized JSON string to a JSONB parameter produced a string instead of an object. The policy refused the missing envelope key ID. The release now binds a typed JSON object. The ledger showed no message or attempt before the owner approved a fresh isolated request. No duplicate was sent.

After reconciliation the operator disabled all four pilots, removed all four temporary recipient grants and retained the audit evidence. All five disposable deployments, including the rejected M30 attempt, were removed by deployment ID. The CLI created a persistent automation credential during an initial GET. It was revoked before the pilot. Subsequent approved temporary credentials were revoked after each request. All four client projects retained SSO and had zero remaining automation grants created during this exercise.

The central webhook subscribes to ten outbound email event types. No inbound event or tracking option was enabled. The eight signed facts above demonstrate provider acceptance and delivery to recipient mail servers. They do not prove inbox placement, opening, clicking or reading. No old messages were dispatched.

### Reproduction and limits

- Run `node --conditions=react-server ops/project-native.mjs` from apps/server against disposable PostgreSQL 16. The published Secure Auth lifecycle, invalid session, duplicate authorization, target substitution, activation status and overlapping issuance checks passed.
- Run `npm run typecheck`, `node --test test/*.mjs` and `npm run build` from the prepared portal. Type checks, four tests and the build passed. The release linked the Server, Worker and Broker deployment IDs and returned 200 from the Vault health check.
- Migrations 045 and 046 are installed. Apply both before an owner pilot in any other environment. See the [procedure](../../../apps/server/provenance/project-mail.md). A verified test recipient is insufficient for general release. Do not widen this pilot into an account-wide permission.
- The next stage requires an authorized recipient lifecycle, stable event identity, application-specific template and cancellation checks, operational rollback, and at least one full business cycle and 24 hours of observation for each approved cohort. A fixed delivery test does not start the ordinary account observation window. The embedded production runtimes remain in place until their respective cutover checks pass.

### Package regression checks

Root `npm run validate` on Node 20.20.2 passed with 288 tests passed and five skipped. `npm run smoke:pq-install` passed for ESM and CommonJS on Node 20 and 24. `npm run audit:security` reported zero vulnerabilities. The 200-file dry run excluded the Server and pilot code. No package was published.

An offline installed-package check simulated HTTP 422. The message failed on the first dispatch with `provider_permanent` across package entry points. The initial assertion expected `attempts` to be one, but it remained zero. Direct instrumentation counted one provider call across two worker ticks. Use provider receipts to count real submissions.
