# Product backlog

Working list for agents changing this repository. Items are **not** approved
implementations. "Current" is what the code does. "Open" is unresolved work.
Evidence for the discovery pass lives outside this repo. Do not copy secrets
or reproduction steps into git.

Discovery baseline: `7f239002477123ec4c9a50b0a40ada37662c240e`. Re-check `HEAD`
before relying on that SHA.

## Current behavior that is easy to misread

| Topic | Current | Not yet decided |
|---|---|---|
| Delivery | Enqueue is deduped on Postgres. Dispatch can run again after a lost state write, a lease overlap, or an unrecognized provider error. SMTP sends no idempotency key. Resend is given the message id as `Idempotency-Key`. Official Resend docs describe a 24 hour window. That window was not called live. | Whether a second send after a lost write is acceptable. |
| `ProviderError` across entries | `tsup` sets `splitting: false` on separate entries. A permanent error thrown from the adapters bundle is not `instanceof` the core class. Source tests still dead-letter permanent errors. The built and installed package retry them. | How to make every published entry classify the same failure the same way. Sharing one class object is one option, not the requirement. |
| Lease | `updateState` writes by primary key. A lease expiry while the first send is still running can send twice. `SendWorker` can overlap ticks. `RetentionWorker` serializes start/stop. | Lease owner and which transition wins. |
| Transactions | `send()` takes no transaction. The outbox insert and the `enqueued` audit are separate awaits. A caller who builds repositories on one Drizzle transaction can roll a business row and the enqueue back together. | Public API shape. The requirement is atomicity, not a chosen parameter. |
| Encryption | Default mode is `none`. Admin config can store a key. `createOutpost` does not read that override. | Whether the default stays off, and whether overrides load or stop accepting secrets. |
| Webhooks | Signature is checked. A stale timestamp can still verify. Duplicate events append again. An event that arrives before `providerMessageId` is stored is recorded and not applied later. | Freshness window, dedupe, and later reconciliation. |
| Retention | Terminal rows past the window have sealed recipient and body wiped. Subject, metadata, `last_error`, and webhook payloads remain. No region column. | Per-region retention is absent, not approved. |
| Rate limits | In-process buckets when configured. Not shared across processes. | Distributed limits and per-key limits are separate. |
| Telemetry | Default is no-op unless a telemetry adapter is passed. | Docs that say otherwise are drift, not a silent default change. |
| Admin | Host `requireAdmin`. Public router has no admin routes. Overrides persist and do not drive the worker. | Secret storage versus applying non-secret settings. |
| Audit gate | `npm run audit:security` fails on the locked `zod` advisory. Current schemas are objects, not arrays. CI does not run the audit. | Release-gate policy. Do not treat the advisory as a demonstrated product exploit. |
| Package types | Published declarations use `Buffer`. A consumer typecheck needs `@types/node`. | Whether the public types should avoid `Buffer`. |

Phase 2 items in `docs/tdr.md` that are still absent: provider fallback, SES, SendGrid, Postmark, template editor, SPF/DKIM/DMARC tooling, a second transport, cold storage. SMTP and `scheduled_for` already exist. The design record is stale on those two.

## Agent rule

Do not fix this list unless the human asks for a specific item. A source test
passing is not evidence about `dist/` or an installed tarball.
