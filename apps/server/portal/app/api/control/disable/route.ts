import { sameSite, reject } from "@/app/api/guard";
import { validProof } from "@/app/admin/revocation-proof";
import { requireOwner, controlDb } from "@/lib/secure";
import { disableRequest, purpose } from "@/lib/operations";

export async function POST(req: Request) {
  try {
    if (!sameSite(req) || req.headers.get("content-type") !== "application/json") return reject();
    const owner = await requireOwner(true);
    if (!owner?.mfaEnabled) return reject();
    const parsed = disableRequest.safeParse(await req.json().catch(()=>null));
    if (!parsed.success) return reject(400);
    const {grant,service,revision,reason} = parsed.data;
    if (!validProof(owner,purpose(grant,service,revision),req.headers.get("x-outpost-csrf") ?? "")) return reject();
    const result = await controlDb().begin(async tx => {
      await tx`SET LOCAL lock_timeout='3s'`;
      const [row] = await tx`SELECT outpost_control_plane.dashboard(
        ${owner.id},${owner.sessionId},${grant},${service},${revision},${reason}) AS outcome`;
      return row?.outcome;
    });
    if (result==="stale") return reject(409);
    if (result!=="disabled") return reject(503);
    return new Response(null,{status:204,headers:{"Cache-Control":"no-store"}});
  } catch { return reject(503); }
}
