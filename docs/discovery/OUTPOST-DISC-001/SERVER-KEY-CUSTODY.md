# Server message storage and isolated custody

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

The [isolated service module](https://github.com/tgoliveira11/vault-broker/tree/ef946554c87f66644658b9a4f94ad901cda3f642/service-keys) runs in outpost-key-broker on Node 26. The [public record](https://outpost-key-broker.vercel.app/api/public-key) matched the independently recorded production pin `v1-c07f9e0f291df77ed5d199fcc88d91747a4ea679aeac318fa22c8b2c3f2cdd5b`. GET and HEAD succeeded and POST returned 405. The release check requires X-Outpost-Storage to equal ml-kem-768. This passed after the Server received the public key. Public messaging remained unavailable.

Environment metadata confirmed SERVICE_MLKEM_PRIVATE_V1 as sensitive in Broker production and OUTPOST_MLKEM_PUBLIC_V1 on Server production. The provisioner generated the pair in memory. No independent recovery copy was created. The Broker derives the public record from the private variable and clears its temporary DER buffer. This cannot erase the environment or guarantee erasure of all runtime copies. [Build and runtime access](https://vercel.com/docs/environment-variables) make production code deployment a custody privilege. No exclusive human access was established. Before use, review effective team and automation permissions, establish independent recovery and demonstrate restoration against the pinned public key without exposing private bytes. Keep opening and delivery disabled.
