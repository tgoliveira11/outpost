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

Production requires EMAIL_PROVIDER=outpost-server, a sensitive OUTPOST_SHOWCASE_SEND_KEY scoped to the showcase alone, and the existing canonical origin, ADMIN_EMAIL and publisher configuration. Do not provide Server or Worker secrets to this app. Keep the key out of development and previews. Drain and reconcile the prior editorial queue before switching. Remove direct transport credentials from the candidate and preserve an approved rollback deployment with its original configuration. The generated candidate has no Outpost cron route or schedule.

[Server mail](server-mail.ts) checks the active invited publisher in PostForge. Only verification can address an unverified invited account. [Intent mapping](identity-intent.ts) supports the pinned Secure Auth 0.15.0 verification, password reset and four account notices. Magic-link login and arbitrary mail are unsupported. The showcase submits the intent kind and optional canonical 32-byte token to the fixed HTTPS Server endpoint. It omits From so the Server resolves the project default at admission. [Manage senders](https://outpost-server.vercel.app/admin/senders) requires a recent MFA session. Choose a verified domain and a default sender supported by the project’s sending key. Account notices work with custom From disabled. The enqueue helper still accepts an explicit sender for callers authorized by the Server policy. Neither recipient, rendered content nor manual validation can be supplied through this adapter. Never log the message, request headers or tokens.

Verification and reset use a deterministic UUIDv8 per token and kind under the current project credential. Reconcile before rotating this credential. Other notices receive a fresh UUIDv4 per submission. Secure Auth supplies no stable cross-invocation event identifier. Do not automatically resend an ambiguous attempt. Reconcile the Server ledger first. HTTP 202 denotes acceptance only. Denial or timeout throws without transport fallback. A separately authorized operator must verify the validation message with Server audit, provider receipt and mailbox confirmation before relying on account recovery mail. After approved promotion run `node check-live.mjs` from this directory. On regression stop new submissions, reconcile outstanding messages across both queues and restore the reviewed previous portal without replaying in-flight intents.

The local build, route allowlist and mocked transport tests do not prove live acceptance, key recovery, provider delivery or authenticated account workflows.
