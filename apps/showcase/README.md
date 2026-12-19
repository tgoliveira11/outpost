# Outpost showcase

Independent static site for the standalone release. Vercel project root is `apps/showcase`. Keep the root project and the npm publication separate. The build emits only static assets into `dist/`. The browser demo has no service, credentials, storage or outbound requests.

## Local verification

Use Node 20 in this directory.

```sh
npm ci --ignore-scripts
npm test
npm run build
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

The development dependency pins the published package. The build runs the displayed sample, checks deduplication, simulates delivery and permanent failure with FakeEmailProvider, and verifies escaped HTML. The random test HMAC key exists only during the build. Tests compare two fresh production outputs, check preview noindex, internal links, anchors, canonical URLs, sitemap, structured data, exports and compressed JS. The stepper test runs without network globals. It does not exercise a real browser or optional peers.

Default builds are noindex. Only VERCEL_ENV=production allows indexing. Production URLs always use https://outpost.tgoliveira11.tech with trailing slashes. Preview and production must be isolated. No secrets or server functions are required.

## Release evidence

Docs maintainer review baseline for standalone 2.1.1 on 2026-12-19 uses tag v2.1.1 at ef131a7d99463a71f685d7454cd58c9b63b79bdf. The package SHA-512 integrity is pinned in package-lock.json. Recheck against the [feature matrix](../../docs/discovery/OUTPOST-DISC-001/FEATURE-MATRIX.md) before changing versions.

| Page | Scope | Tagged reference | Check |
| --- | --- | --- | --- |
| Home, start | Shipped local enqueue and dispatch | docs/api.md#L15 | sample.mjs, fixtures.mjs |
| Reliability, providers | Shipped workers and provider options | docs/workers.md#L39, docs/providers.md#L3 | Fake acceptance, failure and webhook only |
| Templates | Opt-in local renderer | docs/configuration.md#L21 | fixtures.mjs |
| Security, operations | Opt-in encryption and telemetry, default retention | docs/security.md#L12, docs/database.md#L181 | Documentation only |
| Agents | Opt-in trusted stdio | agent-mcp/server.mjs#L58 | Documentation only |
| Reference, community | Shipped exports and optional peers | package.json, docs/nextjs.md#L3 | Installed export inventory |
| Roadmap | Planned Server only | Feature matrix | Excluded from machine summary |

Before any promotion, complete [WEB-1 through WEB-5](../../docs/discovery/OUTPOST-DISC-001/SHOWCASE-AUDIT-AND-SPEC.md) on an isolated preview. Verify routing, TLS, headers, contrast, keyboard interaction, screenshots, performance, dependencies and external targets separately. Review the artifact and record the approved SHA. Domain binding, project creation, promotion and rollback require explicit owner approval. Restore the prior reviewed artifact on regression. For first publication, withdraw only this site if authorized.

## PostForge editorial workflow

Run `npm run --silent editorial` locally to print two draft payloads. Each array element is one set of arguments for `articles_create` in the [PostForge Publisher MCP contract](https://github.com/tgoliveira11/postforge/blob/0c780d94c08211231dc2d7dbb0789ec518a82c20/docs/article-mcp.md). Tests execute the code blocks against the pinned package. The exporter has no network client and the build keeps the drafts outside the public output.

Review the text and confirm the target workspace before creating a draft through an authorized Publisher client with `articles:write`. Record its ID for later edits. Check for an existing slug before retrying. Review asset requirements and upload approved images separately with `articles:assets` if needed. Preview and submit for editorial review separately. No PostForge instance, credentials or publication rights are required by the site.
