# B27 · Registered message admission

The [HTTP adapter](../src/http.ts) accepts the registered branch of the [Send contract](../../../docs/discovery/OUTPOST-DISC-001/contracts/openapi.json). A template request carries the exact id, numeric version, locale and flat string variables. It cannot include body or subject overrides, an alias, a digest, a namespace or an approval list. Duplicate decoded keys at any level are invalid. The original sorted raw request encoding remains unchanged.

The [locked policy](../src/bound-admission.ts) must grant the sender, recipient and operation. Set `templateDigest` to the exact approved lowercase SHA-256 digest for registered sends and to JSON null for raw sends. An optional `approvedTemplateLinks` list supplies exact HTTPS URLs reviewed for destination and redirects. Omission denies every anchor. Do not derive either field from request data.

The [transaction](../src/commands.ts) authenticates the canonical request with a versioned MAC and reserves its idempotency key before resolving any artifact. An authorized identical retry within the admission window returns the original receipt without a registry lookup. Current policy, route and resource checks still apply. A fresh command checks suppression, resolves the namespace-bound pin and renders in an isolated worker. Only the final recipient and message fields with `kind: "raw"` and `resolvedTemplate` (id, version, locale and digest) enter the encrypted snapshot. The original variable map is discarded. The database retains the template digest for authorization and quarantine. A failure rolls back the reservation, message, audit and debit together.

A missing variant returns 404. Invalid renderer input returns 422. Registry or renderer unavailability returns 503. Dispatch and replay reuse the sealed bytes. The local quarantine guard must still be available even when the resolver is offline.

## Acceptance still required

Before enabling traffic, use an approved real artifact, authority, isolated database and recipient. Exercise concurrent HTTPS retries across replicas, a permitted changed request, rollback and a lost acknowledgement. Verify one message, debit and admission audit. Compare the stored envelope before and after retry with resolution disabled. Confirm a new command cannot enqueue during that outage. Check quarantine separately. Observe renderer isolation and outbound activity independently. Type checking alone does not establish these runtime properties.
