# Contributing — branch, PR, and release workflow

> Rules for humans and AI agents working in this repository. Read this after
> [AGENTS.md](../AGENTS.md) when you are changing Outpost itself (not integrating
> it into another app).

Before starting work, also check:

- [AGENTS.md](../AGENTS.md) — integration mental model and task recipes
- [.cursor/rules/](../.cursor/rules/) — Cursor agent guardrails (if present)
- [docs/publishing.md](./publishing.md) — npm release process (manual only)
- [docs/CURRENT_PRODUCT_SURFACE.md](./CURRENT_PRODUCT_SURFACE.md) — what ships today
- [CHANGELOG.md](../CHANGELOG.md) — user-facing change log

## Branching

- Branch from **`main`** — there is no `develop` branch.
- Use a typed prefix: `feature/`, `fix/`, `docs/`, `chore/`, or `codex/` (e.g.
  `feature/admin-observability`, `fix/redos-email-validation`).
- CI enforces these prefixes on pull requests (see
  [repo-settings.md](./repo-settings.md)).
- **Do not commit directly to `main`** unless the user explicitly asks.
- **Never push to `main`** without explicit user approval.

## Commits

- Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`,
  `fix:`, `docs:`, `chore:`, `refactor:`, `test:`, `ci:`, etc.
- Focus commit messages on **why**, not a file list.
- **Create commits only when the user asks.** Leave work uncommitted otherwise.

## Pre-PR checklist

Before opening a pull request (or when the user asks you to prepare one):

1. `npm run validate` — typecheck, lint, tests (≥90% coverage), build.
2. `npm run audit:security` — core gate:
   `npm audit --omit=dev --audit-level=high`. `high` is the exit threshold.
   It leaves lower severities in the report. A count reads
   `metadata.vulnerabilities` from `npm audit --omit=dev --json`
   ([security.md](./security.md#dependency-audit)). Pull request CI runs this
   gate on Node 20. The production dependency it sees is `zod@4.6.7`.
   Optional peers are outside that command.
   `npm run audit:security:integrations` is the supplementary profile. Pull
   request CI runs it on Node 24. It writes a temporary lock of `zod` and the
   seven optional peers at the exact versions in `package-lock.json`
   (including `@modelcontextprotocol/server@2.4.0`), then
   audits that lock with `--package-lock-only`. It does not materialize
   `node_modules`. The audited reference baseline is `next@16.5.0` and
   `nodemailer@10.6.3`.
   Published peer ranges stay as in `package.json`. The lockfile of each
   application selects the versions that run in that application's production.
3. Update [`CHANGELOG.md`](../CHANGELOG.md) under `## [Unreleased]` for
   user-visible changes (see [Changelog conventions](#changelog-conventions)).
4. Update [`docs/CURRENT_PRODUCT_SURFACE.md`](./CURRENT_PRODUCT_SURFACE.md) when
   exports, HTTP routes, admin pages, or published artifacts change.
5. Update relevant docs (`docs/*.md`, `AGENTS.md`) when behavior or integration
   paths change.
6. Confirm no secrets, credentials, or `.env` files are staged.

## Pull requests

- Open a PR with `gh pr create` **only when the user asks**.
- **Do not merge, approve, or push** without explicit user approval.
- **Squash merge** is preferred when merging.
- After merge (when the user handles it): `git checkout main && git pull`, then
  delete the local feature branch.

## Releases and publishing

**npm publish and GitHub Releases are never automatic.** No push, tag, or
`release` event triggers publication.

To cut a release, a human must explicitly dispatch the
[Publish package to npmjs](https://github.com/tgoliveira11/outpost/actions/workflows/publish.yml)
workflow on `main`. Agents must **not** run this workflow unless the user
explicitly requests it.

Full steps: [publishing.md](./publishing.md).

GitHub-side gates: [repo-settings.md](./repo-settings.md) (branch protection,
`npmjs` environment).

### Release invariant

For every published version **X.Y.Z**:

```
npm @tgoliveira/outpost@X.Y.Z  ⟺  git tag vX.Y.Z  ⟺  GitHub Release vX.Y.Z
```

The publish workflow enforces this. If a run fails mid-flight, re-dispatch on
`main` — recovery mode completes the missing step without bumping the version
again.

## Changelog conventions

[`CHANGELOG.md`](../CHANGELOG.md) follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/).

- All in-flight notes go under `## [Unreleased]`.
- Use subsections: `### Added`, `### Changed`, `### Fixed`, `### Security`,
  `### Removed` — only include sections that have entries.
- Each entry is a `-` bullet; link to docs or source when helpful.
- A `**Breaking:**` marker in Unreleased forces a **major** bump (or **minor**
  while the package is pre-1.0). An `### Added` section with entries forces
  **minor**; otherwise the release script infers **patch**.
- The publish workflow rolls Unreleased into `## [X.Y.Z] - YYYY-MM-DD` and
  writes the version into `package.json`. Do not hand-edit released sections for
  new work — append to Unreleased instead.
