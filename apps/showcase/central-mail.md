# PostForge central identity mail

The only supported publisher build uses central mail. The portal requires proven Service Vault recovery, owner passkey authorization, a project-scoped Server key, an operational encrypted queue and an independently verified delivery path before cutover. Build this profile from a clean checkout in this directory using Node 26.

```sh
node --test identity-intent.test.mjs
node assemble.mjs --portal --server-mail
cd .server-portal
npm ci --ignore-scripts
npm run typecheck
npm run build
node check-routes.mjs
```

Production requires EMAIL_PROVIDER=outpost-server, a sensitive credential for the selected mode, and the existing canonical origin, ADMIN_EMAIL and publisher configuration. Do not provide Server or Worker secrets to this app. Keep the key out of development and previews. Drain and reconcile the prior editorial queue before switching. Remove direct transport credentials from the candidate and preserve an approved rollback deployment with its original configuration. The generated candidate has no Outpost cron route or schedule.

[Server mail](server-mail.ts) checks the active invited publisher in PostForge. Only verification can address an unverified invited account. [Intent mapping](identity-intent.ts) supports the pinned Secure Auth 0.15.0 verification, password reset and four account notices. Magic-link login and arbitrary mail are unsupported. The showcase submits the intent kind and optional canonical 32-byte token to the fixed HTTPS Server endpoint. It omits From so the Server resolves the project default at admission. [Manage senders](https://outpost-server.vercel.app/admin/senders) requires a recent MFA session. Choose a verified domain and a default sender supported by the project’s sending key. Account notices work with custom From disabled. The legacy enqueue helper accepts an explicit sender for callers authorized by the Server policy. Project mode restricts the publisher to the configured default. Neither recipient, rendered content nor manual validation can be supplied through this adapter. Never log the message, request headers or tokens.

Verification and reset use a deterministic UUIDv8 per token and kind under OUTPOST_EVENT_KEY in project mode or the current credential in legacy mode. Reconcile before rotating this credential. Other notices receive a fresh UUIDv4 per submission. Secure Auth supplies no stable cross-invocation event identifier. Do not automatically resend an ambiguous attempt. Reconcile the Server ledger first. HTTP 202 denotes acceptance only. The project endpoint also returns 200 for a duplicate. Denial or timeout throws without transport fallback. A separately authorized operator must verify the validation message with Server audit, provider receipt and mailbox confirmation before relying on account recovery mail. After approved promotion run `node check-live.mjs` from this directory. On regression stop new submissions, reconcile outstanding messages across both queues and restore the reviewed previous portal without replaying in-flight intents.

The local build, route allowlist and mocked transport tests do not prove live acceptance, key recovery, provider delivery or authenticated account workflows.

## Moving the publisher onto the shared project queue

The unset or `legacy` value of `OUTPOST_SHOWCASE_MODE` selects `/api/showcase-mail` and `OUTPOST_SHOWCASE_SEND_KEY`. Any unknown value fails closed. Configure `project` only on the publisher candidate. The Server accepts the new path only for an enabled project with its own credential. Migration 050 transfers the domain and blocks the legacy sender policy at cutover. Do not replay requests across the boundary.

1. Register `outpost-showcase-v2` with only the account stream and origin `https://outpost.tgoliveira11.tech`. Provision the independent Broker key, recovery verification, Server public key and MAC, sender policy and M2M credential. Keep the current verified domain `outpost.tgoliveira11.tech`. The relay uses its existing dedicated `SHOWCASE_RESEND_KEY`. No Server authentication key is selected.
2. In the editorial database `outpost_showcase`, use a dedicated restricted login `outpost_check_outpost_showcase_v2` and apply [the eligibility function](../server/provenance/showcase-project-source.sql) with the lowercase owner address SHA-256 hex digest. Configure its connection only as `PROJECT_OUTPOST_SHOWCASE_V2_SOURCE_URL` on the Server. Match the publisher ADMIN_EMAIL to SERVER_ADMIN_EMAIL. Validate both positive and negative permissions before promotion.
3. Stage the publisher with `OUTPOST_SERVER_KEY_V2` and an independent, random, stable `OUTPOST_EVENT_KEY` (43–128 base64url characters). Retain the original publisher credential only for rollback. Never transfer NEXTAUTH_SECRET to the Server. The client derives a token digest locally using the pinned Secure Auth format.
4. With PROJECT_MAIL=enabled on the Server, enable the project canary before promoting the matching publisher. Reconcile outstanding legacy delivery attempts before transferring the domain. On `/api/v1/messages` only the authenticated v2 project can submit the six intents. The Server fixes the recipient, renders the reviewed template before sealing and checks publisher eligibility at admission and again through provider acceptance. Verify the account canary, audit and delivery receipt before completing the admin cutover. Keep the legacy ingress disabled.
5. For rollback, pause submissions, stop new project traffic, reconcile the ledger, undo the administrative cutover and restore the legacy publisher deployment before resuming. No automatic fallback exists. Retire obsolete credentials only after closing the rollback window.

### Open tracking

For new HTML account mail, the authenticated Server relay adds one [Outpost pixel](../server/portal/README.md#showcase-opens) after opening the sealed message. The publisher does not supply tracking data. The From address remains noreply@outpost.tgoliveira11.tech. No DNS, link rewriting or Resend tracking changes are required. Delivery events and image requests have different sources.
