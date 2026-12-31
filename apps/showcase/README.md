# Outpost showcase · B39
See the [PF-retry-v2 evaluation and deployment procedure](evaluations/reader/README.md) for the isolated catalog experiment and deployment prerequisites.


The site runs the MIT-licensed [PostForge 0.7.1 Next.js application](https://github.com/tgoliveira11/postforge/tree/74140fb6ec62909aec4609bce86ba12446496a75). The production home page uses the PostForge publication filter and ordering through the isolated reader. The journal at `/blog`, editorial dashboard at `/admin`, search, RSS and [Publisher MCP](https://github.com/tgoliveira11/postforge/blob/74140fb6ec62909aec4609bce86ba12446496a75/docs/article-mcp.md) are upstream features. The deployed profile excludes Publisher MCP. Ten versioned guides stay in source control. The home page compares Standalone with private Server delivery, maps features to guides and distinguishes the two MCP integrations. The existing /roadmap URL also covers Server onboarding, dispatch and tracking. The former offline delivery simulation and draft exporter have been retired. An empty journal displays documentation links until an editor publishes an article.

## Product pages and idle compute

The full portal assembles the Home and ten guides under the internal
`(product)` route group. URLs, root authentication, canonical links and
structured data remain in place. Product identity, English locale and
default social preview follow the release. Editorial settings still apply
to the journal and discovery routes. Updating product metadata requires a
deployment. Neither the guide layout nor its metadata loads blog settings.

The Home journal uses one live statement through `get-reader`. It limits
published IDs before joining categories and tags and uses PostForge's
pinned and featured ordering. Changes and withdrawals apply on the next
request. No cross-request cache, writer privileges or catalog installer
are needed. A Home request can still wake PostgreSQL. Fewer statements
alone do not demonstrate lower compute cost.

From this directory run `node check-portal-reader.mjs` after a clean portal
assembly and installation, with the repository dev dependencies installed.
The check uses local PGlite and the portal's query builder. It covers draft
and future exclusion, tags, ordering, edits, withdrawal and empty results.
It does not emulate production privileges. Run the built portal without DB
credentials and request each guide to verify anonymous rendering. Check
the public domain and anonymous admin redirect after promotion.

On 2026-12-22 the shared compute was suspended 83.21% from 04:54 to 16:54
UTC and 64.22% from 17:35 to 18:35 UTC. The latter included a coordinated
deployment, readiness checks, a real delivery and six portal requests.
The last guide preceded suspension by 313 seconds. Timing alone cannot
identify a database caller. Compare equal UTC windows and similar traffic
over multiple days using Neon start-to-suspend intervals clipped at the
boundaries. Use Vercel route counts to separate guides, Home, editorial,
admin, mail, probes and deployments. Retain all traffic in shared totals.
Track both activation count and active seconds, targeting 80–90% suspended
without hiding legitimate work. No SQL polling. Roll back only the showcase
to the prior verified deployment if freshness, auth or rendering regresses.

### Prevent unnecessary reader and editorial work

The portal reads the robots origin from the same release configuration as
the guides. Public journal links opt out of speculative fetching. Actual
navigations continue to resolve publication state through the reader. The
portal uses PostForge's batched category, tag and cover queries per result
set. It does not keep these relations in a process cache across requests.
This makes edits visible even when they do not update the parent post.
A warm page can perform more reads than a previous cache hit. Do not
enable catalog or idle-pilot flags as part of this change.

Every admin page must await the same publisher authorization as its
layout before accessing any data. Next.js can render them concurrently.
React only shares this authorization within the current server render.
A redirect alone is insufficient evidence that no editorial work ran.
Extend the portal manifest and the offline reader check for new routes.

Local comparison against 2c089af, Node 26, Next 16.5.3 and PostgreSQL 19,
with six synthetic publications, one draft and one future release:

| Scenario | Before | After |
| --- | ---: | ---: |
| Anonymous dashboard, Drizzle reads | 4 | 0 |
| Robots, reads per GET | 1 | 0 |
| Home, reads per GET | 1 | 1 |
| Direct blog listing, cold relations | 13 | 5 |
| RSS, cold relations | 14 | 4 |
| Warm article after a listing | 6 | 10 |
| Warm tag or category detail after a listing | 4 | 6 |
| Chromium navigation sequence, total reads | 41 | 8 |
| Of those, speculative reads | 31 | 0 |

For regression testing, use a disposable local cluster with separate
synthetic editorial data and the reader views. Start a fresh production
build on loopback with local-only settings and READER_CATALOG_METRICS=true.
Check server connection counts and request read counts before opening
other routes. All 12 anonymous admin pages redirected without queries or
connections in the local run. Check status and absence of editorial
fixture markers. Compare robots bytes, render each guide, then navigate
to /admin, /templates, /tags, /blog, / and /login in a fresh browser
context with external requests blocked. Count speculative requests
separately. Verify a real navigation still works and the next request
reflects a title edit, tag rename, withdrawal and RSS disablement. Run
`node check-portal-reader.mjs`, `node check-login.mjs` and the built
portal's `node check-routes.mjs` before promotion.

These counts neither measure Neon CU-seconds nor attribute production
activations. Compare equivalent windows as described above. Keep the
page authorization guards in place if reverting the reader optimization.
Do not replace authenticated owner testing with anonymous route checks.

## Production portal

[Outpost](https://outpost.tgoliveira11.tech) runs a single PostForge portal in the Vercel project `outpost-showcase`. The footer credits [PostForge](https://github.com/tgoliveira11/postforge). The current build targets [Server identity mail](central-mail.md). The previous production build remains the rollback point until verified cutover.

- [Register](https://outpost.tgoliveira11.tech/register) with the invited address held server-side in `ADMIN_EMAIL`. Confirm the message before [signing in](https://outpost.tgoliveira11.tech/login). [Administration](https://outpost.tgoliveira11.tech/admin) requires a completed session and a current, active, verified account matching that address. This is a PostForge editorial permission. Secure Auth platform administration and machine API keys stay disabled.
- [The portal overlay](portal-auth.mjs) enforces email verification, password policy, database rate limiting and account lockout. The local build pins published Secure Auth 0.16.3. Store `NEXTAUTH_SECRET` and `TWO_FACTOR_SECRET_ENCRYPTION_KEY` as independent secrets. Use the canonical origin for `APP_BASE_URL` and `NEXTAUTH_URL` and Outpost for `APP_NAME`. Never seed a user or log verification links.
- Use `EMAIL_PROVIDER=outpost-server` and the [production credential for the selected mode](central-mail.md). The generated portal contains only the Server adapter. No embedded queue, cron or direct Resend dependency is installed. Secure Auth retains optional peer metadata. Public guides continue documenting the standalone package.
- Keep both database URLs secret. Public content queries use `DATABASE_URL` with [reader projections](db/reader.sql). Authentication and protected editorial actions use `POSTFORGE_DATABASE_URL`. Provision separate credentials. Apply only the [publisher permissions](db/publisher.sql) for editorial actions. No queue grants are required. Retain the prior ledger until reconciliation and retention review.
- Use public HTTPS media. Local media serving, analytics collection, imports, MCP, template demo mode and legacy wildcard routes are excluded. Do not enable template sample data.

### Reader compatibility

The public reader, isolated preview and Server portal keep the PostForge catalog and derived objects disabled during assembly. Outpost uses its own security-barrier views and separate publisher login. A missing article checks redirects through the public connection. Keep the existing database roles, queue permissions and private mail configuration unchanged. Do not install the upstream reader guard scripts or provision a catalog writer for these profiles.

After updating the pinned archive, assemble each profile in a fresh directory, run its typecheck, then build and check its route manifest. Run `node check-guides.mjs` from the reader workspace parent. The preview uses an empty, read-only adapter and rejects publisher access. The full editorial checkout retains upstream defaults and is for private inspection only.

## Build and release

Use Node 26, npm, curl and tar in a clean checkout. From this directory run

```sh
npm run portal
npm --prefix .server-portal run typecheck
```

[Assembly](assemble.mjs) checks the pinned archive SHA-256, keeps the upstream license and includes the upstream domutils compatibility package and checks the Secure Auth pin. The Vercel project `outpost-showcase` tracks main with root `apps/showcase/vercel`, Node 26, system environment variables and access to source files outside the root enabled. Keep credentials scoped to production. The install step runs in a disposable checkout and replaces the bootstrap package with the verified portal. Keep the bootstrap Next.js version aligned with the pinned archive. The ignore command compares the whole showcase against the last deployed SHA. Missing history triggers a build. Never run staging in a working tree or deploy the repository root. Vercel builds with production secrets and verifies the [reader routes](check-routes.mjs) plus the [portal additions](portal-routes.json). Run `node check-live.mjs` after promotion. The check reads live pages and anonymous access boundaries without submitting credentials. Verify registration, delivery, sign-in and publishing separately with the owner. Roll back to a reviewed deployment if public content or access checks fail. Do not revert database migrations or rotate queue keys during a code rollback.

For public-only inspection use `npm run bootstrap`, `npm run typecheck` and `npm run build` with the reader connection only. This profile excludes authentication and APIs. The full upstream reference generated by `npm run editorial` in `.postforge/` is for private inspection. Never deploy that directory or the parent workspace.

## Password manager compatibility

The portal uses Secure Auth 0.16.3. Login offers email and passkeys first.
The server renders the password step at `/login?step=password` and seeds
anonymous or pending MFA sessions for the first HTML response. Anonymous
requests without a session cookie skip the session lookup. Secure Auth
handles password and passkey challenges, CAPTCHA, backup codes and the
saved-login timers. OAuth stays disabled for this installation.

After assembling the portal, run `node check-login.mjs` from this directory.
The offline check renders the installed components using synthetic Next.js
contexts, including a simulated pending OAuth session. It does not exercise
a browser extension, a real authenticator or a live account.

## Isolated reader preview

Use Node 26 in a fresh checkout. Run these commands from this directory.

```sh
npm run bootstrap
node check-guides.mjs
node preview.mjs
npm --prefix .preview ci --ignore-scripts
npm --prefix .preview run build
(cd .preview && node check-routes.mjs)
npm --prefix .preview start -- --hostname 127.0.0.1 --port 4319
```

From a second terminal run `node check-preview.mjs --external`. Omit the flag to keep checks local. Pass an HTTPS preview origin to crawl that deployment. The [guide test](check-guides.mjs) runs the quickstart against the installed 2.1.1 release and renders the ten guides and homepage with an empty journal. The [preview crawl](check-preview.mjs) compares those pages and the journal indexes with the sitemap, checks navigation, canonical URLs, structured data, summaries and excluded routes, and estimates modern script payloads with Brotli. It omits legacy nomodule scripts and does not measure actual browser transfer, hydration or deferred requests.

The [preview generator](preview.mjs) rebuilds the public reader from its SHA-256 pinned archive in a fresh ignored staging directory, then moves only the preview files into `.preview/`. It refuses arguments, existing output and Vercel production builds. PostForge sees empty query results through a local Drizzle adapter. Writes throw, authentication routes are absent and every response requests no indexing. Never promote this directory or give it secrets. The production portal uses the real database and requires a separate build. Preview results do not establish editorial delivery, publication, production accessibility, field performance or rollback. Review screenshots, keyboard behavior and Lighthouse reports separately before considering a release.

See the [central mail configuration](central-mail.md) and [recovery prerequisites](../../docs/discovery/OUTPOST-DISC-001/SHOWCASE-CUTOVER.md) before changing production delivery.

### Publishing the journal

The [article manifest](journal/articles.json) supplies titles, excerpts and taxonomy suggestions for the Markdown manuscripts in the same directory. In PostForge, open `/admin/posts/new`, create a draft with the matching slug, paste the Markdown body without front matter, set the category and tags, and preview before publishing. Feature one article in the editor. The homepage uses PostForge’s published bundles, native search and taxonomy URLs. Manuscripts are not bundled or seeded into the live database. After publishing, verify the article page, search results, category, tags and RSS. Run `node check-guides.mjs` after reader bootstrap to test both an empty journal and populated fixtures locally.

The RSS handler uses `Cache-Control: no-store` to avoid retaining an empty pre-publication feed in shared caches. Verify the canonical feed without a query string after deployment. The [agents guide](https://outpost.tgoliveira11.tech/agents) pins both the registry entry and npm package to the same client version.

### Release display

The product versions in [guides.ts](guides.ts) follow independent release lines. Confirm the stable Standalone tag, Server pre-release tag and npm MCP version before changing the links. The home announcement links to the native [PostForge article](journal/outpost-server-1-0-0-rc-2.md) while it is featured or recent and falls back to the GitHub release otherwise. Keep the existing editorial feature unless the publisher requests a change. Verify the public slug in the blog, search, canonical RSS feed and sitemap after publication.

### Firefox and Enpass regression checks

OAuth providers remain disabled. For a simulated pending OAuth session in QA,
verify that the code form reaches `/login/2fa/complete` and refreshes the
session before opening the dashboard. A pending session must never grant access.

The showcase returns to the public home page after sign-out, including when
an older installation sets `AUTH_AFTER_LOGOUT_PATH=/login`. With browser
autofill enabled, wait ten seconds after leaving the dashboard. Confirm the
session remains empty and no new sign-in request occurs.

On an isolated HTTPS origin, use one disposable item. Check automatic password
login and passkey selection after hovering for eight seconds. Repeat after
manually selecting the item and hovering again, once with the passkey and
once with Continue. Require one MFA submission per flow, no password POST
for passkeys, and a visible dashboard. Keep only route and status evidence.

On 2026-12-23, Firefox and Enpass on an isolated HTTPS test origin ran the
official npm release 0.16.2. Automatic password login, passkey after an
eight-second hover, passkey after reselecting the saved item, passkey on the
password step and simulated OAuth with a real TOTP reached the dashboard.
Each recorded one MFA POST. Passkeys required no password POST. Signing out
returned to the home page without automatic reentry.

On the first QA origin, reselecting the same item without clearing the email, hovering
over the passkey for eight seconds and pressing Continue did not automatically
submit the password in three attempts, including two consecutive repeats.
Continue was visible and the password hidden until the click. The next step
showed the password field and an enabled passkey. Repeat this sequence before
claiming full compatibility. The cause remains unconfirmed.

#### Manual selection follow-up

On the same isolated origin, record monotonic event times for passkey pointer
entry, Continue clicks and submit events. Distinguish trusted clicks from
extension clicks. Never record field values. Count a completed run only
after a single MFA submission and a visible dashboard.

| Flow | Completed | Observation |
| --- | --- | --- |
| 0.16.2, no reselection | 1/1 | Continue after 8.30 seconds of hover |
| 0.16.2, reselection | 0/4 | Empty password at 7.26, 8.25, 8.27 and 12.31 seconds |
| 0.16.2, long wait | 1/1 | Completed at 35.29 seconds |
| Same document, reselection | 0/2 | No navigation after Continue |
| Native GET, reselection | 0/2 | Navigation occurred after Continue |
| Prevent early submit, reselection | 1/2 | Only the trusted click caused a submit |
| Non-submit button, reselection | 0/3 | Extension click still occurred |

The last four rows used isolated experimental builds. None was adopted.
One successful long wait does not establish a timeout.

#### Isolated origin comparison

Repeat on a dedicated HTTPS test host with no matching vault entry before
enrollment. Check for competing suggestions before enabling login requests.
Use a separate fixture database and one new item with the exact QA URL.
Keep accounts, WebAuthn relying parties and trust anchors isolated from
production. Never disable certificate checks or adjust global autofill settings.

On 2026-12-23, the unchanged npm 0.16.2 login components passed all seven
reselection runs on the second QA origin. The browser measured 8.019, 8.016
and 8.022 seconds of hover in the eight-second group and 12.014 and 12.034
seconds in the twelve-second group. Two additional runs took 10.039 and
9.837 seconds. Each recorded an extension click, a subsequent trusted
Continue click, one password POST, one MFA POST and the authenticated dashboard.
Timers alone are insufficient evidence of the step or the interval.

The host, account and vault item changed together. This result establishes
compatibility in that environment only. It does not establish the cause of
the earlier failures or justify changing production domains.

Automatic password sign-in, first-step passkeys after autofill and
reselection, and a simulated OAuth return with real TOTP also passed.
The second-step passkey was accepted, but MFA hit the ten-check limit
within 15 minutes. After the window expired naturally, a fresh run reached
the dashboard. No passkey flow posted a password. All 12 successful sessions
had one MFA submission each and signed out without automatic re-entry
during the observation period.

### Secure Auth 0.16.3 regression check

The isolated showcase built with the official npm package passed six
Firefox and Enpass scenarios. After Continue, wait for the password to
autofill, move directly to the passkey button without focusing or clicking
the password, then hover for at least eight seconds before selecting it.
The measured intervals were 8.242 seconds with automatic email fill and
8.402 seconds after selecting the same item again. Both reached the
dashboard without posting the password.

Automatic password login, first-step passkey, reselection followed by
Continue and password login, and a simulated OAuth return with real TOTP
also passed. Each session submitted MFA once and remained signed out
during the 11-second observation after logout. This does not test an
external OAuth provider or a production deployment.

### Manage showcase sign-in passkeys

Sign in as the verified publisher. Choose **Security** in the desktop sidebar
or mobile quick links, then open **Passkeys** on the
[security page](https://outpost.tgoliveira11.tech/admin/security).
Use **Add passkey**, confirm the browser prompt and verify the entry after
reloading. Use **Remove** and confirm to revoke a credential. Keep a working
password and second factor available. The Server and Service Vault have
separate credentials.

The production RP ID is `outpost.tgoliveira11.tech`. Only the canonical HTTPS
origin is accepted. Local testing uses the configured app URL. The settings
panel inherits the same application slug as login. Verify the assembled
portal with `node check-login.mjs`. For integration testing use a disposable
database and verified synthetic publisher, then exercise enrollment from a
mobile viewport, list after reload, clear the session, authenticate with the
same virtual WebAuthn device and revoke from desktop. Verify the credential
is revoked in the test database. Never automate enrollment in production.

### Journal page projection after #68

The portal assembly uses journal-page.ts for blog, taxonomy detail and RSS cards.
A window count and page limit precede the relation joins. Only a cover belonging
to the selected post can be attached. The reader views and publication predicate
remain mandatory. Missing topics keep the live lookup. Out-of-range pages fall
back to the original paginator. Search and article detail still use full posts.
RSS HEAD reads the enable switch without rendering cards. No new cache, trigger,
permission or writer is required. Each SQL statement sees committed data at its
start. Settings and topic lookups are separate statements, not a shared snapshot.
A new request observes committed edits, withdrawal, publication and deletion.

Local production builds of #69 and the projection, PostgreSQL on a private Unix
socket with db/reader.sql, two published posts, one draft and one future post.
Count application SELECTs in PostgreSQL statement and execute logs, excluding
driver type discovery. Request GET then HEAD on each path in order. The last
column counts new reader connections across each pair in this sequence only.

| Path | GET before → after | HEAD before → after | Connections before → after |
|---|---:|---:|---:|
| /start | 0 → 0 | 0 → 0 | 0 → 0 |
| / | 1 → 1 | 1 → 1 | 1 → 1 |
| /blog | 5 → 2 | 5 → 2 | 2 → 1 |
| /tags/alpha | 6 → 3 | 6 → 3 | 0 → 0 |
| /categories/news | 6 → 3 | 6 → 3 | 0 → 0 |
| /rss.xml | 4 → 2 | 4 → 1 | 0 → 0 |
| Missing tag | 3 → 3 | 3 → 3 | 0 → 0 |
| Missing article | 4 → 4 | 4 → 4 | 0 → 0 |
| /robots.txt | 0 → 0 | 0 → 0 | 0 → 0 |

Chromium navigation including hydration used 5 → 2 SELECTs on /blog and
6 → 3 on /tags/alpha. The idle observation added zero. Anonymous session
GET returned 200 with no SQL. After 22 seconds of pool inactivity /blog
reconnected with 3 → 2 connections. This did not simulate Neon suspension.
Live routes can still wake the compute. Missing articles need redirect checks.
Do not extrapolate CU savings from query counts. Run check-portal-reader.mjs
against the assembled portal and verify RSS GET/HEAD after disabling RSS.
Rollback by reverting the journal assembly changes and projection together.

### Article image viewer

Portal assembly checks for the upstream PostForge image viewer. The fullscreen viewer reuses the loaded image in
articles and administrative previews. It adds no SQL, media endpoint or
storage permissions. Editorial MCP review is excluded because this profile
does not expose Publisher MCP. External origins control their own ETags and
retention. Withdrawal removes published references but cannot recall bytes
already downloaded. Roll back by promoting the preceding Showcase deployment
with the same catalog generation contract.

For a disposable browser fixture, copy viewer/viewer-* into a freshly
assembled portal with dependencies installed. Copy e2e/article-image-viewer.mjs from the pinned upstream revision
into the same relative path and provide Playwright through PF_PLAYWRIGHT.
Bundle viewer-entry.jsx with esbuild --bundle --jsx=automatic --outfile=viewer.js
and run node viewer-test.mjs. The fixture checks Chromium mobile emulation
and desktop, no additional requests during zoom, and synthetic conditional
requests before and after withdrawal. It does not exercise a live CDN.

### Canonical URL preview

The upstream editor uses the existing post lookup with the trusted Outpost
origin supplied by the portal. This avoids a settings join or new grants.
The editor derives the automatic URL from the trusted Outpost origin and
the normalized slug. It updates the preview on input without an additional
request. The placeholder is never submitted. Only an explicit override is
stored in canonical_url. An empty field follows future slug changes.
The public SEO resolver reads the optional override from the same attested
article generation or filtered SQL fallback. It rejects non-HTTP schemes
and credentials, strips fragments and otherwise uses the public post path.
Publication and withdrawal use the existing catalog transaction.

Copy canonical/browser.mjs into a disposable installed portal and run
`node browser.mjs` with PF_PLAYWRIGHT pointing to the Playwright entry.
This exercises the generated editor and its autosave hook with a synthetic
draft and local action stubs. No browser request is permitted.

### Public measurement and indexing

Only anonymous production visits to /, /community, /blog, /tags and
/categories are eligible. Analytics preferences default to off. The choice
is local to the browser and can be withdrawn on those pages. No script is
loaded for search terms, fragments, account pages, docs, article slugs, DNT
or Global Privacy Control. The server checks existing auth cookies without
opening a connection. Keep enhanced measurement disabled for G-ZJVB0EWTB4.

The isolated frame has no same-origin permission and no access to the host
document. A single explicit page view uses a fixed title and path, empty
referrer and a fresh client ID. Browser requests still disclose network and
browser information to Google. Counts are opt-in views, not unique visitors.
The parent CSP and authentication handlers are unchanged.

Private routes receive a noindex response header. The sitemap uses the
public canonical resolver against the same catalog generation or existing
SQL projection. An article with a different canonical destination is omitted.
Do not add external destinations or private routes to the sitemap.

Run node analytics/sitemap.test.mjs against the generated portal directory.
Copy analytics/browser.mjs into that installed directory and run it with
PF_PLAYWRIGHT set to the Playwright module. It intercepts every network
request and checks the queued commands, not Google ingestion.

Set GTAG_FIXTURE to a temporary copy of the official Google tag to check
actual collect requests with local HTTP 204 responses. Do not commit that
script. The sandbox uses a static noindex HTTPS document, a hashed script
policy and a single message from its production parent. Direct visits do
nothing. Cookie reads return an empty string and writes are discarded.
The tag receives the fixed page fields before initialization and issues
the view from config only. Never add a second manual event.
