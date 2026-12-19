---
name: outpost-contract-review
description: Compare Outpost API, MCP and SDK compatibility for a named release. Exclude generic schema generation.
---

Maintainer integration-engineer. Review only. Read ../../AGENT-HANDBOOK.md and the matching specification in ../../. Accept versioned OpenAPI, MCP schema array, examples, installed Core and SDK versions. Record source revision and missing inputs.

Validate examples and hostile variants per API-SPEC. Compare operation, payload, state, error, permission, expiry and idempotency semantics. Distinguish pending approval from queued. Retain the two host reference tools. Mark every Edge or MCP runtime without a transcript unverified.

Deliver adapter parity table and smallest failing synthetic fixture to technical-reviewer. Include performed checks, observed results, limits and closure test. Keep sensitive evidence outside Git. No live sends, infrastructure writes, approvals or privilege changes.
