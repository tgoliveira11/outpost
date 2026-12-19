# D05 · Application-owned templates

**Evidence at Core 2.1.1** — [TemplateRenderer](https://github.com/tgoliveira11/outpost/blob/ef131a7d99463a71f685d7454cd58c9b63b79bdf/src/ports/template.ts#L15-L21) accepts optional numeric version and arbitrary variables. [In-memory registration](https://github.com/tgoliveira11/outpost/blob/ef131a7d99463a71f685d7454cd58c9b63b79bdf/src/adapters/template/in-memory.ts#L23-L67) replaces same-version entries, defaults to the highest version, substitutes missing values with empty strings and escapes HTML values. [Enqueue](https://github.com/tgoliveira11/outpost/blob/ef131a7d99463a71f685d7454cd58c9b63b79bdf/src/application/enqueue-message.ts#L220-L233) allows a subject override. Preserve embedded behavior. These semantics alone are insufficient for an immutable multi-tenant registry.

## Proposed choices

|Mode|Owner and flow|Constraint|
|---|---|---|
|A · Server v0.4|App owns source, layout, translations, business conditions and snapshot tests. Render locally with existing stack and send raw subject and HTML or text over [HTTP](API-SPEC.md)|Works without registry. Raw grant required. Same validation and suppression. Heavier runtime, app controls dynamic content|
|B · v0.6 runtime, v0.7 publishing|Application CI compiles an immutable locale variant. Edge backend sends exact id, version, locale and vars. Server resolves within authenticated namespace|Preferred for small Edge clients. No dynamic server imports. Reject missing version or locale, no implicit fallback|
|C · v1.x candidate|Inline declarative source only if recurring use cannot fit A or B|Disabled. Require measured benefit against request size, scan cost, injection and provenance risk, separate ADR and parity tests|

React Email and MJML may run **only in isolated consumer builds** to produce static markup containing known text placeholders. Precompute finite branches as distinct variants, keep loops, arbitrary personalization and unsupported markup in A. No migration obligation. CI compilers must reject transformations that alter placeholder context or drop required variables. Future CLI may live as a subpath or separate build package after bundle analysis.

## Format and publication

[Manifest schema](contracts/manifest.schema.json) and [synthetic artifact](contracts/manifest.example.json) accompany the OpenAPI Manifest. All declared variables required, exact names and string bounds only, no coercion, extras, prototype names or nested objects. Locale initially restricted to configured language or language-region codes in canonical case. Numeric versions increase per template family for new releases. Existing coordinates remain immutable. The server computes SHA-256 over RFC 8785 canonical UTF-8 manifest excluding digest, including compiler version and commit. Never include personalized fixtures, recipient data or rendered hashes in public provenance.

Store under (tenant, application, environment, id, version, locale). Bind publisher, receivedAt, verification status, source commit, compiler, variable schema, digest and attestation reference server-side. Verify published source identity against authenticated CI, compiler allowlist and approved signed provenance before promotion. In one transaction insert or compare immutable digest, append audit, reject different digest with 409. Same digest returns existing receipt even after a lost ACK. A new commit changes the digest, so reuse previously built artifacts for unchanged coordinates. No runtime send scope on publisher. No registry editor.

Aliases are audited deployment pointers resolved to a locked version at build time. Move with compare-and-swap and revert by promoting the previous lock. Deprecation blocks new deployments, preserves pinned reads. Emergency quarantine blocks new renders and holds affected dispatches for review. Keep versions while any supported deployment, rollback target, pending approval or retry references them. After the final reference and rollback horizon, obtain approval to delete content and retain a digest tombstone against reuse.

## Render boundary

Parse once into a bounded tree, no string evaluation. Allow only literal text, exact `{{name}}` slots in text nodes, plain subject/text, and inert HTML elements (initially p, br, strong, em, ul, li, a). Allow only static href attributes on anchors with HTTPS, canonical approved host and path, no credentials or redirects through untrusted destinations. Reject dynamic attributes, style, SVG, forms, handlers, active content, hidden links, images and all external asset loads. Require separately reviewed policy for richer raw layouts. Reject control characters and newlines in headers after substitution. Escape HTML text once and never reinterpret substituted values. No variable expansion in URLs. Sensitive reset links require A with approved URL validation until a typed URL slot is separately specified.

Deny network, filesystem, subprocess, code loading, eval and secret access in renderer. Pass only validated AST and values. Cap 32 variables, 256 slots, 1,024 nodes, depth 16, 64 KiB rendered UTF-8 total and 50 ms wall time per render in an isolated execution budget (provisional). Freeze resolved coordinates and digest with sealed recipient, subject and body before the outbox commit. Never persist vars or render again on retry. Audit outcome and digest only. Missing artifact returns 404, schema/context failure 422, unavailable registry or exhausted renderer 503 with no new row. Never silently switch templates. Existing queued messages remain dispatchable from snapshots.

## Reusable workflow contract and gate tests

1. Input trusted base/head commit, source roots, compiler lock and environment. Detect changed templates and shared layout/translation dependencies. On incomplete diff rebuild all. Reject symlinks escaping roots and normalized path traversal. PR jobs get no publishing credentials.
2. Build from locked dependencies with no secrets. Validate static grammar, variable parity across locales, golden subject/text and HTML, accessibility and redaction. Scan for secrets, unsafe links and dependency findings. Output digest-indexed artifacts and provenance. Pin workflow and actions by full commit.
3. Separate protected publisher job verifies provenance against repository/ref/environment and exact artifact bytes without executing application code. Use short-lived scoped credentials when available or a rotated CI-only secret. Publish required locales via PUT /v1/templates. Verify every receipt against the deployment lock before promoting. Partial publish blocks deploy. Retry identical bytes. Revert application lock on rollback. CI never calls send.
4. TPL-1 · Race equal and divergent publishes, mismatch commit, wrong environment and missing locale. Expect one immutable winner, no unauthorized read, deployment blocked on incomplete set. TPL-2 · Inject unsafe context, script, path escape, oversized expansion, malicious link, missing field and invalid locale. Assert zero outbound I/O and zero rows. TPL-3 · Render A and B synthetic receipt, verify escaped text and seal. Disable registry, move alias and retry. Assert unchanged snapshot, new B fails closed and A remains independent. TPL-4 · Restore prior app lock and test deprecation, quarantine and retention independently. See [partial runtime evidence](G5-STATUS.md). Use only approved real communications for remaining checks.

## G6 implementation

The [private compiler](../../../apps/compiler/README.md) accepts self-contained, link-free static JSON and reviewed bilingual snapshots. Each invocation handles one family. See [G6 evidence](G6-STATUS.md) for workflow pins, restrictions and missing live checks.

[G10 evaluation B42](G10-STATUS.md) · Inline declined pending owner review.
