# G4 · Operations and controlled rehearsal

Development began after the [G3 progression decision](G3-STATUS.md). Outstanding G3 scenarios were deferred. The [G2 review](https://github.com/tgoliveira11/outpost/pull/43) covers Discovery through G2 only. Neither G3 nor G4 is part of that review.

## B22 · Owner access overview

The first [read-only view](../../../apps/server/portal/app/admin/overview/page.tsx) is linked from the protected owner panel. It counts the current owner's unexpired, unrevoked account sessions and the narrow set of credentials already eligible for revocation. Active account sessions do not imply dashboard access. The view also reads the current storage configuration and the broker's passkey, Worker authorization and delivery status. An unavailable key or Vault lookup cannot be presented as a count of zero.

The page uses the existing control login. No new grants, database migrations, issue-key controls, recovery operations or public API routes were added. The server checks owner MFA before the reads and requires the same verified session again after the asynchronous calls. The rendered page contains no owner email, session ID, key ID, recipient, envelope or mutation proof. The existing private no-store response policy applies.

### Checks and limits

- In apps/server/portal on Node 26, runtime preparation, TypeScript and the Next.js Webpack build passed. The route was compiled as dynamic. The default Turbopack build could not bind its local CSS processing port in this environment.
- Independent static review checked the two session checks, account filter and navigation. No deployment, production session, live database exercise or G3 revalidation was performed.
- B22 and T22 remain open. Remaining work includes scoped application, sender, quota, route, queue, dead-letter and audit views, mutation version checks and reason capture. Exercise revocation during reads and mutations and prove stale writes fail before claiming acceptance.
- B23 through B25 retain their dependencies. The prohibition on synthetic traffic still applies. No dispatch or migration is authorized by this checkpoint.
