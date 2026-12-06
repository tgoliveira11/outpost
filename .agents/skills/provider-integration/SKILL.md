---
name: provider-integration
description: Email provider and webhook work in Outpost. Use when editing Resend, SMTP, webhook ingest, or adding a provider behind the EmailProvider port.
---

# Providers

Implement `EmailProvider` in `src/ports/email-provider.ts` and pass it in `providers`. Do not branch the core on a vendor name except where the port already returns a provider id.

Resend: HTTP via `fetch`, no SDK. `Idempotency-Key` is the message id. Webhooks use the Svix signature and `webhookSecret`. A 409 from Resend throws `ProviderError.permanent`. Dispatch dead-letters that pair on the first attempt. Classification matches `errorClass` with `code`. Class identity across entries is not required.

SMTP and Mailpit: no webhook and no idempotency key. An accepted message stops at `sent`. A permanent rejection moves the row to `failed` and does not add a suppression.

Ingest verifies the signature. A signed event with no lifecycle effect is acknowledged and not stored. A lifecycle timestamp more than five minutes from the clock is rejected before anything is stored. A repeated provider event does not apply again. If the provider message id is not stored yet, the event is applied once when dispatch stores that id. Suppression runs only with the bounce or complaint transition.

Tests must not send real mail. Stub `fetch` or use `FakeEmailProvider`.

References: `docs/adr/0008-channel-agnostic-core-email-only.md`, `src/adapters/providers/resend.ts`, `src/application/ingest-webhook.ts`.
