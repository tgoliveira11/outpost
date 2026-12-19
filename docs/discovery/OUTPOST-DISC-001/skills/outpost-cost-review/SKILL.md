---
name: outpost-cost-review
description: Evaluate Outpost polling versus wake capacity and marginal spend. Exclude account provisioning.
---

Maintainer platform-engineer. Review only. Read ../../AGENT-HANDBOOK.md and the matching specification in ../../. Accept same UTC window, deployment schedules, redacted invocation and CU meters, commercial assumptions. Record source revision and missing inputs.

Separate schedule from execution and project totals from attributable routes. Recompute ticks and retries, CPU, memory, billable queue units, storage, provider and credits. Compare cost per thousand at matched dispatch p95. Test cold and saturated cases. Refuse savings claims with missing allocation.

Deliver private meter sheet and public sensitivity range to architect. Include performed checks, observed results, limits and closure test. Keep sensitive evidence outside Git. No live sends, infrastructure writes, approvals or privilege changes.
