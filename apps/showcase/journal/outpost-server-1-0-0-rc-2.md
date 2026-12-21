On a quiet day, our hosted Worker ran 1,440 times. We saw no new project messages that day. A local replay showed that each empty run made four database calls. Even a fast query every minute can keep a database awake all night.

We could have run the job less often. But imagine requesting a password reset just after a sweep. If the normal signal failed, a fifteen-minute wait could outlast the link itself.

## Two chances to start delivery

Outpost Server 1.0.0-rc.2 keeps the immediate signal. The change is how we recover if the Server stops between committing the message and waking the Worker.

1. The Server writes the encrypted message in a PostgreSQL transaction. Before committing, it asks Vercel Queues to schedule a check ten seconds later. The check carries only an opaque ID and a signature.
2. Once the queue confirms the check, the Server commits and immediately signals the Worker. Normal delivery has no ten-second wait.
3. When the check arrives, the Server looks up the message. If the transaction is still open, the check retries. A rollback leaves nothing to send. Completed work needs no further action. Pending work gets another Worker signal.

Both signals use the same database lease. The Service Vault still authorizes each opening. If the provider may already have accepted the email, Outpost holds the uncertain attempt for review instead of sending a second copy blindly.

There is a trade-off. If the queue cannot confirm the check, the Server rolls back the new message and returns HTTP 503. Clients should retry with the same idempotency key.

## The email we deliberately interrupted

For one production test, we withheld the immediate signal. The Worker claimed the message almost two seconds before the old cron ran. We recorded one provider receipt and a delivery event 16.842 seconds after row creation. That timing includes the deliberate recovery delay. It tells us how this failure played out, not how long a typical email takes.

We then removed the minute job. Neon reported that the production database had suspended automatically.

## What could that save?

At 0.25 compute units and $0.106 per compute-unit hour, staying awake for 30 days costs $19.08 in compute. We replayed a day of other application traffic and modeled 174 additional messages per month. With a five-minute idle window, the estimate fell to **$7.15 per month**. Using the longer 465-second gap observed during the rollout gave **$10.34**.

These are projections for database compute alone. Other applications share the database, and queue operations, functions and network traffic also affect the bill. We need comparable traffic over a full week to measure the savings.

## Before you upgrade

Keep your scheduler running until you have verified recovery and drained older work. Monitor failed callbacks and the age of pending messages. Outpost Standalone keeps its existing worker schedule.

Read the [release notes](https://github.com/tgoliveira11/outpost/releases/tag/server-v1.0.0-rc.2) and the [production runbook](https://github.com/tgoliveira11/outpost/blob/server-v1.0.0-rc.2/docs/idle/production.md) for the migration and rollback steps.
