# OUTPOST-MIG-001 implementation record

The owner approved implementation and restricted the migration to future events. No historical dispatch, replay, import or deletion. The production control plane and a four-project owner delivery pilot are verified. See the designated account update below for subsequent traffic changes. Temporary pilot authorizations have been closed. The checklist in [the plan](MIGRATION-PLAN.md) tracks live acceptance. Source changes and rehearsals are recorded separately below.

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

## Designated account update

The owner authorized a first ordinary cohort with the existing transports retained. This section supersedes the pilot snapshot for current deployment status. No historic replay or additional test campaign was authorized. The observation window starts separately for each application on its first real account delivery.

- The Server applied 047 and 048. The owner authenticated with MFA. A read-only reconciliation found four active account authorizations with one live credential per project. Repeating the single-use action may report unavailable. The updated projects page reads the persisted state and separates activation from stopping.
- Four dedicated source roles passed the privilege review, including denial of direct application table access. Restricted connections confirmed the account and rejected mismatched projects. A subsequent database change restricted each predicate to the designated address. The owner connection verified positive and negative results and retained EXECUTE grants. Server credentials are production-only. This release supports an existing verified active account only.
- The initial canary limit is six account submissions per project per rolling hour including prior pilot submissions. A refresh lasts 16 minutes and applies only to the owner MAC. Delivery requires a new source check. An ambiguous provider result requires reconciliation. No alternate transport retry is permitted.
- The published Server, Worker and Broker use matched deployment pins. Immediately after promotion the Vault health endpoint returned 503 once. Both health endpoints subsequently returned 200. The Worker retained revision 7. This health probe does not establish a real account delivery.
- Local PostgreSQL 16 ran `node --conditions=react-server ops/project-native.mjs` against the published Secure Auth package. Invalid sessions, wrong targets, duplicate activation, unauthorized refresh, stop and post-stop denial passed. The portal passed `npm run typecheck` and six tests via `node --test test/*.mjs`. Two exact profile links are permitted for the personal site. Other paths on those hosts, redirects via query parameters and image use were rejected in the local markup tests.
- Root Node 20 validation passed via `npm run validate` with 288 passed and five skipped. The owner subsequently authorized merging client changes without rerunning failed Actions. Automatic workflows may run on repository events.

### Production verification checkpoint

| Client | Release evidence | Ordinary delivery evidence |
|---|---|---|
| M10 | Seven checks passed. Production alias matched the merged SHA. Login returned HTTP 200. | One submission, one acceptance and one signed delivery event. |
| M20 | Twelve checks passed. Canonical alias matched the merged SHA. Login redirected to the canonical host and returned HTTP 200. | No ordinary event observed. |
| M30 | The first owner route included authentication links. The prior deployment was restored with zero observed central submissions. A follow-up limits the cohort to five recognized link-free notices. Its checks subsequently passed. Production alias matched the corrected SHA. | No ordinary event observed. Token-bearing messages stay on their previous route. |
| M40 | Thirteen local tests and the type check passed. Billing blocked three jobs and a fourth required check was missing. With explicit owner approval, administrator enforcement was suspended for a single pinned merge and immediately restored. The required checks were unchanged and enforcement was verified twice. | No ordinary event observed. Only the designated verified account is in scope. |

The owner approved M40 starting with the designated account's authentication messages. This application does not enable login notifications. Waitlist, alerts, incidents and emergency workflows remain on their previous routes. The M30 and M40 sequencing decisions are distinct. The first M10 signed delivery arrived on 2026-12-19 at 17:08:31 UTC. It does not establish human readership or other clients' outcomes.

Each observation window requires at least 24 hours, one complete business cycle and positive evidence for the relevant paths. The fixed pilot deliveries are excluded. No stage advances automatically. Do not retire the existing transports, remove suppression records, replay pending messages or expand eligibility based on these results. Full cutover still requires source lifecycle coverage, cancellation, durable occurrence identity and independent recovery checks.

All four production hostnames were checked against the intended Vercel projects and Git SHAs. M40 was rebuilt after setting the account selector. The production hostname matched the second deployment ID and the login route returned HTTP 200. This proves deployment identity. Ordinary delivery evidence remains limited to M10.

## Full production cutover — superseding release decision

The owner waived the observation delay, authorized all eligible users and approved retiring the four embedded delivery runtimes. The earlier designated-account and hold instructions above describe previous releases. They no longer govern production routing. This is a forward-only release. No backlog was imported, manually dispatched or deleted.

The four per-project MFA approvals persisted with full delivery enabled and a ceiling of 60 submissions per project per rolling hour. Each application has a distinct credential, source login and encryption key. Migration 049 does not enable a project by itself. The source queries execute with restricted grants and return a boolean. A consumed or canceled action, mismatched binding, changed recipient or suspended account must not authorize dispatch. The original central showcase is outside this change.

| Scope | Release disposition | Evidence and boundaries |
|---|---|---|
| M01–M06 | Server, Worker and Broker deployed with aligned pins | The first Vault probe during propagation returned 503. Subsequent Server and authenticated Vault probes returned 200. All five database rehearsals rolled back successfully before installation. Existing local suppression tables had no rows at preflight. |
| M10 | Hosted publisher switched to central account delivery | Generic template options remain available to independent downstream installations. The production build excludes embedded routes and the local mail cron. |
| M20 | Personal site switched from direct account delivery to central delivery | The hosted build excludes local delivery checks, queue administration and direct fallback. |
| M30 | Account notifications and token-backed mail switched | The release removes the embedded package, local worker, routes and cron. Verification, password reset and magic-link requests carry a token digest inside the sealed message. |
| M40 | Account, waitlist, incident, emergency and alert routes switched | The production build rejects embedded routes and traces. Six unrelated schedules remain. Historical data maintenance and development tooling remain in source. The protected branch exception was pinned to one reviewed commit. Administrator enforcement was restored immediately and rechecked with all four required checks unchanged. Local tests did not replace missing hosted evidence. |

### Verification

- Root Node 20 `npm run validate` passed with 288 tests passed and five skipped. In the portal, `npm run typecheck` and `node --test test/*.mjs` passed with seven tests. The release flag and source proofs were included in the authenticated envelope. Neither a raw token nor an application secret is used as a routing identifier.
- From apps/server, `node --conditions=react-server ops/project-native.mjs` verified fresh MFA, cross-target denial, release, privilege boundaries and stopping. `node --conditions=react-server ops/live-source.mjs` used isolated PostgreSQL 16 and two connections. It exercised current and consumed verification tokens, waitlist changes, restricted administrators, incident closure, emergency cancellation and disconnect races for both binding tables. A conflicting deletion timed out while the transaction held its lock. After deletion the binding was rejected. This was not a real provider transaction.
- The account service passed 1,835 local tests. The multi-purpose service passed 3,124 with 46 skipped. Hosted publisher and personal builds were also exercised with disposable PostgreSQL. The earlier fixed pilot deliveries and one ordinary publisher canary delivery remain independent evidence.
- The owner explicitly accepted the outage dependency for emergency exit and incident notifications. An OTP remains mandatory wherever configured. No independent recovery test is claimed. During an outage operators must restore delivery or use the controlled rollback in the [release procedure](../../../apps/server/provenance/project-mail.md). Stopping live delivery uses the existing stop_canary function and its account-canary-stopped audit label. Re-enrollment requires operator intervention.
- All four production aliases matched the intended projects and merged commits. Login and anonymous session returned HTTP 200 on each. No legacy mail cron appeared in deployment metadata. The former queue endpoint returned 404 on three applications. The multi-purpose application's access gate returned 401, so route removal there is established by the successful build-time manifest and trace assertions, not the anonymous HTTP probe.
- At reconciliation the new policy revisions had zero messages, receipts, delivered events, held or expired rows. No extra test email was sent. Successful deployment does not establish successful real-world delivery on each newly enabled path. Monitor new traffic, suppressions and ambiguous outcomes. The original transport credentials and old databases were not destructively purged.
