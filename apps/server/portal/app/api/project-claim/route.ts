import {readHint} from "@/lib/revision-hint";
import {z} from "zod";
import {getVercelOidcToken} from "@vercel/oidc";
import {controlDb} from "@/lib/secure";
import {decisionRevision} from "@/lib/service-vault";
import {workerRequest,hash,success,deny} from "@/lib/showcase-worker";

const digest=z.string().regex(/^[0-9a-f]{64}$/);
export async function POST(req:Request) {
  try {
    const {id,binding,snapshotDigest,expires,hint}=z.strictObject({id:z.uuidv4(),binding:digest,
      snapshotDigest:digest,expires:z.int(),hint:z.string().max(160).optional()}).parse(await workerRequest(req,"claim",true));
    const revision=readHint(id,hint)??await decisionRevision();
    if(expires<=Date.now()+10000 || expires>Date.now()+90000) return deny();
    const sql=controlDb();
    const [row]=await sql`select project_mail.fence(${id},${binding},'sign',${snapshotDigest},null) as ticket`;
    if(row?.ticket?.expires!==expires) return deny();
    const claim={purpose:"project-open",binding,expires,revision,keyId:row.ticket.keyId,
      namespace:row.ticket.namespace,id,snapshotDigest};
    const proof=await getVercelOidcToken({audience:"https://outpost-key-broker.vercel.app/claim",
      jti:hash(JSON.stringify(claim)),signal:AbortSignal.timeout(6000)});
    return success({claim,proof});
  }catch{return deny()}
}
