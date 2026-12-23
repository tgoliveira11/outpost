import { secureAuth, invited } from "@/lib/secure";
import { sameSite, reject } from "@/app/api/guard";
export async function POST(req: Request) {
  if (!sameSite(req)) return reject();
  const form = await req.clone().formData().catch(() => null);
  const email = form?.get("email");
  if (form?.getAll("email").length !== 1 || typeof email !== "string" || !invited(email)) {
    return Response.redirect(new URL("/login?error=invalid_credentials", req.url), 303);
  }
  return secureAuth.routes.loginStartForm.POST(req);
}
