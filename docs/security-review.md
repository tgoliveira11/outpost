# Security review

> Internal security review of `@tgoliveira/outpost`. Scope: the package source
> (`src/`), its dependency tree, and the published artifact. Goal: ensure there
> are no issues exploitable by an attacker. Date: 2026-06-29.

## Summary

| Area | Result |
|---|---|
| Code review (injection, DoS, authz, crypto, secrets) | **2 issues found and fixed** |
| Runtime dependencies (`nodemailer`, `drizzle-orm`) | Historical peer bumps only. The core gate does not install optional peers. Current scope is [Dependency audit](#dependency-audit) below. |
| Dev-tooling dependencies (vitest → vite) | **Upgraded.** The earlier acceptance of the Vite dev-server advisories is retired. See [Dev-tooling dependencies](#dev-tooling-dependencies). |
| Published artifact (`dist/`) | Production closure of the tarball is the shipped `zod` pin. Optional peers are not in that closure. |

The 2026-06-29 review treated `npm audit --omit=dev` as the whole runtime
tree. That command does not install optional peers. A later production-style
install of the six lockfile peers reported `next@16.2.9` (critical),
`nodemailer@9.0.1` (high), and `postcss` and `sharp` (high, via Next). The
reference baseline is now `next@16.5.0` and `nodemailer@10.6.3`. Standing
rules, the JSON count, and the Node 24 profile are in
[security.md](./security.md#dependency-audit).

## Findings (fixed)

### 1. ReDoS in recipient email validation — High (remote DoS) — FIXED

- **Where:** `src/application/pipeline/domain-validation.ts`, `ADDR_RE`.
- **Issue:** the local-part pattern `[^\s@"]+(?:\.[^\s@"]+)*` was ambiguous —
  `.` is a member of `[^\s@"]`, so a run of dot-separated characters with no
  `@` could be partitioned exponentially many ways, causing catastrophic
  backtracking. Measured ~8.5s for a 62-character input.
- **Impact:** the recipient address is attacker-controlled at `outpost.send()`
  (validated synchronously during enqueue). A caller with a `messages:send` key
  could stall the Node event loop, denying service to the whole process.
- **Fix:** the local part is now a single negated class `[^\s@"]+` with no nested
  quantifier. Matching/rejection is linear — sub-millisecond on a 2000-char
  pathological input. Validation semantics are unchanged for real addresses
  (verified against a suite of valid/invalid cases). Regression test added in
  `test/pipeline.test.ts` ("no ReDoS").

### 2. Header-injection guard matched spaces; under-specified — Medium — FIXED

- **Where:** `src/application/pipeline/sanitize.ts`, `assertNoHeaderInjection`.
- **Issue:** the guard rejected any value containing a space, which (a) broke
  ordinary multi-word subjects/recipients and (b) expressed the wrong invariant
  — the real threat is control characters (CR/LF for header injection, NUL for
  truncation), not spaces.
- **Impact:** primarily a correctness/availability bug (legitimate sends
  rejected). The CRLF defense itself was present, so no injection was possible;
  but relying on a coincidentally-broad rule is fragile.
- **Fix:** the guard now scans character codes and rejects all C0 control
  characters (`0x00–0x1F`, including CR, LF, NUL, TAB) and DEL (`0x7F`), while
  allowing every printable character including the space. Regression tests added
  (multi-word subject allowed; CR/LF/NUL/DEL rejected).

### 3. Fragile affected-row counting — Low (latent correctness) — FIXED

- **Where:** `src/adapters/drizzle/repositories.ts`.
- **Issue:** a helper guessed affected-row counts and fell back to the *expected*
  count when a driver didn't expose `rowCount`, so conditional
  `revoke`/`remove`/`delete` could report success on a no-op (e.g. revoking an
  already-revoked key returned `true`).
- **Fix:** switched to portable `.returning()` and count the rows actually
  affected. Covered by the PGlite-backed repository tests.

## Dependency audit

### Optional peers

Consumers load these. Published ranges of the existing peers are unchanged.
`@modelcontextprotocol/server` is the additional exact optional peer `2.4.0`.
The core gate does not install them. On Node 24, `npm run audit:security:integrations` generates a
temporary lock of `zod` and the seven optional peers at the exact versions in
`package-lock.json`, then audits that lock with `--package-lock-only`. It
does not materialize `node_modules`. This review does not record a run of
that script. Each application lockfile selects production versions.

- **`nodemailer`** — published range remains `>=9.0.1`. The audited reference
  pin is `10.6.3`. An install that used `9.0.1` was still reported high.
  Outpost's pipeline rejects CRLF in `To`, `Subject`, and headers and does
  not use the `raw` option or OAuth2. That product limit is separate from
  the peer advisory.
- **`next`** — published range remains `>=14.0.0`. The same six-peer install
  reported `next@16.2.9` as critical, and `postcss` and `sharp` as high
  through Next. The audited reference pin is `next@16.5.0`. Updating only
  Next to that version and Nodemailer to `10.6.3`, with scripts disabled,
  reported zero in every `metadata.vulnerabilities` category, including
  `postcss@8.5.23` and `sharp@0.35.6`. That zero is the baseline for those
  versions.
- **`drizzle-orm` → `>=0.45.2`** — historical range for the SQL-injection
  advisory in `<0.45.2`. Outpost's queries are fully parameterized via the
  Drizzle query builder; the single `sql\`...\`` fragment uses only a column
  reference and a literal constant (no user input). The other peers in
  the current profile are `@opentelemetry/api`, `react`, `react-dom`, and
  `@modelcontextprotocol/server@2.4.0`, at the exact lockfile versions.

### Dev-tooling dependencies

The 2026-06-29 review left the repository's own dev-tree findings in the
vitest → vite chain and accepted them rather than take a Vitest 4 major. That
acceptance is retired. `vitest` and `@vitest/coverage-v8` are pinned at
4.1.12. The lockfile resolves `vite` at 8.4.2, inside Vitest 4's declared
range. Coverage stays on the V8 provider, the same include and exclude lists,
and the 90% thresholds. The `esbuild` override remains `^0.25.0`.
`baseline-browser-mapping` is overridden to 2.11.43, which is inside the range
`next@16.5.0` already allows. A full `npm audit` of this lockfile, including
the dev tree, reports no known findings. These packages stay
`devDependencies`; the published tarball still ships `dist/` and does not
install them for consumers.

> Core gate, exit code only: `npm audit --omit=dev --audit-level=high`.
> `high` does not drop lower severities from the report. Count with
> `npm audit --omit=dev --json` and `metadata.vulnerabilities`. Optional
> peers are outside that command. The supplementary profile is
> `npm run audit:security:integrations` on Node 24: a temporary lock of
> `zod` and the seven optional peers, including
> `@modelcontextprotocol/server@2.4.0`, audited with `--package-lock-only`,
> without materializing `node_modules`.

## Areas reviewed and found sound

- **Authentication** (`src/application/authenticate.ts`): keys are opaque
  256-bit secrets; only a SHA-256 hash is stored; expiry and revocation are
  enforced on every request (no caching). Scope checks enforce least privilege.
- **Webhook verification** (`src/adapters/providers/resend.ts`): Svix signatures
  are verified over the raw body with a constant-time comparison
  (`timingSafeEqual`) before any payload is trusted. *Low-severity note:* there
  is no timestamp-freshness check, so a captured signed webhook could be
  replayed; worst case is re-applying an idempotent state transition or
  re-suppressing an already-bounced address. Tracked as a hardening item
  (optional tolerance window); not currently exploitable for escalation.
- **SQL injection:** none — all queries are parameterized via Drizzle.
- **Crypto** (`src/adapters/crypto/`): vetted primitives only (AES-256-GCM,
  RSA-OAEP, HMAC-SHA256); no hand-rolled crypto; the asymmetric seal/open split
  is enforced in the type system (the web tier physically cannot decrypt).
- **Secret handling:** API-key plaintext is shown once and never logged; private
  keys and key hashes never appear in logs, audit details, or error responses.
  HTTP errors map to status codes without leaking internals (generic 500).
- **Dangerous sinks:** no `eval`, `Function`, `child_process`, or dynamic
  `require` of user input anywhere in `src/`.

## Methodology

- Manual code review of all input-handling, crypto, auth, and persistence paths.
- Targeted ReDoS probing of user-input regexes (measured backtracking time).
- `grep` sweeps for dangerous sinks, raw SQL, and secret logging.
- `npm audit` of the full dev tree and of `npm audit --omit=dev`, with
  per-advisory reachability for findings in those trees. `--omit=dev` did
  not install optional peers. A count is `metadata.vulnerabilities` from
  `--json`. `--audit-level=high` sets the exit code and does not filter
  that object.
- 107 automated tests, including regression tests for both fixed issues.

For the standing security model (encryption, key management, PII), see
[security.md](./security.md). To report a vulnerability, see
[../SECURITY.md](../SECURITY.md).
