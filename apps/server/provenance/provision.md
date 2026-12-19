# Project recovery and provisioning

Run from the Outpost repository root on a trusted operator Mac with Node 26, the installed Server dependencies and the existing two-password recovery directory. The portal never receives recovery passwords, private keys or archives. Use a fresh disabled project. The new showcase namespace is `outpost-showcase-v2`. The original `outpost-showcase` belongs to the legacy Broker path. The slugs `mlkem` and `showcase` collide with reserved environment variables.

## Local rehearsal

The following test uses disposable keys and an in-memory Vercel CLI substitute. It does not read operator credentials or change any remote state.

```sh
(cd apps/server/portal && node prepare.mjs && npm run typecheck)
node --test apps/server/provenance/provision.test.mjs
```

## Operator steps

Use the exact disabled project slug. Confirm the recovery directory is owner-only, resolves to its canonical path and contains the original `owner-credentials.json`. Each command prompts locally for both passwords in their original order. Keep them separate. Never pass them as arguments or environment variables.

```sh
slug=outpost-showcase-v2
dir="$HOME/Documents/Outpost Recovery"
tool=apps/server/provenance/provision.mjs
node "$tool" prepare "$slug" "$dir"
node "$tool" verify "$slug" "$dir"
```

Preparation creates a fresh ML-KEM-768 key pair and a stable random 32-byte message MAC key. It writes only the encrypted bundle to `<slug>-v1.sealed.json` with exclusive creation. Two nested recovery envelopes bind the namespace, fingerprint and layer. An owner authentication tag protects the bundle against replacement. Verification opens both layers and proves a local challenge against the recovered key. Keep the printed public fingerprint independently and save the entire recovery directory offline. Verify that copy from an owner-only directory before proceeding. Use this tool for these bundles, as older recovery scripts expect a different payload.

Only after explicit production authorization, confirm the installed Vercel CLI executable is trusted and authenticated to the Outpost team. Run the following command with its absolute path.

```sh
node "$tool" publish "$slug" "$dir" "$(command -v vercel)"
```

Publication repeats recovery before writing any settings. It checks both production inventories and refuses collisions. The CLI receives secrets via standard input. The destinations are fixed in the script. For the uppercase slug with hyphens converted to underscores, Broker receives `SERVICE_<SLUG>_PRIVATE_V1` and `SERVICE_<SLUG>_RECOVERED_KEY_ID`. Server receives `PROJECT_<SLUG>_PUBLIC`, `PROJECT_<SLUG>_MAC` and finally `PROJECT_<SLUG>_RECOVERED_KEY_ID`. The operator attestation indicates a successful local restore. It cannot confirm a running Broker deployment.

Publication does not deploy, authorize the Worker, change routing, configure a sender or enable delivery. Redeploy the affected services with reviewed identity bindings. Compare the Server fingerprint with the independent record before binding the project and testing a restricted canary. Verify Broker authorization and delivery before cutover.

If any upload fails, keep the project disabled. Record only the names of settings created. Check both inventories, including the last attempted entry. Have an authorized operator reconcile partial writes before retrying with the same verified bundle. Never regenerate the MAC for an existing namespace. A full restore requires the same archive and owner credentials, independent fingerprint verification and separately approved infrastructure changes. This utility deliberately refuses to replace existing settings.
