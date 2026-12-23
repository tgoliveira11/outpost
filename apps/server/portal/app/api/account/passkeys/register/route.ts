import { reject, sameSite } from "@/app/api/guard";
import { requireOwner, secureAuth } from "@/lib/secure";

export async function POST(req: Request) {
  if (!sameSite(req)) return reject();
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return reject(415);
  }
  if (!(await requireOwner(true))?.mfaEnabled) return reject();
  return secureAuth.routes.passkeyRegister.POST(req);
}
