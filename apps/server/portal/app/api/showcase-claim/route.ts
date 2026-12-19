import {z} from "zod";
import {getVercelOidcToken} from "@vercel/oidc";
import {controlDb} from "@/lib/secure";
import {decisionRevision} from "@/lib/service-vault";
import {workerRequest,hash,success,deny} from "@/lib/showcase-worker";
import {productionKeyId,serverSealer} from "../../../runtime/src/seal.mjs";

const digest=z.string().regex(/^[0-9a-f]{64}$/);
export async function POST(req:Request) {
  try {
    const {id,binding,snapshotDigest,expires}=z.strictObject({id:z.uuidv4(),binding:digest,
      snapshotDigest:digest,expires:z.int()}).parse(await workerRequest(req,"claim"));
    serverSealer();
    const revision=await decisionRevision();
    if(expires<=Date.now()+10000 || expires>Date.now()+90000) return deny();
    const sql=controlDb();
    const [row]=await sql`select outpost_leases.showcase_consume(${id},${binding},${snapshotDigest},${expires}) as ok`;
    if(row?.ok!==true) return deny();
    const claim={purpose:"showcase-open",binding,expires,revision,keyId:productionKeyId,
      namespace:"outpost-showcase",id,snapshotDigest};
    const proof=await getVercelOidcToken({audience:"https://outpost-key-broker.vercel.app/claim",
      jti:hash(JSON.stringify(claim)),signal:AbortSignal.timeout(6000)});
    return success({claim,proof});
  } catch {return deny()}
}
