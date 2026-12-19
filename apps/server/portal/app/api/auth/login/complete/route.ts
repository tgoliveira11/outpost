import { secureAuth } from "@/lib/secure";
import { sameSite, reject } from "@/app/api/guard";
export async function POST(req: Request) {
  if (!sameSite(req)) return reject();
  return secureAuth.routes.loginComplete.POST(req);
}
