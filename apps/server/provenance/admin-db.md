# Project administration database

Apply [050.sql](../db/050.sql) in a single transaction after 049 as `neondb_owner` in `outpost_server`. Use the updated admin for full release because the previous release function loses its control-role grant. Installation creates no clients and moves no domains. The schema still reserves the legacy showcase. The administrator API additionally reserves `showcase` and `mlkem`. Every call requires a fresh owner session. Only the pinned operator may create a production draft. The Server must validate MFA, recovered key identity, eligibility source, provider access and runtime configuration. The database cannot verify the Vercel secrets or DNS.

## Operator domain registration

Create the disabled draft in Projects first. Its namespace is created atomically. Verify control of the exact domain in Resend, check the sending key scope, then execute these statements in a single operator transaction as `neondb_owner`. Bind the two parameterized statements separately, using the exact lowercase hostname in `$1` and the slug in `$2`. Expect exactly one row for each query. Roll back otherwise. Treat conflicts or zero rows as a stop condition. Never reassign an existing domain for routine onboarding.

```sql
BEGIN;
SELECT $1::text AS domain,slug FROM project_mail.projects
WHERE slug=$2 AND environment='production' AND NOT enabled FOR UPDATE;
SET LOCAL ROLE op_owner;
INSERT INTO op.sender_domains(domain,namespace_id,verified)
VALUES ($1,$2,true) RETURNING domain,namespace_id;
COMMIT;
```

Use Projects to attach this registration. The Server role has no direct registration writes. Set the default sender in Senders, bind the recovered project key and issue a distinct M2M credential. Keys can be issued before activation. A disabled project cannot obtain a delivery policy.

## Activation

The account canary pins an administrator recipient MAC independently of the historical four-project pilot. The cap is six messages per hour or the configured lower limit. Check a new canary receipt and webhook before authorizing full delivery. The function checks project enrollment, policy, queued or ambiguous work and credential validity. It does not infer delivery from the absence of outstanding work. Full delivery starts at 30 per hour. Review limits after release. Settings replace only the first origin and preserve any additional URLs. Additional streams require a separately provisioned event source and full delivery. Stop deletes short-lived recipient grants. Reconcile outstanding work before resuming. Each write increments the project revision and records an audit action. Never replay an ambiguous send to unblock a revision.

## Showcase handover

Create `outpost-showcase-v2` only when the legacy sender is `noreply@outpost.tgoliveira11.tech` and the policy selects only that verified domain. The draft copies the sender policy. The only temporary exception to exclusive domain ownership permits the replacement to use this exact legacy registration. It does not transfer M2M authority, account eligibility, suppressions, messages or encryption keys. Reconcile suppressions separately before release. Keep the old sender configuration unchanged and avoid dual submission.

Drain legacy work and coordinate the client switch before cutover. The transfer checks for queued and sending rows, existing legacy purpose suppressions, Resend blocks and provider account blocks. Resolve any conflicts without clearing protected records. This check covers records visible during transfer. Monitor later legacy webhook arrivals separately. The cutover transaction moves the domain registration to the live replacement and locks legacy sender changes and policy reads. A database trigger prevents old deployments from inserting or claiming legacy messages after transfer. To reverse it, pause admissions, stop the replacement, reconcile its outstanding work, then request rollback at the new revision. Verify the original sender and route the client back to the previous deployment. Keep the replacement stopped. No old messages are replayed and no secret is copied.

## Local evidence

From `apps/server` run `node provenance/admin-db.mjs` with a locally cached PostgreSQL 16 Alpine image. The disconnected, disposable container loads the Secure Auth schema and relevant migrations. The test uses synthetic fixtures, including an inactive test credential hash. It checks the SQL authority boundary and transitions. It does not contact Neon, Vercel or Resend, run a browser MFA challenge, or demonstrate a production cutover.
