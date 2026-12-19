import NextAuth from "next-auth";
import { createNextAuthRouteHandlers } from "@tgoliveira/secure-auth/next";
import { secureAuth, withFactor } from "@/lib/secure";
import { reject } from "@/app/api/guard";

const handlers = createNextAuthRouteHandlers(withFactor(NextAuth), secureAuth.getServices);
type Context = { params: Promise<{ nextauth: string[] }> };
export async function GET(req: Request, ctx: Context) {
  const path = (await ctx.params).nextauth.join("/");
  return ["csrf", "session", "providers"].includes(path) ? handlers.GET(req, ctx) : reject(404);
}
export async function POST(req: Request, ctx: Context) {
  const path = (await ctx.params).nextauth.join("/");
  if (req.headers.get("origin") !== new URL(secureAuth.config.app.baseUrl).origin) return reject();
  return ["callback/login-token", "signout"].includes(path) ? handlers.POST(req, ctx) : reject(404);
}
