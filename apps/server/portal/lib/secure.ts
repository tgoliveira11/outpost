import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { getServerSession, type NextAuthOptions } from "next-auth";
import { createSecureAuth, createNextAuthRouteHandlers } from "@tgoliveira/secure-auth/next";
import { authSchema } from "@tgoliveira/secure-auth/drizzle/schema";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";

const origin = "https://outpost-server.vercel.app";
const factorCookie = "__Host-outpost-factor";
function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Incomplete control plane configuration");
  return value;
}

export function invited(email: unknown): email is string {
  const owner = required("SERVER_ADMIN_EMAIL").toLowerCase();
  return /^[^\s,;@]+@[^\s,;@]+$/.test(owner) && typeof email === "string" && email.trim().toLowerCase() === owner;
}

function initialize() {
  const secret = required("NEXTAUTH_SECRET");
  const factorKey = required("TWO_FACTOR_SECRET_ENCRYPTION_KEY");
  if (secret.length < 32 || factorKey.length < 32 || secret === factorKey || required("NEXTAUTH_URL") !== origin) {
    throw new Error("Invalid control plane configuration");
  }
  let database: URL;
  try {
    database = new URL(required("SERVER_AUTH_DATABASE_URL"));
  } catch {
    throw new Error("Invalid control plane database configuration");
  }
  if (database.username !== "outpost_control" || database.pathname !== "/outpost_server" ||
      !database.password || !["postgres:", "postgresql:"].includes(database.protocol)) {
    throw new Error("Invalid control plane database identity");
  }
  // postgres.js sends unknown URI options as PostgreSQL startup parameters.
  // Pin TLS verification and honor only the dedicated connection coordinates.
  database.search = "";
  const sql = postgres(database.href, {
    max: 3, prepare: true, ssl: "verify-full", onnotice: () => {},
  });
  const auth = createSecureAuth({
    db: drizzle(sql, { schema: authSchema }),
    app: { name: "Outpost Server", slug: "outpost-server", baseUrl: origin },
    auth: {
      nextAuthSecret: secret, twoFactorEncryptionKey: factorKey, afterLoginPath: "/admin",
      afterLogoutPath: "/signed-out", requireEmailVerificationBeforeSignIn: true,
      securityNotifications: { enabled: false }, magicLink: { enabled: false },
    },
    server: { cookieSecure: true, environment: "production" },
    rateLimit: { store: "postgres" },
    passwordPolicy: { enforcement: "enforce", minLength: 16, requireUppercase: true,
      requireLowercase: true, requireNumber: true, requireSymbol: true },
    accountPolicy: { sendVerificationOnRegister: true, requireEmailVerificationBeforeSignIn: true,
      requireEmailVerificationForAccountApis: true },
    security: { sameOriginProtection: { enabled: true } },
    sessions: { singleActiveSession: true, maxAgeSeconds: 900 },
    admin: { enabled: false }, apiKeys: { enabled: false }, captcha: { enabled: false },
    accountLockout: { enabled: true, thresholds: [
      { attempts: 5, action: "freeze", freezeDurationSeconds: 300 },
      { attempts: 10, action: "freeze", freezeDurationSeconds: 900 },
    ] },
    webauthn: { rpId: new URL(origin).hostname, rpName: "Outpost Server", origin, originAliasPolicy: "none" },
    ui: { paths: {
      login: "/login", register: "/register", forgotPassword: "/forgot-password", resetPassword: "/reset-password",
      verifyEmail: "/verify-email", loginTwoFactor: "/login/2fa", loginComplete: "/login/complete", account: "/admin",
    } },
    email: {
      from: required("EMAIL_FROM"),
      provider: {
        async send({ to, subject, html, text }) {
          const path = subject === "Verify your email — Outpost Server" ? "/verify-email" :
            subject === "Reset your password — Outpost Server" ? "/reset-password" : null;
          if (!invited(to) || !path || !text?.includes(origin + path + "?token=")) {
            throw new Error("Unsupported control mail");
          }
          const response = await fetch("https://api.resend.com/emails", {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
            headers: { Authorization: "Bearer " + required("RESEND_API_KEY"), "Content-Type": "application/json" },
            body: JSON.stringify({ from: required("EMAIL_FROM"), to: [required("SERVER_ADMIN_EMAIL")], subject, html, text }),
          });
          if (!response.ok) throw new Error("Control mail unavailable");
        },
      },
    },
  });
  return { auth, sql };
}

let instance: ReturnType<typeof initialize> | undefined;
function runtime() { return instance ??= initialize(); }

// Delay secret access until the first dynamic request.
export const secureAuth = {
  getServices: () => runtime().auth.getServices(),
  get config() { return runtime().auth.config; },
  get routes() { return runtime().auth.routes; },
  get uiConfig() { return runtime().auth.uiConfig; },
};

// Secure Auth issues login tokens for both password-only and MFA logins.
// Bind the form verifier's one-use login token to the resulting signed session.
function proof(loginToken: string) {
  return createHmac("sha256", required("NEXTAUTH_SECRET")).update("outpost-factor-v1:" + loginToken).digest();
}
export async function markFactor(response: Response) {
  const location = response.headers.get("location");
  if (!location || response.status < 300 || response.status >= 400 ||
      new URL(location, origin).href !== origin + "/login/complete") return response;
  const { ctx } = await secureAuth.getServices();
  const pending = (response as NextResponse).cookies.get(ctx.getLoginPendingTokenCookieName());
  if (pending?.value) {
    (response as NextResponse).cookies.set(factorCookie, proof(pending.value).toString("hex"), {
      secure: true, httpOnly: true, sameSite: "strict", path: "/", maxAge: 120,
    });
  }
  return response;
}

function guarded(options: NextAuthOptions): NextAuthOptions {
  const original = options.callbacks;
  if (!original?.signIn || !original.jwt || !original.session) throw new Error("Unsupported auth callbacks");
  const verified = new WeakSet<object>();
  return { ...options, callbacks: {
    ...original,
    async signIn(args) {
      if (args.account?.provider !== "login-token" || !invited(args.user.email)) return false;
      const token = args.credentials?.loginToken;
      const signature = (await cookies()).get(factorCookie)?.value;
      if (typeof token === "string" && signature && /^[a-f0-9]{64}$/.test(signature) &&
          timingSafeEqual(proof(token), Buffer.from(signature, "hex"))) verified.add(args.user);
      return original.signIn!(args);
    },
    async jwt(args) {
      const jwt = await original.jwt!(args);
      if (args.user) jwt.ownerFactor = verified.has(args.user);
      return jwt;
    },
    async session(args) {
      const session = await original.session!(args);
      return { ...session, ownerFactor: args.token.ownerFactor === true };
    },
  } };
}

type Factory = Parameters<typeof createNextAuthRouteHandlers>[0];
export function withFactor(nextAuth: Factory): Factory {
  return options => nextAuth(guarded(options));
}

export async function requireOwner(requireMfa: boolean) {
  const services = await secureAuth.getServices();
  const session = await getServerSession(guarded(services.getAuthOptions())) as {
    user?: { id?: string; email?: string }; accountSessionId?: string;
    twoFactorPending?: boolean; twoFactorVerified?: boolean; ownerFactor?: boolean;
  } | null;
  const id = session?.user?.id;
  const email = session?.user?.email;
  if (!id || !invited(email) || !session?.accountSessionId ||
      session.twoFactorPending !== false || session.twoFactorVerified !== true) return null;
  const [row] = await runtime().sql`
    SELECT u.id, u.email, coalesce(f.enabled,false) AS enabled,
           (f.enabled AND s.created_at > f.enabled_at) AS current_factor
      FROM users u JOIN account_sessions s ON s.user_id=u.id
      LEFT JOIN user_two_factor_settings f ON f.user_id=u.id
     WHERE u.id=${id} AND u.email=${email} AND u.status='active' AND u.email_verified_at IS NOT NULL
       AND s.id=${session.accountSessionId} AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
       AND s.created_at>clock_timestamp()-interval '15 minutes'
       AND s.created_at>=u.email_verified_at AND s.created_at>=u.password_updated_at`;
  if (!row || (requireMfa && (!row.current_factor || !session.ownerFactor))) return null;
  return { id, email, sessionId: session.accountSessionId, mfaEnabled: row.enabled === true };
}

// Internal server modules only. Never serialize sessions or SQL clients.
export function controlDb() { return runtime().sql; }
