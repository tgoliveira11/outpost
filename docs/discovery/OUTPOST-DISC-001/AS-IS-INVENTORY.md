# D01 · Outpost baseline, 2026-12-19

Read this inventory alongside [feature status](FEATURE-MATRIX.md) and [identity integration](SECURE-AUTH-INTEGRATION.md). All source coordinates below refer to [Core ef131a7](https://github.com/tgoliveira11/outpost/tree/ef131a7d99463a71f685d7454cd58c9b63b79bdf). Detached inspection copy from origin/main, initially clean. No product patch. Source, installed artifact and production operation require separate evidence.

## Release and work queue

- `git describe --tags` → v2.1.1. Empty diff to tag. `gh release list`, `git tag` and `npm view @tgoliveira/outpost versions version dist.integrity` agree on 1.1.0, 1.2.0, 1.2.1, 1.2.2, 2.0.0, 2.1.0 and latest 2.1.1. [Changelog](../../../CHANGELOG.md) records the optional agent surface in 2.1.0 and synthetic example in 2.1.1. No later main changes observed. No claim about all development refs.
- `gh issue list -s all -L 100` returned only closed #7, addressed by #8. `gh pr list -s all -L 100` returned 41 PRs, 40 merged and #35 closed. #12–30 cover provider classification, fencing, suppression, webhook, retention, audit, crypto, transport, dependencies, validation, limits and claim corrections. #36 added ML-KEM, #37 integration audits, #38 agent actions, #39 development dependency fixes, #40 stdio, #41 example, #42 package version. No open item in these lists. [Backlog](../../backlog.md) still carries product decisions. Its discovery SHA predates these changes.
- [CI](../../../.github/workflows/ci.yml) requires typed branch prefixes and validation on Node 20/24, including the native crypto path on 24, production and peer audits on respective jobs, package checks and smoke installs. [Main validation](https://github.com/tgoliveira11/outpost/actions/runs/48577747092) and [manual publish](https://github.com/tgoliveira11/outpost/actions/runs/48577867544) reported success in `gh run list -L 6`. [Release rules](../../publishing.md) keep publication manual. No workflows dispatched. [Branch rules](../../contributing.md) and [settings guidance](../../repo-settings.md) are documented expectations, not evidence of live protection.
- [Architecture](../../architecture.md), [TDR](../../tdr.md), [ADRs](../../adr/README.md) 0001–0003 document persistence, polling and key requirements. 0004–0007 cover syntax/MX, encryption, recipient HMAC and retention. 0008–0010 cover channel independence, trusted publication and optional ML-KEM. Preserve these records separately from proposed platform decisions. Reconcile [engineering lessons](../../engineering-memory.md), [security review](../../security-review.md), [surface](../../CURRENT_PRODUCT_SURFACE.md) and [database guide](../../database.md) against running code. SMTP and scheduling already exist despite historical planning text.

## Boundaries to preserve

| Evidence in this revision | Consequence for changes |
|---|---|
| [Client](../../../src/client/outpost-client.ts#L62-L149), [enqueue](../../../src/application/enqueue-message.ts#L121-L232), test/transactional-send.test.ts | sendWithin replaces outbox, suppression and audit ports. Atomic business write requires the caller's same transaction. Shipped insertWithEnqueueAudit combines row and audit. Custom two-step fallback can leave a row on audit failure. No external publish on enqueue. |
| [Schema](../../../src/adapters/drizzle/schema.ts#L53-L211), [migration history](../../../drizzle) | 0000 base outbox, suppressions, audit, API keys and webhooks. 0001 admin overrides. 0002 nullable event identity, time and disposition with a nonunique provider/event index. 0003 optional agent actions and inbox. Action and inbox tenant fields do not partition general message paths. A global unique key and unscoped provider message lookup require migration. |
| [Renderer](../../../src/adapters/template/in-memory.ts#L18-L60), enqueue lines 162–168 and 222–231 | Numeric versions can be replaced. Missing version resolves highest in memory but enqueue stores the requested version or null. Missing variables become empty, HTML values are escaped, text and subject substitutions are plain, subject can be overridden. Do not infer immutable provenance. |
| [Claims](../../../src/adapters/drizzle/repositories.ts#L187-L209), [dispatch](../../../src/application/dispatch-message.ts#L89-L455), [config](../../../src/application/config.ts) | SKIP LOCKED and conditional writes using claim updatedAt protect state. Default batch 50, lease 300 seconds. External calls can repeat after lease loss. In-process limits start unconfigured. Uncertain managed actions require separate handling. |
| [Authentication](../../../src/application/authenticate.ts#L7-L51), [MCP](../../../agent-mcp/server.mjs#L54-L101) | Local hashed secret lookup, expiry/revocation, asynchronous touch and scopes return keyId/scopes only. Two stdio tools bind authority through a host. Neither contract supplies a complete server principal. |
| [README](../../../README.md#L19-L25), [backlog](../../backlog.md), [enqueue span](../../../src/application/enqueue-message.ts#L121) | Replace unconditional loss and audit guarantees. Treat idempotency keys as potentially observable. Keep secrets and addresses out of keys. Subject, metadata and last error remain clear even after body redaction. |

## Reproduction log, isolated checkout

Reviewed package scripts, build configurations and test boundaries before running. Used synthetic recipients, in-memory providers and local PGlite. No provider credentials or production database.

| Command or observation | Result |
|---|---|
| npm ci --ignore-scripts --no-fund --no-audit | 145 packages installed from lock. No dependency changes. |
| fnm exec --using=20 -- npm run validate | Node 20.20.2, exit 0. Typecheck, lint (same tsc), 18 files, 288 passed and 5 skipped, build passed. Statements 94.77%, branches 91.62%, functions 96.95%, lines 96.19%. [Exclusions](../../../vitest.config.ts) include UI, OTel wrapper, live DNS and type-only files. |
| OUTPOST_REQUIRE_ML_KEM=1 fnm exec --using=24 -- npm test | Node 24.23.0, 18 files, 293 passed, exit 0. |
| npm run audit:security | 0 reported for shipped tree. No fresh local peer or full development audit. |
| npm pack --dry-run --ignore-scripts --json and npm pack @tgoliveira/outpost@2.1.1 --ignore-scripts in scratch | Both 200 files, SHA-1 4229289761ad6efa08dd652e171d9dbeddcc5048. Download contains 192 dist files, three MCP modules, CSS, license, README, AGENTS and package.json. No migrations, skills or example. Hash comparison alone does not verify provenance. |
| npm install --ignore-scripts of downloaded tarball outside repository, Node 20 ESM | Import root, adapters FakeEmailProvider and testing inMemoryRepositories. failNext('permanent') on fake.send yields provider_permanent with instanceof root ProviderError false. Arm again. send receipt-1, user@example.com, subject Hello, text Synthetic, tickSend, get → failed, deduplicated false on enqueue. Repeat with subject Changed → deduplicated true, still failed. Add a server conflict test. CJS matrix not rerun. |
| private/agent-mcp, isolated npm ci --ignore-scripts then Node 24 npm test and npm run test:outpost | 2/2 negotiation and engine checks plus 1/1 synthetic stdio action → PGlite → fake worker → inbox. No remote HTTP MCP, general send, external client, Mailpit or provider verification. |

Single-connection PGlite cannot establish PostgreSQL contention, RLS or pool isolation. No live mail, workload, restoration, external delivery, platform SDK or deployed claims follow from these results.

## Reconciliation of inherited backlog

|Existing topic in docs/backlog.md|Proposed disposition|
|---|---|
|F016 cross-entry error classification|Already implemented. Keep installed-bundle regression in T12/38. No duplicate feature request.|
|Delivery, lease, transactions, webhook|T10/11/19/20 preserve current fences and add scoped conditional transitions. No retroactive claims for custom ports.|
|Encryption default and unused configuration overrides|Leave embedded behavior unchanged in T12. Server requires explicit protection. T22 exposes effective revision and distinguishes persisted from applied configuration.|
|Clear fields, retention and missing region support|T21/24 require field minimization, deletion replay and residency review. No implicit multi-region support.|
|Local limits, telemetry and host admin|T22–24 require separate shared policies and explicitly configured telemetry.|
|Audit profiles and Buffer declarations|T38 checks packed Core and peers independently. T18 rejects Buffer types and Node runtime imports in the client. No change promised for existing declarations.|
|Old TDR provider and editor ideas|SMTP and scheduling ship. SES, SendGrid, Postmark and new transports need B43 decisions. DNS tooling, visual editor and cold storage remain outside this train.|
