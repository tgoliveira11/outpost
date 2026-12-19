A customer finishes checkout. The order commits. Before the application can call the mail provider, the process exits. When it restarts, where can it find the receipt that still needs to go out?

The best place to start an Outpost integration is the database transaction that makes the order real.

## Keep the intent with the order

In [Standalone](/start), your application owns the PostgreSQL outbox. A Drizzle application can pass `createDrizzleSendScope(tx)` to `sendWithin` inside the transaction that saves the order. The transaction commits both rows together. If it rolls back, a worker cannot pick up a receipt for an order that never existed.

Assign the receipt an event key such as `receipt-order-8421`. Reuse that key when retrying the same request. A separate refund deserves its own key. Avoid customer addresses in keys because those operational fields can remain visible even when the email body is encrypted.

A worker can now claim the saved message independently of the checkout request. It checks suppression before dispatch. If you run several workers, the PostgreSQL adapter uses row locks to let each worker take different work.

## Share the delivery service

Once several applications need sender controls, key rotation and delivery reporting, it can make sense to centralize that responsibility. The private [Outpost Server](/roadmap) gives each connected project a machine credential and sender policy. Its Worker and Service Vault handle the delivery path.

A remote API cannot participate in your local PostgreSQL transaction. For a receipt that must survive a crash before the first API call, save the intent locally alongside the order. Forward it from a relay with the original event key. A timeout leaves the relay free to try again with the same key.

A new submission returns 202 after persistence. A matching duplicate can return 200 with the existing receipt. Either way, keep the receipt for reconciliation. The customer’s receiving server may still be several steps away.

## Choose the operating boundary

Choose Standalone when owning the database transaction, transport and worker is a good fit for your team. Choose a central deployment when several projects benefit from shared delivery operations and can plan for a shared outage.

Run one exercise before going live. Stop your worker in a test environment, save an order, then restart the worker. Trace the order key to the saved message and its provider receipt. That path is what your support team will need when the next customer asks about a missing email.

[Review retry and lease behavior](/reliability)
