A sign-in notification took almost a minute to arrive. It would have been easy to blame the mail provider. The useful question was how much of that minute passed before the provider even knew about the email.

## Start with three timestamps

The Server stores a creation time when it accepts a message. Resend supplies a sent event and, when the receiving server accepts the message, a delivered event. Match those signed events to the same receipt and project.

- Subtract creation from sent to estimate time spent waiting for and preparing dispatch.
- Subtract sent from delivered to estimate the provider and receiving-server interval.
- Subtract creation from delivered to measure the combined path.

Use event times for this comparison. A webhook that takes another few seconds to reach your endpoint can make delivery look slower if you use the time you processed the callback.

## Wake a worker as soon as the transaction commits

A once-a-minute poll can leave a new notification waiting nearly a full minute. Outpost Server now schedules a short-lived, authenticated wake after a fresh message commits. The Worker asks PostgreSQL for the oldest eligible message. The wake carries no recipient or message body.

The minute cron still runs. Both paths use the same lease. If the wake is lost, the cron can pick up pending work. If a send may already have reached the provider, an operator should check the receipt before considering a replay.

## Read the result carefully

Three earlier PostForge sign-in notices averaged 35.4 seconds from creation to delivery. The first measured notice after the change took 8.817 seconds to reach the sent event and another 1.009 seconds to reach delivery. That makes 9.826 seconds overall.

One observation cannot predict a busy hour. The first interval still bundles queueing, authorization, opening the encrypted message and calling the provider. Measuring those stages separately is the next step before choosing another optimization.

## An open is a different signal

The Outpost and PostForge showcases can record a first image request for an eligible account message. A proxy can fetch the image automatically. A person can also read the entire email with images disabled. Use verified delivery events to investigate transport and treat image loads as a separate diagnostic.

[Explore the provider lifecycle](/providers)
