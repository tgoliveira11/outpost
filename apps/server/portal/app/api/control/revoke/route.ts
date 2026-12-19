import { z } from "zod";
import { sameSite, reject } from "@/app/api/guard";
import { validProof } from "@/app/admin/revocation-proof";
import { requireOwner } from "@/lib/secure";
import { revoke } from "@/lib/revocation";

const confirmation = z.strictObject({ id: z.uuid(), confirmed: z.literal(true) });

export async function POST(req: Request) {
  try {
    if (!sameSite(req) || req.headers.get("content-type") !== "application/json") return reject();
    const owner = await requireOwner(true);
    if (!owner?.mfaEnabled) return reject();
    const body = confirmation.safeParse(await req.json().catch(() => null));
    if (!body.success) return reject(400);
    const { id } = body.data;
    if (!validProof(owner, id, req.headers.get("x-outpost-csrf") ?? "")) return reject();
    // Eligibility, current session and the fixed G2 reason are enforced at the write.
    if (!(await revoke(owner, id))) return reject(409);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch {
    return reject(503);
  }
}
