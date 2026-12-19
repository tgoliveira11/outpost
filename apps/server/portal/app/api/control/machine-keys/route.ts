import { sameSite, reject } from "@/app/api/guard";
import { validProof } from "@/app/admin/revocation-proof";
import { requireOwner } from "@/lib/secure";
import { managed, command, purpose, manage } from "@/lib/machine-keys";

export async function POST(req:Request) {
  try {
    if (!managed() || !sameSite(req) || req.headers.get("content-type")!=="application/json" ||
        req.headers.has("content-encoding") || req.headers.has("transfer-encoding") ||
        !/^[1-9]\d{0,2}$/.test(req.headers.get("content-length")??"")) return reject();
    const owner=await requireOwner(true);
    if(!owner?.mfaEnabled || !validProof(owner,purpose,req.headers.get("x-outpost-csrf")??"")) return reject();
    const parsed=command.safeParse(await req.json().catch(()=>null));
    if(!parsed.success) return reject(400);
    const result=await manage(owner,parsed.data);
    const current=await requireOwner(true);
    if(!current?.mfaEnabled || current.id!==owner.id || current.sessionId!==owner.sessionId ||
        !managed()) return reject();
    return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
  } catch {return reject(503)}
}
