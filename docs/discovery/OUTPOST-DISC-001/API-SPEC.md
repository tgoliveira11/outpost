# D04 · Outpost Server data plane

**Proposed** for Server v0.4, with template capabilities gated to v0.6–0.7. [OpenAPI 3.1 draft](contracts/openapi.json) and [synthetic examples](contracts/examples.json) describe a new service. [Local HTTPS and the private installed SDK](G3-STATUS.md) passed scoped checks. No public messaging endpoint or published SDK. Server release numbers and the wire prefix evolve independently. Freeze the wire contract at Server v1.0 after consumer tests. Until then pin a draft per release and block incompatible clients. Thereafter additive optional response fields require tolerant readers and a contract diff. Breaking inputs, error semantics or state changes require a new major path and overlap through migration.

## Project senders

For raw and registered messages, omit `from` for the project default or supply `{"from":{"email":"outpost@mail.tgoliveira11.tech","name":"Outpost"}}`. The optional `replyTo` is one mailbox. Both domains must match an enabled, provider-verified project domain exactly. Supply lowercase ASCII domains. The display name accepts letters, numbers, spaces, periods, hyphens and underscores, up to 64 characters and 96 UTF-8 bytes. The legacy `senderId` selects the preconfigured route and cannot be combined with either field.

The server authenticates the project before policy lookup. A forbidden override fails closed. A missing policy never grants an arbitrary address. The grant sender remains the internal routing identity for quotas, suppressions and leases. The externally visible From and Reply-To are frozen inside the encrypted snapshot. MCP applies the same resolution before sealing a review request. Project settings are administrative configuration and are retained in the policy audit history.

## Boundary and operations

[Current router](https://github.com/tgoliveira11/outpost/blob/ef131a7d99463a71f685d7454cd58c9b63b79bdf/docs/api.md#authentication) accepts native keys. Its singular replay route, clear message projection, permissive overrides and admin implication remain embedded behavior. Central clients authenticate via TLS Bearer, receive only scoped opaque IDs, state and correlation, and cannot choose tenant, environment, provider, identity, arbitrary headers, priority, metadata or an unauthorized sender address. A verified provider callback has a separate signed ingress, outside this client contract. No public CORS or browser credentials.

|Operation|Enforcement after authentication|Success|
|---|---|---|
|POST /v1/messages|messages:send, project sender policy, one permitted mailbox, allowed mode, template, quota and approval policy|202 after transaction commit only, state queued. A repeat returns 200 with original messageId, correlationId and deduplicated=true only|
|GET /v1/messages/{messageId}|messages:read and resource grant in derived namespace|200, even if failed. No body, recipient, subject, provider payload or recipient hash|
|POST /v1/messages/{messageId}/replays|messages:replay, resource grant, audited operator reason from trusted workflow, repeat all current policies. No body|202 after conditional failed → queued, same ID and snapshot, new audit generation. Repeat key returns 200 with the same receipt-only duplicate shape and no transition|
|PUT /v1/templates|templates:publish, verified CI principal only, bound namespace and provenance|201 or 200 identical, digest and resolved coordinates. No email|

No direct HTTP grant where human approval is mandatory. Return 403 and require the trusted review flow. MCP requests can enter [pending approval](MCP-SPEC.md) before invoking the shared command. An agent token cannot bypass this check through HTTP. Block replay of expired, redacted, uncertain, suppressed or superseded work, including stale auth links. Reconcile prior provider acceptance before any replay. Sent means provider acceptance. Delivered requires verified evidence. SMTP may stay sent. Expired is a proposed terminal state for unsent work past its deadline.

## Validation and retries

1. Authenticate, authorize, limit request rate, reject duplicate JSON keys and unknown fields. Enforce UTF-8 application/json, 96 KiB wire cap (128 KiB publish), depth 8, one recipient, no address lists, newline headers or malformed mailbox. Check schema formats explicitly. Require UTC instants, now < expiresAt ≤ policy deadline and scheduledAt, when supplied, before expiry. Apply current sender domain verification, template and recipient policy, safe HTML and rendered byte limits equally to raw and registry input. Distinguish read and write grants.
2. Require one nonsecret Idempotency-Key from a stable business occurrence per POST. Bind to tenant/application/environment. Compare a server-keyed fingerprint over operation, target and canonical validated request (RFC 8785, excluding trace and credential). Never log this material. Recheck grants before returning any stored result. Resolve repeats before rendering or consuming another send quota. Changed payload or target yields 409, including a race. On concurrent inserts reload the winning record and compare. Persist reservation, quota debit, snapshot and audit atomically. Retain dedupe evidence through the maximum retry, replay and reconciliation window. After that horizon require reconciliation, never blind resubmission.
3. Return generated or validated UUID correlationId (optional X-Correlation-Id input), unique server trace per attempt, no-store on all responses. Strip client trace baggage. A lost response can follow a successful commit. Use the identical operation and key until resolved, never fail over locally on timeout. A broker outage cannot invalidate a committed acceptance.
4. Draft SDK deadline 5 s total, 1.5 s per attempt, at most two retries with full jitter (base 100 ms, then 200 ms). Honor Retry-After within the deadline or defer to the caller. Retry network ambiguity, 408, 429 and transient 502/503/504 only, preserving input bytes. Abort on user cancellation and report unknown outcome on ambiguous writes. Critical sends require a durable local event and resumable relay. SDK methods mirror operationId, accept injected fetch, AbortSignal and server-side credential supplier, reject redirects, and never import Node builtins, provider SDKs, worker, Drizzle or MCP.

Errors use `{"code":"limited","retryable":true,"correlationId":"12345678-1234-4abc-9def-123456789000"}`. Map 400 invalid, 401 unauthenticated, 403 forbidden, 404 not_found (including inaccessible object), 409 conflict, 413 too_large, 422 unprocessable, 429 limited, 500 internal and 503 unavailable. Only limited/unavailable signal application retry. Gateways may lack JSON. Never expose stack, validation values, raw downstream errors or key existence.

## Control plane and acceptance

Separate human login with MFA, scoped RBAC, CSRF defense and step-up for changes. Default view lists allowed applications and environment, key metadata and rotation, verified domains, sender routes and health, quotas and consumption, queue ages, status, DLQ, suppressions, versions and immutable audit trail. Enforce grants again per row and mutation. Require reason, confirmation, audit and concurrent version check for replay and policy changes. No plaintext reveal or secret editing. This SDK excludes admin and webhook endpoints.

- API-1 · At G1 use command-port fixtures only, substituting a sealed synthetic snapshot. At G3 POST raw in a synthetic namespace. At G5 repeat with the registered example and a pinned fixture. At G6 use an actual CI receipt. Race 50 equal retries across replicas, expect one message and debit. Change recipient under that key, expect 409. Kill after commit, retry, observe 200. Kill before commit, observe no partial reservation.
- API-2 · Exercise all routes with wrong scope and foreign object. Expect denial, no counts or content. Repeat send and replay with write-only scope after delivery. Require receipt without state and denial on status. Test expired, repeated replay, duplicate headers, invalid time, override and oversized inputs. Check body, headers, logs and traces for synthetic markers.
- API-3 · Run the same fixtures through Node, actual Edge preview and two bundlers. Fail release on Node polyfill, provider import, server key in client bundles, redirect forwarding, changed keys or attempts beyond budget. Verify admin denial and CSRF before central release. These integration checks await implementation.

## Discovery checks executed

From contracts, Python with openapi-spec-validator 0.9.0 and jsonschema validated the draft, both sends, manifest and eight tool exchanges. Reproduction below checks static fixtures only. No runtime interoperability, protocol negotiation, renderer security or delivery inferred.

```python
import json,hashlib
from openapi_spec_validator import validate
from jsonschema import Draft202012Validator as V
def read(s):return json.load(open(s+'.json'))
spec=read('openapi')
validate(spec)
s=spec['components']['schemas']
def check(schema,yes,no):
 V.check_schema(schema)
 v=V(schema,format_checker=V.FORMAT_CHECKER)
 for x in yes:v.validate(x)
 for x in no:assert not v.is_valid(x)
e=read('examples');m=read('manifest.example')
assert read('manifest.schema')==dict(s['Manifest'],**{'$schema':'https://json-schema.org/draft/2020-12/schema'})
check(s['Manifest'],[m],[dict(m,id='../receipt'),dict(m,version=0),dict(m,digest='not-a-digest')])
d=m.pop('digest')
assert hashlib.sha256(json.dumps(m,sort_keys=True,separators=(',',':')).encode()).hexdigest()==d
r=e['raw'];t=e['registered']
check(s['Send'],[r,t],[dict(r,template=t['template']),dict(t,tenant='x'),dict(r,provider='x'),dict(t,template={'id':'receipt'}),dict(r,subject='a\nb')])
tools=read('mcp-tools')
assert len(tools)==len(e['calls'])==8
assert tools[0]['inputSchema']['properties']['message']==s['Send']
for tool,x in zip(tools,e['calls']):
 assert tool['name']==x['name']
 a=x['arguments'];o=x['structuredContent']
 check(tool['inputSchema'],[a],[dict(a,tenantId='x')])
 check(tool['outputSchema'],[o,dict(correlationId=o['correlationId'],code='limited',retryable=True)],[dict(o,subject='x')])
for i in [0,5]:
 success=tools[i]['outputSchema']['oneOf'][0]['oneOf']
 assert success[:2]==[s['Queued'],s['Duplicate']]
 check(tools[i]['outputSchema'],[e['duplicate'],e['calls'][5]['structuredContent']],[dict(e['duplicate'],state='sent'),dict(e['calls'][5]['structuredContent'],state='delivered')])
assert tools[1]['outputSchema']['oneOf'][0]==s['Message']
print('OpenAPI PASS, examples + hostile fixtures PASS')
```

### Ordering for time-sensitive commands

Use the authenticated namespace and opaque key for lookup after structural validation and current authorization, before new-command checks such as expiry, rendering and admission. Within the dedupe horizon return the original receipt for an identical accepted command even if the deadline has passed. Do not reopen work or reveal its current state. A revoked or unauthorized caller still receives no receipt. A new expired command fails validation. For replay compare the replay reservation first, then require failed state for a new operation. An abandoned or expired approval cannot be converted into a fresh send by changing transport. Serialize pending, denied and committed outcomes in the same occurrence ledger. Never keep a transaction open across external validation calls. Recheck the reserved intent, grants and local policy revision at commit.

The central policy rejects an already prohibited destination at admission with generic forbidden, the same response as other recipient restrictions, without disclosing the underlying list. Approval uses that same check. Recheck suppression before external I/O. A newly blocked queued message becomes suppressed and is visible only through authorized reads. This is a deliberate difference from legacy embedded send, which can record a suppressed row directly. Standalone hosts opting into new MCP tools must apply the central admission contract in the adapter and avoid presenting a suppressed legacy result as queued. T17 must exercise a suppression introduced between admission and dispatch and verify zero provider calls.

### Client conformance example

For the synthetic raw input in contracts/examples.json, use POST /v1/messages with a server-supplied bearer, application/json and Idempotency-Key event_0001 in a fresh namespace. On 202 persist messageId. On lost reply repeat the same bytes and key. A 200 duplicate lacks state. Only use GET with messages:read. Use another occurrence for the template example. The examples in the MCP fixture are independent scenarios, not a sequence sharing one live namespace. A stub fetch test must demonstrate no cross-origin redirect, one stable client correlationId across retries, a distinct server trace per attempt and a new correlationId for independent operations and identical server error decoding on Node and Edge.

## Registered admission status

The private adapter accepts pinned templates under a digest-bound policy. [G5 evidence](G5-STATUS.md) records the remaining checks before public activation.

## Private publisher

PUT /v1/templates requires both proof headers in the OpenAPI draft and a dedicated Secure Auth bearer. [Admission details](../../../apps/server/provenance/B29.md) define the trust pins and signed audience. The endpoint remains unmounted.
