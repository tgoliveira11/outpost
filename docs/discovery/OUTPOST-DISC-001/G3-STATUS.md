# G3 · REST, SDK and durable polling

Development started on 2026-12-19 after the [G2 decision](G2-STATUS.md). The deferred [T15 comparison](G2-STATUS.md#follow-up-g2-t15) remains recorded. B16 is canceled. Central traffic, message opening and delivery remain disabled.

## B17 · HTTP responses for internal message operations

The [admission boundary](../../../apps/server/src/admission.ts) provides response methods for prepared send and replay commands and authorized status reads. The [response mapping](../../../apps/server/src/message-responses.ts) waits for the transaction result, constructs a fresh response from allowed fields, maps unknown failures to internal errors and sets no-store and a fresh trace ID. A new committed write maps to 202. A duplicate maps to 200 with only the original IDs and a deduplication indicator. Status includes a request correlation ID and a state from the [contract](contracts/openapi.json). No raw HTTP route is mounted.

Run `npm run typecheck`, `npm run check:flags` and `node provenance/b17.mjs` in apps/server on Node 26. The [contract check](../../../apps/server/provenance/b17.mjs) compared the error and state vocabulary against OpenAPI and observed a redacted 503 from the closed guard. It made no network requests. Success responses and commit ambiguity still require real end-to-end evidence.

## Remaining acceptance

- B17 / T17 remains open. Implement raw request decoding, header and body limits, authorization and policy-bound preparation on a trusted host. Exercise [API-1 and API-2](API-SPEC.md#control-plane-and-acceptance) including suppression, expiry, malformed input, unauthorized access, concurrency, retries and failure boundaries with approved real data. The owner excludes synthetic traffic. No existing development or production message allowance is assumed.
- B18 and B19 depend on B17. Verify installed SDK parity and durable relay behavior before release.
- B20 retains [pre-dispatch evidence](SERVER-KEY-CUSTODY.md#ordinary-queue-and-failure-recovery). Provider-boundary recovery is unverified.
- B21 requires retention and backup evidence. No standalone changes or migrations are included.
