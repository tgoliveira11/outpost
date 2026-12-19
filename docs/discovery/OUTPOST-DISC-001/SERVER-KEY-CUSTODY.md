# Server message storage and isolated custody

**Follow-up after PR #44.** [B16 reopened for showcase delivery](SHOWCASE-CUTOVER.md). The later owner decision replaces the prior cancellation and two-person requirement with two independent credentials controlled by one owner. Earlier records below are historical.

## Mandatory storage rule

The centralized Server uses the published Outpost 2.1.1 ML-KEM-768 adapter with HKDF-SHA-256 and AES-256-GCM. See [ADR 0010](../../adr/0010-ml-kem-768-at-rest.md) and [FIPS 203](https://csrc.nist.gov/pubs/fips/203/final). No Standalone configuration changes are included.

The [writer](../../../apps/server/src/commands.ts) seals the entire canonical message, including the recipient, subject and body, under the trusted namespace and message ID. It accepts no client-selected encryption mode. The [database checks](../../../apps/server/db/018.sql) enforce the envelope structure for new message and inbox records. They cannot authenticate ciphertext. The inbox has no writer. Current clear operational fields include routing and sender information, opaque IDs, timestamps, state, MACs and policy references. Keep sensitive content out of all such fields.

The production [health route](https://outpost-server.vercel.app/api/health) reports the storage state in X-Outpost-Storage. The state describes the active sealing capability, not approval for dispatch. The no-key state blocks writes. A successful development round trip does not establish production key recovery. Never release an unprotected fallback.

This boundary ends at storage. It does not cover provider handling, the recipient mailbox, prior backups or the separate direct Resend identity flow. Those emails carry verification and password links directly to the provider without entering the centralized queue. There is no end-to-end encryption claim.

## Vercel deployment model

Use one service instance per application and environment with distinct identities, key versions, operator access and audit streams. Keep service custody separate from portable vault unlock. The existing Vault Broker authenticates WebAuthn-driven user grants. It must not accept worker credentials on those routes. Keep the existing production deployment and its callers unchanged.

- The Server holds only a public encapsulation key. The broker keeps private keys in versioned [Vercel sensitive production variables](https://vercel.com/docs/environment-variables/sensitive-environment-variables). Never distribute them to the Server, browser, application database, preview deployments or logs.
- Deployment operators and executable code in the key-holding project are trusted. Isolate project membership, build inputs and production deployment rights. A Vercel secret can be accessed by trusted runtime code. This provides no hardware guarantee of non-exportability and is not a backup.
- Before adding a worker operation, require a pinned workload identity, issuer, audience, application, environment, purpose and short lifetime. Bind a one-use grant to the exact message and key version. Reject cross-instance requests, replays and unapproved purposes. No generic decryption endpoint. Never return private key material.
- Approve rotation only after proving access to previous versions, isolated restore, audit continuity, denial of API-side opening and dual-control recovery with messaging disabled. Preserve retired versions for the approved restore horizon. A lost private key makes its stored payloads unrecoverable.

No external cloud KMS, cost forecast or managed-hardware assurance is assumed.

## Verified production state

The initial [isolated service module](https://github.com/tgoliveira11/vault-broker/tree/ef946554c87f66644658b9a4f94ad901cda3f642/service-keys) runs in outpost-key-broker on Node 26. The original public record matched the independently recorded production pin `v1-c07f9e0f291df77ed5d199fcc88d91747a4ea679aeac318fa22c8b2c3f2cdd5b`. The former anonymous read contract was retired in the Service Vault release below. The release check requires X-Outpost-Storage to equal ml-kem-768. This passed after the Server received the public key. Public messaging remained unavailable.

Environment metadata confirmed SERVICE_MLKEM_PRIVATE_V1 as sensitive in Broker production and OUTPOST_MLKEM_PUBLIC_V1 on Server production. The provisioner generated the pair in memory. No independent recovery copy was created. The Broker derives the public record from the private variable and clears its temporary DER buffer. This cannot erase the environment or guarantee erasure of all runtime copies. [Build and runtime access](https://vercel.com/docs/environment-variables) make production code deployment a custody privilege. No exclusive human access was established. Before use, review effective team and automation permissions, establish independent recovery and demonstrate restoration against the pinned public key without exposing private bytes. Keep opening and delivery disabled.

## Service Vault release

One application owns each instance, key pair and policy database. The Outpost instance accepts exactly two workload identities with different roles. A client cannot select another project by path, query parameter or request field. Each JWT must match the pinned team issuer, RS256 signing keys, subject, production environment, team ID, project ID, deployment ID, route audience and SHA-256 body digest in jti. [Vercel OIDC](https://vercel.com/docs/oidc/reference) includes deployment identities for builds and functions. Protect both. A change of deployment requires a coordinated update of SERVICE_CONFIG.

|Caller|Control|Public key|Workload policy|Private key or opening|
|---|---|---|---|---|
|Pinned production Server|Owner MFA and WebAuthn for changes after bootstrap|Internal read|Denied|Denied|
|Pinned production Worker|Denied|Denied|Policy inquiry only|Denied|
|Other projects, deployments, environments and anonymous callers|Denied|Denied|Denied|Denied|

The [portal](../../../apps/server/portal/README.md) uses Secure Auth 0.15.0 for fresh owner MFA and CSRF-bound actions. The Broker checks the pinned owner hash and verifies discoverable WebAuthn credentials with user verification on the portal origin. The first registration trusts the MFA portal until the first credential is committed. Further registration requires an existing assertion. Authorization and revocation require separate assertions bound to action, session, policy revision, worker and key. Challenges expire in two minutes. A policy lock serializes successful changes with request consumption and audit. The Broker runtime and database operators remain trusted. A compromised service login can add credentials and modify policy. Protect releases and database access independently.

The [Worker](../../../apps/server/worker/README.md) holds no provider or database credential. Its internal policy inquiry binds the message claim by digest. The initial release used only a Worker assertion. The permanent release now requires independent Server evidence as described below. Policy authorization does not release a key, plaintext or delivery grant. No production message was opened. Recovery, rotation and dispatch remain gated.

### Production checks

Both signed health flows returned verified=true and delivery=false. Server validated its pinned SPKI internally and required HTTP 401 on the workload endpoint. Worker required HTTP 401 on both Server-only endpoints with its own real tokens. Anonymous public-key GET and HEAD returned 405 and POST returned 401. Both prior Broker deployment URLs redirected anonymous reads under Vercel Deployment Protection. These checks cover the current roles and anonymous paths. The original public key was previously readable. Restricting future access cannot withdraw copies.

The isolated outpost_vault database started at revision zero with zero credentials and authorization off. The restricted login could lock the policy row and read credential counts. It lacked CONNECT to outpost_server and outpost_showcase, audit deletion and owner-pin update. This initial state predates the owner exercise below. No recovery drill has been completed. Run [identity checks](../../../apps/server/provenance/service-vault.mjs) and [pin checks](../../../apps/server/provenance/broker.mjs) after each release.

Stage both production clients without domain promotion. Update the Broker's serverDeployment and workerDeployment pins to the reviewed versions. Publish the Broker and promote both clients. Verify immediately. For rollback restore matching secure releases and pins together. Never roll back to anonymous key publication. Keep sending disabled throughout.

The reviewed [Broker implementation and protocol](https://github.com/tgoliveira11/vault-broker/tree/a25965916fc88d00c0a37f4970520bd19dc1d479/service-keys) are maintained separately.

## Owner WebAuthn exercise

Read the production policy and ordered audit events together in a single read-only query. Compare the actor with the pinned Server identity, the policy worker with the pinned Worker project and the key identifier with the production ML-KEM pin. Count credentials for the pinned owner and outstanding challenges without retrieving any credential, session or challenge material.

|Step|Audit revision|Observed result|
|---|---|---|
|Owner enrollment|0|The Server recorded one enrollment for the owner.|
|Authorize Worker|1|The Server recorded authorization. The policy was enabled for the expected Worker and key with one owner credential and no live challenges.|
|Revoke Worker|2|The panel showed Blocked. The policy was disabled for the same Worker and key. One owner credential remained enrolled and no challenges remained.|

The initial exercise audit contained exactly one enrollment, one authorization and one revocation, all attributed to the expected Server. Before and after revocation, the production health probes verified both OIDC identities, denied cross-role access and reported delivery disabled. The Worker can authenticate even when the policy is revoked. Health never requests authorization to open a message. The Server ledger had zero messages and zero live leases. That initial exercise made no claim or replay attempt. See the separate exercise below.

## Signed lease exercise

The [operator procedure](../../../apps/server/provenance/README.md#g2-message-policy-exercise) used three separate real development message reservations under the approved contact and verified sender. Secure Auth 0.15.0 admitted the requests. The Worker role checked the account block and recipient suppression, acquired a 90-second lease under row lock and rechecked the fence, expiry and suppression before rollback. No provider was invoked.

The local operator signed a short-lived attestation with an ephemeral Ed25519 key. Its digest bound development, namespace, message ID, column, generation, fence, lease expiry, snapshot digest, development encryption key ID, pinned production key ID and policy-only purpose. The signature covered the digest, purpose, expiry, exact policy revision and production key ID. Only signed metadata reached the temporary production deployments. The [temporary Broker handler](https://github.com/tgoliveira11/vault-broker/blob/6b861efadc603f9113b8830b5a920f182547f80b/service-keys/operator/validation.js) verified Worker OIDC, the signature and current policy under lock. It refused tokens expiring before the exercise marker.

|Policy revision|Owner state|Single Worker audit decision|Concurrent identical request|Same lease with fresh nonce|
|---|---|---|---|---|
|2|Revoked|policy-denied|409 request|409 lease|
|3|Authorized by owner passkey|g2-blocked|409 request|409 lease|
|4|Revoked again by owner passkey|policy-denied|409 request|409 lease|

For each lease, one concurrent request succeeded with the expected policy boolean and delivery=false. The second identical request and a separately issued request with a fresh nonce were rejected. The Vault recorded one decision and one binding per revision for the pinned Worker. No duplicate decision was observed. All three development transactions rolled back. Independent checks found zero messages, commands or namespaces and no temporary API, identity or Worker memberships.

The signer exited and both original deployments were promoted again. Both temporary validation routes returned 404 on the production aliases. OIDC health, cross-role denials and internal key verification passed after restoration. The final policy was revoked at revision 4.

This establishes policy and replay behavior for the temporary signed exercise only. The development operator attested each lease. The Broker did not independently query a production ledger. The permanent decision path below supersedes this exercise. Recovery and dispatch remain gated. No production key was used to open a message.

## Permanent message policy

The [Server](../../../apps/server/src/message-policy.ts), [Worker](../../../apps/server/worker/lib/vault.mjs) and [Broker](https://github.com/tgoliveira11/vault-broker/tree/6a8d465d97a251c8a0e13b1940a0051150c45773/service-keys) now enforce one decision per reservation. The Server owns the ledger check. The Broker verifies the Server assertion and Worker identity independently without a Server database login. The Worker cannot choose another namespace, exercise mode or policy version for a signed claim.

1. [019](../../../apps/server/db/019.sql) claims a due row in the caller's scoped namespace, checks both suppression layers and fixes an 85-second maximum lease. A random capability is linked to one message, generation and fence. The Server consumes its digest under lock and requires a current production reservation, the exact deadline and a valid protected envelope. No network request holds the database locks.
2. The [machine endpoint](../../../apps/server/portal/app/api/message-policy/route.ts) checks the key pin and gets the current policy revision. Its claim includes a digest over the namespace, ID, generation, fence, deadline, encrypted snapshot, key ID and routing context. Vercel signs the claim digest for the dedicated /claim audience. Only the Worker receives this proof. The Worker verifies it before obtaining its own token over the complete decision request.
3. The Vault verifies both proofs against the production issuer, pinned projects, deployment identities, audiences, request digests and expiry. The policy row lock serializes authorization and revocation. A durable unique binding and request digest are recorded with the decision and audit in one transaction. A repeated request or another nonce for the same binding cannot create a second decision. The key and plaintext stay inaccessible.
4. Stage the Server first. Pin its ID in Worker SERVER_DEPLOYMENT_ID and set both IDs in Broker SERVICE_CONFIG before promotion. Preserve both ledgers across deployments. Timeouts and unknown outcomes must fail closed. Check the audit before creating another lease. A new lease is a separate decision. No grant survives as permission to deliver.

### Production evidence

The owner authorized three real encrypted confirmations in the [isolated policy lane](../../../apps/server/db/020.sql). The [operator](../../../apps/server/provenance/permanent-policy.mjs) committed each reservation before calling the permanent Server endpoint. Only the database-derived exercise flag enabled the two additional Worker probes.

|Revision|Owner policy|Server ticket reuse|Identical concurrent Worker request|Fresh nonce, same lease|Delivery|
|---|---|---|---|---|---|
|4|Revoked|403|409 request|409 lease|Off|
|5|Authorized by passkey|403|409 request|409 lease|Off|
|6|Revoked by passkey|403|409 request|409 lease|Off|

The Server recorded three encrypted rows under the pinned ML-KEM key, three consumed tickets, six reservation and closure audit entries, zero delivery attempts and three expired rows with cleared leases. The Vault recorded exactly one durable decision and one matching Worker audit per revision. Revision 5 returned authorized=true and delivery=false. The final state is revoked. The original health, role separation, anonymous key denial and public messaging closure checks passed.

The exercise used operator authority for insertion and reservation, with dedicated per-exercise MACs. It did not exercise public ingestion, matching against a real suppression entry, the ordinary restricted Worker pool or crash recovery. The Server attests a point-in-time ledger check. A future sender must recheck live authorization, suppression and fencing immediately before delivery. No provider dispatch or production decryption was enabled. [G2 closed with a deferred comparison](G2-STATUS.md).

## Ordinary queue and failure recovery

The [authorized operator](../../../apps/server/provenance/ordinary-queue.mjs) inserted three encrypted standard-lane confirmations in a new production namespace. The [local consumers](../../../apps/server/provenance/queue-child.mjs) used the production Neon ledger, permanent policy services and a temporary NOINHERIT login with SET ROLE op_worker. The Worker did not have direct ticket-table access. The [poller](../../../apps/server/src/queue.ts) selected due rows by namespace. The first competing transaction skipped locked rows and returned idle.

The owner opted out of one verification purpose only. All three messages shared the same recipient MAC. The suppression row used an independently computed MAC under the same namespace-specific exercise key. It matched only the selected purpose. The key was cleared and the isolated suppression record retained. No customer-wide or provider-wide suppression was added.

|Observed condition|Result|Tickets issued / consumed|
|---|---|---|
|Purpose opt-out|Suppressed before reservation, no Vault decision|0 / 0|
|Consumer killed after reservation commit, before HTTP|Unused ticket expired. The message was requeued, reserved with fence 2 and denied by the revoked policy.|2 / 1|
|Consumer killed after the real Vault denial, before completion|The consumed ticket required a hold. No second reservation occurred. Reconciliation confirmed the original denial.|1 / 1|

The parent terminated only the two local child processes. Both 85-second leases expired on the database clock. A tick before expiry found no eligible work. The [reconciler](../../../apps/server/db/021.sql) serialized recovery with consumption. Late completion attempts failed for the expired reservation and the superseded claim. The held and denied rows are terminal failed records with separate audit reasons.

Recomputing bindings from the three ticket rows matched exactly the two consumed tickets to two ordinary decisions at revision 6, each with exercise=false, authorization denied and one matching Worker audit event. All three messages were closed with no lease, no pending work and no provider attempts. The temporary login was removed and the Worker remained revoked. No opening, sending, production schedule or permanent login was enabled.

This is partial B20 evidence. It excludes provider handoff failures, account-wide block matches, public ingestion and authorized delivery. The trusted consumer selects namespace context. Execution under the restricted role does not establish isolation against malicious changes of that context. Keep the hold for any uncertain result until reconciliation.
