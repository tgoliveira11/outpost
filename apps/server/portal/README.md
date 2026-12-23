# Server first access

## Local login maintenance

The owner portal uses the Secure Auth 0.16.3 login and MFA forms. The invited
owner can use a password or a registered sign-in passkey. Both paths require
the existing second factor for administrative access. OAuth is disabled.
The Server checks the live session and owner proof independently of the UI.
Service Vault credentials remain separate. The showcase has its own [login checks](../../showcase/README.md).

- Install both Server and portal lockfiles. Run `npm run check:published` and
  `npm run check:flags` from the Server and `node --test test/login-autofill.test.mjs`
  from the portal. The latter renders the installed UI with a simulated
  challenge and request context. It does not exercise browser WebAuthn.
- For a separately authorized browser check, use Firefox on a trusted HTTPS
  origin, an unlocked Enpass vault, one matching entry, page-load fill,
  sign-in after fill and automatic OTP. Keep the callback on the same origin.
- Inspect the initial email, password and MFA documents. Only the email may
  cross the password navigation via session storage. Verify a visible read-only
  username and one six-digit submission, including a leading zero. Check
  manual entry, errors, backup selection, back navigation and duplicate prevention.
  Never capture form values, cookies or tokens. Confirm the server still
  denies unverified accounts and sessions without a fresh owner factor.
- Exercise password autofill, then sign in with a passkey on each login
  step. On the password step, wait for the saved password to fill and move
  directly to the passkey button without focusing the password manually.
  Hover for eight seconds before selecting it. Repeat after selecting the
  matching Enpass item again. Each passkey attempt should record one
  successful verification, zero password submissions, one successful MFA
  submission and an authenticated Server access page.
- Sign out and wait at least ten seconds on `/signed-out`. Confirm the session
  stays anonymous and no password or OTP form is posted. Only the explicit
  sign-in link should return to the form.

## Enrollment

The [invitation page](https://outpost-server.vercel.app/register) accepts only the address held in SERVER_ADMIN_EMAIL. The owner runs the following steps personally.

1. Request verification. The service creates an ordinary unverified account with a random discarded credential. If the account exists but is unverified, request another verification link. Only the latest link should be used.
2. Open the email, confirm ownership and [request a password link](https://outpost-server.vercel.app/forgot-password). Use a unique password of at least 16 characters with uppercase, lowercase, numeric and special characters.
3. [Sign in](https://outpost-server.vercel.app/login) to enroll an authenticator. Confirm its six-digit code, save the single-use backup codes privately, then sign in again.
4. The [restricted panel](https://outpost-server.vercel.app/admin) requires a fresh second factor, a current account session, a matching active verified identity and an enabled factor. Access is limited to 15 minutes from session creation. Enrollment alone cannot unlock the panel. G2 exercise revocation remains separate from scoped showcase credentials. This panel grants no general-purpose key management or Secure Auth administrator role.

Never send anyone the password, setup image, enrollment secret, codes, email links or session cookies. If verification fails, check aggregate account and mail-provider status. Avoid exporting log lines or query strings. Request another link only after resolving the error. Do not clear factors to restore access. A separate operator and an independently tested recovery procedure are still required for G2.

## Sign-in passkeys

After signing in with password and MFA, choose **Manage sign-in passkeys**
on [Server access](https://outpost-server.vercel.app/admin). On the
[passkey page](https://outpost-server.vercel.app/admin/passkeys), register
a new credential and confirm creation in your authenticator. Confirm the
new entry appears. Retain your password and backup codes. To remove a login
credential, choose the entry on this page and confirm removal. Listing,
registration and removal require a current MFA-verified owner session.

Use the exact HTTPS origin `https://outpost-server.vercel.app` with RP ID
`outpost-server.vercel.app`. Preview URLs and other deployments cannot
substitute their own origin. Keep Service Vault passkeys distinct even on
this hostname. Adding or removing a sign-in credential never changes Worker
authorization or enrolls a Vault credential.

The [login proxy](proxy.ts) forwards only native POSTs on `/login` and
`/login/2fa` to the guarded form endpoints. Without a valid pending owner
challenge, GET `/login/2fa` returns 307 to `/login?error=expired_challenge`.
A successful passkey assertion starts an MFA challenge. The verified form
completion binds the factor proof to the one-time session exchange.

## Deployment

Use Node 26. From this directory run `npm ci --ignore-scripts`, `npm run prepare:runtime`, `npm run typecheck` and `npm audit`. The prepare step copies the reviewed health handler and its local dependencies, including the storage indicator into an ignored runtime folder. Vercel uses the portal as its project root within the repository. Preserve the existing health route and production database secrets. Run `npm run check:portal` from the parent directory after promotion. Check authenticated behavior separately with the authorized owner. Apply [054](../db/054.sql) only after reviewing the [database checks and rollback](../db/README.md#server-sign-in-passkeys). Coordinate Server, Worker, Broker and the release record using the [Worker procedure](../worker/README.md). If an access boundary fails, restore the matching prior deployments and pins together before reverting the grants.

Apply [016](../db/016.sql) once per authorized branch after runtime grants. Use a dedicated outpost_control TLS connection to outpost_server in SERVER_AUTH_DATABASE_URL. The login cannot access the showcase, application messaging, machine credentials or user role updates. The dashboard permission is application-level. Do not grant database administration.

Keep NEXTAUTH_URL fixed to the production origin. Use independent NEXTAUTH_SECRET and TWO_FACTOR_SECRET_ENCRYPTION_KEY values. Preserve the encryption key across deploys. Configure EMAIL_FROM and a sending-only domain-restricted RESEND_API_KEY dedicated to Server identity verification and password setup. Authentication email goes directly through the provider. Central routing and the separate PostForge queue stay outside this flow. Never copy production secrets into preview builds.

## Showcase machine keys

At [/admin/machine-keys](https://outpost-server.vercel.app/admin/machine-keys), the MFA-verified owner can manage the approved `outpost-showcase` identity mail service only. [Migration 037](../db/037.sql) binds the owner and service, limits the grant to `messages:send` and records changes. MCP clients use their own controls. Production requires the pinned Server project and matching `SHOWCASE_SERVICE_ID`. Issuance and rotation additionally require the showcase activation checks, `OUTPOST_SHOWCASE_MAIL=enabled` and Secure Auth 0.16.3. Listing and revocation remain available when admission is off.

The page calls same-origin JSON POST `/api/control/machine-keys` with a five-minute session proof. Listing returns metadata only. Confirm each change. Issue and rotate default to 30 days on every operation. Select **Never expires** and confirm the warning to request a key without automatic expiry. Only these two operations accept the optional boolean `neverExpires`. Explicit `true` requires matching database support and returns `expiresAt: null`. A leaked key could remain usable indefinitely. Review access regularly and revoke or rotate manually. Rotation renews the grant and allows at most one hour of overlap. Transfer the one-time value directly into the showcase production secret, redeploy the client, verify acceptance and revoke the old key. The panel does not update Vercel. Do not log or paste the value into tickets. If confirmation is interrupted or the secret is lost, refresh the list before retrying and revoke any inaccessible key. Sign in again after the MFA session expires.

## G2 revocation

After [017](../db/017.sql), only operator-enrolled, owner-bound, unexpired metrics credentials with the exact exercise name can appear. Sign in again if the session is older than 15 minutes. Refresh before confirming if the five-minute confirmation window expired. The browser receives an opaque identifier, expiry and session-bound confirmation proof. The application validates same-origin JSON, explicit confirmation, signed MFA and a live verified owner before calling the published Secure Auth revokeKey method. The transaction scopes its repository to a security-barrier view with no secret material. A trigger rechecks eligibility under lock and records revocation of both the key and binding with one audit record. A transaction-local confirmation is required for success. No direct table grant or general admin endpoint is exposed.

The exercise was completed once. Do not reissue the key or clear enrollment history to repeat it. A future credential or broader delegation needs a new decision. If the panel reports an uncertain result, check the audit and reload before retrying.

The storage indicator describes the Server message ledger. Blocked means the production public key or required runtime is unavailable. The identity emails for enrollment and password reset go directly to Resend and are outside that ledger.

## Service Vault

Open [Server access](https://outpost-server.vercel.app/admin) after fresh owner MFA. Choose **Register first passkey**, then **Create passkey**. Use a discoverable credential with local user verification on the exact production hostname. Add a backup passkey on an independent device using **Add a backup passkey** and an existing passkey assertion. Owner registration does not authorize the Worker. Confirm **Authorize Outpost Worker** or **Revoke worker access** with a fresh passkey. Reload after five minutes for a new CSRF proof. Each ceremony expires after two minutes. Opening and delivery remain blocked.

GET /api/vault/health checks the Broker public key internally against the configured SPKI and independent production fingerprint, verifies the control identity, and requires denial by the workload API. The public result contains only verification and delivery booleans. Never forward credentials or key material to the browser. See [release coordination](../../../docs/discovery/OUTPOST-DISC-001/SERVER-KEY-CUSTODY.md) before deploying a new Server version.

## Message decision endpoint

POST /api/message-policy is a machine endpoint with a single-use 256-bit bearer ticket, no origin, query parameters or request body. Never place tickets in URLs, retries or logs. The Server consumes the reservation via the scoped database function before asking for the current Service Vault revision. It obtains a Vercel OIDC token for the exact claim and sends it to the pinned Worker origin. The Worker separately authenticates to the Broker. The response is a policy decision only. All successful responses require delivery=false. No API accepts a caller-provided message identity, expiry or exercise flag at the Server.

## G4 owner overview

The read-only [access overview](app/admin/overview/page.tsx) is under /admin/overview in the development branch. It uses the existing MFA-protected owner session, control database and broker status. Recheck the same live session before rendering. No production deployment has been performed for this route. See the [B22 evidence and limitations](../../../docs/discovery/OUTPOST-DISC-001/G4-STATUS.md).

## B22 scoped operations

[Operations](app/admin/operations/page.tsx) at /admin/operations requires a fresh verified owner session and an explicit database grant per application environment. Apply [025](../db/025.sql) in an approved owner transaction after 024. No automatic assignments are created. The application login receives only function execution on this surface. The database owner receives schema usage and execution of a restricted aggregate helper. Keep the portal connection private. The portal verifies signed MFA and the owner allowlist before SQL. Database session identifiers alone do not prove MFA.

Only a separate authorized database operator may provision an expiring assignment. Bind its actor UUID to one immutable namespace, tenant, application and environment. Use read-only scope by default. Revoke the assignment rather than repurposing its ID. The dashboard limits reads to 50 grants, 50 services per grant, ten failed message identifiers and ten recent disable decisions. Policy domains reflect stored policy records. Provider bindings do not imply successful delivery. No content or recipient identifiers are projected.

The [disable endpoint](app/api/control/disable/route.ts) requires same-origin JSON, explicit confirmation, a fixed reason code and a five-minute proof bound to session, assignment, target and expected revision. It only permits disabling an existing service. Enabling a service or issuing credentials requires a separate workflow. The database locks the service before rechecking active operator, MFA enrollment, session and scope under shared locks. A successful disable rotates the service revision via migration 013. The audit insert and update share one transaction. A stale revision returns 409 after the reason and rejected decision commit. Authorization failures deny access without appending operator data. Refresh before retrying an ambiguous result.

Local type checking and the Webpack build covered compilation. T22 still requires live authorized views, revocation during a pending request, a successful disable and a stale rejection with audit readback. No live access, assignment, mutation or deployment follows from these checks.

## MCP machine credentials

The owner can open **Manage MCP clients** from Server access. This development feature stays disabled until both reviewed release activation and central authentication are enabled. No change to the existing G2 credentials is required.

With activation and the scoped database grants in place, select an eligible project, enter a non-sensitive client name and choose only the required scopes. Confirm the project and scopes before issuing. Save the credential directly in the trusted MCP host’s secret manager. The panel clears the display after one minute or dismissal. If creation is uncertain or the credential is lost, reload the list and revoke the affected client before creating another. Expand a client and confirm its ID to revoke it.

The panel uses POST /api/control/mcp-clients for list, create and revoke. Requests require current owner MFA, same-origin JSON and a five-minute session-bound proof. Refresh the page if the proof expires. This endpoint does not accept machine credentials.

### Vercel monorepo settings

Use the repository checkout with project root `apps/server/portal`, Node 26, Next.js and access to parent source files for [runtime preparation](prepare.mjs). The build runs preparation before Next.js. Uploading the portal directory alone cannot supply the parent files. Use a clean checkout. Keep automatic Git deployments from main disabled after merge, allow isolated previews and coordinate the deployment pins with the [Worker](../worker/README.md). Production credentials must stay in their original project and environment.

### Showcase sender credentials

Set SHOWCASE_RESEND_KEY only in Server production with sending access restricted to outpost.tgoliveira11.tech. Verify the domain in Resend and register it for outpost-showcase before selecting it in Senders. The relay selects the credential from the encrypted message's validated From domain before reserving a send. Missing credentials and unknown domains fail closed. Legacy envelopes and mail.tgoliveira11.tech senders still use RESEND_API_KEY. Preserve that key for Server authentication and existing messages. The admission identity remains unchanged when the admin changes the default From.

Sender policy writes use a JSON string bound as text and cast to JSONB in PostgreSQL. Drizzle replaces the shared postgres.js JSON serializers, so passing a policy object through tx.json can fail before the query reaches PostgreSQL. The form requires a fresh MFA session and a five-minute proof scoped to the project. Reads pass SQL NULL. Revision checks, verified domain checks and the audit write remain inside the database function.

## Mail projects

Use [Mail projects](https://outpost-server.vercel.app/admin/projects) with a fresh owner MFA session. Forms expire after five minutes. Reload after another operator changes a revision. The former one-time four-client pilot has been retired from the UI.

1. Apply [050](../provenance/admin-db.md) once. Create a draft with a permanent lowercase ID and HTTPS application origin. A draft cannot deliver. The showcase replacement uses `outpost-showcase-v2` and inherits its verified sender. Follow the [publisher handover](../../showcase/central-mail.md).
2. Create and verify the exact sending domain in Resend. The operator registers the verified assignment in the database, configures the domain-restricted provider key and installs a restricted recipient eligibility connection. No Resend account administration credential belongs in the portal. Choose Assign registered domain and configure Senders. The original showcase transfer has a dedicated action.
3. Complete the [two-password recovery rehearsal](../provenance/provision.md). After provisioning and publishing the pinned services, choose Bind recovered key. The portal checks the public key fingerprint against the recovery pin. It cannot recover private material or prove the current Broker is reachable.
4. In Machine keys issue a project-specific Secure Auth credential. Store the one-time value in the client production secret store. Only messages:send is granted. The separate experimental MCP control plane does not grant project delivery access.
5. Authorize account canary, validate admission and delivery to the verified owner and reconcile the queue. Authorize full delivery sets a budget of 30 per hour. Adjust limits and permitted streams separately. Only registered event sources support additional message types. Existing secondary URLs remain intact. For the publisher the editorial eligibility function still restricts recipients to the invited owner.
6. Suspend delivery to block new admissions. Reconcile outstanding provider attempts and receipts before resuming. Resume restores the previous scope. Review signed webhook events on both namespaces throughout a showcase rollback window, including late complaints and bounces. Do not transfer a suppression by copying an HMAC between projects.

Run the portal tests with Node 26 from this directory.

```sh
node prepare.mjs
npm run typecheck
node --test test/*.test.mjs
```

## Showcase opens

Open the [Outpost](https://outpost-server.vercel.app/admin/projects?project=outpost-showcase-v2) or [PostForge](https://outpost-server.vercel.app/admin/projects?project=postforge-showcase) project with fresh MFA. Reports are isolated by project. **Showcase opens** lists the ten most recent tracked messages sent within 30 days. Refresh after opening a new sign-in notice with external images enabled. The report shows UTC timestamps for queue admission, the earliest signed Resend delivery event and the first Outpost pixel request. A dash means the corresponding evidence is absent. A proxy or scanner can fetch the image without human interaction. Image blocking can prevent detection.

Only verified HTML account messages in these two showcases receive the 1×1 GIF at relay time. The sender, plain text, links and delivery idempotency key stay unchanged. The relay registers the digest in a savepoint within the reservation transaction. On tracking failure the original HTML can still be sent if the reservation transaction remains valid and commits. Such messages do not appear in the open report. No additional message is sent. The handler accepts authenticated opaque tokens at GET /api/open/[token] on the production Server. HEAD never records a view. Invalid requests and storage errors return the same image as valid requests. Keep token URLs out of logs, screenshots and support tickets. Hosting infrastructure can process request metadata independently. The tracking table stores no address, IP, browser or raw token.

Apply [051](../db/051.sql) after 050 before promoting the linked services. The 30-day window starts at queue admission. Bounded housekeeping removes expired rows during preparation and retention. Historical messages have no pixel. Keep click tracking off. The first-party pixel works independently of native Resend tracking. The first-party event is separate from Resend events and never creates a provider webhook. No redirect or click collection is used. A rollback to pre-051 services stops injection and disables the endpoint. Keep the additive schema for the retention period.

### PostForge activation

Apply [052](../db/052.sql) after 051 and before promoting the linked services. Preserve the existing sender, application origin and DNS. The Server appends one image to validated PostForge HTML fragments or inserts it before the closing body tag of full documents. Text-only mail and templates already containing images pass through without an extra image. No links are rewritten. PostForge uses a separate project MAC and authentication context. Existing Outpost pixel URLs remain valid. Rollback to 051-compatible services stops PostForge injection and collection without removing stored observations. See the [database contract](../provenance/open-tracking-db.md).

Sign in to the PostForge showcase, open the new account notice with images enabled and refresh the PostForge report. Compare delivery and first open for the same message. Never fetch the actual pixel manually to validate a production open.

The project messages endpoint schedules a [Worker wake](../worker/README.md#immediate-project-delivery) after commit on fresh admissions only. A 202 means persisted. Delivery still depends on the Worker and its authorization checks.

### Delivery timing and source checks

Measure admission from the project API request to its 202 response separately from queue-to-delivery time. Next.js may continue processing after returning 202. Do not add nested function durations to the parent duration. Use signed sent and delivered event timestamps joined by namespace, message and receipt. Never log addresses, payloads, tickets or tokens to time a send.

Per-project pools retain up to two eligibility connections with a 90-second idle timeout. Protocol-level prepared statements reduce repeated query setup. Every send rechecks the source under lock. After the Worker proof and message MAC pass, the Server overlaps Vault confirmation with eligibility verification. Reservation waits for both. The relay stops starting provider calls 14 seconds after the start of these checks, leaving the entire 8-second provider timeout inside the 25-second source idle window. A single-statement reservation commits before dispatch. A tracked message also commits its optional pixel registration in the same transaction. A ticket mismatch always prevents dispatch. Reconcile any attempted row with an uncertain outcome rather than retrying it automatically.
