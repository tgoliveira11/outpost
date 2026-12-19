# Outpost Client · B18 private candidate

The package exports `createClient({origin, credential, fetch?})` for trusted Fetch runtimes. Use a canonical HTTPS origin and a server-side credential supplier. The supplied transport must enforce TLS, honor the abort signal and leave redirects unfollowed. Keep credentials and payloads out of logs. No browser use or package publication is approved.

- `sendMessage(input, {idempotencyKey, correlationId?, signal?})` accepts a raw or registered request object or the relay's exact UTF-8 JSON string. Retain the exact string and business key across invocations. The Server enforces body, sender and recipient policy.
- `getMessage(messageId, {correlationId?, signal?})` returns state and identifiers. `requestReplay(messageId, {idempotencyKey, correlationId?, signal?})` sends an empty POST. The Server must independently grant replay through a trusted operator workflow.
- Writes return a queued or duplicate receipt. Treat `ClientError.outcomeUnknown` as requiring reconciliation with the same key before any replacement operation. Cancellation stops local waiting. A server commit may still succeed.
- The SDK allows three attempts within five seconds, each capped at 1.5 seconds including credential lookup. Only timeouts, transport errors, 408, 429 and 502–504 retry. Backoff uses full jitter with 100 and 200 ms ceilings. A longer Retry-After takes precedence or returns to the caller via `retryAfterMs`. No local fallback or provider dependency.
- Registered requests specify kind template, an exact id, version, locale and string vars. The Server resolves the approved digest. Never send an alias or raw content overrides. Registry publication remains separate.

## Validation

With Node 26 and the sibling Server's pinned TypeScript installed, run `npm run check`. It builds declarations and ESM with DOM types only, packs the private artifact and installs offline in a disposable directory. Use the printed installed module for bundling. Neither the validation directory nor the sibling Server is shipped.

The isolated preview entry in `validation/edge.js` expects a copy of the packed client next to it as `client.js`. When staged at `api/check.js` adjust the import to `../client.js`. It accepts no inputs, checks cancellation and missing credentials before transport, then separately checks the public Server health endpoint without credentials. This does not exercise successful message delivery, authenticated status reads or network retries. See [G3](../../docs/discovery/OUTPOST-DISC-001/G3-STATUS.md) for acceptance limits.

The installed entry passed bundling in an external directory with esbuild 0.28.2 (`--bundle --platform=browser --format=esm`) and Rollup 4.70.2 (`--format es --failAfterWarnings`). Node 26.14.0 imported both bundles and observed the expected cancellations and missing-credential errors before transport. Browser platform here checks module resolution for Edge. It grants no permission to use credentials in browsers.
