# Server first access

The [invitation page](https://outpost-server.vercel.app/register) accepts only the address held in SERVER_ADMIN_EMAIL. The owner runs the following steps personally.

1. Request verification. The service creates an ordinary unverified account with a random discarded credential. If the account exists but is unverified, request another verification link. Only the latest link should be used.
2. Open the email, confirm ownership and [request a password link](https://outpost-server.vercel.app/forgot-password). Use a unique password of at least 16 characters with uppercase, lowercase, numeric and special characters.
3. [Sign in](https://outpost-server.vercel.app/login) to enroll an authenticator. Confirm its six-digit code, save the single-use backup codes privately, then sign in again.
4. The [read-only panel](https://outpost-server.vercel.app/admin) requires a fresh second factor, a current account session, a matching active verified identity and an enabled factor. Access is limited to 15 minutes from session creation. Enrollment alone cannot unlock the panel. No API key controls, messaging or Secure Auth administrator role are granted.

Never send anyone the password, setup image, enrollment secret, codes, email links or session cookies. If verification fails, check aggregate account and mail-provider status. Avoid exporting log lines or query strings. Request another link only after resolving the error. Do not clear factors to restore access. A separate operator and an independently tested recovery procedure are still required for G2.

## Deployment

Use Node 26. From this directory run `npm ci --ignore-scripts`, `npm run prepare:runtime`, `npm run typecheck` and `npm audit`. The prepare step copies the reviewed health handler and its three local dependencies into an ignored runtime folder. Vercel builds this directory alone for the outpost-server project. Preserve the existing health route and production database secrets. Run `npm run check:portal` from the parent directory after promotion. Check authenticated behavior separately with the authorized owner. Roll back to the prior health-only deployment if an access boundary fails.

Apply [016](../db/016.sql) once per authorized branch after runtime grants. Use a dedicated outpost_control TLS connection to outpost_server in SERVER_AUTH_DATABASE_URL. The login cannot access the showcase, application messaging, machine credentials or user role updates. The dashboard permission is application-level. Do not grant database administration.

Keep NEXTAUTH_URL fixed to the production origin. Use independent NEXTAUTH_SECRET and TWO_FACTOR_SECRET_ENCRYPTION_KEY values. Preserve the encryption key across deploys. Configure EMAIL_FROM and a sending-only domain-restricted RESEND_API_KEY dedicated to Server identity verification and password setup. Authentication email goes directly through the provider. Central routing and the separate PostForge queue stay outside this flow. Never copy production secrets into preview builds.
