# OUTPOST-MIG-001 implementation record

The owner approved implementation and restricted the migration to future events. No historical dispatch, replay, import or deletion. The control plane has been promoted. The four client traffic switches remain off. The checklist in [the plan](MIGRATION-PLAN.md) tracks live acceptance. Source changes and rehearsals are recorded separately below.

|Item|Implemented and exercised|Outstanding evidence|
|---|---|---|
|M01|MFA project selector, Secure Auth 0.15.0 key operations, separate verifier and writer. Database privilege checks passed. In disposable PostgreSQL 16 with a fixture session, ops/project-native.mjs exercised the published package through issuance, rotation, cross-project rejection, verification and revocation.|Live issuance, denial and rotation per owner and deployment.|
|M02|Exact domain registration checks, scoped senders, recipient snapshot replacement, hourly quota. Stale snapshots and recipient withdrawal tested.|Resolve two sender collisions with verified domains, provision domain keys and connect authoritative sources.|
|M03|Encrypted queue, HMAC-bound content, one-use claim and relay, Worker, Broker and signed callback endpoint. Replay rejected in rollback.|Confirm the active Worker grant for new delivery and collect real client receipts.|
|M04|Four gated adapters preserve application templates and bound submission lifetime. No fallback on uncertain submission.|Full template/origin coverage and durable identity across crashes where upstream auth exposes no occurrence ID.|
|M05|Lease expiry, held outcomes, retention function, signed facts and receipt matching. Callback before receipt exercised.|Schedule retention. Measure peak, recovery, provider reconciliation and live rollback.|
|M06|Scoped suppression, withdrawal and hard bounce verified. All four source suppression tables empty at inspection.|Repeat comparison at activation and verify erasure and provider suppression parity.|
|M10|Hosted-only central profile, cron guard and retirement builder. 1,121 tests passed, 15 skipped.|Verified sender, owner enablement and hosted canary. Preserve package consumers.|
|M20|Central account provider and retirement builder. 1,283 passed, 16 skipped.|Replace direct authentication transport and embedded admin together after domain and owner checks.|
|M30|Account adapter and central-only artifact. 1,859 passed.|Live recovery, token and outage checks.|
|M40|Account, waitlist, incident and emergency selectors plus partial retirement artifact. 3,118 passed, 46 skipped on Node 24.|Alerts still require the application binding lock through provider acceptance. Prove an equivalent bridge and independent recovery channel before removing the remaining embedded worker.|

Full suite figures describe development runs. Focused provider and cron checks passed after the forward-only change. Clean artifact checks are local, separate from production. No external email was sent. The Server build and type checks passed. The database rehearsal used an encrypted synthetic fixture on Neon in a rolled-back transaction. Privileges were inspected for real roles. The operator cannot assume op_api and no role was granted. Live MFA and end-to-end delivery remain untested.

## Event diagnosis

At inspection the only provider webhook targeted a legacy application and was disabled. No central endpoint was registered at the provider. Tracking was unconfigured on all three observed sending domains. Existing standalone code ignored clicks and the previous Server handler lacked engagement processing. These are independent gaps. No historical backfill is planned. The new signed receiver separates provider facts from dispatch state. Keep tracking off until the privacy and link-rewriting decision is recorded. Do not interpret opens as proof of reading.

See the [release procedure](../../../apps/server/provenance/project-mail.md) and [callback evidence](../../../apps/server/provenance/resend-events.md). Customer mappings remain outside this public repository.

## Production control plane checkpoint

- Applied migrations 041 through 044 atomically after a full rollback rehearsal. A second savepoint exercised an early bounce and a temporary receipt for a sent showcase message. The fixture and suppression were rolled back before commit. No prior item was sent or requeued.
- Registered four disabled project namespaces. Each private ML-KEM-768 key is a sensitive production variable on the Broker. Only public encryption keys and independent MAC secrets were added to Server. No private key went to a client or Worker.
- The owner completed the local two-password challenge for each encrypted archive. The operator compared each receipt, archive digest, namespace and pinned fingerprint. This proves local recovery. Off-device storage remains an owner action.
- Promoted Server, Worker and Broker after checking active releases and an empty showcase queue. Updated the release pins. GET /api/vault/health, /login and /api/auth/session returned 200. An unauthenticated request for /admin/projects redirected with 307. These checks do not prove project delivery.
- The new webhook endpoint is deployed. An unsigned empty probe returned 503 with signing configuration absent. Provider registration, event receipt and engagement tracking remain separate checks.
- Ran the Server production build, portal typecheck, three envelope tests, three callback tests including PGlite and the local recovery self-test. Accepted only the fixed UTF-8 content-type metadata and exact branding marker required by existing templates. Redirect metadata remains disallowed.

A subsequent local privacy review moved removal of the internal branding marker to the originating adapter. Rebuild before client activation.

The owner issued one messages:send credential per project after MFA. The local installer verified each credential through Secure Auth against its project before sending it to its own hosting project. Metadata inspection confirmed one active key per namespace and two sensitive production-only variables per client. No tenant was enabled by issuance. The default branch was not changed.
