---
name: testing
description: How to run and write Outpost tests. Use when adding a test, reading a failure, or deciding whether Vitest is sufficient.
---

# Tests

Commands:

- `npm test` — Vitest, source graph, no Postgres server. PGlite covers the Drizzle tests in one connection.
- `npm run test:coverage` — same, with the thresholds in `vitest.config.ts`.
- `npm run validate` — typecheck, lint, coverage, build. Use Node 20 to match CI.

Put behavior tests next to the existing files in `test/`. Use `inMemoryRepositories()` and `FakeEmailProvider` for pipeline cases. Use the PGlite helper only when SQL, uniqueness, or a transaction matters. Two real Postgres sessions are not available in CI. Do not claim a multi-session lock test passed when only PGlite ran.

A test that imports `ProviderError` from the source graph does not protect the built package. Follow `.agents/skills/artifact-validation/SKILL.md` for that.

Do not change production code from a test-only task. Do not delete a coverage exclusion to make a number move. The suite in `test/outpost.test.ts` is the worked example of enqueue, dispatch, webhooks, and retention.
