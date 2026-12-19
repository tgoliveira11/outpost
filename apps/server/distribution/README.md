# Private Server qualification · B38

Run `node apps/server/distribution/qualify.mjs` with Node 26.14.0 and Docker BuildKit. Builds need registry access. Use a trusted clean checkout. The script makes two temporary allowlisted contexts, installs from the Server lock in separate uncached builds and prints a temporary evidence directory. Local images remain available for inspection. No registry push, host port, database URL or signing secret is needed.

The digest-pinned Alpine image runs the current health handler as node on port 8080. It includes Server source and excludes worker, portal and deployment configuration. It exposes no messaging operations. During smoke it listens only on container loopback with external networking disabled, a read-only filesystem and all capabilities dropped. The expected readiness failure reflects missing credentials. No healthy database, dispatch or production deployment is exercised.

## Local rehearsal

From this directory we ran `sh build.sh "$work/a"` and `sh build.sh "$work/b"` with an absolute temporary work directory, followed by `node qualify.mjs --check-pair "$(cat "$work/a")" "$(cat "$work/b")"`. This last form only rechecks trusted local images. It assumes the same recipe and lock are still on disk.

- Linux arm64 returned matching normalized /srv SHA-256 `19ee2fb464524dd4f2096e52e479eb44d40bd2a116b207d2a866b67bfc1e6c99`. Hash inputs cover sorted paths, modes, ownership, symlink targets and regular file bytes. The raw image digests differed (`0b9e6e18…` and `44d06a70…`). Filesystem timestamps and layer metadata are outside this comparison. The cause of raw drift remains unverified.
- Both JSON inventories matched with Node version, 130 application and npm entries and 19 Alpine packages. This SBOM omits separately bundled tooling such as npm internals. Independent image scanning, vulnerability and license review remain open.
- An ephemeral Ed25519 key signed the manifest binding image IDs, SBOM, lock and Dockerfile hashes. Verification passed and rejected altered bytes. The public key accompanies the evidence. Release identity, reviewed commit provenance and independent approval remain open.
- A temporary local tag selected a synthetic prior image, the candidate and then the prior image. Each selection verified image identity, GET health 503 with messaging disabled, POST health 405 and POST messages 404. The prior image adds a label to the first build. This checks image selection and restart only. Separate evidence is required for rollback across actual releases, data compatibility and restore.
