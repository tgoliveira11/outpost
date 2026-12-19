# Deployment and transaction design • proposed

Read alongside [existing surface](AS-IS-INVENTORY.md), [decision log](ADRS.md) and [wire draft](API-SPEC.md). Server is a separate deployment for new workloads. Existing standalone deployments keep their current paths and configuration. The shared component diagram describes logical reuse through published interfaces. No dependency from standalone to Server is introduced.

## C4 context

```mermaid
flowchart LR
 User --> App[Consumer system plus local users and events]
 App -->|embedded| Lib[Core in host]
 App -->|HTTPS| Server[Self-hosted Outpost]
 Agent -->|MCP| Server
 Agent -->|trusted stdio| Lib
 CI -->|artifact| Server
 Admin -->|MFA| Server
 Server --> Authority[Secure Auth]
 Server --> Provider
 Lib --> Provider
 Provider --> Recipient
```

## Containers and trust boundaries

```mermaid
flowchart TD
 subgraph Consumer
  DB[(Domain event ledger)] --> Relay --> SDK
 end
 subgraph Regional service
  SDK --> API[HTTP or MCP ingress]
  AdminUI --> Control[Control plane]
  Control --> Identity[Secure Auth module]
  API --> Identity
  API --> PG[(Postgres)]
  Control --> PG
  PG --> Publisher --> Q[Optional wake queue]
  Q --> Worker
  Scheduler --> Worker
  Worker --> PG
  Retention --> PG
  Callback --> PG
 end
 API -->|seal| KMS
 Worker -->|open| KMS
 Worker --> ESP
 ESP -->|signed| Callback
 PG -->|redacted aggregates| Monitor
```

One deployable with separate entry points and runtime identities. Private pool, direct migration connection, separate production and nonproduction databases, keys, queues and callback routes. Restrict egress to assigned DB, authority, key service, fixed provider and registered business validator endpoints. Use TLS, authenticated scheduler, no public worker route. Place ingress and workers beside the primary, single writer, passive restore region only after residency review. Embedded keeps local DB, optional native auth, providers and scheduler. Proposed self-host image uses pinned compatible Node, external PostgreSQL, one migration job, separately scaled worker command and offline synthetic smoke profile. No default live credentials.

## Components

```mermaid
flowchart LR
 HTTP --> Guard
 MCP --> Guard
 Guard -->|Principal| Policy
 Policy --> Command[Shared use cases]
 Host[Standalone host] -->|local scope| Command
 Command --> Renderer --> Registry
 Command --> Tx[Transaction port]
 Tx --> Drizzle
 Tx --> Audit
 Dispatch --> ClaimPort --> Drizzle
 Dispatch --> Suppression
 Dispatch --> Router --> Transport
```

Core owns domain and ports, independent of UI, queue and authority. The server injects scoped repository factories, clock, verifier, renderer, policy, seal and unit of work. A verified internal event source maps an opaque idempotency key to current generation and expiration for sensitive mail. The server cannot infer this binding from rendered HTML. No arbitrary callback URL or account token crosses the SDK. Block such flows until the consumer supplies the trusted check and invalidation semantics.

## Logical model and ownership

```mermaid
erDiagram
 TENANT ||--o{ APPLICATION : owns
 APPLICATION ||--o{ NAMESPACE : environments
 NAMESPACE ||--o{ SERVICE_ACCOUNT : grants
 SERVICE_ACCOUNT ||--o{ API_KEY : authenticates
 NAMESPACE ||--o{ POLICY : revisions
 NAMESPACE ||--o{ SENDER : verifies
 SENDER }o--|| PROVIDER_BINDING : routes
 NAMESPACE ||--o{ TEMPLATE : versions
 NAMESPACE ||--o{ MESSAGE : contains
 MESSAGE ||--|{ COMMAND : deduplicates
 MESSAGE ||--o{ ATTEMPT : claims
 ATTEMPT ||--o{ PROVIDER_EVENT : reconciles
 MESSAGE ||--o{ SIGNAL : wakes
 NAMESPACE ||--o{ ACTION : approves
 ACTION ||--o| INBOX : projects
 NAMESPACE ||--o{ SUPPRESSION : blocks
 NAMESPACE ||--o{ AUDIT : records
```

N = unique (tenantId, applicationId, environment), opaque internal namespace ID with composite foreign keys (N, resourceId) throughout. Secure Auth owns principals, grants, key verifiers and revocations, referring to server-owned namespace IDs. No mirrored API key table in Server. Server owns namespaces, verified sender and credential references, routing, budgets, policy revisions, templates and signal ledger. Server supplies scoped message, suppression, event, action, inbox and audit repositories behind compatible ports. Core and its shipped adapters remain unchanged. Data dictionary below extends [schema baseline](../../../src/adapters/drizzle/schema.ts).

|Relation|Key and invariant|Write boundary|
|---|---|---|
|command|unique (N, idempotency_key), operation, canonical request MAC + key version, target, result reference, expiry|lock on conflict and compare under grant, 409 on mismatch for send or replay|
|message|opaque ID, N, encrypted snapshot including subject, recipient MAC, template digest, policy revision, sender, priority lane, correlation, state, due, expiry, fence|index (N,lane,due,id) for eligible rows, separate lease deadline index|
|attempt / event|unique (N,message,generation,attempt), route and receipt. Unique (provider,account,eventId), map (provider,account,providerMessageId) to one N and message|callback verifier reserves event before transition. Duplicate with inconsistent identity goes to quarantine|
|policy / quota|N, revision, sender and recipient grants, lane caps, last refill, available tokens|serialize debit by locked buckets in global then tenant then app order, DB clock|
|signal|message ID and generation unique, due, claim, publish marker|same commit as message, queue body contains only opaque message ID|
|action / inbox|N, actor, occurrence, intent digest, decision, expiry / N, recipient, action, sealed body|one approved transition per intent, separate reader grant|
|template / audit|N + coordinates per manifest / N + event ID, actor, reason code, correlation, timestamp|immutable publish / append-only restricted writer|

### Isolation matrix

Use FORCE ROW LEVEL SECURITY, schema owner reserved for migrations. Each request opens a transaction, verifies identity before selecting a scope, sets transaction-local namespace from a trusted binding, uses both USING and WITH CHECK and explicit N predicates. Deny missing context and fail tests if any runtime role owns tables or has BYPASSRLS. Roll back on errors and test pool reuse including cancellation. Session variables alone cannot defend against arbitrary SQL under the same role. Require parameterized operations, narrow grants and separate DB for high-assurance tenants. [PostgreSQL policy semantics](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

|Path|Authority and leakage test|
|---|---|
|Send, get, list, replay|scope plus resource ownership, signed cursor bound to N, filter and expiry. Foreign ID and forged cursor reveal no row or count|
|Workers, recovery, retention|restricted scheduling index exposes only due namespace handles and opaque IDs. Bind one authorized N per transaction. Revalidate row before opening. Retention role cannot decrypt|
|Callbacks|dedicated account mapper with no content access resolves canonical N from verified receipt. Ignore provider metadata for authority. No match means quarantine|
|Suppression|opt-out scoped to application and purpose. Hard bounce and complaint block relevant sending account across production tenants by restricted boolean lookup plus tenant record. No shared membership API. Separate keys per purpose. Deny on lookup outage|
|Actions, inbox, templates|bind N and actor or recipient and grant, include N in cache and uniqueness. No model-issued identity or inbox open key|
|Admin, audit, metrics|explicit environment grants per read and mutation. Redact before projection. Aggregate within N, suppress small cohorts externally. No implicit super-admin|

Bootstrap a dedicated Server database from empty using independent, versioned migrations. Use scoped keys from the first write. Never connect migrations, workers or rollback tools to an embedded installation. Test staged expansion and rollback between Server revisions on synthetic tenants. If a downgrade cannot represent scoped data, freeze new writes and retain compatible readers. Never downgrade into a standalone database.

## Sequences

```mermaid
sequenceDiagram
 participant Host
 participant Relay
 participant API
 participant PG
 Host->>Host: Commit event and business mutation together
 Relay->>API: Send pinned occurrence
 API->>PG: Check command and atomically store sealed render, audit, debit
 PG-->>API: Commit
 API-->>Relay: 202 queued
 Relay->>Host: Link accepted ID
 Note over Relay,PG: Lost reply repeats same key and retrieves prior result
```
```mermaid
sequenceDiagram
 CI->>Compiler: Build deterministic artifact from local source
 Compiler->>Registry: Authenticated PUT with provenance
 Registry->>Registry: Validate schema, digest, immutable coordinates
 Registry-->>CI: Return stored digest
 CI->>CI: Verify before enabling deployment
```
```mermaid
sequenceDiagram
 Agent->>MCP: Request scoped action
 MCP->>Policy: Resolve host reference and principal
 Policy-->>Agent: Pending request ID
 Human->>Policy: Review bound digest and approve
 Policy->>API: Recheck principal, policy, TTL and reserve once
 API-->>MCP: Queued reference
```
```mermaid
sequenceDiagram
 Ingress->>Authority: Validate credential and audience
 Authority->>Authority: Check revocation, expiry and binding
 Authority-->>Ingress: Scoped principal
 Ingress->>Policy: Check action and target
 Policy-->>Ingress: Grant revision or denial
 Ingress->>PG: Revalidate binding in transaction
```
```mermaid
sequenceDiagram
 ESP->>Callback: Signed raw bytes
 Callback->>Callback: Check freshness, signature and account
 Callback->>PG: Reserve event and match receipt
 alt Known
 PG->>PG: Apply monotone transition and suppression
 else Early or ambiguous
 PG->>PG: Quarantine for reconciliation
 end
 Callback-->>ESP: Acknowledge after durable handling
```
```mermaid
sequenceDiagram
 Publisher--xQueue: Wake lost
 Scheduler->>PG: Scan due rows and expired leases
 Worker->>PG: Claim eligible row with new fence
 Worker->>ESP: Dispatch after policy check
 ESP--xWorker: Ambiguous response
 Worker->>PG: Hold for reconciliation
 Scheduler->>PG: Match verified evidence or escalate
```

See [operations](OPERATIONS-AND-RECOVERY.md) for the failure policy. Sequence names denote internal calls when co-located.
