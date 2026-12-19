# Template release operator

The [manual caller](../../.github/workflows/outpost-notice-check.yml) pins the [reusable workflow](../../.github/workflows/outpost-templates.yml) to ea8cc9221ffd720f21f10f632190aee623b24fac. It grants read access only. It never requests publication. The workflow pins its tooling to a784bd3101ef39e77cb4cbb574d3a251eafe34f7. Keep both commits reachable during maintenance. Repin the caller and Server allowlist together after reviewing changes.

## Before enabling any publisher

1. Review the [compiler inputs](../compiler/README.md), snapshots, accessibility, source redaction, action revisions and dependency advisories. Only a self-contained JSON family and its approved snapshots participate in the diff. External layouts must be flattened before review. The compiler has no package dependencies. Its import graph and the pinned Node runtime still require review.
2. Confirm access to the pinned tooling repository from both jobs. Private cross-repository checkout is unsupported with an ordinary caller token. Protect the publishing branch, workflow files, source paths and environment named outpost-templates. Require independent environment review. Follow the [Server trust requirements](../server/provenance/B29.md). The adapter remains unmounted.
3. Only a separately approved protected push caller may request publication. Grant contents read and id-token write for that call. Place OUTPOST_PUBLISH_KEY in the protected environment only. Never inherit application secrets. Bind the principal to one family and namespace. The publisher uses only the fixed Outpost Server template endpoint. The build consumes JSON as data and runs no application code.
4. For each family, supply previous_sha and previous_lock from the last acknowledged deployment record. Omit both only on initial enrollment. A full checkout allows comparison across multi-commit pushes. Both current inputs always compile. Reproduce the previous lock using its source revision before comparing paths. Missing history, a mismatched lock, a changed compiler or an unversioned edit requires reconciliation. A skipped job is never a release approval.
5. Independently persist the approved source revision, lock bytes and artifacts. The workflow transfer artifact expires after one day. Do not store JWTs or credentials. Require the nonempty verified_lock output to equal the reviewed release hash before a separate promotion. A missing output preserves the existing approved lock and blocks any new deployment. A partially accepted release has no promotion authority. Retry the same revision and bytes with fresh proof. If necessary, restore the previous verified lock using the registry compare-and-swap procedure. Never rebuild an old version under a new commit.

## Local verification

From a committed checkout run the following commands. They use the tracked notice without network access or credentials. The two refusal cases emit the generic publication failure message by design.

```sh
npm --prefix apps/compiler run check
bash apps/template-publisher/check-plan.sh
bash apps/template-publisher/check.sh
actionlint .github/workflows/outpost-templates.yml .github/workflows/outpost-notice-check.yml
npm --prefix apps/server run typecheck
```
