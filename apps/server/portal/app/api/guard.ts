import { secureAuth, invited } from "@/lib/secure";

export const reject = (status = 403) => Response.json({ error: "Request unavailable." }, { status });
export function sameSite(req: Request) {
  const origin = new URL(secureAuth.config.app.baseUrl).origin;
  const url = new URL(req.url);
  // A no-referrer form navigation may serialize its Origin as null.
  // Only accept that case for login forms carrying browser Fetch Metadata.
  const source = req.headers.get("origin");
  const localForm = source === "null" && req.headers.get("sec-fetch-site") === "same-origin" &&
    req.headers.get("sec-fetch-mode") === "navigate" &&
    ["/login", "/login/2fa", "/api/auth/login/start-form", "/api/auth/login/verify-2fa-form"].includes(url.pathname);
  return (source === origin || localForm) && url.origin === origin && !url.search;
}

export async function requestLink(req: Request, signup: boolean) {
  if (!sameSite(req)) return reject();
  const body = await req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const accepted = () => Response.json({ accepted: true }, { status: 202 });
  if (!invited(email)) return accepted();
  const { repos } = await secureAuth.getServices();
  const existing = await repos.userRepository.findByEmail(email);
  const { register, verifyEmailResend, forgotPassword } = secureAuth.routes;
  if (signup ? existing?.emailVerifiedAt : !existing?.emailVerifiedAt) return accepted();
  const create = signup && !existing;
  // The requester can never choose the initial credential. Only the inbox
  // holder can confirm and then request the password-setting link.
  const payload = create
    ? { email, password: "Az9!" + crypto.randomUUID() + crypto.randomUUID().slice(0, 28) }
    : { email };
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  const action = create ? register : signup ? verifyEmailResend : forgotPassword;
  const result = await action.POST(new Request(req.url, {
    method: "POST", headers, body: JSON.stringify(payload)
  }));
  if (!result.ok) return reject(result.status === 429 ? 429 : 503);
  return accepted();
}

export async function redeem(req: Request, verification: boolean) {
  if (!sameSite(req)) return reject();
  const { token } = await req.clone().json().catch(() => null) ?? {};
  if (typeof token !== "string" || !token || token.length > 512) return reject(400);
  const { ctx, repos } = await secureAuth.getServices();
  const entry = await repos.accountTokenRepository.findValidToken(
    ctx.hashOpaqueToken(token), verification ? "email_verification" : "password_reset"
  );
  if (!entry?.userId || !entry.email || !invited(entry.email)) return reject(400);
  const user = await repos.userRepository.findById(entry.userId);
  if (!user || !invited(user.email) || user.status !== "active" ||
      (!verification && !user.emailVerifiedAt)) return reject(400);
  const action = verification ? secureAuth.routes.verifyEmailConfirm : secureAuth.routes.resetPassword;
  const result = await action.POST(req);
  return result.ok ? Response.json({ success: true }) : reject(result.status);
}
