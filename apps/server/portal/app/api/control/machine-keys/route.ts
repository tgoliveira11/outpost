import { sameSite, reject } from "@/app/api/guard";
import { validProof } from "@/app/admin/revocation-proof";
import { requireOwner } from "@/lib/secure";
import { slug, managed } from "@/lib/projects";
import { command, purpose, manage } from "@/lib/machine-keys";

export async function POST(req:Request) {
  try {
    const project=slug.parse(req.headers.get("x-outpost-project"));
    if (!managed(project) || !sameSite(req) || req.headers.get("content-type")!=="application/json" ||
        req.headers.has("content-encoding") || req.headers.has("transfer-encoding") ||
        !/^[1-9]\d{0,2}$/.test(req.headers.get("content-length")??"")) return reject();
    const owner=await requireOwner(true);
    if(!owner?.mfaEnabled || !validProof(owner,purpose(project),req.headers.get("x-outpost-csrf")??"")) return reject();
    const parsed=command.safeParse(await req.json().catch(()=>null));
    if(!parsed.success) return reject(400);
    const result=await manage(owner,project,parsed.data);
    const current=await requireOwner(true);
    if(!current?.mfaEnabled || current.id!==owner.id || current.sessionId!==owner.sessionId ||
        !managed(project)) return reject();
    return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
  } catch {return reject(503)}
}
