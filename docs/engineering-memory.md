# Engineering memory

Verified lessons. Add one only after it has been reproduced or read from code
and the human accepts the wording. Do not store session ids, credentials, host
paths, or exploit steps.

## Lessons

1. **Source tests and the published package can disagree.** `npm test` loads
   one TypeScript graph. `tsup` with `splitting: false` emits a separate
   bundle per entry, so `instanceof` across entries can be false. Dispatch
   classifies a provider failure by the public pair `errorClass` + `code`,
   not by class identity. Validate behavior on `dist/` and on a local pack
   when the change crosses an entry point.
2. **`send()` takes no transaction argument.** Shipped Drizzle and in-memory
   repositories commit the outbox row and the `enqueued` or `suppressed` audit
   together. If that audit write throws, no row remains. A custom repository
   without `insertWithEnqueueAudit` keeps two steps, and a failed append can
   leave the row. A Postgres insert that loses
   `outpost_outbox_idempotency_key_uq` returns the existing row with
   `deduplicated: true` (HTTP 200). In-memory does not emulate that index. A
   caller can still pass Drizzle repositories built on a transaction handle.
3. **Admin overrides are stored, not applied.** A successful admin config POST
   of a non-secret key does not change the worker built by `createOutpost`.
   A key marked secret is refused and is not stored. An older secret row is
   not returned by `resolveValue`.
4. **Defaults are off unless configured.** Omitted encryption is `none`.
   Omitted telemetry is a no-op. Rate limits are unlimited until `rateLimits`
   is set, and then they are in-process.
5. **CI is Node 20.** `npm run validate` typechecks, runs the coverage suite,
   and builds. The same workflow then runs `npm run audit:security`
   (`npm audit --omit=dev --audit-level=high`). `high` is the exit threshold
   for the shipped production dependency (`zod`). Node 24 also runs
   `npm run audit:security:integrations`, which audits a temporary lock of
   `zod` and the seven optional peers at the lockfile's exact versions with
   `--package-lock-only` and does not materialize `node_modules`. `lint` is a
   second typecheck. Neither `npm run validate` nor `npm run audit:security`
   installs the packed tarball.
6. **Docs drift.** `README.md` and `docs/tdr.md` still describe stronger
   delivery and telemetry defaults than the code. `AGENTS.md` matches the
   lease behavior more closely. Prefer code for current behavior and name the
   contradiction.
7. **A clean git status is not a sandbox.** It does not prove that nothing was
   written outside the worktree.

## Not lessons

Proposed fixes in discovery notes are not approved. Do not implement them
because they appear in an old report.
