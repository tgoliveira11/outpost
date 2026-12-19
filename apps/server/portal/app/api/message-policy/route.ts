import { getVercelOidcToken } from "@vercel/oidc";
import { z } from "zod";
import { controlDb } from "@/lib/secure";
import { decisionRevision } from "@/lib/service-vault";
import { productionKeyId, serverSealer } from "../../../runtime/src/seal.mjs";
import { createHash } from "node:crypto";

export const maxDuration = 60;
const decision = z.strictObject({
  revision:z.int().nonnegative(), authorized:z.boolean(), delivery:z.literal(false)
});
const exercise = decision.extend({exactReplay:z.literal("denied"),freshNonce:z.literal("denied")});
const denied = () => new Response(null,{status:403,headers:{"Cache-Control":"no-store"}});

// Machine endpoint. The only input is a one-use capability for an already leased row.
// Neither the namespace nor the decision, expiry or exercise mode comes from the caller.
export async function POST(req:Request) {
  const auth = req.headers.get("authorization") ?? "";
  if (process.env.VERCEL_ENV !== "production" || req.headers.has("origin") || new URL(req.url).search ||
      !/^Bearer [a-f0-9]{64}$/.test(auth) || (req.headers.get("content-length") ?? "0") !== "0" || req.headers.has("transfer-encoding")) return denied();
  try {
    serverSealer();
    const sql = controlDb();
    const [row] = await sql`select * from outpost_leases.consume(${auth.slice(7)})`;
    if (!row || row.key_id !== productionKeyId || typeof row.exercise !== "boolean" ||
        !/^[0-9a-f]{64}$/.test(row.binding)) return denied();
    const expires = Number(row.expires);
    const revision = await decisionRevision();
    if (!Number.isSafeInteger(expires) || expires <= Date.now() || expires > Date.now()+90000) return denied();
    const claim = {purpose:"message-policy",binding:row.binding,expires,revision,
      keyId:productionKeyId,exercise:row.exercise};
    const proof = await getVercelOidcToken({
      audience:"https://outpost-key-broker.vercel.app/claim",
      jti:createHash("sha256").update(JSON.stringify(claim)).digest("hex"),
      signal:AbortSignal.timeout(6000),
    });
    const result = await fetch("https://outpost-worker.vercel.app/api/decision",{
      method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(35000),
      headers:{"Content-Type":"application/json"},body:JSON.stringify({claim,proof})
    });
    if (result.status !== 200) return denied();
    const data = (row.exercise ? exercise : decision).parse(await result.json());
    if (data.revision !== revision || Date.now() >= expires) return denied();
    return Response.json(data,{headers:{"Cache-Control":"private, no-store"}});
  } catch { return denied(); }
}
