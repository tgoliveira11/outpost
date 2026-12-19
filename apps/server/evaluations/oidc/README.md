# B41 · Offline publisher federation evaluation

Decision proposed for G10 review — defer adoption. Keep the dedicated short-lived publisher grant described in [Secure Auth integration](../../../../docs/discovery/OUTPOST-DISC-001/SECURE-AUTH-INTEGRATION.md). This fixture has no public interface and cannot issue credentials or publish templates. It makes no change to project-specific MCP authentication.

Run `node --test apps/server/evaluations/oidc/exchange.test.mjs` from the repository root after installing the Server lockfile. The [test](exchange.test.mjs) uses Node 26 built-in SQLite and the existing transitive jose 6.3.1. No network or environment secrets are required.

T41 passed three synthetic tests on Node 26.14.0. An ephemeral issuer, fixed clock and one approved release record exercise the following boundaries.

- A different signing key, a fork repository, wrong branch, pull request, extra audience and missing or changed identity claims were rejected before reservation. A valid request with the same identifier subsequently succeeded.
- Expiry at the current second, future activation, future issuance and missing time or identifier claims were denied. Decisions for one pinned artifact expired after 120 or 300 seconds for source lifetimes of 120 or 600 seconds.
- Two signed tokens sharing an issuer and identifier but differing in expiry produced one decision and 31 replay denials across 32 concurrent verifications. A later replay failed. A new identifier succeeded.

The fixture serializes inserts on one in-memory connection with a unique issuer and identifier pair and retains rows until teardown. It cannot demonstrate durable multi-replica exclusion. A separate approval would require a reviewed federation ADR, real protected job evidence, issuer discovery and key rotation tests, durable atomic consumption across replicas through expiry, trusted commit-to-artifact provenance and a single-use Secure Auth grant with audit and revocation. Keep federation disabled pending that work.
