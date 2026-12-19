import { reject, sameSite } from "@/app/api/guard";
import { validProof } from "@/app/admin/revocation-proof";
import { requireOwner } from "@/lib/secure";
import { command, control, vaultPurpose } from "@/lib/service-vault";

export async function POST(req: Request) {
  try {
    if (!sameSite(req) || req.headers.get("content-type") !== "application/json") return reject();
    const owner = await requireOwner(true);
    if (!owner?.mfaEnabled || !validProof(owner, vaultPurpose, req.headers.get("x-outpost-csrf") ?? "")) {
      return reject();
    }
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 32768) return reject(413);
    const body = command.safeParse(JSON.parse(raw));
    if (!body.success) return reject(400);
    return Response.json(await control(owner, body.data), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return reject(503);
  }
}
