Suppose an agent has finished a deployment review. You want the report in your inbox. The agent needs a way to submit the text, but it has no reason to hold your mail provider key or choose a new sender.

Outpost supports two local Model Context Protocol integrations. The right choice depends on whether your application owns the action or a private Server project owns delivery.

## Let an application resolve the details

The optional Standalone launcher runs over stdio with a trusted host module. Give the agent a reference to an approved business action. The host resolves the tenant, recipient and content. The agent can request the action and inspect its status.

An application can also save an encrypted copy in its own inbox. Keep the opening key with the authorized reader. The local MCP process has no need for it.

## Use a dedicated project for a personal report

The private Server mail client also runs over stdio. It uses a dedicated Secure Auth machine key kept in the host’s secret store. The configured recipient is the verified owner. The application chooses the sender through its project policy.

Configure the host to request approval on every invocation. The adapter does not display an approval dialog itself. Read the proposed subject, destination and text before approving. A report can contain sensitive details even when it uses a safe template.

The client accepts constrained plain text. The relay escapes the content, renders the Outpost HTML template and keeps a plain-text alternative. The agent cannot supply arbitrary markup, attach files or switch projects.

## Keep the same key on retry

Give each report a stable event key and a short expiry. If the request times out, retry the same occurrence with the original key. A new key can turn a retry into a second email.

Check the receipt and the signed delivery event separately. The receipt tells you the queue accepted the report. The delivery event tells you the receiving server accepted it. Neither proves the owner read it.

[Compare the MCP tools](/agents)
