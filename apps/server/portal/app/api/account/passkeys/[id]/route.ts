import { z } from "zod";
import { reject, sameSite } from "@/app/api/guard";
import { requireOwner, secureAuth } from "@/lib/secure";

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  if (!sameSite(req)) return reject();
  if (!z.uuid().safeParse((await context.params).id).success) return reject(400);
  if (!(await requireOwner(true))?.mfaEnabled) return reject();
  return secureAuth.routes.passkeyById.DELETE(req, context);
}
