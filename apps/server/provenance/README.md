# B13 · Secure Auth release check

**Blocked on the upstream tag.** The public [npm latest endpoint](https://registry.npmjs.org/@tgoliveira%2fsecure-auth/latest) returned 0.15.0. The [Git tag](https://api.github.com/repos/tgoliveira11/next-secure-auth-starter/git/ref/tags/secure-auth-v0.15.0) and [release](https://api.github.com/repos/tgoliveira11/next-secure-auth-starter/releases/tags/secure-auth-v0.15.0) both returned HTTP 404. GitHub listed secure-auth-v0.14.0 as its latest release.

Run from apps/server with Node 26.14.0 and npm 11.21.3. This requires read access to public npm, signature verification services and GitHub.

```sh
node provenance/verify.mjs
```

Observed exit 1 on the published package.

```text
PASS archive integrity, npm signatures and verified build provenance
BLOCKED at GitHub tag secure-auth-v0.15.0 HTTP 404
```

The script installs the pinned registry version in a temporary directory with lifecycle scripts disabled and legacy peer resolution for inspection only. npm checks archive integrity on installation. The script compares the lock entry with the [reviewed pins](pins.ts), runs npm audit signatures with attestation details and checks the verified SLSA subject, workflow, [commit](https://github.com/tgoliveira11/next-secure-auth-starter/commit/76e0ffa9df97000cbfd28457336d9f4cb73ad4a0) and [run](https://github.com/tgoliveira11/next-secure-auth-starter/actions/runs/49318198952/attempts/1). It requires the exact tag to resolve to that commit. Missing metadata, unsupported tooling, network failures or mismatches fail the check. The script neither enables a service nor changes the upstream release.

The pinned [service](https://github.com/tgoliveira11/next-secure-auth-starter/blob/76e0ffa9df97000cbfd28457336d9f4cb73ad4a0/packages/secure-auth/src/modules/admin/services/api-key-service.ts#L22) exposes isEnabled. The validation method and [middleware](https://github.com/tgoliveira11/next-secure-auth-starter/blob/76e0ffa9df97000cbfd28457336d9f4cb73ad4a0/packages/secure-auth/src/next/api-key-auth.ts#L19) inspected in source do not explicitly call it. This static observation proves no runtime flag behavior. Keep admission disabled until the release owner reconciles the tag and the separate [authority checks](../../../docs/discovery/OUTPOST-DISC-001/SECURE-AUTH-INTEGRATION.md) pass. No Secure Auth credentials, synthetic accounts or application traffic were used.
