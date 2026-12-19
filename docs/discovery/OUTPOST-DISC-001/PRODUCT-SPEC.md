# Product and acceptance boundary

An application maintainer needs durable transactional messaging with a local database and existing provider. A multi-app operator needs shared dispatch and policy without absorbing consumer users, sessions or domain logic. A publisher needs repeatable deployment of templates. A delegated agent needs one authorized request with human control where necessary. An incident operator needs redacted evidence to resolve uncertain delivery without exposing content.

**Primary flows** • Record invoice intent in the business transaction, recover across lost replies, and read scoped status. Render an application-specific receipt locally or use a pinned locale from Edge. Rotate a sender key independently of CI publication. Reject superseded recovery links. Let an untrusted agent request a known event through its host and let a trusted operator decide replay. Recover with messaging offline.

**Excluded** • Marketing campaigns, public browser credentials, central user storage, mandatory broker, arbitrary template execution, autonomous publication, any consumer migration, unconditional delivery and a public live-send demo. Keep in-app agent inbox compatibility. Additional delivery channels remain optional.

All rows are proposed obligations within the confirmed scope. Use English for documentation, code and examples. Keep the repository synchronized with every approved change. Test IDs resolve to [observable acceptance criteria](TEST-AND-EVAL-STRATEGY.md). Security, capacity, privacy and accessibility limits in linked specifications are binding candidate NFRs, subject to G0. For unknown outcome retain original route. For absent authority, expiry, missing locale or invalid policy fail closed. For confirmed acceptance never rerender or silently resubmit elsewhere.

|ID|Required outcome|Criterion|Normative detail|
|---|---|---|---|
|R01|Pin baseline and compare installed exports|T01|AS-IS-INVENTORY|
|R02|Inventory hosts and classify transactions|T02|CONSUMER-MATRIX|
|R03|Specify the new Vercel showcase|T03|SHOWCASE-AUDIT-AND-SPEC|
|R04|Reconcile diagrams, contracts, ADRs and release trains|T04|TARGET-ARCHITECTURE|
|R05|Freeze draft message, template and tool examples|T05|MCP-SPEC|
|R06|Separate capacity checks from deferred cost analysis|T06|COST-AND-CAPACITY-MODEL|
|R07|Assign paths, record threats and run independent review|T07|AGENT-HANDBOOK|
|R08|Create an isolated Server schema and namespace|T08|TARGET-ARCHITECTURE|
|R09|Scope repositories and enforce RLS|T09|TARGET-ARCHITECTURE|
|R10|Fingerprint and reserve commands atomically|T10|API-SPEC|
|R11|Resolve provider account ownership and suppression boundaries|T11|TARGET-ARCHITECTURE|
|R12|Preserve native auth, sendWithin, actions and single-host install|T12|FEATURE-MATRIX|
|R13|Resolve release provenance and gate experimental modules|T13|SECURE-AUTH-INTEGRATION|
|R14|Bind principal, M2M grants and resource checks|T14|SECURE-AUTH-INTEGRATION|
|R15|Test machine verifier, rotation and touch aggregation|T15|SECURE-AUTH-INTEGRATION|
|R16|Separate MFA, recovery, key references and usage|T16|SECURE-AUTH-INTEGRATION|
|R17|Serve raw POST, status, replay and typed errors|T17|API-SPEC|
|R18|Build fetch SDK and test deployed Edge|T18|API-SPEC|
|R19|Keep local rendering and relay critical events|T19|TEMPLATE-SPEC|
|R20|Run bounded polling, fencing, expiry and recovery|T20|OPERATIONS-AND-RECOVERY|
|R21|Seal subject, sanitize errors and purge by class|T21|DATA-RETENTION-AND-PRIVACY|
|R22|Deliver protected central dashboard and mutation audit|T22|API-SPEC|
|R23|Apply distributed quotas, priorities and pinned routing|T23|OPERATIONS-AND-RECOVERY|
|R24|Instrument lag and drill central recovery|T24|OPERATIONS-AND-RECOVERY|
|R25|Rehearse a synthetic central deployment|T25|MIGRATION-PLAN|
|R26|Store versions, locale, digest and rollback locks|T26|TEMPLATE-SPEC|
|R27|Validate inert grammar, schema and sealed render|T27|TEMPLATE-SPEC|
|R28|Compile consumer artifacts with locale and snapshot checks|T28|TEMPLATE-SPEC|
|R29|Pin reusable publisher workflow and verify receipts|T29|TEMPLATE-SPEC|
|R30|Add optional outbox publisher and queue adapter|T30|OPERATIONS-AND-RECOVERY|
|R31|Compare dispatch capacity and failure recovery|T31|COST-AND-CAPACITY-MODEL|
|R32|Add optional remote adapter and generation check|T32|SECURE-AUTH-INTEGRATION|
|R33|Expose local opt-in and authorized Streamable HTTP tools|T33|MCP-SPEC|
|R34|Bind sealed human review to one occurrence|T34|THREAT-MODEL|
|R35|Test ambiguous acceptance in a synthetic host|T35|MIGRATION-PLAN|
|R36|Test synthetic authentication expiry and TLS|T36|MIGRATION-PLAN|
|R37|Test revocation and wake loss in isolation|T37|MIGRATION-PLAN|
|R38|Qualify the self-hosted Server and verify standalone remains unchanged|T38|SECURITY-REQUIREMENTS|
|R39|Build and release the new English Vercel showcase in stages|T39|SHOWCASE-AUDIT-AND-SPEC|
|R40|Certify central deployment and isolated restore|T40|MIGRATION-PLAN|
|R41|Evaluate OIDC exchange|T41|SECURE-AUTH-INTEGRATION|
|R42|Evaluate inline only on evidence|T42|TEMPLATE-SPEC|
|R43|Evaluate advanced MCP and in-app, webhook, SMS and push adapters|T43|MCP-SPEC|
|R44|Propose bounded AgenticOps release sync|T44|RELEASE-SYNC-SPEC|
