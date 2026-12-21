# Idle activity in the portal, showcase and SDK

Baseline f9184a4. This is a source audit and offline experiment. No production probes, real browser sessions, SQL measurements or provider sends were used in this experiment.

## Server portal and readiness

- `apps/server/portal/app/layout.tsx:1–17` renders dynamically without a session provider. Protected page requests can access PostgreSQL through `apps/server/portal/lib/secure.ts:157–175` (auth, users and account sessions). No recurring dashboard refetch was found. In `app/admin/machine-keys/keys.tsx:26` and `app/admin/mcp-clients/clients.tsx:39` under the portal, one-shot timers hide credentials after 60 seconds. They do no SQL. The short wait in `app/api/v1/messages/route.ts:85` is tied to admission.
- The hosted GET in `apps/server/portal/app/api/health/route.js:3–12` calls healthy() before reporting local storage status. `apps/server/api/health.js:17–40` caches results per warm instance for 60 seconds on success or 15 seconds on failure. Cache expiry alone does no work.
- A successful uncached check in `apps/server/db/check-access.mjs:22–58` opens two connections to outpost_server. The application path runs ten statements including transaction boundaries, actor lookup, two role changes and five checks. The verifier runs five including boundaries, actor lookup, a zero-row query and privilege checks. This excludes connection setup. One uncached success per minute would produce 900 statements/hour and prevent a five-minute idle timeout. External monitor cadence and cache hit rates are unknown. Check existing access logs before treating this as a source of load. Avoid repetitive diagnostics against this endpoint.

## PostForge showcase

`apps/showcase/portal-auth.mjs:19–24` separates the reader and editorial database URLs for outpost_showcase. In the assembled portal, `src/db/get-db.ts:33–35` sets a 20-second connection idle timeout. This does not schedule queries. No showcase cron was found in the assembled Vercel configuration. Editor autosave in `src/components/admin/posts/use-autosave-post.ts:136,151` depends on edits.

The assembled `src/app/layout.tsx:23–25` and `src/components/providers.tsx:20–27` mount the session providers. `src/lib/env/secure-auth-from-env.ts:263–269` defaults AUTH_SINGLE_ACTIVE_SESSION to false and AUTH_SESSION_REVOCATION_POLL_SECONDS to 10 (5–300). The former was absent from the 14 project variable names checked. Deployment overrides remain unverified. Under node_modules in the assembly:

- `@tgoliveira/secure-auth/dist/next/index.js:214–226` returns zero interval when the policy is off.
- `next-auth/react/index.js:453–481` handles visibility and polls for an existing session when configured.
- `@tgoliveira/secure-auth/dist/react/index.js:339–402` also monitors an authenticated session when the policy is on.

One-hour source-based model of periodic session checks per tab, counting through second 3,600 at the default ten-second interval:

| State | Closed | Visible | Hidden |
| --- | ---: | ---: | ---: |
| Authenticated, default policy | 0 | 0 | 0 |
| Anonymous, single active session | 0 | 0 | 0 |
| Authenticated, single active session | 0 | 360 + 360 | 360 + 360 |

The two terms are NextAuth and Secure Auth callbacks. The model assumes no timer throttling, network delays or session changes. It excludes initial load, focus, visibility transitions and cross-tab events. The totals cannot determine HTTP or SQL volume. Keep revocation checks intact. No UI optimization is warranted from the default configuration.

## Embedded clients and workers

- `apps/client/src/index.ts:115,157` limits request time and retries on demand. Under `src/modules/ui/pages/admin/`, `admin-queue-page.tsx:102,207,381,390`, `admin-config-page.tsx:94` and `admin-observability-page.tsx:58` load on mount or interaction. No periodic queue refresh was found.
- `src/workers/send-worker.ts:45–52,71–89` starts only when requested. The first tick runs immediately and each subsequent tick waits one second after completion. `src/adapters/drizzle/repositories.ts:191–216` performs a claim SELECT inside a transaction even when empty. Each started instance can independently prevent its consumer database from suspending. The real replica count and empty fraction are unknown.
- `src/workers/retention-worker.ts:39–73` starts explicitly and runs immediately, then hourly after completion. `src/application/purge-retention.ts:57–86` and subsequent batches inspect terminal messages, purge eligible data and may process webhooks and inbox expiry. Audit writes depend on changes. Preserve retention. Neither SDK loop implies a scheduled call to the hosted Server.

## Reproduction

Build the SDK with `npm run build` at the repository root. With an assembled PostForge portal and dependencies already present, run `cd apps/showcase && node check-idle.mjs`. An optional argument selects another assembled portal directory. Source guards intentionally fail if the pinned session wiring changes.

On Node 26.14 the default assembly and `.preview-stage-versions/.server-portal` both passed the callback model above. The built SendWorker with an empty in-memory claim stub recorded 3,600 calls in virtual seconds 0–3,599 at zero execution time. Starting the same object twice did not duplicate the loop and the pending callback after stop made no further claims. This measures SDK scheduling only. Neither model demonstrates Neon suspension or production savings.
