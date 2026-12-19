# Outpost MCP Registry release

Version 1.0.0 was published to [npm](https://www.npmjs.com/package/@tgoliveira/outpost-mcp/v/1.0.0). Public read-back verified package integrity and the [active registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.tgoliveira11%2Foutpost-mcp/versions/1.0.0).

The [release manifest](server.json) follows the [official MCP Registry package format](https://modelcontextprotocol.io/registry/package-types). ZeroCost lists a remote Streamable HTTP service. Outpost distributes a local stdio executable for a pre-provisioned restricted project. The hosted messages API accepts authenticated project requests and cannot serve MCP clients directly. Keep the root SDK, the experimental adapter and the private host launcher out of this package.

## Release checks

1. Review [the operator prerequisites](../../apps/mcp/project-mail.md). A public client grants no account or credentials. Require per-call host confirmation. Never bundle the owner configuration.
2. Confirm that the manifest name equals the npm package's mcpName and both versions match the server handshake. Validate against the schema URL in the manifest. Run `node --test apps/mcp/*.test.mjs` on Node 26.
3. From apps/mcp run `npm pack --ignore-scripts` in a clean checkout with a temporary pack destination. Inspect the resulting archive for exactly the license, README, package metadata and project-mail source. Install that archive in an empty temporary directory with scripts disabled. Initialize the installed executable over stdio with synthetic credentials and list tools. Expect only outpost_send_message. Never invoke it for a publication check.
4. With explicit release approval, authenticate as a publisher for the tgoliveira npm scope. Publish the reviewed client tarball with public access separately from the root SDK. Confirm the exact public version, integrity and mcpName before proceeding.
5. Authenticate the [official publisher](https://modelcontextprotocol.io/registry/quickstart) as the GitHub namespace owner and publish only the reviewed server.json from this directory. Keep login files outside the checkout. Confirm the [exact public record](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.tgoliveira11%2Foutpost-mcp/versions/1.0.0) matches. After an uncertain response read the record before any retry. Record downstream directory visibility separately. A Glama import is independent of Registry publication.

A local package build, an approved PR and a successful production delivery each leave Registry publication unconfirmed until public read-back succeeds.
