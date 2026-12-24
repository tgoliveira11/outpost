# Changelog

All notable changes to `@tgoliveira/outpost` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Conventions for contributors and agents: [docs/contributing.md](./docs/contributing.md#changelog-conventions).

## [Unreleased]

- Showcase reads journal cards and relations in one page query and skips card loading for RSS HEAD.

- Server adds occurrence-bound RPC incident eligibility and defers incident Worker and Broker preparation until fresh admission.

### Fixed

- Bind showcase passkeys to the public domain, use the login app slug in settings and expose Security in mobile navigation.

- Authorize showcase admin pages before editorial reads and avoid speculative public journal queries.

- Align Server and owner portal credential checks with the signed Secure Auth 0.16.3 release.

- Keep the showcase and Server portal away from automatic login forms after sign-out.
- Include the Secure Auth completion page for pending OAuth MFA in the showcase without enabling providers.

### Changed

- Pin Secure Auth 0.16.3 for the showcase, hosted Server and owner portal. Separate email, password and verification steps while retaining owner and MFA checks. Offer passkeys on both showcase login steps.

### Added

- Register and manage Server sign-in passkeys after owner MFA. Choose a passkey on either Secure Auth login step and finish with MFA. Service Vault credentials and Worker authorization remain separate.

- Add a contextual link to independent consulting in the public showcase and README.

- Connect the hosted portal to main with an isolated, digest-verified Vercel build and route checks.

- Hosted Server delayed recovery checks, sampled Worker claim outcomes and a database-free liveness route. The hosted Worker no longer polls every minute. Standalone schedules are unchanged. See the [production runbook](docs/idle/production.md).

- Published the restricted local MCP client as `@tgoliveira/outpost-mcp` 1.0.0 and listed it in the Official MCP Registry.
- Expanded the PostForge showcase with deployment guides, native editorial discovery and three technical articles.

- Private Server reporting of the first image request for new showcase account emails, separate from Resend delivery events.

### Changed

- Update the Showcase to PostForge 0.5.0 while retaining separate public reader views and editorial access. Queue and package behavior are unchanged.

- Overlap read-only Vault revision lookup with authenticated admission and retain live checks before delivery.

- Wake the production project Worker after a new message commits, retaining the minute cron for recovery.
- Extended private first-open reporting to the PostForge showcase with separate project authentication and support for HTML fragments.
- The private Server now delivers MCP notifications using the Outpost HTML template and a plain-text alternative.

### Fixed

- Handle Vercel Queues reference notifications on hosted recovery retries and start Worker warmup after credential validation.

- Pin the hosted portal's Vercel Queues dependency on `minimatch` to 11.0.10 to address GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4. Remove the scoped override once the SDK accepts a patched version.

- Restore admin sender policy saves for the showcase and client projects by binding JSON as text on the shared Drizzle connection.

### Added

- Let the hosted Outpost showcase inherit the administrator's default sender. The relay selects the sending credential by the verified From domain and keeps Server authentication separate.

- Add an MFA release control for verified source-based delivery, token validity checks and relay-time locks for alert bindings.

- Add MFA controls for the designated account release, live source checks before submission and relay, and exact HTTPS profile link permissions.

- Add a single-use MFA project delivery pilot and an offline verifier for multiple recovery archives. Use typed JSONB bindings for message and sender objects.

- Stage isolated project mail admission, MFA key management, encrypted dispatch and signed Resend events. See the [migration record](docs/discovery/OUTPOST-DISC-001/MIGRATION-REPORT.md).

## [2.1.1] - 2026-12-10

### Changed

- Document a synthetic ML-KEM-768 reproduction for the outbox, the inbox, and
  the stdio host in `docs/examples/ml-kem-mcp`. That directory is not part of
  the npm tarball. The product default `inboxTtlDays` stays 30. The example
  sets a short positive value so the retention order can be observed without
  waiting for the production age.

## [2.1.0] - 2026-12-10

### Added

- Optional private agent actions. `createAgentActionFacade` on the primary
  entry accepts `requestAction({ action, reference })` and
  `getActionStatus({ id })` without an MCP SDK. The host binds principal,
  tenant, and policy. Authorized actors share one canonical key. Refusal does
  not disclose that row. Status omits recipient and body. Inbox rows live in
  `outpost_inbox_messages`. Managed email is enqueued with `sendWithin` and
  re-authorized on dispatch. `refuse` and `unavailable` do not call the
  provider. A worker without the managed gate fails that mail closed.
  Uncertain providers record `ambiguous` before send and are not retried
  blindly. `send()` and `sendWithin` reject metadata `outpostManagedEmail`
  and every idempotency key in the `opact1.` namespace. The host passes the
  action id as `sendWithin` `managedActionId`. Managed enqueue uses that
  namespace and returns an existing row only when the row is the same class
  and names the same action. The action stores that message id only when it
  does not already name another message. Dispatch state changes require the
  bound message, the canonical occurrence, and the expected state in the same
  write. Inbox `body_sealed` is an authenticated envelope bound to the inbox
  message, tenant, and recipient. `send()` with `{ mode: "none" }` is unchanged.
  An inbox write without a real encryptor fails closed and stores nothing.
  `readInbox` opens only after tenant, recipient, expiry, and committed state
  checks. A stdio write/status session does not receive the open key. Expired
  inbox bodies are unreadable immediately. `tickRetention` redacts them in
  batches and keeps the row. `createOutpost` resolves `retention.inboxTtlDays`
  (default 30). The facade copies that value into `expires_at` for new rows
  only. Backups taken
  before redaction can still hold the previous envelope. A stdio MCP process
  is a trusted host. The published package ships that launcher as the
  `outpost-agent-mcp` bin and the `@tgoliveira/outpost/agent-mcp` import.
  The files are `agent-mcp/cli.mjs`, `server.mjs`, and
  `contract.mjs`. Tests, fixtures, and the private manifest stay out of the
  tarball. `@modelcontextprotocol/server@2.4.0` is an optional peer and is
  not installed by `npm i @tgoliveira/outpost`. The launcher requires
  Node.js 20 or newer and a trusted absolute `--host-module`. The package
  `engines` field stays `>=18.17.0`. Without the peer, the bin exits
  non-zero and names the install command. Migration `drizzle/0003_agent_actions.sql` follows `0002`,
  with snapshot `drizzle/meta/0003_snapshot.json`. It is additive. An
  unpublished experimental inbox table that stored plaintext `body` is not
  upgraded in place. Unmarked mail is unchanged.
- Opt-in `encryption.mode: "ml-kem-768"` (ADR 0010). The default stays
  `{ mode: "none" }`, and `alg: "plain"` remains base64 of the UTF-8 body.
  The suite is `ml-kem-768-hkdf-sha256-aes-256-gcm`: ML-KEM-768 via
  `node:crypto`, HKDF-SHA-256 (public salt `outpost/pq/hkdf/v1`, 32-byte
  output), then AES-256-GCM. The envelope adds `pqVersion: 1` and
  `kemCiphertext` on the existing JSONB columns. No SQL migration and no
  new cryptographic dependency. `engines` stays `>=18.17.0`.
- `createOutpost` accepts `activeKeyId`, `encapsulationKey`, and optional
  `decapsulationKeys`. Omit the decapsulation keyring, or pass `[]`, on a
  web tier so that process can seal only. A non-empty keyring must include
  the private key for `activeKeyId`, and that private key must match the
  encapsulation key. Ids that are only whitespace are rejected. The same
  object cannot set `mode: "ml-kem-768"` and a custom `sealEncryptor` /
  `openEncryptor` pair. One active key seals. A retired private key opens
  its `keyId` and does not seal. The strict opener does not read `plain`,
  AES, RSA, or `redacted`, and it does not fall back to another key.
- `outpost.migrateSeals({ activeKeyId, legacyOpeners, afterId, batchSize })`
  reseals explicit pages (`batchSize` default 50, cap 100) through
  `OutboxSealMigration`. `send` and `tickSend` do not migrate. A repository
  without the port still sends. The compare-and-swap updates only the two
  sealed JSON values when `id`, `updatedAt`, and both documents still match.
  A row already on the active suite is skipped only after both seals
  authenticate. An audit failure after that swap increments `auditFailed`
  and still increments `migrated`. These notes are not a validation result
  and are not part of the 2.0.0 release.
- Selecting the mode on a runtime without `crypto.encapsulate` and
  `crypto.decapsulate` throws `ml-kem-768 is not available in this runtime`
  before insert and does not store `plain`. The documented floor is
  Node.js 24.7.0. The check is the presence of those functions.

### Security

- `npm run audit:security` remains `npm audit --omit=dev --audit-level=high`
  (`high` is the exit threshold). `npm run audit:security:integrations` audits
  a temporary lock of `zod` and the optional peers at the repository lock's
  exact versions with `--package-lock-only` and does not materialize
  `node_modules`. The new optional peer is `@modelcontextprotocol/server`
  at `2.4.0`. The other published peer ranges are unchanged.

### Changed

- AES-256-GCM and RSA-hybrid keep their current key and `bound` behavior,
  including envelopes without `bound`. That historical open is not the
  ML-KEM guarantee. Subject, metadata, `lastError`, state, timestamps,
  provider, idempotency key, and the recipient HMAC stay in the clear.
  The provider still receives the address and the body. Backups, WAL, and
  replicas from before a row's reseal stay on the old envelope.
- Webhook signature verification is cited from TDR §5.2. ADR 0005 is not
  the webhook-signature record and is not rewritten.
- Compatibility with 2.0.0: documented enqueue examples keep their results.
  `send()` and `sendWithin` reject metadata key `outpostManagedEmail` and
  every idempotency key in the `opact1.` namespace. Version 2.0.0 accepted
  those strings. A caller that already stored one cannot enqueue that same
  key on 2.1.0.

## [2.0.0] - 2026-12-06

### Changed

- **Breaking:** Upgrading from 1.x is documented in
  [AGENTS.md](./AGENTS.md#upgrading-from-1x) and
  [docs/database.md](./docs/database.md#upgrading-an-existing-database).
  An existing database needs the webhook identity migration
  (`provider_event_id`, `verified_at`, `disposition`, and a non-unique index
  on `(provider, provider_event_id)`) before this version writes webhook rows.
  Outbox rows and old unbound envelopes are not rewritten. A custom
  `OutboxRepository` must implement `updateStateWhileSending` or dispatch
  throws before the provider call. The same port must implement
  `redactBatchIfEligible` and `deleteBatchIfEligible` or retention throws
  before it writes. `drizzle-orm` is an optional peer. `list` accepts at most
  100. Authenticated SMTP requires `secure: true`.

### Fixed

- The shipped `zod` dependency is 4.6.7. It is not a public export. Admin
  config still accepts `{ key, value }` and `{ key }`, ignores extra fields,
  and returns the same 400 errors. Pull request CI runs `npm run audit:security`.
- Dispatch appends `dispatch_started` once the claimed row is still `sending`.
  A failed append does not stop the send. A hard-bounce or complaint webhook
  increments `outpost.suppression.added` only when that HMAC was not already
  stored. A soft bounce does not. `ManageSuppression.suppress` still increments
  on every successful call, including a repeat.
- A Resend webhook secret that decodes to zero bytes after the `whsec_` prefix
  is rejected before the HMAC. An empty secret is still "not configured".
- Retention waits `batchPauseMs` (default 50) after a full outbox or audit
  batch before starting the next one. A short batch does not wait. Webhook
  deletion stays a single statement.
- `drizzle-orm` is an optional peer, like `nodemailer`. Install it when you
  use the Drizzle adapter. The adapters entry does not import it.
- Public wording now matches the code. Enqueue dedupe is not a claim that SMTP
  is delivered once. OpenTelemetry stays off unless a telemetry adapter is
  passed. The HMAC constructor checks length, not entropy. A message view omits
  the body and address and still returns subject, metadata, and last error in
  the clear. HTML sanitization runs at enqueue. `List-Unsubscribe` is not set.
  The entry-point tables include the admin, React, and stylesheet exports.
  A TypeScript consumer needs `@types/node` because published types use `Buffer`.
- `list` caps `limit` at 100. The default stays 50. A non-finite or
  non-positive value uses that default. The documented `limit: 100` still
  returns up to 100 rows.
- A rate-limit refusal does not consume a token from a scope that still had
  budget. The shipped limiter decides all configured scopes together. A custom
  limiter that only implements `acquire` is unchanged.
- An MX lookup that throws is not cached. The next dispatch asks DNS again, so
  a later successful lookup can still send. A fulfilled empty host list stays
  cached for `mxCacheTtlMs`. The MX check remains off unless `domainValidation.mx`
  is set.
- Signed Resend events `email.sent`, `email.clicked`, and `email.delivery_delayed`
  return HTTP 200 with `note: "ignored"`. They do not change state, store a
  webhook row, or append a lifecycle audit. A bad signature is still 401.
  Any other unmapped event name is still rejected.
- SMTP with `auth` requires `secure: true`. Mailpit without `auth` can still
  omit TLS. `transportOptions` cannot replace `host`, `port`, `secure`, or
  `auth`, and cannot set `tls.rejectUnauthorized` to false or pass a truthy
  `url` or `service`.
- New AES-GCM and hybrid envelopes are authenticated to the message id and the
  column (`recipient` or `body`). Opening a bound envelope with another id or
  the other column fails. `keyId` is checked when the envelope has one and the
  caller passes that context. Envelopes without `bound`, including `alg: "plain"`,
  still open. The default encryption mode stays `none`.
- Retention deletes webhook rows of every disposition whose `receivedAt` is
  strictly before the outbox cutoff for that cycle. A custom webhook
  repository without `deleteOlderThan` keeps those rows, and the outbox purge
  still runs. New webhook records store a null recipient. An older recipient
  value remains until that row is deleted. Suppression still uses the outbox
  HMAC.
- Admin config POST refuses a key marked secret and does not store it. Listing
  still masks a secret env value with the first and last two characters. An
  older secret row can be deleted and is not returned by `resolveValue`.
  Non-secret overrides still persist and still do not change the worker.
- Shipped Drizzle and in-memory repositories commit the outbox row and the
  `enqueued` or `suppressed` audit together. If that audit write throws, no
  row remains. A custom repository without the optional
  `insertWithEnqueueAudit` method keeps the two steps, and a failed audit
  append can leave the row. A Postgres insert that loses
  `outpost_outbox_idempotency_key_uq` returns the existing row with
  `deduplicated: true` (HTTP 200). The in-memory repository does not emulate
  that index.
- A recipient added to the suppression list after enqueue is moved
  `sending` → `suppressed` before decrypt and before the provider is called.
  A stale claim does not overwrite a newer row.
- Dispatch writes that leave `sending` succeed only while the row still has the
  `updatedAt` from that claim. A stale worker does not overwrite a newer state.
  An audit failure after the row is already `sent` does not requeue it. A
  provider can still be called again when a `sending` row is reclaimed after
  the lease; SMTP has no provider idempotency key.
- `createOutpost({ staleSendingLeaseMs })` is passed to the send worker. The
  default remains 300000 ms. A custom outbox repository must implement
  `updateStateWhileSending` or dispatch throws before it calls the provider.
- Retention redacts or deletes a row only when it still matches the select
  predicate: terminal state, `updatedAt` strictly before the cycle cutoff, and
  a body seal that is not already redacted. `PurgeRetention` calls
  `redactBatchIfEligible` or `deleteBatchIfEligible` and throws if a custom
  repository does not implement them. `redactBatch` and `deleteBatch` stay
  id-only.

- A permanent provider failure is dead-lettered on the first dispatch when the
  thrown value carries `errorClass: "permanent"` and `code: "provider_permanent"`,
  including errors constructed in `@tgoliveira/outpost/adapters` or
  `@tgoliveira/outpost/testing` and classified by the root client or by
  `@tgoliveira/outpost/workers`. A transient pair (`provider_transient`) still
  retries until the attempt budget. Class identity across package entries is
  not required.
- RetentionWorker no longer starts a second loop when `stop()` then `start()`
  happen while a tick is still in flight. `stop()` does not cancel in-flight
  work. Follow-up scheduling always uses `setTimeout` (including `intervalMs`
  0). See [workers.md](./docs/workers.md).
- Replay and requeue clear the provider message id. `queued` no longer moves
  to `failed`. Verified lifecycle webhooks outside five minutes are rejected
  and not stored. A repeated provider event does not change state or audit twice. An
  event that arrives before the provider message id is applied once when that
  id is stored. Suppression runs only with the bounce or complaint transition.

## [1.2.2] - 2026-07-27

### Fixed

- `AdminConfigPage` now models configuration loading as exclusive pending,
  ready, or error states. Failed initial loads and refreshes no longer render a
  misleading empty configuration table, and the error state provides an
  explicit retry action.

## [1.2.1] - 2026-07-04

### Added

- Admin queue page: effective pipeline config card, **Last error** column, per-message **audit trail** modal.
- `GET /admin/audit?messageId=` admin endpoint for message audit timelines.
- CI branch-prefix check (`feature/`, `fix/`, `docs/`, `chore/`) on pull requests.
- `docs/contributing.md`, `docs/repo-settings.md`, `CONTRIBUTING.md`, and Cursor
  rules for branch/PR/publish workflow.
- Publish pre-flight script (`scripts/check-release-changelog.mjs`) with clear
  new-release vs recovery messaging.

### Changed

- Documented manual-only publishing, release invariant, and `[Unreleased]`
  requirements in `docs/publishing.md` and `AGENTS.md`.

## [1.2.0] - 2026-06-29

### Added

- **Admin UI** (`@tgoliveira/outpost/react`) — ready-made operator pages modeled on
  `secure-auth`: `AdminPanelPage`, `AdminQueuePage` (email queue + manual send
  worker), `AdminConfigPage` (vault/env overrides with priority admin → env →
  default), and `AdminObservabilityPage` (queue depth, last worker run, OTel
  metric catalog). Ships `styles.css` for Tailwind v4 scanning.
- **Admin API** (`@tgoliveira/outpost/admin`) — `createOutpostAdmin()` with lazy
  route handlers for `/admin/queue`, `/admin/worker/send`, `/admin/config`, and
  `/admin/observability`. Config overrides persist in
  `outpost_admin_config_overrides` (Drizzle migration `0001`).
- `OutboxRepository.countByState()` for observability aggregates.

## [1.1.0] - 2026-06-29

### Added

- **npm publishing pipeline** (`.github/workflows/publish.yml`) — a manually
  dispatched, provenance-signed release workflow modeled on
  `next-secure-auth-starter`: changelog-driven versioning via
  `scripts/prepare-release.mjs`, `audit:security` + `validate` gates, exact
  tarball packing, registry/tag consistency guards, and automatic Git tag +
  GitHub Release. New `validate`, `audit:security`, and `prepare:release`
  scripts. Authentication uses **OIDC trusted publishing** (no stored npm
  token) under a protected `npmjs` GitHub Environment. See
  [docs/publishing.md](./docs/publishing.md).

### Changed

- CI (`ci.yml`) now runs the single `validate` script and verifies the packed
  package contents. The tag-triggered `release.yml` was replaced by the
  dispatch-driven `publish.yml`.

### Security

- **Fixed a ReDoS (catastrophic backtracking) in recipient email validation.**
  The address-syntax regex used an ambiguous nested quantifier in the local part
  (`[^\s@"]+(?:\.[^\s@"]+)*`). Because the recipient is attacker-controlled at
  enqueue, a crafted address such as `a.a.a…!` caused exponential matching time
  (~8s for 62 chars), i.e. a remote denial-of-service that could stall the event
  loop. The local part is now a single, unambiguous character class; matching is
  linear (sub-millisecond on 2000-char inputs). See
  `src/application/pipeline/domain-validation.ts`.
- **Fixed the header-injection guard rejecting legitimate input and tightened it.**
  `assertNoHeaderInjection` previously matched the space character, which both
  rejected ordinary multi-word subjects and under-specified the actual threat.
  It now scans character codes and rejects every C0 control character
  (`0x00–0x1F`, including CR, LF, NUL, TAB) and DEL (`0x7F`) while allowing all
  printable characters. The CRLF header-injection defense is unchanged in intent
  and now correct. See `src/application/pipeline/sanitize.ts`.
- **Bumped runtime peer dependencies to patched versions:**
  - `nodemailer` → `>=9.0.1` (resolves CRLF/SMTP command injection, List-header
    injection, `jsonTransport`/`raw` file-access & SSRF bypass, and OAuth2 TLS
    validation advisories — GHSA-vvjj-xcjg-gr5g, -268h-hp4c-crq3, -wqvq-jvpq-h66f,
    -p6gq-j5cr-w38f, -r7g4-qg5f-qqm2).
  - `drizzle-orm` → `>=0.45.2` (resolves the SQL-injection advisory affecting
    `<0.45.2`).
- Added an `esbuild` override (`^0.25.0`) to clear the esbuild dev-server
  advisories pulled in transitively by the build/test toolchain.
- Documented the residual dev-only advisories (vite dev-server, Windows-only)
  as reviewed and non-exploitable in this project's usage — see
  [docs/security-review.md](./docs/security-review.md). The published package
  (`dist/` only) and its runtime dependencies are free of known vulnerabilities.

### Added

- This `CHANGELOG.md`.
- `SECURITY.md` — vulnerability disclosure policy.
- `docs/security-review.md` — the security review report and threat assessment.

### Changed

- Replaced the fragile, driver-specific `rowCount` extraction in the Drizzle
  repositories with portable `.returning()`-based affected-row counts. This also
  fixed a latent bug where conditional `revoke`/`remove`/`delete` operations
  could report success on a no-op under drivers that don't surface `rowCount`.

## [1.0.0] - 2026-06-29

Initial implementation — a transactional outbox with pluggable transport for
Next.js (Phase 1 of the design record, [docs/tdr.md](./docs/tdr.md)).

### Added

- **Durable outbox core** — persist-before-dispatch ingestion; the database is
  the single source of truth.
- **At-most-once delivery** — required idempotency key at ingestion, re-checked
  at dispatch; message id forwarded as the provider idempotency key.
- **Pluggable transport** — `EmailProvider` port with Resend, generic
  SMTP/Mailpit, and an in-memory Fake adapter.
- **Lifecycle tracking** — `queued → sending → sent → delivered | bounced |
  complained | failed | suppressed`, driven by signature-verified provider
  webhooks.
- **Suppression list** — hard bounces and complaints auto-suppress; matched by
  keyed HMAC so it works under encryption.
- **Retry + Dead Letter Queue** — exponential backoff with full jitter, error
  classification, and crash-safe lease reclaim of abandoned `sending` rows.
- **Encryption at rest** — optional AES-256-GCM (symmetric) or RSA-hybrid
  (asymmetric, least-privilege seal/open split); KMS-friendly `Encryptor` port.
- **Append-only audit trail + OpenTelemetry** hooks.
- **Configurable retention/purge worker** — redaction default, terminal-rows-only,
  batched.
- **Authenticated API** — opaque hashed keys with scopes, expiry, and immediate
  revocation.
- **Clean Architecture core** (domain → ports → application → adapters) with
  Drizzle/Postgres persistence and a Next.js HTTP layer.
- Full documentation set (`AGENTS.md`, `docs/`, 9 ADRs) and ≥90%-enforced test
  coverage (104 tests at release).

[Unreleased]: https://github.com/tgoliveira11/outpost/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/tgoliveira11/outpost/releases/tag/v1.0.0
