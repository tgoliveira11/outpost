# Outpost agent stdio

Standalone MCP server for a trusted Outpost host. This package speaks JSON-RPC
on stdio only. It does not listen on a network port, does not send mail, does
not open a database, and does not execute a shell from a tool.

Stdio is a trusted-host boundary. The process that launches this CLI and the
host module it loads can read the conversation and the tool results. Do not
point `--host-module` at an untrusted file. The domain owner supplies a host
module that is already bound to the principal. The model cannot pass tenant,
actor, recipient, template, subject, body, transport, or secrets.

An inbox body stored by that host is an authenticated envelope. The stdio
process may hold the seal key and must not hold the open key. Reading the
inbox is a separate trusted host. Email `{ mode: "none" }` is unchanged.
The host passes `createOutpost`'s resolved retention policy. `inboxTtlDays`
defaults to 30 and applies to new inbox rows only. A backup taken before
redaction can still hold the envelope. This package does not ship a production host. A host that
uses a shared database supplies `recipientHmacKey` from its secret manager and
sets encryption itself. `send()` cannot set `outpostManagedEmail`; the host
passes the action id it just created to `sendWithin` as `managedActionId`.

## Launch

From a published install, Node.js 20 or newer:

```bash
npm i @tgoliveira/outpost @modelcontextprotocol/server@2.4.0
outpost-agent-mcp --host-module "$PWD/host.mjs"
```

The SDK is an optional peer. `npm i @tgoliveira/outpost` alone does not
install it, and the bin then exits with that install command. From this
repository the same file is:

```bash
node agent-mcp/cli.mjs \
  --host-module "$PWD/host.mjs"
```

`--host-module` is required, must be absolute, and is read only from the
process arguments at launch. Tool arguments cannot choose a module. The file
must default-export an async factory:

```js
export default async function createHost() {
  return {
    async requestAction({ action, reference }) {
      return { id: "<uuid>", state: "queued", channel: "email" };
      // early refusal may omit id and channel:
      // return { state: "refused", reason: "policy_refused" };
    },
    async getActionStatus({ id }) {
      return null; // unknown id
    },
    async close() {},
  };
}
```

`close` is optional. The factory's return value is the whole authority
boundary. Do not read ambient credentials inside the MCP process.

## Tools

Exactly two tools are registered.

### `outpost_request_action`

Arguments, strict object, no extra keys:

| Field | Rule |
| --- | --- |
| `action` | ASCII identifier, 1–64 chars, `[A-Za-z0-9][A-Za-z0-9._:-]*` |
| `reference` | Same identifier rule. Opaque key, not message content. |

### `outpost_action_status`

| Field | Rule |
| --- | --- |
| `id` | Lowercase UUID `8-4-4-4-12` |

## Results

Success JSON is only these fields:

| Field | When |
| --- | --- |
| `id` | Lowercase UUID. Required for every persisted action. Omitted only for early `refused` or `unavailable`. A present id that is not a UUID is not copied. |
| `state` | One of `queued`, `unavailable`, `refused`, `accepted`, `acceptance_unknown`, `available`, `read`, `delivered`, `failed`. `accepted` means the provider accepted the action. `available` means the internal inbox holds it. |
| `reason` | Only an allowlisted machine code: `not_allowed`, `scope_denied`, `actor_revoked`, `policy_refused`, `eligibility_unavailable`, `catalog_unavailable`, `suppressed`, `acceptance_uncertain`, `provider_permanent`, `provider_transient`, `retries_exhausted`, `handler_failed`, `conflict`, `store_unavailable`, `rate_limited`. |
| `channel` | `email` or `inbox`. Required except on early `refused` or `unavailable`, which may omit it. |

The host, not this slice, maps core results onto that set. In particular the
root adapter maps committed to `available` and ambiguous provider acceptance
to `acceptance_unknown`. Legacy lifecycle names and any other host field are
not forwarded. A reason or channel outside the allowlist is omitted. If that
omission leaves a persisted action without `id` or `channel`, or the state is
not canonical, the tool returns `{"error":"unavailable"}` with `isError: true`.
Thrown host errors use that same body. Exception text is not forwarded.

Unknown status (`getActionStatus` returns `null`) is
`{"result":"not_found"}`. That body does not vary and does not include a
server detail.

Arguments are checked with Zod 4 `.strict()` before the handler runs. An
unknown key, a non-identifier, or a non-UUID is a tool error (`isError: true`)
from that check. The handler does not run, so a rejected call cannot reach
the host. The text of that error is the schema validator's message.

`serveStdio` from `@modelcontextprotocol/server/stdio` owns the process
stdio. Its default `legacy: "serve"` accepts a 2025-era opening and a
current opening on the same factory (legacy-compatible negotiation). This
slice does not pass `legacy: "reject"`.

Stdout is reserved for JSON-RPC. Usage and load failures go to stderr.

## Dependency pins

- `@modelcontextprotocol/server` 2.4.0 (`serveStdio`, legacy-compatible stdio negotiation)
- `@modelcontextprotocol/client` 2.4.0 (tests only)
- `zod` 4.6.7
- Node.js `>=20`

No provider SDK is loaded here.

## Test

`npm test` spawns this CLI with the official client and
`test/fixtures/synthetic-host.mjs`. That host is in-memory. It is not a
database round trip and it does not call a mail API.

`npm run test:outpost` is a separate end-to-end check. It uses a synthetic
catalog, a local fake transport, and a temporary database directory. It is
not a production host configuration.
