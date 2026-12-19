# OUTPOST-MIG-001 implementation record

The owner approved implementation and restricted the migration to future events. No historical dispatch, replay, import or deletion. No customer traffic changed. The checklist in [the plan](MIGRATION-PLAN.md) tracks live acceptance. Source changes and rehearsals are recorded separately below.

|Item|Implemented and exercised|Outstanding evidence|
|---|---|---|
|M01|MFA project selector, Secure Auth 0.15.0 key operations, separate verifier and writer. Database privilege checks passed. In disposable PostgreSQL 16 with a fixture session, ops/project-native.mjs exercised the published package through issuance, rotation, cross-project rejection, verification and revocation.|Live issuance, denial and rotation per owner and deployment.|
|M02|Exact domain registration checks, scoped senders, recipient snapshot replacement, hourly quota. Stale snapshots and recipient withdrawal tested.|Resolve two sender collisions with verified domains, provision domain keys and connect authoritative sources.|
|M03|Encrypted queue, HMAC-bound content, one-use claim and relay, Worker, Broker and signed callback endpoint. Replay rejected in rollback.|Independent recovery for each service, deployment pins, passkey authorization and real receipts.|
|M04|Four gated adapters preserve application templates and bound submission lifetime. No fallback on uncertain submission.|Full template/origin coverage and durable identity across crashes where upstream auth exposes no occurrence ID.|
|M05|Lease expiry, held outcomes, retention function, signed facts and receipt matching. Callback before receipt exercised.|Schedule retention. Measure peak, recovery, provider reconciliation and live rollback.|
|M06|Scoped suppression, withdrawal and hard bounce verified. All four source suppression tables empty at inspection.|Repeat comparison at activation and verify erasure and provider suppression parity.|
|M10|Hosted-only central profile, cron guard and retirement builder. 1,121 tests passed, 15 skipped.|Verified sender, owner enablement and hosted canary. Preserve package consumers.|
|M20|Central account provider and retirement builder. 1,283 passed, 16 skipped.|Replace direct authentication transport and embedded admin together after domain and owner checks.|
|M30|Account adapter and central-only artifact. 1,859 passed.|Live recovery, token and outage checks.|
|M40|Account, waitlist, incident and emergency selectors plus partial retirement artifact. 3,118 passed, 46 skipped on Node 24.|Alerts still require the application binding lock through provider acceptance. Prove an equivalent bridge and independent recovery channel before removing the remaining embedded worker.|

Full suite figures describe development runs. Focused provider and cron checks passed after the forward-only change. Clean artifact checks are local, separate from production. No external email was sent. The Server build and type checks passed. The database rehearsal used an encrypted synthetic fixture on Neon in a rolled-back transaction. Privileges were inspected for real roles. The operator cannot assume op_api and no role was granted. Live MFA and end-to-end delivery remain untested.

## Event diagnosis

At inspection the only provider webhook targeted a legacy application and was disabled. No central endpoint was registered. Tracking was unconfigured on all three observed sending domains. Existing standalone code ignored clicks and the previous Server handler lacked engagement processing. These are independent gaps. No historical backfill is planned. The new signed receiver separates provider facts from dispatch state. Keep tracking off until the privacy and link-rewriting decision is recorded. Do not interpret opens as proof of reading.

See the [release procedure](../../../apps/server/provenance/project-mail.md) and [callback evidence](../../../apps/server/provenance/resend-events.md). Customer mappings remain outside this public repository.
