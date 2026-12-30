# Outpost public reader evaluation

Local candidate against #71, PostForge d183de8 and PF-reader-v1 lookupPublished
(SHA-256 48287629d7fcc3cd4cf472ada709c7d674b69b77671ae8d8848b68b42f7fe6aa).
The historical fixture steps below precede the production integration. No polling, shared tokens, public
objects or default-on catalog flags. The overlay runs only on a disposable
copy. It binds the English fixture to one site namespace and checks a fresh
generation on each side of the primary read. The primary and article
companion use the PostForge schema and digest checks. Never use these test
files as an editorial origin.

## Reproduce

Use Node 26, local PostgreSQL binaries and Playwright with Chromium. Use a
fresh private temp directory for each build, no .env files or credentials.
Set ROOT to the checkout, CONTRACT to the reviewed PostForge reader-contract.ts,
PG_BIN to the PostgreSQL bin directory and PLAYWRIGHT_MODULE to the installed
Playwright index.mjs absolute path. Select baseline first and candidate second.
The harness owns the loopback listener on port 4398 and a private Unix socket.
Use a short temporary path with no spaces. Keep the compiled files outside git.

```sh
set -eu
export MODE=candidate
export TMPDIR=/tmp
work=$(mktemp -d)
lab="$ROOT/apps/showcase/evaluations/reader"
cd "$ROOT/apps/showcase"
git ls-files -z | tar --null -T - -cf - | tar -xf - -C "$work"
cd "$work"
node assemble.mjs --portal
mv .server-portal portal
if [ "$MODE" = candidate ]; then
  node "$lab/overlay.mjs" "$work/portal" "$CONTRACT"
fi
(cd portal && npm ci --ignore-scripts && npm run build && node check-routes.mjs)
node "$lab/measure.mjs" "$MODE"
```

## Paired observations

Each cell shows new connections / application SELECTs / elapsed milliseconds.
Single samples on separate fresh Next.js processes with pooled connections in
the order shown. PostgreSQL statement and execute logs exclude driver type
introspection. Browser times include fixed settling waits. The first request
includes initialization. Do not infer percentiles or Neon CU savings.

| Request | #71 | Local candidate |
|---|---:|---:|
| GET/start | 0/0/275 | 0/0/269 |
| HEAD/start | 0/0/6 | 0/0/9 |
| GET/forgot-password | 0/0/6 | 0/0/9 |
| HEAD/forgot-password | 0/0/3 | 0/0/5 |
| GET/login | 0/0/5 | 0/0/6 |
| HEAD/login | 0/0/3 | 0/0/4 |
| GET/admin | 0/0/280 | 0/0/90 |
| HEAD/admin | 0/0/6 | 0/0/5 |
| GET/api/auth/session | 0/0/36 | 0/0/65 |
| HEAD/api/auth/session | 0/0/2 | 0/0/5 |
| GET/ | 1/1/21 | 0/0/30 |
| HEAD/ | 0/1/6 | 0/0/5 |
| GET/blog | 1/2/18 | 0/0/12 |
| HEAD/blog | 0/2/5 | 0/0/8 |
| GET/tags/alpha | 0/3/7 | 0/0/10 |
| HEAD/tags/alpha | 0/3/5 | 0/0/9 |
| GET/categories/news | 0/3/6 | 0/0/7 |
| HEAD/categories/news | 0/3/4 | 0/0/5 |
| GET/rss.xml | 0/2/5 | 0/0/8 |
| HEAD/rss.xml | 0/1/1 | 0/0/2 |
| GET/sitemap.xml | 1/4/6 | 0/0/5 |
| HEAD/sitemap.xml | 0/4/2 | 0/0/3 |
| GET/search | 0/4/6 | 0/0/6 |
| HEAD/search | 0/4/4 | 0/0/4 |
| GET/tags | 0/2/4 | 0/0/6 |
| HEAD/tags | 0/2/3 | 0/0/4 |
| GET/categories | 0/2/5 | 0/0/9 |
| HEAD/categories | 0/2/3 | 0/0/4 |
| GET/blog/article-1 | 0/8/10 | 0/0/10 |
| HEAD/blog/article-1 | 0/8/5 | 0/0/5 |
| GET/tags/missing | 0/3/4 | 1/1/12 |
| HEAD/tags/missing | 0/3/3 | 0/1/4 |
| GET/blog/missing | 0/4/4 | 0/1/4 |
| HEAD/blog/missing | 0/4/4 | 0/1/3 |
| GET/blog/old | 0/5/5 | 0/1/5 |
| HEAD/blog/old | 0/5/3 | 0/1/4 |
| GET/missing | 0/0/3 | 0/0/3 |
| HEAD/missing | 0/0/2 | 0/0/2 |
| GET/search?q=Visible | 0/5/8 | 1/4/11 |
| HEAD/search?q=Visible | 0/5/5 | 0/4/7 |
| prefetch | 0/0/4 | 0/0/4 |
| browser | 0/2/1581 | 0/0/1587 |
| idle | 0/0/1202 | 0/0/1201 |
| navigate | 0/3/844 | 0/0/846 |
| forgot-browser | 0/0/832 | 0/0/832 |
| warm | 0/2/6 | 0/0/5 |

The first reader connection moved from Home to a missing topic. The #71
layout and metadata share settings in a render. Home reads cards. Blog adds
a windowed page, taxonomy resolves its slug, RSS checks enablement and loads
cards, sitemap reads slugs and taxonomy. Article detail reads live relations,
neighbors and related posts. The overlay replaces those reads with the verified
generation. Missing tags may exist without cards. A missing article still
requires live redirect resolution, including the 308 fixture. Text search
retains database semantics. Anonymous forgot-password rendering and hydration
exercise no submission, token checks, rate limits or email. The session HEAD
response is 400 in both builds. Both application URLs use the restricted reader
in this fixture. Authenticated editing, preview and publisher grants are outside
this measurement. No change to cookies, CSP or authentication handlers.

The synthetic writer fences before changes, reads committed posts and rebuilds
the two objects before publishing the generation. The suite checks a missing,
corrupt or mismatched primary, abort before mutation on invalidation failure,
concurrent readers during an edit, explicit publication of a future post,
withdrawal, republication and deletion. Its fixed taxonomy models only this
dataset. Timed publication is simulated by a writer, not elapsed wall time.

## Hosted prerequisite and reversal

A matching digest alone cannot prove freshness. Require a dedicated private
origin and namespace per site and locale. All editorial writers, SQL maintenance,
media changes and scheduled transitions must invalidate before commit and
serialize generation publication with conditional writes. Advance the fence
before the next visibility deadline or force authoritative reads at that
deadline. Do not admit an uncoordinated writer. Verify concurrent writers,
failed rebuilds and revocation across instances with the actual publisher and
reader grants before enabling. Do not install generic upstream triggers over
shared views. A missing or unverifiable generation must use the restricted SQL
path. The current hosted build retains #71. To revert locally discard the test
copy and assemble without the overlay. Compare real traffic windows only after
a separately approved rollout, separating authentication and mail activity.

## Immutable integration gate

PostForge 253440cedf9751d1ab717a55ec8e10cfa207ba75, tree
6f4fb84f08213878df38d262ceded3eee5310c40, passed local tests only.
The clean patch applied to 20d7654 passed 159 public module tests, production
build and scripts/reader-catalog/smoke.sh in disposable PostgreSQL 16, including
direct-write refusal, alias fencing and image revocation. The generic installer
is restricted to that disposable upstream database.

For the integrated run, replace the assembly command in the recipe with
`node "$lab/candidate.mjs" "$PF_CHECKOUT"` in the temporary copy. Use the
contract from that exact tree and append integrated to overlay.mjs arguments.
The adapter uses git archive and retains the upstream two-step UI, anonymous
session optimization, mobile security navigation, guards and neutral sign-out.
It keeps the Outpost RP, account verification, restricted registration and
reader overlays. These are disposable build adaptations only.

The integrated build passed its route manifest and reader tests. An independent
local publisher session using the restricted publisher grants and a virtual
Chromium authenticator reached admin, registered a passkey, signed in and
revoked it. This test exercised the SQL fallback, separately from catalog
measurements. Login, admin, blog and article anonymous responses on both local
builds carried private/no-store, nosniff and no Set-Cookie. Neither local
build supplied a CSP header. Canonical links remained present. No Google
Analytics loader was observed on blog or article. Hosted CSP and authenticated
cache behavior need separate verification. Both lockfiles reported five high
production audit entries in the Cheerio dependency chain.

**Hosted activation blocked.** The active c81c153 deployment had separate
reader and publisher URLs but no private reader configuration. The current
publisher has authentication privileges and cannot become the projection
writer. The generic installer grants broad public-schema access. At initial inspection there was no proof of
installation binding, ALWAYS triggers on base tables including redirects,
writer-wide lock and pending-before-commit protocol, conditional promotion or
distributed media withdrawal exists for this installation. Do not activate
from this fixture. Keep live reader views until these gates and the two
preceding production releases are independently confirmed.

Latest local paired runs in request order. Entries are new connections,
application SELECTs and elapsed ms as above. Latency samples vary with host
load. They cannot establish a performance guarantee.

| Request | #71 | Adapted 253440c |
|---|---:|---:|
| GET/start | 0/0/268 | 0/0/442 |
| HEAD/start | 0/0/10 | 0/0/15 |
| GET/forgot-password | 0/0/7 | 0/0/10 |
| HEAD/forgot-password | 0/0/5 | 0/0/6 |
| GET/login | 0/0/6 | 0/0/11 |
| HEAD/login | 0/0/4 | 0/0/10 |
| GET/admin | 0/0/107 | 0/0/108 |
| HEAD/admin | 0/0/5 | 0/0/6 |
| GET/api/auth/session | 0/0/39 | 0/0/47 |
| HEAD/api/auth/session | 0/0/3 | 0/0/5 |
| GET/ | 1/1/26 | 0/0/28 |
| HEAD/ | 0/1/6 | 0/0/11 |
| GET/blog | 1/2/18 | 0/0/30 |
| HEAD/blog | 0/2/5 | 0/0/10 |
| GET/tags/alpha | 0/3/8 | 0/0/15 |
| HEAD/tags/alpha | 0/3/6 | 0/0/7 |
| GET/categories/news | 0/3/10 | 0/0/12 |
| HEAD/categories/news | 0/3/8 | 0/0/10 |
| GET/rss.xml | 0/2/7 | 0/0/14 |
| HEAD/rss.xml | 0/1/3 | 0/0/4 |
| GET/sitemap.xml | 1/4/11 | 0/0/6 |
| HEAD/sitemap.xml | 0/4/5 | 0/0/4 |
| GET/search | 0/4/8 | 0/0/10 |
| HEAD/search | 0/4/9 | 0/0/9 |
| GET/tags | 0/2/6 | 0/0/13 |
| HEAD/tags | 0/2/5 | 0/0/42 |
| GET/categories | 0/2/6 | 0/0/14 |
| HEAD/categories | 0/2/4 | 0/0/8 |
| GET/blog/article-1 | 0/8/14 | 0/0/22 |
| HEAD/blog/article-1 | 0/8/7 | 0/0/10 |
| GET/tags/missing | 0/3/5 | 1/1/23 |
| HEAD/tags/missing | 0/3/4 | 0/1/9 |
| GET/blog/missing | 0/4/5 | 0/1/11 |
| HEAD/blog/missing | 0/4/7 | 0/1/9 |
| GET/blog/old | 0/5/7 | 0/1/14 |
| HEAD/blog/old | 0/5/4 | 0/1/15 |
| GET/missing | 0/0/4 | 0/0/11 |
| HEAD/missing | 0/0/2 | 0/0/7 |
| GET/search?q=Visible | 0/5/8 | 1/4/28 |
| HEAD/search?q=Visible | 0/5/6 | 0/4/15 |
| prefetch | 0/0/5 | 0/0/9 |
| browser | 0/2/1576 | 0/0/1643 |
| idle | 0/0/1202 | 0/0/1202 |
| navigate | 0/3/869 | 0/0/863 |
| forgot-browser | 0/0/838 | 0/0/845 |
| warm | 0/2/5 | 0/0/5 |

### Two-process validation and operational gate

The candidate runner also reserves 4397 on loopback for a second Next process
using the same synthetic site and private fixture files. Both observed the
same markers through fallback, transaction concurrency and every mutation.
Both processes shared one filesystem. This does not prove distributed Blob
consistency. Run `node --test writer.test.mjs` for the URL guard. The local
overlay rejects publisher creation through get-reader, requires a third
direct TLS principal for projection and rejects reused credentials or a
different primary. This is a configuration check, not a privilege grant.
At this initial checkpoint no writer credential had been provisioned.

A production metadata-only check on 2026-12-26 at 16:57:55 BRT found no
installation binding table, none of seven expected ALWAYS guards, and no
dedicated Outpost projection writer. The reader had no write privileges on
the seven tables. The editor principal could modify posts and read credential
columns. Never repurpose it as the catalog writer. The endpoint changed
from idle to active around this query. Exclude this cycle from demand metrics.

Before any rollout, obtain owner approval for a site-specific private store
and fresh namespace, separate credentials, a least-privilege migration and
a coordinated editorial maintenance window. Require a validated withdrawal
and rollback exercise across serving regions. Do not extend the reader grants.

### Staged resources, 2026-12-26 17:08 BRT

The previous preflight describes the installation before staging. A dedicated
private store in São Paulo was created without a project connection. The
English namespace and origin, both disabled catalog flags and a sensitive
writer URL are scoped to production. The role can connect to outpost_showcase
and read only the new installation binding in postforge_reader. The staging
transaction checked non-membership, no public table or schema-create rights
and no CONNECT to the Server or Vault databases. A new session using the
restricted role verified the expected binding. The application was not
redeployed. The compute was idle at 17:05:42 and active at 17:06:40 during
preparation. Exclude this interval from ordinary workload analysis.

Production has zero active guards. Existing editorial paths still use direct
writes. Do not install guards.sql on the running application. The local runner
rehearses seven ALWAYS statement guards, rejects unfenced writes and access to
a synthetic credential column, permits seven coordinated synthetic inserts and reverses
the guards with rollback.sql. These scripts are isolated rehearsals only.
The trigger checks the SQL lock and transaction identity. It cannot establish
that an external store is pending. Require application-level proof separately.

Before cutover, verify all active writers use a restricted path and fresh
authorization without credential grants, issue only required editorial
privileges during a coordinated drain, and prove private origin consistency,
conditional writes and immediate media withdrawal. Keep the previous release
and flags off until security approval. If staging is abandoned, confirm no
consumers, revoke the unused dedicated login and remove only its scoped
configuration and unused binding through an approved teardown. Never reuse
a retired namespace.

### Writer inventory and rehearsal boundary

The disposable overlay routes posts, post tags, categories, tags and assets
through PostForge catalogWrite. Redirect insert and delete now always take the
same path even with the negative index disabled. The transaction checks all
seven guards including redirects. A failed generation leaves the local marker
blocked. Revision history and audit rows are outside the public projection.
The allowlist has no settings editor, scheduled publishing handler, article
MCP, import or public media handler. Settings writes and direct publication
of journal files by an external operator require a coordinated replacement
before cutover. Repository markdown files are inputs, not a database writer.
No external writer should keep a direct maintenance path after cutover.

The synthetic role test covers actual DML on seven tables and two sessions.
It does not authorize production grants. The proposed publisher still needs
the minimum editorial write policies and a projection compatible with the
filtered views. Do not assume hidden media storage fields or future posts
are available to that projection. The current site uses HTTPS covers.
An external asset URL may remain reachable after removing its reference.

The dedicated private store is connected only to Production by OIDC, with
no static token or preview connection. The upstream static-token adapter
cannot use this connection unchanged. Do not export production credentials.
Before enabling any flags, test an OIDC adapter in an isolated approved
runtime with disposable objects, conditional writes and stale validator
rejection. Require security review before promotion. On rollback disable
reads, fence the origin and drain old readers before removing guards and
restoring the previous writer. Never let a rollback reactivate an old object.

### Distributed isolation evidence

A temporary SSO-protected deployment ran the original PostForge adapter
4af79b1dc03a15feae801e876cdacd8cc08f1290 with @vercel/blob 2.4.0 and
zod 4.6.7. The build verified the SHA-256 manifest including bundle
bd04e4017978d1f03501c05138d4d7d78acc958861ecc55073f1e4776fbd48ae.
The distributed directory contains test templates only. Bind a fresh UUID
and expiration at assembly. Never ship them with the application.

Distinct runtime instances in gru1 and iad1 alternated writes and reads.
The pending state crossed regions, then the original and edited values
crossed in opposite directions. Concurrent writes against one validator
produced one success (561 ms) and one conflict (677 ms). After withdrawal,
the peer read the withdrawn marker (323 ms), rejected the stale validator
(295 ms), and the first instance still observed withdrawal. Unauthenticated
and invalid bearer reads were denied. Deletion was confirmed by the peer.
Both rehearsal deployments were removed. The public revision stayed c81c153.
This single run does not establish a global consistency guarantee or prove
editorial transaction safety. No production reader was enabled.

### Retry laboratory

Use the disposable overlay and a clean PostForge archive in its parent.
Run retry-build.mjs with the temporary portal, PostForge repository and
optional v2 argument before rebuilding Next. Use measure.mjs candidate retry
with the loopback prerequisites above. The preload intercepts the primary
catalog only and denies external network requests. No real credentials or
production OIDC are used. The Outpost RSS handler passes one snapshot to
both blog configuration and post selection. A missing snapshot triggers
authoritative fallback without a second catalog request within this handler.

#### PF-retry-v2 results

The archive at 82056994d43a33060a27df1415bb3991307c174b passed 34 contract
tests. The local Next harness loaded that revision's catalog, store,
catalog-read and catalog-request modules and ran the sitemap separately
with its upstream discoveryRequest wrapper (append sitemap after retry).
Each cell is p50/p95/p99 elapsed ms for 100 synthetic local GETs per scenario.
The uncached transport was simulated. PostgreSQL ran on a private socket.

| Route | First success | 503 then success | Persistent 503 | Fallback SELECTs per request (settings subset) |
|---|---|---|---|---|
| Home | 10.60/13.81/16.97 | 26.43/28.75/30.57 | 30.21/38.50/42.44 | 1 (0) |
| RSS | 1.16/2.23/2.65 | 23.28/25.22/26.14 | 29.20/34.48/83.38 | 2 (1) |
| Tag | 2.76/4.72/4.93 | 25.82/27.21/27.90 | 27.27/28.89/30.27 | 3 (1) |
| Sitemap | 0.97/1.63/2.06 | 25.73/28.15/28.79 | 25.24/27.12/29.08 | 4 (1) |

The 3,200 requests also included 403, 404, 429, pending and 503 followed
by pending. First success needed one primary GET. Transient recovery took
two, with zero new application connections or SELECTs in either success
case. Persistent 503 used two attempts within the 1500 ms logical budget.
403, 404 and 429 used one. The empty tag's additional 404 render made a
separate primary read and the fallback used two settings SELECTs out of
three total. No separate reader-settings object was requested. RSS and tag
responses reflected the inline synthetic title. Home uses static branding.
A 503 followed by pending used already withdrawn SQL data. It did not
simulate a concurrent withdrawal during the request.

This test replaces the file reader, not the OIDC runtime. The SQL guard
fixture tests manual DML without an installation binding or the application
publisher. No combined writer, OIDC retry, or live media revocation proof
is implied. Keep the hosted reader disabled.

### Local OIDC composition and transaction boundary

The experimental composition combines 8205699 with 4af79b1 in a temporary
PostForge checkout. Run compose-oidc.mjs with a fresh src/op-oidc-local
directory and a Git repository containing both objects. Copy the disposable
overlay's catalog-writer.ts, the pinned public-posts.repository.ts and
writer-transaction.test.ts into that directory. Set OP_LAB to the absolute
evaluation directory and PG_BIN to the local PostgreSQL bin directory. From
the disposable checkout run sh "$OP_LAB/transaction.sh".

38 synthetic identity and retry tests plus one transaction test passed.
The adapter revalidates the workload identity and partitions simultaneous
requests by identity. The writer test uses real Drizzle transactions with a
disposable PostgreSQL instance. A second session observed row counts 0, 0,
1, 1, 2 across failed invalidation, retry, failed promotion, subsequent
invalidation and successful promotion. An incorrect binding rejected the
operation. The returned generation matched the database. The original test used an empty card projection. The follow-up below uses real
reader policies and simulated storage for the transaction test.

The journal manifest is manually entered through the PostForge admin.
No automatic manifest importer was found. Inventory out-of-band SQL,
maintenance writers and asset origins before changing the live guards.
Do not assume that removing an HTTPS reference revokes the hosted asset.

### Follow-up security validation

Use restricted.mjs on the assembled temporary portal's src/modules/public
after retry-build.mjs v2. Run compose-oidc.mjs on a new src/op-oidc-local
in the temporary archive. Copy the adapted portal's get-reader.ts into
src/db, journal-page.ts into src/outpost, public-post-order.ts,
public-posts.repository.ts, catalog-writer.ts and catalog.ts into
src/op-oidc-local alongside writer-transaction.test.ts. Run transaction.sh
as described above. Then run combined.mjs on the disposable portal, build
the portal, and run measure.mjs candidate retry oidc. Use candidate retry
sitemap oidc for the sitemap. This exercises synthetic credentials and an
intercepted transport on loopback only. The deployment assembly is unchanged.

The transaction test now uses db/reader.sql and PostForge loadCatalogData.
RLS hid an unlisted setting, drafts stayed absent, and an ordinary published
post appeared. A hidden cover reference kept the generation pending.
The writer uses its own login to detect future publication timestamps.
Projection loads use only the restricted reader. Catalog and article checks
decline media and ambiguous markup, retaining authoritative SQL. A direct
external URL may still serve bytes after its reference disappears.

A separate guard rehearsal verifies the publication trigger's invoker needs
only post_id and state on article_mcp_reviews. Pending reviews prevented both
publication and scheduling. Extra access to key_id or UPDATE failed preflight.
The positive and negative cases use a synthetic review table and trigger.

The protected remote rehearsal used the composed read adapter SHA-256
4fe50e723dd7df5410c6c59090a5ba3bd0730bde23571ca41f85c724386b913a.
The bundle hash was verified during build. Only the test bundle bound an
isolated synthetic namespace. In gru1 a direct read took 38 ms. In iad1 an
injected 503 followed by an authenticated origin read took 199 ms. Two
injected 503s reached the fallback boundary in 22 ms without a database.
The CAS race had one winner. After withdrawal, a retry saw the withdrawn
marker and a null cover reference in 204 ms. A stale overwrite failed.
Deletion was verified in the peer region. No actual third-party asset was
created or deleted. The deployment was removed and c81c153 retained its
aliases. This does not exercise the full web application or the combined
application-to-database-to-Blob transaction in a hosted environment.

The allowlisted portal excludes imports, article MCP, public media and cron.
No journal mutation workflow was found in this checkout. The Vercel project
reported zero scheduled jobs. This does not rule out external operators.
Use writer-inventory.sql only during an approved active window. Membership
and executable definer counts flag potential paths, not observed activity.
Review relevant routines, maintenance and owner access before installing
guards. Keep reads disabled until all writers can participate. A suspended
old deployment is not evidence of the candidate's idle behavior.

The combined local build passed the route manifest, 3,200 synthetic GETs,
browser navigation, hydration and prefetch. For 100 recovered requests per
route, local p50/p95/p99 in milliseconds were 27.27/29.15/30.91 for Home,
25.18/26.67/27.23 for RSS, 28.64/31.71/35.00 for tag and 25.85/27.42/28.69
for sitemap. Each made two primary attempts with zero new application
connections and zero observed application SELECTs. This is not a field
latency measurement.

### Production metadata check, 2026-12-26

The endpoint was idle at 21:06:08 UTC. Exclude the diagnostic activation
at 21:06:20 UTC (18:06:20 BRT) and its idle tail from traffic attribution.
Only metadata was queried. Six logins had CONNECT. Two privileged logins
had ownership paths and DML on all seven tables. The existing publisher
had DML on six (excluding blog_settings) and could read password_hash.
Never use that role for the catalog. The app and isolated writer had no
DML on the seven base tables. The writer lacked review access and had no
SELECT, INSERT or UPDATE on users, account_sessions, account_tokens or
passkey_credentials. Four tables had RLS enabled (tags, post_tags,
categories and blog_settings).

The only non-system definer found was outpost_check.eligible, unavailable
to the three Showcase roles. The existing ordinary publication trigger
on posts does not provide a catalog fence. Zero of seven ALWAYS guards
were installed. Require separate review of the two review-column grants
and confirmation of external writers before cutover. Permissions establish
capability only. Do not infer actual use or absence of external writers.

### Cutover decision after owner confirmation

The owner confirmed panel-only editorial writes and approved two review
columns. The production review.sql check granted exactly post_id and state.
A separate metadata query confirmed those columns, no INSERT or UPDATE on
reviews and no user-table read. No editorial DML or trigger was enabled.
To reverse only this preparation, revoke SELECT(post_id,state) on
public.article_mcp_reviews from outpost_showcase_writer.

**Do not install writer-access.sql or guards.sql in production.** The final
disposable PostgreSQL test used the proposed grants, RLS, seven ALWAYS
guards, the filtered views and a simulated object store. A negative control
reproduced an unsafe path. After a direct withdrawal by the proposed writer,
the reader saw zero published rows and the ready snapshot still showed one.
The next coordinated write reconciled the snapshot. The 39 passing tests
include this reproduction and do not constitute launch approval. The lock
and transaction marker establish serialization, not proof of invalidation.
Require a separate authority to attest the pending object for the exact
installation, transaction and generation before accepting a commit. Repeat
the negative control expecting rejection, then repeat the distributed
withdrawal and rollback tests with the final assembly.

The new local projection uses PostgreSQL statement time to avoid dropping
a newly published row at sub-millisecond precision. It accepts matching
public HTTPS cover references from the filtered view, without caching
external bytes. Removing the asset left the simulated catalog pending.
The remote experiment predates these changes. No production traffic or
suspension test is representative of this candidate yet.

### Independent invalidation authority (local experiment only)

Copy proof-lab.test.ts into src in the disposable archive and run
`sh "$OP_LAB/transaction.sh" proof` with the same PG_BIN and OP_LAB as above.
This scenario must run on a fresh cluster because it creates its own database.
The negative control in writer-transaction.test.ts intentionally exercises
the previous design without attestation.

The new test uses two writer connections, a filtered reader, the owner for
fixture setup, and an independent insert-only principal. Only that principal
can record a pending receipt. The proposed trusted invalidator must obtain
the installation binding independently, publish pending with a strong
conditional write, verify the exact generation at the origin, and insert
the receipt in a separate committed transaction before the writer marks
its transaction. Failure leaves the reader on SQL. Never accept a caller's
claim that the object was updated. The test simulates that storage step.
The trigger consumes the receipt under the advisory lock and checks the
installation, xid8, generation and a 30 second time limit. A rollback can
leave an orphan, which cannot authorize a new transaction. An owner-only
cleanup policy for expired rows is still required.

The test denied marker updates without a receipt, with another installation
or generation and after replay of a rolled-back transaction. It verified
mutual exclusion, publication and withdrawal through the reader view,
rollback and denial of direct receipt creation by reader and writer.
The invalidator cannot read articles or receipts. No hosted role or trigger
was created. Hosting requires a separate trust boundary and approval for
CONNECT, schema USAGE and column INSERT on the receipt table only.
Neither serving role should receive this authority. The prototype does
not authenticate a real Blob acknowledgement or establish isolation
between secrets in the same application process.

### Protected attestation rehearsal and remaining boundary

At 21:32:06 UTC on 2026-12-26 the preparation woke the compute. Exclude
that interval from idle measurements. PostgreSQL assigned the creating
administrator an administration-only membership, without SET or inheritance.
The installation rejects every other membership. The attestor remains
NOLOGIN. Effective INSERT columns were binding, etag, generation and tx.
Neither users nor the proof table were readable by this principal.

The separate protected attestor project accepts production OIDC from
the production showcase using Vercel Trusted Sources. Two alias-free
deployments tested a new synthetic key. The receiver independently verified
the caller, read the private object between strong ETag checks, and used
a callback in memory instead of SQL. Invalid identity returned 403, a
ready object 409, matching pending 204 and withdrawn 409. A subsequent
private GET confirmed deletion. Both temporary deployments were removed.
The public deployment remained on c81c153. Receiver and caller bundle
SHA-256 digests were 491aa7ccb3b07f22f972fefd531e78f0eb5475c259f0e8cfb9bb088cb0332f14
and d4d9fb75a3fa27570e9be5c647818e09c76da5e9bb172479b7790deea6ecf229.
The harness is synthetic only and cannot issue production receipts.

The separate disposable PostgreSQL test now installs proof-window.sql.
It checks that the transaction holding the writer lock is active at issue,
compares the low XID with a bounded full XID, rejects a future transaction
and clears expired orphans on subsequent issuance. The test ages orphan
timestamps in the fixture. No scheduled process is needed.

Deployment remains blocked. The original showcase workload can still
replace the current object after successful acknowledgement. A verified
pending state alone does not authorize later promotion. Remove direct
writer access only when an independently verified commit and isolated
Blob access path are ready and a safe rollback has been tested.

### Isolation gate after disconnect

The protected comparison used a unique synthetic object, a production
OIDC caller and an independent production OIDC receiver, without SQL.
The first observed direct/proxy pair took 181/279 ms from iad1. The
receiver had already initialized the object. These are not cold starts.
For 29 subsequent sequential pairs, direct p50/p95/p99 was 143/183/202 ms
and proxy was 181/223/286 ms. The small sample cannot establish an SLA.

After the CLI disconnected the showcase, storage status showed only the
attestor in Production. Both the previous deployment and a newly built
deployment without the store variable could still read the test marker
directly (HTTP 200 and matching SDK response). The deliberately mismatched
conditional write returned a precondition error. This does not demonstrate
write authorization or its revocation. The reason and propagation interval
are unknown. The proxy returned 200, both cleanups confirmed absence, and
all three temporary deployments were removed. The public alias remained
on c81c153. Do not promote or connect the database login until independent
read and write isolation is verified. Keep the authoritative SQL path.
No live Neon idle experiment or comparable fault latency was collected.

A subsequent protected deployment with a newly issued OIDC identity tested
the same boundary 450.417 seconds after disconnection. The uncached direct
GET returned 403. A conditional PUT with a valid current strong ETag failed
with BlobAccessError. The independent authority confirmed the synthetic
marker was unchanged, removed it and verified absence. Both temporary
deployments were removed. This passes the storage isolation check only.

## Production procedure for the integrated build

The portal assembly now includes authority/assemble-reader.mjs. The default
remains live SQL. The final composition uses a private OIDC proxy for the
primary object, with embedded settings. Each primary read allows at most
two attempts within 1500 ms. Only eligible transient failures retry.
Invalid, missing or pending objects use the restricted SQL views. Published articles share the attested generation. External media bytes
are outside the catalog. The catalog withdraws
references only. It cannot recall bytes already fetched from another site.

1. Confirm the production identities, absence of preview credentials,
   a dedicated namespace, restricted review access and no external writers.
   Deploy authority/service.ts privately on the attestor. Pin its immutable
   origin in the portal. Only the attestor has storage and proof access.
2. Drain previous writers before setting outpost.cutover to writers-drained.
   With the attestor in NOLOGIN, run migration.mjs install(namespace) as
   owner, checking seven ALWAYS catalog guards, both proof triggers, RLS
   and the review trigger. Enable the restricted login only after commit.
3. Run an empty catalogTransaction to invalidate and reconstruct the
   committed public projection. Verify a fresh generation and the portal
   before routing traffic with READER_CATALOG, READER_CATALOG_READS,
   READER_CATALOG_RETRY and READER_DISCOVERY enabled. Set the store to
   private and catalog authentication to oidc. Never log a payload or URL
   containing credentials. On any failure keep reads on authoritative SQL.
4. To reverse, stop catalog traffic and drain readers and writers. Fence
   the private object before permitting legacy writes. Disable the authority
   login, drain its sessions, set outpost.cutover to readers-drained and
   execute reverse() as owner. Verify proof INSERT is revoked, the writer
   marker cleared and original reader isolation intact. Restore the SQL
   release. Never restore a previous snapshot after a rollback.

The disposable PostgreSQL bridge test uses separate sessions for the
authority, writer and reader, with simulated Blob and caller identity.
It checks rejection on storage failure, publication, withdrawal, reversal
and reinstall. A successful simulation alone does not authorize activation.

### Article and discovery rollout

Upgrade the existing public_payload function with CREATE OR REPLACE using
public-projection.sql under the publisher lock. Leave all seven guards in
place. Run an empty catalog transaction from the new build and verify its
generation. Older envelopes or incompatible projections use live filtered
SQL. Revert the function and application together and rebuild the prior
projection from current published data. Never restore old article bytes.
The primary payload includes published Markdown and SEO fields. A cached
HTML digest mismatch, inline managed media or missing social image requires
the live article path. Both discovery documents use the same generation.
