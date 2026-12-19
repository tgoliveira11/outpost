# Showcase first-open database contract

Apply [051.sql](../db/051.sql) as `neondb_owner` in one transaction after migration 050. It does not backfill messages or change other projects' tracking. Only the control connection receives execute privileges on the three project functions. No application role receives direct access to the tracking table.

- Call `project_mail.track_prepare(mid,ticket,digest)` immediately after a successful reserve on the same connection and in the same top-level transaction. Commit both before the provider request. The attempted account message must belong to `outpost-showcase-v2`, match the unexpired binding and have been written by that transaction. The Server generates a fresh unpredictable token and passes only its lowercase SHA-256 hex digest. Never place tokens or tracking URLs in logs or query arguments. Do not retry delivery after an ambiguous attempt.
- `project_mail.track_open(digest)` records only the first observation. A provider can fetch an image before its receipt is committed. Both attempted and sent rows qualify. Held attempts remain hidden. Invalid, unknown, expired and repeated digests leave the timestamp unchanged. Return the same HTTP response regardless of the result.
- `project_mail.track_report(actor,sid)` requires the project owner and fresh MFA session through the existing guard. It returns the ten newest tracked, sent account messages with receipts. Each entry contains only the ID, creation time, first observed open and earliest matched Resend delivery event. Missing timestamps are null. An image request can come from a proxy or scanner. It does not prove a person read the email. A missing request does not prove the opposite.

The observation and reporting window ends 720 hours after message creation. Each successful preparation and each scheduled `op.purge_project_mail()` invocation deletes up to 500 expired rows with nonblocking row locks. Keep the retention job running even without traffic. Deletion can lag the deadline until a batch runs. Receipt, queue and provider event retention remain independent.

Run `node provenance/open-tracking-db.mjs` from `apps/server` with the local PostgreSQL 16 Alpine Docker image. The test uses disconnected, temporary PostgreSQL and synthetic fixtures. It exercises the SQL contract and permissions. It does not verify the HTTP pixel, a real mailbox, or a live provider webhook.

## PostForge showcase

Apply [052.sql](../db/052.sql) in one owner transaction after 051. Existing rows remain scoped to Outpost. Only the PostForge showcase calls the overloads with a leading namespace argument, fixed by the Server to `postforge-showcase`. The original calls continue to use only `outpost-showcase-v2`. A digest for one cannot register an observation in the other. Each report checks ownership and MFA for its own namespace and limits results independently.

Use `track_prepare(ns,mid,ticket,digest)`, `track_open(ns,digest)` and `track_report(ns,actor,sid)` in the `project_mail` schema. The Server reserves before establishing a tracking savepoint. A preparation failure can roll back to that savepoint and commit the original reserve for delivery without a pixel. Never perform another reserve to add tracking. Neither project can invoke the private shared helpers via its control connection.

The same test command upgrades a populated 051 database and verifies both reports, rejection of cross-project preparations, isolation of first opens in both directions, replay, savepoint recovery and shared expiry.
