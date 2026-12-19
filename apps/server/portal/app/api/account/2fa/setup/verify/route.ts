import { secureAuth, requireOwner } from "@/lib/secure";
import { sameSite, reject } from "@/app/api/guard";

export async function POST(req: Request) {
  if (!sameSite(req)) return reject();
  const owner = await requireOwner(false);
  if (!owner || owner.mfaEnabled) return reject();
  return secureAuth.routes.twoFactorSetupVerify.POST(req);
}
