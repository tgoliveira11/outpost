---
name: secure-development
description: Security and privacy constraints for Outpost changes. Use for encryption, HMAC, admin secrets, retention, API keys, webhook trust, and dependency audit.
---

# Secure changes

Recipient and body are sealed. The recipient HMAC is for lookup, not for showing the address. Subject, metadata, and `last_error` are stored in the clear and survive redaction. Say so when a change touches them.

Default encryption is `{ mode: "none" }`. Do not flip that default, and do not persist provider or encryption secrets in admin overrides, unless the human asked. Overrides that are stored are not loaded by `createOutpost`.

API keys are shown once. Only a hash is stored. Admin routes depend on the host `requireAdmin`. The public `OutpostRouter` has no admin route.

Webhook trust is the provider signature. Do not add a bearer token and call that the trust boundary. Do not log raw bodies or secrets.

`npm run audit:security` checks shipped dependencies and is part of pull request CI. The shipped `zod` dependency is 4.6.7. Do not paste exploit input into the repo. Do not downgrade it below that release in an unrelated change.

Keep discovery evidence and credentials outside git. References: `docs/security.md`, `docs/adr/0005-encryption-at-rest-not-e2e.md`, `docs/adr/0006-recipient-encrypted-plus-hmac.md`, `docs/adr/0007-retention-redact-keep-audit.md`.
