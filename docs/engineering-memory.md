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
2. **`send()` persists, then returns.** A worker must run. The enqueue and its
   audit are not one statement unless the caller shares a database transaction
   by constructing the repositories inside it.
3. **Admin overrides are stored, not applied.** A successful admin config POST
   does not change the worker built by `createOutpost`.
4. **Defaults are off unless configured.** Omitted encryption is `none`.
   Omitted telemetry is a no-op. Rate limits are unlimited until `rateLimits`
   is set, and then they are in-process.
5. **CI is Node 20 and `npm run validate`.** That command typechecks, runs the
   coverage suite, and builds. It does not install the packed tarball and it
   does not run `npm run audit:security`. `lint` is a second typecheck.
6. **Docs drift.** `README.md` and `docs/tdr.md` still describe stronger
   delivery and telemetry defaults than the code. `AGENTS.md` matches the
   lease behavior more closely. Prefer code for current behavior and name the
   contradiction.
7. **A clean git status is not a sandbox.** It does not prove that nothing was
   written outside the worktree.

## Not lessons

Proposed fixes in discovery notes are not approved. Do not implement them
because they appear in an old report.
