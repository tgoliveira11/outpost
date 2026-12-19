A sign-in succeeds. A few seconds later, the user asks where the email went. If four applications each run their own queue, answering that question starts with finding the right database, worker and provider account.

With **Outpost Server 1.0.0-rc.1**, operators can follow a message from one project receipt to a delivery event in a shared service. This is the first release candidate for teams that want to run that service privately.

## What moves to the Server?

The application still decides when to send a notice. It submits the message to `POST /api/v1/messages` with a project credential and an idempotency key for the business event. The Server checks the request against the project's policy and records it in PostgreSQL.

A 202 response means the message is in the queue. If the caller loses that response, it can retry with the same key. The Worker wakes after the database commits. A scheduled poll picks up eligible work if that signal is lost.

The distinction matters during an incident. A queued message is waiting for dispatch. A provider receipt records acceptance for sending. A signed delivery event shows that the receiving mail server accepted it. None of those events proves a person read the email.

## One queue, separate project permissions

Imagine a publishing site and a finance application using the same Server. Each has its own machine credential, permitted senders and quota. The publishing site can supply an approved From address or use its project default. Its credential cannot choose a sender from the finance application.

Administrators use MFA to manage keys and sender policies. The Worker needs a live authorization and a single-use decision from the Service Vault to open an encrypted message. Project-specific ML-KEM-768 envelope encryption protects stored content. The email provider still sees the readable message during delivery.

## What we measured

In two recent tests through the local MCP client, the receiving server accepted the messages **6.168 seconds** and **4.965 seconds** after queue creation. Including the time the API took to admit each request, those intervals were **11.880 seconds** and **10.205 seconds**.

Only one queue-to-delivery measurement met our five-second target. We still need a larger sample across cold starts and sustained traffic, along with recovery exercises and tests of how concurrent projects share capacity. That is why this release carries the RC label.

## Should you switch?

If your application needs to save an order and its email in the same database transaction, [Standalone 2.1.1](/start) remains a good fit. A remote API call cannot join that local transaction. If you operate several applications and want shared administration and delivery reporting, [explore the Server](/roadmap).

Server releases use their own Git tags. This launch leaves Standalone 2.1.1 and the [local MCP client 1.0.0](/agents) unchanged. Existing installations need no migration.

Read the [release notes on GitHub](https://github.com/tgoliveira11/outpost/releases/tag/server-v1.0.0-rc.1) for deployment prerequisites, rollback procedures and the checks still open before a stable release.
