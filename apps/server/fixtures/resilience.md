# G8 synthetic resilience checks

From apps/server with Node 26 and PGBIN set to the absolute directory containing initdb and pg_ctl, run
`TMPDIR=/tmp node --test fixtures/resilience.test.mjs`. The G1 harness starts a disposable socket-only PostgreSQL cluster. The relay uses a separate database in that cluster. HTTP listens on ephemeral loopback only.

- T35 kills the HTTP client after Server acceptance commits and before headers return. Advancing the lease deadline allows relay recovery. Two HTTP requests must yield one command, one debit, one message and one settled obligation.
- T37 follows that same message. A fixture poll substitutes for a lost wake. The synthetic provider accepts one submission, then the binding is revoked while the receipt is outstanding. A later callback arrives before receipt persistence. Server reconciliation applies it once and ignores a duplicate.

The harness uses Server acceptance and callback code, with a synthetic HTTP adapter, dispatch poll, binding and signed fake provider. It does not qualify production authorization, scheduling, alert delivery or provider behavior.
