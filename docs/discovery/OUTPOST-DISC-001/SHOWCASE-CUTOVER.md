# Showcase delivery and B16 recovery

[PR #44](https://github.com/tgoliveira11/outpost/pull/44) merged into main as f08239b after all ten checks passed on e50f978. The two CodeQL findings were fixed by inspecting rendered text segments without rewriting HTML and composing the duplicate-key negative fixture explicitly. The merged tree matched the validated head. Central delivery was not activated by this merge.

## Scope and status

The owner requested a single exception for the PostForge showcase. Keep all other consumers and the standalone package unchanged. Keep the existing deployed showcase mail path active until cutover. No direct Server identity mail fallback is authorized. A single manual delivery check to the configured showcase administrator is authorized after migration. Do not send a verification link, reset request or extra confirmation for this test.

B16 is reopened. The new policy requires two independent recovery credentials held by one owner. It provides no separation between people and does not protect against a malicious sole custodian. The existing passkey authorizes Worker policy changes. It cannot reconstruct a lost ML-KEM private key. No password or private credential belongs in chat, logs, deployment metadata, git or this document.

## Evidence and prerequisites

1. The [local recovery rehearsal](../../../apps/server/ops/recovery.test.mjs) uses ephemeral ML-KEM-768 keys, two nested seals and a previous-version challenge. One key, an incorrect context or the current version alone cannot recover the challenge. This single-process test does not establish physical separation, independent custody, secure memory erasure or production key recovery.
2. The owner restored the previous production v1 locally with both credentials using the [offline tool](../../../apps/server/ops/recovery/local.mjs). The challenge passed and the receipt matched both the pinned key ID and the SHA-256 digest of the sealed archive. The isolated Broker deployment returned 200 once and 403 on replay. Temporary deployments and automation access were removed. The active alias stayed unchanged. Policy revision 6 remained blocked. Separate offline media retention is owner-managed and unconfirmed. Preserve the full recovery folder including owner-credentials.json, the tool and its pinned dependencies. Verify offline before relying on the second copy. Recovery does not activate the Worker.
3. Owner passkey approval advanced the Vault to authorized revision 7. Applied the single-use opening and confirmation ledger in outpost_vault and the nullable destination column bridge and [036](../../../apps/server/db/036.sql) in outpost_server. Reconcile the bridge before applying 026. No production upgrade of intermediate features was performed. Verified outpost_mail_worker cannot SELECT messages. The operator provisioned one project-scoped Secure Auth 0.15.0 credential with messages:send. A fresh check of the legacy editorial outbox found two sent messages, zero outstanding and zero suppressions.
4. [PostForge](../../../apps/showcase/central-mail.md) submits identity intents through [Server admission](../../../apps/server/provenance/showcase-mail.md). The Server stores a sealed snapshot. [Worker](../../../apps/server/worker/README.md) presents the signed claim to the Broker. A second, single-use Broker confirmation binds the exact opened payload to the Server relay, which renders the [templates](../../../apps/showcase/mail/README.md) and submits through the existing Server Resend secret. The Worker never receives provider credentials. General messaging and other consumers remain outside this exception.
5. The publisher candidate passed clean installation, build and route checks without the embedded mail package. Before promotion require production OIDC health, lease fences, denial checks and a final queue reconciliation. Submit one manual validation to the configured administrator. Record provider acceptance separately from delivery. On ambiguity stop and reconcile. Never replay an uncertain provider submission.
6. The first Broker promotion used a nested service-keys directory while Vercel configured the root as dot. The deployment reported ready but produced no API functions. The Worker and Server failed closed with HTTP 503. Check the deployment function list before any future promotion. The previous showcase remained active during diagnosis.

Run the focused local suite from the repository root with Node 26 and installed Server dependencies.

```sh
node --test apps/server/ops/recovery.test.mjs apps/server/test/showcase*.test.mjs apps/showcase/identity-intent.test.mjs apps/showcase/mail/render.test.mjs
```

## Production evidence on 2026-12-19

The corrected Broker project root is service-keys. All three functions were verified in the deployment inventory. The faulty static deployment was deleted. The published [Broker implementation](https://github.com/tgoliveira11/vault-broker/tree/9308a34/service-keys) requires exact deployment pins and a one-use confirmation. Server and Worker health exchanges passed. Anonymous admission, claim, relay and management requests were denied. Global messaging remains disabled outside this approved showcase path.

The first manual admission returned 202. The insert-only audit role could not return a protected column. The opening transaction rolled back before provider handoff. The expired lease was closed after checking both databases for zero openings, attempts and receipts. The Broker now returns a constant on insert. With explicit owner approval, one replacement was admitted under a temporary credential which was immediately revoked. The Server accepted the replacement with 202 and the Worker returned 200. The ledgers show one opening, one confirmation, one provider attempt, one receipt and one sent row. The original row remains expired with no attempt. Never resend the validation. The owner separately confirmed receipt in the administrator mailbox. No further validation email was sent.

The production PostForge publisher has no local queue consumer, Outpost package or direct Resend transport. The public route checks passed and the old cron returned 404. The former editorial records remain available for audit. Removed the legacy queue, HMAC, scheduler and Resend environment secrets from the showcase after acceptance. This does not revoke historical credentials at the provider. The Worker schedule runs every minute. [Migration 038](../../../apps/server/db/038.sql) enforces 30 ordinary admissions in a rolling hour independently of manual authorization. Monitor queue latency because one invocation claims at most one message and the snapshot TTL is five minutes.

[Machine keys](https://outpost-server.vercel.app/admin/machine-keys) requires current owner MFA. Authenticated listing displayed the active showcase service and the revoked temporary grant. The initial binding was scheduled to expire on 2027-01-17 and was subsequently rotated as recorded below. Local PostgreSQL validation covered issuance, renewal, revocation, role separation and quota limits. [Owner enrollment](../../../apps/server/ops/pin-showcase-owner.sql) follows 037 with a transaction-local deployment owner. Do not grant access to other projects.

The Webpack build normalizes the CommonJS credentials provider for the published Secure Auth import. The prior build returned 500 on session lookup. Anonymous checks now return 200 for session and 307 to login for the owner console. Two earlier MFA attempts each received duplicate verification submissions. The challenge succeeded but the pending token was unused. A subsequent owner session succeeded. The form lock reduces accidental repeats without changing server-side single use.

## Optional machine credential lifetime

[Migration 039](../../../apps/server/db/039.sql) adds an explicit owner choice for the showcase. The default remains 30 days. Choosing Never expires requires confirmation and creates a separate policy revision. The published Secure Auth 0.15.0 API uses expiryDays 0 and a null native expiration. A null date alone grants no access. Only a matching permanent record for this owner, project, service, revision and policy digest can authorize a permanent credential. Requests still receive a bounded transaction lifetime. The generic resolver, MCP clients and other projects keep their existing expiry rules.

The isolated [native test](../../../apps/server/ops/showcase-native.mjs) verified issuance and validation against the published adapter. Installation in production preserved the original finite credential and its exact effective expiration. The permanent record count remained zero. Rotate a permanent key to a finite credential and verify the client before reverting this release. Revoke any remaining permanent or retiring credentials and preserve audit history.


The active Broker project is outpost-key-broker with Root Directory service-keys. Its three production functions were inspected in iad1, retained at the owner's request. Production delivery is isolated to the showcase. The central Worker schedule is enabled every minute. Temporary validation credentials were revoked or removed, and the public publisher retains no direct delivery credentials. The source branches are codex/showcase-server-mail in Outpost and codex/outpost-recovery in Vault Broker.


## Production rotation on 2026-12-19

The owner selected Never expires through the MFA-protected panel. The local operator verified the replacement through published Secure Auth and the production showcase resolver before transferring it to the sensitive production environment variable. Vercel updated the secret at 09:28:38 UTC. Deployment dpl_DzcADHv6uUAdctStBnjE1EuHj81V was promoted and the portal, anonymous access, excluded routes and Server readiness checks passed before the previous credential was revoked at 09:30:16 UTC.

Post-rotation verification found one permanent credential and no active finite binding. The grant permits only messages:send for showcase identity mail. MCP and administrator authorization checks failed as expected. No additional email was sent in this rotation. The earlier mailbox confirmation predates this credential. Revocation or another manual rotation is required to end its lifetime.

## Post-rotation delivery test

On 2026-12-19 the owner separately approved one end-to-end delivery through an isolated production deployment of the showcase. The test used the production M2M secret and verified the active publisher before passing a fixed rotation-check intent through the showcase transport. The Server required the exact permanent credential, a short-lived operator permit and a single command identifier. No externally supplied recipient, subject, link or content was accepted.

The showcase returned HTTP 202. The ordinary scheduled Worker claimed the encrypted message. Service Vault recorded one opening and one relay confirmation. The Server recorded one attempt, one Resend receipt and a closed lease in sent state. This confirms provider acceptance only. The temporary automation credential and test deployment were removed. The public showcase deployment did not change. Do not replay this test.

The administrator confirmed inbox delivery of the rotated-key test. Keep the historical ledger for audit. Fresh installations use no local mail grants.

## Project sender release

The owner selected Outpost <outpost@mail.tgoliveira11.tech> for the showcase. The root domain remains unassigned. Migration 040 passed a rolled-back production check including cross-namespace denial before commit. The Server, Worker and Broker release pins were updated together. The [MFA settings page](https://outpost-server.vercel.app/admin/senders) redirected anonymous access.

The isolated showcase rejected requests without its operator permit (403). Two authorized submissions returned 202. The first specified the client From. The second omitted it and resolved to Outpost <noreply@mail.tgoliveira11.tech>. Each reached sent with one reservation, one provider attempt and one receipt. Resend showed Delivered with the expected From on each. The automation bypass and isolated deployment were removed. Production login returned 200, the test and legacy cron endpoints returned 404, and the live showcase checks passed. Do not replay these checks.

The owner saved the unchanged settings after MFA. A database read confirmed revision 2, the matching audit event, the single authorized domain, custom From enabled and the expected default. The [sender review](https://github.com/tgoliveira11/outpost/pull/46) also checks that raw and template schemas reject combining a legacy senderId with either From or Reply-To.
