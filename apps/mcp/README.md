# Outpost MCP

Queue an explicitly approved transactional email through a pre-provisioned Outpost Server project. This local stdio client exposes one tool, `outpost_send_message`, and opens no network listener. Installing it does not create an account or grant sending access.

Outpost MCP v1.0.0 · [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.tgoliveira11%2Foutpost-mcp/versions/1.0.0) · [npm](https://www.npmjs.com/package/@tgoliveira/outpost-mcp/v/1.0.0) · [Security scan · Grade A by mcprush](https://mcprush.com/thiago-goulart-de-oliveira/outpost-mcp)

The grade applies only to the scanned version of the local MCP client.

## Configure a trusted host

Use Node.js 26 or newer. Configure the host to launch `npx` with arguments `-y` and `@tgoliveira/outpost-mcp@1.0.0`. Require a human confirmation on **every** invocation before enabling the tool. Review the recipient, subject and complete text. The CLI has no approval dialog of its own.

Provide two environment variables from your host secret store. Keep them out of prompts, tool arguments, shell history and committed files.

- `OUTPOST_MCP_KEY` holds the dedicated Secure Auth project key.
- `OUTPOST_MCP_RECIPIENT` holds the project's verified owner address.

The client submits to `https://outpost-server.vercel.app/api/v1/messages`. The Server controls eligibility, sender, limits and HTML rendering. Use plain text. Sender overrides, attachments and arbitrary HTML are unavailable.

## Verify and send

Run `tools/list` to verify the launcher without sending mail. For a user-approved operation provide a stable `idempotencyKey` of 8–128 ASCII letters, digits, underscores or hyphens. The `message` object requires `kind` set to `raw`, `to` matching the configured recipient, `subject`, `text` and a UTC `expiresAt` within the next 15 minutes.

A receipt confirms queue admission or deduplication. Check the Outpost ledger and provider events for delivery. If the outcome is uncertain, reconcile the ledger before retrying with the same key. Revoke the key immediately on suspected exposure.
