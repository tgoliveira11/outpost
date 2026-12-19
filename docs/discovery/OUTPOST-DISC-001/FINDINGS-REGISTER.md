# Findings and unresolved evidence

[Delivery status](DELIVERY-STATUS.md) records G1 approval with the HTTP exception. [G2 evidence](G2-STATUS.md) covers the published package and the dynamic PostForge showcase.

Discovery severity indicates consequence if ignored. These observations do not establish a production incident.

|ID / severity|Observation and evidence|Owner, disposition and closure|
|---|---|---|
|F01 Critical before shared use|[Schema](../../../src/adapters/drizzle/schema.ts#L58-L72) has global uniqueness, clear subject/error. Installed changed-subject retry reused original row [test log](AS-IS-INVENTORY.md).|Server, B08–12 and B21. Require conflicting retry, RLS and retention tests before central writes|
|F02 High|[Dispatch](../../../src/application/dispatch-message.ts) and [backlog](../../backlog.md) distinguish stale state protection from external delivery. HTTP cannot atomically commit business data.|Dispatch owner, B19/20/30. Require ambiguity and lease drills|
|F03 High|[Authority](SECURE-AUTH-INTEGRATION.md) is experimental, missing identity dimensions. Published 0.15.0 reconciles with attestation but the workflow failed after publish. The restored annotated tag now matches the attested commit.|Identity maintainer, B13–16. Validate the runtime, harden and benchmark before adoption|
|F04 High|[Consumer keys](CONSUMER-MATRIX.md) require occurrence-level semantics for safe retries. Replacement links and unlink are sensitive.|B32/35–37 validate synthetic scenarios. Consumer remediation is deferred|
|F05 Resolved scope|[Site audit](SHOWCASE-AUDIT-AND-SPEC.md) identified a portfolio card. The owner specified a new Vercel site at https://outpost.tgoliveira11.tech.|B03 scope resolved. B39 implementation, preview and publication remain future work.|
|F06 Deferred|Owner deferred financial analysis. [Capacity tests](COST-AND-CAPACITY-MODEL.md) remain technical.|B06/31 exclude cost estimates and savings claims.|
|F07 Deferred|Operational proof for existing consumers remains incomplete. [Inventory](CONSUMER-MATRIX.md) is historical.|No migration or existing-host pilot in the current train. Reassess only after separate owner direction following Server readiness.|
|F08 High|[MCP](MCP-SPEC.md) general send, authority and interoperability are proposed only.|Integration and security, B33/34. Require independent approval, cross-protocol denial and compatibility tests|
|F09 Medium|[Agent workflow](AGENT-HANDBOOK.md) documents different runner expectations.|Owner, B07. Clarify future runner policy before implementing, no activation in discovery|
|F10 High · UNVERIFIED|[Recovery objectives](OPERATIONS-AND-RECOVERY.md) and privacy basis are proposals.|SRE and privacy owner, B21/24/40. Require residency and restore evidence before central release|
