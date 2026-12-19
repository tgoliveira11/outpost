# Outpost Worker policy decisions

Deploy only this directory to the isolated Node 26 production project. Pin SERVER_DEPLOYMENT_ID to the reviewed production Server deployment, and configure the Broker with both matching production deployment IDs. Coordinate every release with the [custody contract](../../../docs/discovery/OUTPOST-DISC-001/SERVER-KEY-CUSTODY.md). Run `npm ci --ignore-scripts`, `npm run validate` and `npm audit`. Validation checks syntax and module load. A real policy decision requires the live Server and Broker.

## Routes

GET /api/health exchanges Worker OIDC tokens with request-specific audiences and body hashes. Success requires a verified workload response, rejection by both Server-only routes and delivery disabled. It does not establish a message authorization.

POST /api/decision accepts only application/json containing claim and proof, without query parameters. The Server signs its message-policy claim through Vercel OIDC for the Broker's /claim audience. The Worker checks the team issuer, signature, exact production project and deployment, audience, validity and SHA-256 digest of the serialized claim. It requires the pinned key, a 64-character lowercase hexadecimal binding, a nonnegative integer revision, an expiry within 90 seconds and a boolean exercise flag. The Server handles lease and suppression checks. The Worker cannot read the ledger.

The Worker forwards the claim and Server proof to the fixed Broker workload endpoint with a fresh nonce and a separate Worker OIDC proof bound to that entire request. The Broker owns the authoritative decision and replay records. A regular decision makes one call. A Server-signed exercise sends the same request concurrently twice, requires one decision and one request conflict, then requires a lease conflict for a fresh nonce. Invalid, stale, repeated or inconclusive requests fail closed. An uncertain network result may have consumed the binding. Reconcile against the audit before considering another lease.

Only the revision, authorization boolean, disabled delivery state and applicable exercise outcomes are returned. Never log proof tokens or request bodies. The Worker has no decryption, provider credentials, database connection or dispatch scheduler.

Use the repository checkout with project root `apps/server/worker`, Node 26, Other framework and public output. Source access outside this directory is disabled. Git previews remain enabled. The checked-in configuration disables automatic deployments from main once merged. Keep the production deployment pin exclusive to production. Never inherit the portal environment.
