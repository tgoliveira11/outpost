# Showcase delivery and B16 recovery

[PR #44](https://github.com/tgoliveira11/outpost/pull/44) merged into main as f08239b after all ten checks passed on e50f978. The two CodeQL findings were fixed by inspecting rendered text segments without rewriting HTML and composing the duplicate-key negative fixture explicitly. The merged tree matched the validated head. Central delivery was not activated by this merge.

## Scope and status

The owner requested a single exception for the PostForge showcase. Keep all other consumers and the standalone package unchanged. Keep the existing deployed showcase mail path active until cutover. No direct Server identity mail fallback is authorized. A single manual delivery check to the configured showcase administrator is authorized after migration. Do not send a verification link, reset request or extra confirmation for this test.

B16 is reopened. The new policy requires two independent recovery credentials held by one owner. It provides no separation between people and does not protect against a malicious sole custodian. The existing passkey authorizes Worker policy changes. It cannot reconstruct a lost ML-KEM private key. No password or private credential belongs in chat, logs, deployment metadata, git or this document.

## Evidence and prerequisites

1. The [local recovery rehearsal](../../../apps/server/ops/recovery.test.mjs) uses ephemeral ML-KEM-768 keys, two nested seals and a previous-version challenge. One key, an incorrect context or the current version alone cannot recover the challenge. This single-process test does not establish physical separation, independent custody, secure memory erasure or production key recovery.
2. The owner restored the previous production v1 locally with both credentials using the [offline tool](../../../apps/server/ops/recovery/local.mjs). The challenge passed and the receipt matched both the pinned key ID and the SHA-256 digest of the sealed archive. The isolated Broker deployment returned 200 once and 403 on replay. Temporary deployments and automation access were removed. The active alias stayed unchanged. Policy revision 6 remained blocked. Separate offline media retention is owner-managed and unconfirmed. Preserve the full recovery folder including owner-credentials.json, the tool and its pinned dependencies. Verify offline before relying on the second copy. Recovery does not activate the Worker.
3. [Showcase candidate](../../../apps/showcase/central-mail.md) and [Server admission](../../../apps/server/provenance/showcase-mail.md) are staged only. Provision a dedicated project-bound Secure Auth credential and narrow ledger roles, reconcile suppressions and validate the actual grant. Keep global activation closed. The seven [templates](../../../apps/showcase/mail/README.md) render after authenticated opening.
4. The [dispatch module](../../../apps/server/src/showcase-dispatch.mjs) is a private composition with injected dependencies. The existing Vercel Worker does not bundle this module or the templates. A reviewed assembly, committed single-use Broker opening, dual OIDC checks, scoped Server route, atomic attempt reservation, provider adapter, receipt and reconciliation are still required. Keep decision-only health and exercise flows separate. Bind signed snapshot digest, namespace, row, key, lease, revision and deadline. Refuse stale, expired, revoked, suppressed or superseded actions. Hold ambiguous attempts.
5. After successful recovery, coordinate deployment pins and obtain fresh owner passkey authorization. Drain and reconcile the editorial queue, switch the showcase alone and verify the old cron is absent. Submit the single validation through the operator-only queue path. Record provider acceptance separately from confirmed delivery. On regression stop admissions and reconcile both queues before restoring the prior portal. Never automatically replay uncertain mail.

Run the focused local suite from the repository root with Node 26 and installed Server dependencies.

```sh
node --test apps/server/ops/recovery.test.mjs apps/server/test/showcase*.test.mjs apps/showcase/identity-intent.test.mjs apps/showcase/mail/render.test.mjs
```
