# Central database installation record

The Neon project has separate `development` and `main` branches. Each branch has both databases. This was a clean installation. Do not rerun first-install role creation, recreate the journal or reapply a baseline on an existing database. Check the branch, database, role memberships and migration journal before every change. No standalone database belongs to this procedure.

## Applied sequence

1. Check for an empty target, verify the package and PostForge archive pins, and use Drizzle's readMigrationFiles with the installed Secure Auth migrations for outpost_server and the assembled reader's drizzle directory for outpost_showcase. Apply each ordered set in a transaction with its original breakpoints and hash and folderMillis values in drizzle.__drizzle_migrations. PostForge already includes its own identity schema. Never run a seed.
2. In outpost_server, render [001.sql](001.sql) with [neon-bootstrap.mjs](neon-bootstrap.mjs). The adapter expects the Neon database owner and PostgreSQL 16 or newer. It sets the creator's SET privilege for the non-login schema owner. Reset the local role and search path after bootstrap before [013.sql](013.sql), then apply [014.sql](014.sql). These private Server migrations are separate from the upstream Drizzle journal. They ran in one outer transaction on each branch.
3. Apply the [Server grants](runtime.sql) in outpost_server. In outpost_showcase apply [reader login](../../showcase/db/runtime.sql) and [reader projections and policies](../../showcase/db/reader.sql) together. The runtime files record the initial permissions with explicit target checks. Only issue login secrets after access restrictions are active.
4. Check both migration journals against all original hashes and timestamps. Verify role, schema, function and table privileges, including denial of cross-database access, before installing any application secret.
5. Use unique credentials per environment and per role. Pass the direct TLS URL over protected input to Vercel as a sensitive production variable on its corresponding project only. Never link a general-purpose database owner URL. Preview and development do not share production secrets.

6. For the approved PostForge portal, apply [publisher grants](../../showcase/db/publisher.sql) on outpost_showcase. Do not grant the publisher access to the former mail queue. Only the production publisher login received a Production secret in Vercel, named POSTFORGE_DATABASE_URL. Public content reads continue to use the reader.

## Verification

Run the applicable command in apps/server with only the appropriate protected environment available. The check does not print URLs or records.

```sh
node db/check-access.mjs outpost_server_app
node db/check-access.mjs outpost_verifier
node db/check-access.mjs outpost_showcase_app
```

The verifier uses SECURE_AUTH_DATABASE_URL. The other two commands use their own project's DATABASE_URL. The reader must resolve posts, assets and redirects through outpost_reader. The application login switches roles within a transaction. The verifier can read the key table and touch last_used_at. It cannot modify hashes or read users. No application role can connect to the other project's database.

If a future check fails, halt deployment, disable affected access, preserve the journal and investigate on an isolated recovery branch. Restore revoked credentials and policy state before traffic. Do not drop tables, reset journals or import standalone data to repair a failed rollout.

## First-access login

[016.sql](016.sql) ran in a separate transaction on each Server branch. The dedicated production login passed direct TLS, database identity, registration grant, API key denial and cross-database denial checks. The portal uses SERVER_AUTH_DATABASE_URL. No human was promoted by this migration. The [restricted onboarding runbook](../portal/README.md) covers first sign-in.

## Revocation and storage boundaries

[017](017.sql) and [018](018.sql) were installed on development and main, in that order, in separate owner transactions. The portal login has access only to the scoped revocation view for key operations. A post-install check confirmed no base-key reads and no issuance. The identity resolver still checks both revocation fields. Never grant portal access to the enrollment or audit tables.

Both databases reported validated checks on op.messages.snapshot and op.inbox.body. The receipt of an envelope by PostgreSQL proves its shape only. The trusted Server application seals the complete canonical message bytes before writing. Opening requires the corresponding private key and exact binding context. The inbox has no runtime writer. The retention trigger allows only an eligible replacement with the redacted marker. No historical messages were rewritten. Keep dispatch closed if custody, recovery or operator evidence is missing.

## Permanent message policy

Apply [019](019.sql) and [020](020.sql) in order, once, as a single owner transaction on a fresh target after 018. They were applied on development and main. The Worker role can issue a ticket for a due, unsuppressed row in its scoped namespace. The database stores only its digest. The control login can execute outpost_leases.consume, but cannot issue tickets, read tickets or access the messaging schema. The routine locks the matching ticket and checks the actual production row, fence, generation, lease, suppression and envelope. It returns only a binding digest, deadline, key ID and exercise flag. The reserved G2 lane is excluded from op.due even on lease expiry.

The [decision caller](../src/message-policy.ts) commits before making an HTTP call. A spent ticket stays spent on timeouts. Reconcile with the Broker audit before assigning another lease. A hard crash may leave a pending row in the isolated lane. Review and close it under the existing retention procedure. Never move it into a delivery lane.

## Queue recovery

Apply [021](021.sql) once in an owner transaction after 020. Development and main have the same function. The Worker may call op.recover_policy() without reading the ticket table. The function locks a matching expired ticket before the message, checks namespace, generation, fence and deadline, then writes state and audit in the same transaction. It processes at most one reservation per call. Missing or mismatched tickets do not permit automatic requeue. Investigate any orphaned sending rows separately.

Consumed tickets and provider attempts require reconciliation. A failed row with a queue recovery held event must remain outside automatic dispatch. Inspect the Vault decision and provider history before any separately authorized incident replay. An eligible unused ticket permits requeue up to a total of three reservations per generation. Expiry and either suppression scope override requeue. The G2 policy-only lane stays excluded.

## B15 telemetry

[022.sql](022.sql) was exercised only in a rolled-back development transaction. It has no persistent deployment. Apply once after 021 in an owner transaction only after rollout approval. See [B15](../provenance/B15.md) for privileges, flush ownership, retention and limitations.

## G3 development migrations

Apply 022, 023 and 024 in order after 021 in an approved owner transaction. The [queue and retention contract](../provenance/b20-b21.md) requires these schema changes before running the new code. Only disposable Neon children received them. No persistent deployment is authorized. The relay schema is a host concern and must remain isolated from runtime Server credentials.

## G4 development migrations

Apply 025, 026 and 027 after 024 in an approved owner transaction only. The operations panel, routing triggers and metrics require these migrations. No default grants, routes or budgets are seeded. See [G4 evidence](../../../docs/discovery/OUTPOST-DISC-001/G4-STATUS.md) for the disposable branch checks and the limits of rollback.

## G5 development migration

Apply 028 after 027 in one owner transaction on an approved isolated copy. Keep op_template_ci without members. The migration also replaces the 019 consume function to check quarantine before ticket consumption. See [registry controls](../provenance/B26.md).

## G7 optional wake migration

Apply [030](030.sql) after 028 in one owner transaction. No 029 database migration is required. Only a disposable local installation has been exercised. See [B30](../provenance/B30.md) before enabling any loop.

## G8 private migrations

Apply [034](034.sql) and [035](035.sql) after 030 in separate owner transactions on a disposable installation. Only the private review flow writes the review table. The MCP management flag defaults to false. Review the [key boundaries](../provenance/MCP-KEYS.md) before activation. No hosted installation has been migrated for G8.

## Project senders

Run [040](040.sql) after 039 as one owner transaction on the provisioned Server. The initial assignment requires prior Resend verification of mail.tgoliveira11.tech for the showcase. Each exact domain belongs to a single namespace. The operator registers verified domains. Owners can select only their assigned verified domains, set a default and toggle both overrides. Concurrent edits require reloading the latest revision. The current portal delegates administration only to the production showcase owner via showcase_guard. Provision separate authority before onboarding another project. Never reuse this guard as a global administrator.

### Production project administration

[050](050.sql) supersedes the one-project and fixed-release restrictions described for earlier migrations. Follow the [operator procedure](../provenance/admin-db.md) and [portal workflow](../portal/README.md#mail-projects). Installation leaves existing project budgets, credentials and delivery states unchanged.

## Server sign-in passkeys

Apply [054](054.sql) once on an approved Server database after [016](016.sql)
and the Secure Auth schema. Use a single transaction as `neondb_owner` on
`outpost_server`. Record the existing grants first. Confirm that
`outpost_control` already has SELECT on `public.passkey_credentials` and
that the counter, counter revision, last-use and revocation columns exist.
Stop on unexpected privileges or a schema mismatch.

Check effective permissions with `has_table_privilege` and
`has_column_privilege`. The new privileges are INSERT on the credential
table, UPDATE on only the four named columns, and SELECT, INSERT and DELETE
on `public.webauthn_challenges`. Verify that credential deletion and updates
to the owner and public key remain denied. No table, login, ownership or
Service Vault permissions change. Follow the [portal checks](../portal/README.md#local-login-maintenance)
before enabling owner registration.

For rollback, first restore the previous coordinated release and verify
password and MFA access. If the preflight confirmed that all of the following
privileges were absent before 054, revert only those grants as the same owner.

```sql
BEGIN;
REVOKE INSERT, UPDATE (counter, counter_revision, last_used_at, revoked_at)
ON public.passkey_credentials FROM outpost_control;
REVOKE SELECT, INSERT, DELETE ON public.webauthn_challenges FROM outpost_control;
COMMIT;
```

Compare effective privileges with the original inventory. Keep the SELECT
grant from 016, registered credentials, challenge records and audit history.
Do not alter the Vault database or remove credentials from authenticators.
