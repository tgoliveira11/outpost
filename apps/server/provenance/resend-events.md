# Resend event ingestion

The central endpoint is `POST https://outpost-server.vercel.app/api/webhooks/resend`. Configure an independent production signing secret `RESEND_WEBHOOK_SECRET` from this exact webhook. The API sending credential and another webhook's secret cannot verify this endpoint. Deploy [migration 044](../db/044.sql) in one owner transaction after the project's receipt and message tables, prepare the portal runtime including [resend-events.ts](../src/resend-events.ts), and deploy the [route](../portal/app/api/webhooks/resend/route.ts) before activating subscriptions. Keep historical subscriptions for old receipts until the old retry window closes.

The [Resend verification instructions](https://resend.com/docs/webhooks/verify-webhooks-requests) require the raw request bytes. This endpoint authenticates the Svix ID, timestamp and body with HMAC-SHA256, accepts a five-minute signature window and ignores unsupported signed event types. It limits the body to 256 KiB. The route returns 401 for a signature mismatch, 503 for missing configuration or persistence failure, 400 for malformed supported payloads and 204 for committed or ignored callbacks. Do not log the body, signature, secret, headers or customer identifiers.

## Event semantics

Subscribe to sent, scheduled, delivered, delayed, failed, bounced, complained, suppressed, opened and clicked email events as available. Check open and click tracking for the exact sending domain separately. If tracking is off, enabling a webhook subscription alone cannot produce engagement signals. Tracking is a separate privacy decision. An [open](https://resend.com/docs/webhooks/emails/opened) can reflect image loading by software and does not establish that a person read a message. Plain text, image blocking and privacy proxies limit interpretation. Do not infer an open from delivery or silently enable link rewriting on authentication messages.

The pre-existing Server callback adapter accepts only delivered, failed, bounced and complained lifecycle changes. The standalone adapter separately maps opened and explicitly ignores clicked. Neither changes here. This endpoint stores verified facts separately from the canonical dispatch state. It records the event ID, receipt UUID, type, event time, receipt time and identifiers obtained from the Server ledger. It discards the subject, recipient, body, click URL, IP and user agent. Treat these minimized facts as restricted data. A pending event has no customer attribution. Never infer a project from webhook-supplied tags or addresses.

A receipt trigger matches callbacks that arrived early. Identical retries are idempotent and conflicting reuse of an event ID fails closed. A complaint or [permanent bounce](https://resend.com/docs/webhooks/emails/bounced) blocks future sends by project and recipient MAC. The existing showcase additionally receives a purpose suppression. Dispatch must check `op.resend_blocked(namespace_id,recipient_mac)` immediately before reservation. Temporary bounces and engagement signals do not suppress. Project receipts must contain only Resend email UUIDs for this provider account. Before adding a different provider or independent Resend account, partition the endpoint, receipt lookup and event identities accordingly.

## Validation

Run `npm run typecheck` in apps/server. Run `node --test test/resend-events.test.mjs` with PGLITE_MODULE set to the absolute PGlite module path to include the SQL fixture. The fixture exercises single-connection callback order, duplicate IDs, conflicting reuse, project isolation, suppression and engagement. It cannot demonstrate concurrent transactions, production credentials or real tracking settings.

For live validation use an approved Resend redelivery for an existing authorized Server receipt. Confirm the signature is current, the webhook returns 204 and the event count changes once. An unrelated provider message may remain pending. Restrict this check to an operator session, review unmatched events after the agreed retry window and align event cleanup with the approved retention policy. Never replay an email to test a callback.

```sql
SELECT kind, count(*) AS events, count(DISTINCT receipt_id) AS messages
FROM op.resend_events
WHERE namespace_id = op.scope() AND received_at >= now() - interval '24 hours'
GROUP BY kind ORDER BY kind;
```
