---
name: artifact-validation
description: Validates the built and packed Outpost package, not only Vitest. Use when a change touches entry points, exports, error classes, or published types. Also use when checking that agent files are not shipped.
---

# Built package

`npm test` and `npm run validate` compile TypeScript through Vitest and then build `dist/`. They do not install the tarball.

When behavior depends on which file the caller imports:

1. Run `fnm exec --using=20 -- npm run validate` when fnm is available. Otherwise say which Node ran.
2. Run `npm pack --dry-run --ignore-scripts` and confirm the file list. The allowlist is `dist`, `styles.css`, `README.md`, `AGENTS.md`, and `LICENSE`. `.cursor/`, `.agents/`, and `docs/` must not appear.
3. Install that tarball in a disposable directory outside the repo and import `@tgoliveira/outpost` and `@tgoliveira/outpost/adapters` from that install. A direct import of `dist/` is a build check, not an install check.
4. For a permanent provider error, compare the source test with the installed package. Record `instanceof` across the two entries and the resulting outbox state.

Do not `npm publish`. A consumer `tsc` that mentions `Buffer` needs `@types/node`. That is a known typecheck gap, not a failed runtime import.

`npm run audit:security` is expected to fail until the zod advisory is accepted or the dependency changes. Report the exit code. Do not treat a failed audit as a pass.
