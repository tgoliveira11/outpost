# Outpost showcase · B39

The site runs the MIT-licensed [PostForge 0.3.6 Next.js application](https://github.com/tgoliveira11/postforge/tree/0c780d94c08211231dc2d7dbb0789ec518a82c20). The home page reads published articles through PostForge's public repository. The journal at `/blog`, editorial dashboard at `/admin`, search, RSS and [Publisher MCP](https://github.com/tgoliveira11/postforge/blob/0c780d94c08211231dc2d7dbb0789ec518a82c20/docs/article-mcp.md) remain upstream features. Ten versioned guides stay in source control. The former offline delivery simulation and draft exporter have been retired. An empty journal displays documentation links until an editor publishes an article.

## Assemble and verify

Use a clean workspace with Node 26, npm, curl and tar. From this directory run

```sh
npm run bootstrap
npm run typecheck
npm run build
```

[Assembly](assemble.mjs) verifies the source archive SHA-256 before extraction, retains the upstream LICENSE, overlays branding and guide routes, and applies a narrow [lockfile update](lock-overlay.json). The generated Next.js application in `.reader/` uses published Secure Auth 0.15.0 with its required UUID version and Outpost 2.1.1. Never commit generated source, credentials or build output. Use a fresh checkout to reproduce from scratch or change the pinned revision. Run `npm run assemble` to refresh the overlay during editing. The template's separate showcase seed and deployment mode remain off.

## Deployment boundaries

- **Public reader** is the default build. The assembler excludes admin, login, account, API, email, MCP, proxy, scheduler and legacy wildcard routes. The [manifest check](check-routes.mjs) blocks unexpected Next.js routes. Only a restricted read-only connection for published editorial data belongs here. No identity, provider, publisher or Server credentials. Use separately approved public asset URLs. Internal PostForge media routes are unavailable on this origin.
- **Private editorial app** is assembled separately with `npm run editorial` into `.postforge/`. Its admin, auth and publishing tools require a separate protected origin and independent credentials. Keep this build off the public hostname. Never upload the parent folder to either project.


## Database

The public reader uses a dedicated Production DATABASE_URL in outpost-showcase. The [runtime role](db/runtime.sql) and [reader policies](db/reader.sql) restrict reads to published content, selected settings and public metadata. Only HTTPS cover and social image assets appear in the asset projection. Local media endpoints and private editorial operations are unavailable on the reader. The twelve migrations are installed on both development and main. See the [installation record](../server/db/README.md).

## Runtime

- For private operation on a restricted workstation, configure the editorial build with an editorial-only database URL and role. Never supply the Server connection string or machine credentials. On a newly authorized editorial database, apply the twelve upstream migrations with `npm --prefix .postforge run db:migrate` after verifying the explicit DATABASE_URL target. Never run a seed. The template's migrations include its own auth and mail tables.
- Configure APP_NAME, APP_SLUG and APP_BASE_URL per origin. Supply NEXTAUTH_URL, NEXTAUTH_SECRET and TWO_FACTOR_SECRET_ENCRYPTION_KEY exclusively on the private host. The intended production origin is https://outpost.tgoliveira11.tech. Only the public reader has a Vercel project for this site. Use distinct secret material for each environment. Keep admin bootstrap, external mail, analytics and MCP credentials disabled until separately provisioned. The console email provider fails closed to avoid logging recovery links. Configure approved delivery before enabling email-based flows.
- Start locally with `npm run dev` after provisioning. Check the published journal, guide links, private routes and editorial review with authorized real accounts. No seeded users or automatic publication.
- For a separately approved Vercel deployment, assemble in a clean checkout first and use `.reader/` as the public Next.js project root. Keep development and production credentials isolated. No deployment or domain binding is part of assembly. Before launch verify runtime security headers, authenticated workflows, sitemap, RSS and rollback against the intended environment.
