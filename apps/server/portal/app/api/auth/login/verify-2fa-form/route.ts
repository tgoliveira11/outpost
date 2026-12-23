import { secureAuth, markFactor } from "@/lib/secure";
import { sameSite, reject } from "@/app/api/guard";
export async function POST(req: Request) {
  if (!sameSite(req)) return reject();
  const form = await req.clone().formData().catch(() => null);
  if (!form || form.getAll("mode").length !== 1 || form.get("mode") !== "credentials") return reject(400);
  const response = await secureAuth.routes.loginVerify2faForm.POST(req);
  const location = response.headers.get("location");
  if (location && new URL(location, req.url).pathname === "/login/complete") {
    return await markFactor(response);
  }
  return response;
}
