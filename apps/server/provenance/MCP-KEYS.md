# Project MCP credentials

Apply `db/035.sql` as the database owner in a single transaction after 034.
Existing operator grants start with `can_manage_mcp=false`. An operator must
explicitly enable that permission for a specific owner and project. Verify the
grant's tenant, application, environment and namespace against the namespace
registry first. The control login has no privilege to manage grants. Permission
covers all six MCP scopes in the migration, including replay.

The trusted portal validates the invited owner, signed MFA factor, origin and
CSRF proof. Database settings carry identity, and cannot prove the signed
factor. The view checks account status, enrollment and a live session created
within 15 minutes. Protect the control connection as an issuing authority.

The published Secure Auth 0.15.0 service creates, lists and revokes keys in a
transaction using a dedicated view. Its read projection represents the grant
UUID in the created_by slot while public.api_keys retains the actor UUID.
Hashes and prefixes are hidden on reads. Only creation returns the raw bearer.
Keep labels free of personal data. Store the bearer in the client's secret
manager. If the response is lost, revoke the listed client and create another.
Rotate by issuing a replacement and revoking the previous client.

Each client has a separate service identity with audience `outpost-mcp`.
Expiry is at most 30 days or the grant expiry, whichever comes first. The
binding records the issuing session and subsequent revocation session. The
Secure Auth row records the actor and timestamps. Verification requires both
`resolve` and `mcp_bound` in the transaction performing the operation.
Removing grant permission blocks verification and management for that grant.
Restoring it can re-enable unexpired keys. Revoke individual keys before
retiring a grant permanently. Account logout does not revoke a machine key.

Run server type checking with `node_modules/.bin/tsc --noEmit`. Exercise
issuance and authentication only against a disposable migrated database.
A module load or type check alone does not exercise SQL permissions, actual
MFA sign-in, delivery or deployment.
