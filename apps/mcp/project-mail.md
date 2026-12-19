# Owner mail over local MCP

The trusted client runs `node apps/mcp/project-mail.mjs` from the checkout with Node 26 and the existing MCP SDK. The local process exposes one tool over stdio and opens no port. Give this process only the dedicated Secure Auth project key in OUTPOST_MCP_KEY and the verified owner address in OUTPOST_MCP_RECIPIENT. Use the host secret store. Never put the key in tool arguments, prompts, command history or a committed configuration.

Configure the trusted host to require an explicit human approval on every invocation. Disable automatic approvals for this tool. The adapter itself has no interactive confirmation prompt. The tool accepts a subset of the raw message contract. Provide a stable idempotencyKey of 8 to 128 ASCII letters, digits, underscores or hyphens and a message containing kind raw, to, subject, text and expiresAt in UTC within 15 minutes. Use plain text without email addresses, embedded markup or third-party URLs. The only allowed web origin is https://outpost.tgoliveira11.tech. Caller-supplied HTML, attachments, sender overrides, scheduling, credentials and project selectors are unavailable. The tool calls the pinned Server endpoint with an MCP client marker and a bearer key. The marker identifies the transport but grants no permissions. A receipt indicates queue admission or deduplication. Check the Server ledger and signed provider events for delivery. Do not issue a new occurrence key after an ambiguous response.

The relay renders the [Outpost template](../showcase/mail/render.mjs) after verifying the decrypted message. It escapes the subject and body, preserves line breaks and sends the approved text as the plain-text alternative. Open tracking is a Resend domain setting shared with other senders on the domain. Keep click tracking off. An opened webhook records a pixel request, which may come from an image proxy. Image blocking can prevent that event.

## Deployment

1. Complete the showcase handover. Confirm mail.tgoliveira11.tech remains verified and unused by the old publisher. Preserve the Server identity sender and its DNS records.
2. Create the isolated outpost-mcp draft with origin https://outpost.tgoliveira11.tech. Follow [project recovery](../server/provenance/provision.md). Bind the recovered public key after publishing the pinned services.
3. The operator transfers only the verified mail.tgoliveira11.tech registration from the old outpost-showcase namespace to this draft after checking the original sender, the completed handover and the scope of the existing Resend key. Abort on conflicting ownership or a pending rollback. Select mail.tgoliveira11.tech and mcp@mail.tgoliveira11.tech in Senders. Disable both custom From and Reply-To. Only the Server uses the existing Resend credential for this domain.
4. Use Machine keys for this project to issue a messages:send key for the trusted local host. Enable only the verified account canary. The Server checks the owner account and fixed sender on this path. Keep the experimental remote MCP grants separate.
5. To stop access, suspend the project and revoke the key. Reconcile outstanding work before rotating credentials or moving domains.

Run `node --test apps/mcp/*.test.mjs` to check the isolated transport and receipt projection. Listing tools exercises the SDK without delivering a message.

## Codex on macOS

The installed owner host is registered as `outpost-mail`. Its allowlist contains only `outpost_send_message`. The per-tool approval mode is `prompt`. The local installation adds a separate native confirmation before the HTTP request. Review the destination, subject and complete text, then choose **Send once**. Cancellation, a failed prompt or a 90-second timeout prevents submission. The SDK entry point in this repository alone does not implement the macOS prompt.

The host runs a bundled snapshot of the adapter and reads its machine key from the macOS Keychain at startup. It passes the key to the child process in memory through its environment. The Codex configuration contains only the launcher path and policy. Do not store the key in TOML. The storage helper only creates a new item. For rotation, stop the host, remove the prior local item, store the replacement and restart. Confirm access before revoking the old Server key. Updating the checkout does not refresh the installed bundle. Preserve the native confirmation when rebuilding it.

For incident response, suspend the project and revoke the affected credential in the Server first. Then stop the host, remove its Keychain item and check the ledger for pending work. A successful tools/list call proves discovery only. An end-to-end test requires explicit confirmation, a queue receipt and provider evidence.
