# G5 · Registry and remote rendering

Closed for progression by owner decision with T26 and T27 partially verified. Resume the checks below before activation. This gate follows [G4 closure](G4-STATUS.md). B26 and B27 are implemented on the feature branch. No release, CI identity, production migration, delivery or standalone change is authorized by this evidence.

|Story|Implementation|Observed evidence|Remaining acceptance|
|---|---|---|---|
|R26 · B26 · T26|[Registry](../../../apps/server/provenance/B26.md) and [migration 028](../../../apps/server/db/028.sql)|Two connections raced the same English variant and one inserted it. Incomplete locale sets and stale locks failed. Switching v1 → v2 → v1 → v2 succeeded. Deprecation retained reads. Quarantine denied new reads. Four stored variants, zero verified and zero returned by the runtime resolver under owner scope.|Divergent race, independent tenant and old deployment, wrong environment and commit, retention across restore and authenticated publication with G6 provenance. Keep the publisher role unassigned.|
|R27 · B27 · T27|[Admission](../../../apps/server/provenance/registered-admission.md), [renderer](../../../apps/server/provenance/renderer.md) and [client](../../../apps/client/README.md)|English and Brazilian Portuguese rendered in workers. Missing required input failed. Node permission checks ran separately on the pure renderer. Sealed bytes survived temporary PostgreSQL storage and matched after local opening following quarantine.|Verify denied contexts, deployed isolation and outbound activity, concurrent HTTP admission, lost acknowledgement and unchanged queue retry with resolution offline. Exercise quarantine during a live lease, recovery and queue selection.|

## Rehearsal boundary

The [operator](../../../apps/server/provenance/g5.mjs) reads the real G4 closure notice at commits 8ed14bb and 4166ed2. Run from apps/server with Node 26 and react-server conditions only on a fresh disposable child with migrations through 028. Supply the approved connection and inputs through protected stdin. Never reuse an existing registry. Owner rehearsal stores unverified artifacts. It cannot establish CI provenance.

The child outpost-g5check-20261219 came from development. The snapshot check used an ephemeral ML-KEM-768 pair and session-local storage without a queue insert or provider call. Independent review identified the outstanding-ticket quarantine race. The final SQL changes applied incrementally on that child include a locked release check at ticket consumption, a queued-row worker policy and a recovery exception for returning expired leases. Their live behavior remains pending. The child was deleted and only main and development remained.
