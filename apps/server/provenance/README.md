# B13 · Secure Auth release check

The local Server and portal pin 0.16.3. The package lock integrity matches
the npm attestation subject. The public registry reports source commit
`d2ce4a32baed067b78117cabf2966dcda1faae2f`. On 2026-12-23,
`npm run check:release` verified the archive integrity, npm signatures,
build provenance and GitHub tag `secure-auth-v0.16.3`. Repeat this check
before release.

## Historical 0.15.0 evidence

**Tag reconciled.** The [annotated tag](https://github.com/tgoliveira11/next-secure-auth-starter/tree/secure-auth-v0.15.0) object `97c0f5269f4e005ea23d8f786144ddf6294204b9` points to the attested commit. The [tag-triggered workflow](https://github.com/tgoliveira11/next-secure-auth-starter/actions/runs/50445208507) succeeded. No package was republished. No GitHub release notes were created.

Run from apps/server with Node 26.14.0 and npm 11.21.3. This requires read access to public npm, signature verification services and GitHub.

```sh
node provenance/verify.mjs
```

Observed exit 0 on the published package.

```text
PASS archive integrity, npm signatures and verified build provenance
PASS GitHub tag secure-auth-v0.15.0
```

The script installs the pinned registry version in a temporary directory with lifecycle scripts disabled and legacy peer resolution for inspection only. npm checks archive integrity on installation. The script compares the lock entry with the [reviewed pins](pins.mjs), runs npm audit signatures with attestation details and checks the verified SLSA subject, workflow, [commit](https://github.com/tgoliveira11/next-secure-auth-starter/commit/76e0ffa9df97000cbfd28457336d9f4cb73ad4a0) and [run](https://github.com/tgoliveira11/next-secure-auth-starter/actions/runs/49318198952/attempts/1). It requires the exact tag to resolve to that commit. Missing metadata, unsupported tooling, network failures or mismatches fail the check. The script neither enables a service nor changes the upstream release.

The pinned [service](https://github.com/tgoliveira11/next-secure-auth-starter/blob/76e0ffa9df97000cbfd28457336d9f4cb73ad4a0/packages/secure-auth/src/modules/admin/services/api-key-service.ts#L22) exposes isEnabled. The validation method and [middleware](https://github.com/tgoliveira11/next-secure-auth-starter/blob/76e0ffa9df97000cbfd28457336d9f4cb73ad4a0/packages/secure-auth/src/next/api-key-auth.ts#L19) inspected in source do not explicitly call it. This static observation proves no runtime flag behavior. Keep admission disabled until the separate [authority checks](../../../docs/discovery/OUTPOST-DISC-001/SECURE-AUTH-INTEGRATION.md) pass. No Secure Auth credentials, synthetic accounts or application traffic were used.

## G2 message policy exercise

The [operator](replay.mjs) runs on Node 26 with the react-server condition. It reuses [development admission](messages.mjs), the published Secure Auth package and an approved real contact. Only run during a separately authorized window. Keep production opening and dispatch disabled.

1. Record both original deployment IDs. Start the operator on a trusted workstation. Use protected stdin for the approved development connection and owner address. Keep its ephemeral signing key in process memory. Only the verification pin and deadline are deployment inputs.
2. Stage a clean copy of the Worker deployment root with [validation.js](validation.js) installed as api/validation.js. Use the [Broker staging tool](https://github.com/tgoliveira11/vault-broker/blob/6b861efadc603f9113b8830b5a920f182547f80b/service-keys/operator/stage-validation.mjs) in a separate directory. Scope the temporary Broker configuration to the exact temporary Worker deployment and retain all other trust pins. Set G2_PIN and G2_UNTIL for these deployments alone.
3. Confirm OIDC isolation. Read the live policy before each run. Supply its numeric revision and boolean authorized value over protected stdin. The owner must perform transitions in the panel. Verify rollback and one matching audit decision per lease. Treat any incomplete result as a failure. Never log requests, tokens, claims or credential material.
4. Send stop on stdin, restore both original deployments and verify both temporary paths return 404. Rerun service-vault.mjs and broker.mjs. Check development for residual rows and role grants. Leave the Worker revoked.

The exercise uses a real transactional lease in development. Its opaque signed digest is the only message reference passed to the temporary production services. Delivery is always false. The normal Worker and Broker do not include these temporary API handlers.

## Permanent policy evidence

The [one-time operator](permanent-policy.mjs) recorded three encrypted confirmations for revisions 4, 5 and 6 on the permanent endpoints. Its authorization is exhausted. Do not repeat it, reset the ledger or remove evidence to rerun it. Each exercise used the pinned public key, an isolated lane, verified owner address, an 85-second claim and a fresh ticket. The submission bypassed normal public ingestion under an explicit operator authorization. Only the exercise flag adds duplicate checks. The verified policy remained unable to release plaintext. The [temporary verification](#g2-message-policy-exercise) is historical and is superseded by this path.

## Standard queue evidence

The [single-use queue supervisor](ordinary-queue.mjs) and [restricted consumer process](queue-child.mjs) exercised the permanent standard lane under the production policy gate. This exercise is complete. Do not repeat it or clear its namespace. The production ledger retains the closed encrypted records, a purpose-scoped suppression and audit history. No temporary credential belongs in version control. See the [results and limits](../../../docs/discovery/OUTPOST-DISC-001/SERVER-KEY-CUSTODY.md#ordinary-queue-and-failure-recovery).
