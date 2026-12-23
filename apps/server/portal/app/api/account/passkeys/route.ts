import { reject } from "@/app/api/guard";
import { requireOwner, secureAuth } from "@/lib/secure";

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.origin !== new URL(secureAuth.config.app.baseUrl).origin || url.search) return reject();
  if (!(await requireOwner(true))?.mfaEnabled) return reject();
  return secureAuth.routes.passkeysList.GET(req);
}
