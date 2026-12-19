# G10 · Conditional extensions

Closed by owner decision after [G9 closure](G9-STATUS.md). All four evaluations ran offline with authorized synthetic inputs. The recorded recommendations keep publisher federation, advanced MCP, all four new channels and release automation deferred. Inline templates are declined. Each future adoption requires a separate decision and explicit approval. Neither a successful test nor closing this milestone authorizes a rollout. The existing G9 release and recovery exceptions remain open.

|Story|Outcome|Decision for review|
|---|---|---|
|B41 · T41|[3 publisher federation tests](../../../apps/server/evaluations/oidc/README.md). Wrong key, repository, ref and expiration denied. Concurrent checks for the same issuer and identifier returned one decision and 31 denials.|ADR-023 defers federation. One SQLite connection cannot prove exclusion across replicas.|
|B42 · T42|[1 receipt comparison](../../../apps/server/evaluations/inline/inline.test.mjs). Equivalent compact UTF-8 JSON bodies used 148 bytes raw, 184 registered and 464 with an inline manifest. The Server parser accepted A and B and rejected both the proposed inline kind and an embedded manifest.|ADR-024 declines inline. One fixture measures payload only. No sandbox, execution speed, scan cost or production benefit is claimed.|
|B43 · T43|[12 policy tests](../../../apps/server/evaluations/channels/README.md). Four channel models rejected cross-channel consent, mismatched project or destination, revoked clients, expired consent, suppression and unsupported versions.|ADR-025 through ADR-029 defer advanced tools and each channel separately. These are trusted synthetic facts without a live verifier, provider or actual dispatch.|
|B44 · T44|[20 release tests](../../../apps/showcase/evaluations/README.md). Two hostile events and one manual replay yielded one in-memory draft for one content path. Zero publication. Untrusted changelog text had no effect.|ADR-030 defers the writer. Evidence and uniqueness remain local to one simulation.|

## Reproduce

Use Node 26.14.0 with the Server lockfile installed. Run from the repository root.

```sh
node --test apps/server/evaluations/*/*.test.mjs apps/showcase/evaluations/*.test.mjs
node apps/server/compatibility/wire.mjs
```

The independent technical reviewer reran the initial 35 tests and identified loose boolean checks and missing evidence handling. The revision rejects string permissions, absent exports and missing WEB results. All 36 tests passed after the fix. The wire check still reports the G6 template proof headers relative to G2. Standalone source and the reviewed G8 contracts remain unchanged.

See [the proposed decisions](ADRS.md). No new tool, channel, grant, credential, publishing job or production deployment was created. The approved synthetic data exception covers these evaluations only within the 44-story roadmap. Production readiness and independent recovery require separate evidence.
