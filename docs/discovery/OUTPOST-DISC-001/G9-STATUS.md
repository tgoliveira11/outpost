# G9 · Distribution, showcase and recovery

Closed for roadmap progression by owner decision, with all outstanding validations below retained. This does not certify a stable release. The gate followed [G8 closure](G8-STATUS.md). No Server or Worker release, standalone edits, migration, key rotation or delivery activation. The owner authorized the showcase promotion with performance and SEO measurements deferred. This exception does not certify the underlying checks.

## B38 · T38

The [private image rehearsal](../../../apps/server/distribution/README.md) matched normalized application files and inventories across two fresh builds. Raw image hashes differed. Health-only smoke, ephemeral signing, tamper rejection and synthetic rollback passed. Stable distribution still needs identical image evidence, trusted release signing, a reviewed prior release, a functioning integrated runtime and independent security approval.

Run the [wire comparison](../../../apps/server/compatibility/wire.mjs) with Node from a checkout with history. The tracked G8 contracts match. Compared with merged G2, PUT /v1/templates gained mandatory X-Outpost-Provenance and X-Outpost-Lock headers in G6. Resolve versioning before stable release. Snapshot comparison does not prove runtime parity.

An isolated Node 20.20.2 checkout passed 288 tests with five skipped and zero audit findings. The packed standalone matched published 2.1.1 byte for byte, SHA-256 2e930c417e58719ff829d98acebda3391e8f9e2019c534d360983e13ca6e1315. Native auth, inbox, deduplication, transactions and dead-letter behavior passed. The optional HTTP probe reproduced 500 for missing, insufficient and revoked credentials instead of 401, 403 and 401. Valid access returned 200. Retain this exception and the ESM error identity discrepancy for separate review.

## B39 · T39

- WEB-1. Two reader builds passed. The quickstart ran with 2.1.1. The local [preview checks](../../../apps/showcase/README.md) covered 14 routes and 16 external links. The [Vercel preview](https://outpost-showcase-4kyg4v1ql-tgoliveira11.vercel.app) was Ready and returned 302 to anonymous inspection. It has an empty journal, no authentication and mandatory noindex. Independent review flagged stale staging. The generator now requires fresh output and checks both guards.
- WEB-2. Local sitemap, titles, descriptions, canonicals and structured data passed the automated checks. Check indexability and article parity again with published content.
- WEB-3. Local home page with reduced motion at 320, 360, 768 and 1440 CSS pixels had no overflow or axe violations. First Tab reached a link. Screenshots retained locally. Manual keyboard, zoom, screen reader and screenshot approval remain open.
- WEB-4. Five cold local mobile Lighthouse runs on HeadlessChrome 159 each scored 100 performance, 100 accessibility and 69 SEO. The only failing SEO audit was intentional noindex. Script requests transferred 160960 bytes on the home page against 153600 allowed. These are preview observations. Production route budgets and 28-day field data remain unverified.
- WEB-5. Built the complete PostForge portal separately with existing Vercel production configuration. [Deployment](https://outpost-showcase-o89fsowml-tgoliveira11.vercel.app) replaced [previous portal](https://outpost-showcase-4abz8roep-tgoliveira11.vercel.app) on [the canonical hostname](https://outpost.tgoliveira11.tech). Typecheck and live anonymous route checks passed, including release label, attribution, registration, login, protected administration, cron denial, metadata and Server readiness. No editorial writes. Authenticated publication and a rollback rehearsal remain pending. Restore the previous portal on regression and rerun check-live.mjs. Never promote the empty preview.

## B40 · T40

The [restore drill](../../../apps/server/ops/README.md) passed on two isolated PostgreSQL 16 clusters through migration 035. Queue data, wake signal, selected grants and forced RLS survived restore. An unrelated key failed and the separate local key recovered the synthetic payload. Standalones were unreachable by construction. External key recovery, independent write counters, deployed schema and runtime parity, timing and erasure reconciliation remain open.

## Vercel configuration

Both projects now link to tgoliveira11/outpost with Node 26, team OIDC and Git previews. Commit 12d6241 produced Ready previews for both projects after the earlier Server failures. The project metadata field gitProviderOptions.createDeployments did not prevent these builds. The G9 branch explicitly disables Git deployments from main in both project configurations. This takes effect on main only after merge. [Portal](../../../apps/server/portal/README.md) uses apps/server/portal and prepares parent runtime sources. [Worker](../../../apps/server/worker/README.md) uses apps/server/worker with outside access disabled. Clean portal build and Worker validation passed. Production secrets stayed scoped to production. No secrets were copied into preview or development. Readback confirmed unchanged Server dpl_Bg2CbvYa92FHDLLiZFXbJmmA6mqC and Worker dpl_BxbW8L9RGsS6eRbep7ZZfkayh7gn. Health returned messaging disabled and verified Worker with delivery false. Future releases must coordinate [deployment pins](SERVER-KEY-CUSTODY.md).
