# Outpost MCP

See [owner mail over local MCP](project-mail.md) for the dedicated project client. The remaining sections describe the separate experimental transport.

## Synthetic MCP adapter

Run `node --test apps/mcp/index.test.mjs` on Node 26 from the checkout.
This opt-in experiment follows the [tool contract](../../docs/discovery/OUTPOST-DISC-001/MCP-SPEC.md)
and [2026-07-28 transport bindings](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports).
It opens no listener and does not alter the standalone package or its two existing tools.

A trusted test host creates `createMcp({ authenticate, execute, endpoint, origins })`.
Use `serveLocal(server, input, output)` with isolated streams. Without an exact HTTPS
endpoint ending in /mcp, `server.fetch(request)` returns 404. The HTTP fixture accepts
JSON replies to POST only. It requires an exact Host and allowed Origin or an
authenticated non-browser identity. No cookies, session continuity or CORS grants.

- `authenticate({ transport })` resolves an active bound principal on each local
  call. HTTP supplies `authorization` and `resource` too. The host must verify tokens,
  audience, expiry, client, binding, revocation and namespace. Return null
  on failure. Supply a scopes array and explicit direct, dlq and nonBrowser booleans.
- `execute(principal, name, args)` must delegate to the same authorized application
  command as REST. The host owns resource checks, verified destinations and occurrence,
  content restrictions, quota, replay, sealed approval, dispatch reauthorization and
  durable evidence. Return a plain structured result per the pinned document.
  Never pass credentials to the command. Only connect synthetic fixtures.
- Review the schema subset and grants before updating the digest in schema.mjs.
  Changes to the discovery JSON fail module loading until reviewed.

## Machine-to-machine boundary

Use [machineMcp](server.mjs) behind a trusted TLS listener. It constructs the [Secure Auth authority](../server/src/mcp-auth.ts) and verifies the key for every request. Configure the client through [Server administration](../server/portal/README.md). Store the once-visible credential in the calling host secret store. Only that host injects the Authorization Bearer header. Never expose credentials to tools, prompts, source files, URLs or logs. Browser origins and cookies are rejected.

The trusted deployment supplies the canonical endpoint, verified network source, bounded source limiter, verifier config, binding pool and resources callback. The callback receives the transaction and verified principal. It must resolve only authorized templates, explicit direct and DLQ capabilities, trusted occurrence, sender, destination MACs and review authorization for that principal. A machine scope alone cannot grant arbitrary addressing, a route or approval. Status is creator-only. Metrics are project-wide. A key cannot provide a namespace. Human review and reauthorization run outside model control.

[Isolated tests](../../docs/discovery/OUTPOST-DISC-001/G8-STATUS.md) exercise SDK calls and published API keys separately. External listening, application policy provisioning and production grants remain disabled.
