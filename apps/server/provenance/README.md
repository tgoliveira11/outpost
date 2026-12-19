# B13 · Secure Auth release check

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
