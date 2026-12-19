# G6 · Compiler and CI

Closed for progression by owner decision with T28 and T29 deferred. Resume the remaining checks below before activation. This gate follows [G5 closure](G5-STATUS.md). T26 and T27 remain deferred. This branch adds private tooling and a reusable workflow. It does not deploy the publisher, change a standalone, grant a role or enable sending.

|Requirement|Implementation|Observed locally|Remaining acceptance|
|---|---|---|---|
|R28 · B28 · T28|[Static compiler](../../../apps/compiler/README.md) with locale parity, canonical artifacts, reviewed subject, text and HTML snapshots and mode A guidance|Two clean Node 26 builds from the real gate notice produced identical locale files and lock. The compiler refused the executable notice module. Both approved languages rendered.|Exercise an actual unsupported dynamic slot from a consumer. Complete accessibility, redaction and dependency review before adoption.|
|R29 · B29 · T29|[Pinned workflow and release procedure](../../../apps/template-publisher/README.md), [private admission](../../../apps/server/provenance/B29.md), [proof headers](contracts/openapi.json)|Both workflows passed actionlint. The Server passed type checking. The local verifier accepted a complete bilingual bundle, refused a removed locale and refused substitution of the other real locale. Initial build and previous lock reproduction passed on local Git checkouts.|Run a protected push against an approved isolated listener. Verify genuine GitHub proof, denied fork, wrong provenance and tampering, partial publication, lost acknowledgement, explicit send denial, deployment lock and rollback.|

## Review and constraints

Independent review found that comparing only adjacent pushes could skip an unacknowledged release or cause an immutable version conflict after shallow checkout. The workflow now rebuilds all static inputs and compares against the previous confirmed commit and lock. An empty output grants no promotion. The current manual caller is read-only. No synthetic workflow identity, registry write or live GitHub Actions execution was used as evidence. No publisher secret was provisioned.

The G5 rehearsal versions are unverified and were deleted with the temporary database. Do not treat them as deployed baselines. Follow the [operator checks](../../../apps/template-publisher/README.md) before enabling protected publication.
