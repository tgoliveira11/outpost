# G8 · MCP, remote authentication and resilience

Closed for progression by owner decision with T32 to T37 locally exercised and the remaining validation boundaries deferred. This gate follows [G7 closure](G7-STATUS.md). T30 and T31 remain deferred. All user identities, sessions, factors, business messages and provider actions in these exercises were synthetic. Tests used local databases and loopback only. No standalone host, production key, external provider or deployed application changed.

## Project credentials

The [owner decision](ADRS.md#adr-016--mcp-as-guarded-ingress) requires a separate Secure Auth API key per client with exactly one project binding. The [panel](../../../apps/server/portal/README.md) at /admin/mcp-clients lists eligible projects and clients, issues one-time secrets, and revokes individual keys. Human administration requires owner MFA and a scoped grant. No keys are created during migration. The portal and external listener remain disabled.

The [credential exercise](../../../apps/server/provenance/mcp.mjs) used the published Secure Auth 0.15.0 service and PostgreSQL 16 with migrations through 035. It exercised four ephemeral clients in two projects. The control transaction refused a missing factor and an unknown grant. A list did not return the secret. Metrics returned zero and one queued message in their respective projects. Supplying a namespace was rejected. Only the creating client could read status. A sibling in the same project and a client in the other project received not_found. A read-only key could not send. Revoking one key returned 401 on reuse while the other project remained accessible. Withdrawing the management grant blocked the remaining client.

An issued writer submitted a pending request through the MCP adapter. The synthetic reviewer approved it. After revocation the database rejected the queued-to-sending transition. The guard checks approved initiators at reservation. A later revocation cannot retract a provider call. Recheck eligibility at any future external dispatch boundary. The [database role guide](../../../apps/server/provenance/MCP-KEYS.md) describes activation and revocation semantics.

## Story evidence

|Chain|Implementation and observed local result|Remaining boundary|
|---|---|---|
|R32 · B32 · T32|[Remote email adapter](../../../apps/remote-auth/README.md) implements the published email type. Two resets had distinct occurrences. Stale generations, permit reuse, unlink, resolver timeout and offline local recovery were exercised.|Host generation and permits use memory. Durable sealed storage, authenticated resolver integration, real token invalidation and central outage recovery remain open.|
|R33 · B33 · T33|[MCP](../../../apps/mcp/README.md) covers eight pinned examples over local and HTTP handlers. The two SDK versions below passed discovery of allowed tools and calls. Published credentials were tested separately against the in-process HTTP handler.|No external TLS endpoint or end-user MFA sign-in. Verify client provisioning, production connection roles, resource allowlists, cancellation and rotation across actual hosts.|
|R34 · B34 · T34|[Review transaction](../../../apps/server/src/review.ts) and [exercise](../../../apps/server/provenance/g8.mjs) verified no queue row while pending, conflict on changed input, denial on policy withdrawal or suppression, and one debit after two competing approvals and two blocked REST admission calls. The stored envelope was unchanged. Expiry removed the payload. A held replay failed before a single approved generation increment.|The REST calls used the bound admission port. Human identity and the review surface were fixtures. Independent secure display, decryption custody, scheduled expiry, deployed resource policy, recipient limits and end-to-end dispatch remain open.|
|R35 · B35 · T35|[Relay fixture](../../../apps/server/fixtures/resilience.md) killed the HTTP client after acceptance. Retrying produced a single obligation, message, command and debit.|Local HTTP host and lease advancement only.|
|R36 · B36 · T36|[Auth checks](../../../apps/remote-auth/test.mjs) measured 0.433 ms for one in-process synthetic OTP acceptance. Loopback TLS 1.3 accepted the trusted client. No client certificate and TLS 1.2 failed.|This timing excludes delivery. The separate mTLS check does not prove production provider routing.|
|R37 · B37 · T37|[Alert fixture](../../../apps/server/fixtures/resilience.test.mjs) omitted the wake, revoked a binding during submission and reconciled a delayed callback once. Repeat polling and duplicate callbacks caused no additional submission.|Binding, polling and signed provider were synthetic. No live alert or external webhook was sent.|

## SDK transcripts

[Reproduction](../../../apps/server/fixtures/stdio/run.sh) copies the unchanged launcher into temporary directories. The host is synthetic. Both client and server dependencies use the version in each row. The HTTP client uses a custom in-memory fetch transport, pins 2026-07-28 and reads a scoped health result. Live discovery and token refresh are outside this exercise.

|SDK|Legacy stdio list|Request and status|HTTP list and call|
|---|---|---|---|
|2.4.0|outpost_request_action, outpost_action_status|queued, queued, equivalent text and structured status|outpost_get_health, outpost_get_metrics, health ready|
|2.6.0|outpost_request_action, outpost_action_status|queued, queued, equivalent text and structured status|outpost_get_health, outpost_get_metrics, health ready|

## Reproduction and review

Use Node 26 with the private workspaces installed. Run the following from the repository root. The Server fixture suite needs PGBIN pointing to local PostgreSQL binaries. The two isolated container checks require the local postgres:16-alpine image. Do not supply production environment variables.

```sh
npm --prefix apps/client run build
npm --prefix apps/remote-auth test
node --test apps/mcp/index.test.mjs
bash apps/server/fixtures/stdio/run.sh
cd apps/server
npm run typecheck
TMPDIR=/tmp node --test test/isolation.test.mjs fixtures/resilience.test.mjs
node --conditions=react-server provenance/g8.mjs
node --conditions=react-server provenance/mcp.mjs
cd portal
npm run prepare:runtime
npm run typecheck
npm run build -- --webpack
```

The auth suite passed 12 tests, the MCP adapter suite passed four and the combined regression and resilience suite passed 11 including parents. The portal built with Webpack. Default Turbopack failed binding an internal CSS processing port in the local environment. Independent review prompted a fresh locked replay check, renewed receipt authorization and a creator-only machine status lookup. All three have regression coverage. No production release is implied.
