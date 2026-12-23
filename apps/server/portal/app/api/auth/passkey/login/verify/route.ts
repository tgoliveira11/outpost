import { secureAuth, invited } from "@/lib/secure";
import { reject, sameSite } from "@/app/api/guard";

export async function POST(req: Request) {
  if (!sameSite(req)) return reject();
  const response = await secureAuth.routes.passkeyLoginVerify.POST(req);
  if (!response.ok) return response;
  const result = await response.clone().json();
  // Passkeys never mint a portal session directly. Only release an owner's
  // challenge cookie, never a login token for an account without MFA.
  if (result.requiresTwoFactor !== true || typeof result.userId !== "string") return reject();
  const { repos } = await secureAuth.getServices();
  const owner = await repos.userRepository.findById(result.userId);
  if (!invited(owner?.email)) return reject();
  return response;
}
