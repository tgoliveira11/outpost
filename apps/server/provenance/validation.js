// Temporary Worker entry. Copy to api/validation.js only for an approved exercise.
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { getVercelOidcToken } from "@vercel/oidc";

const vault = "https://outpost-key-broker.vercel.app";
async function request(claim,proof) {
  const raw = JSON.stringify({action:"validate-g2",claim,proof,nonce:randomUUID()});
  const token = await getVercelOidcToken({audience:vault+"/workload",
    jti:createHash("sha256").update(raw).digest("hex"),signal:AbortSignal.timeout(6000)});
  return async ()=>{
    const r=await fetch(vault+"/api/validation",{method:"POST",redirect:"error",cache:"no-store",
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:raw,
      signal:AbortSignal.timeout(10000)});
    if (![200,409].includes(r.status)) throw Error("Denied");
    return {status:r.status,...await r.json()};
  };
}

export default async function handler(req,res) {
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST")return res.status(405).end();
  try{
    const {claim,proof}=req.body;
    const now=Date.now();
    if(process.env.VERCEL_ENV!=="production" || !(Number(process.env.G2_UNTIL)>now) ||
       claim.purpose!=="outpost-g2-policy-only" || !(claim.expires>now && claim.expires<=now+95000) ||
       !verify(null,Buffer.from(JSON.stringify(claim)),createPublicKey({
         key:Buffer.from(process.env.G2_PIN,"base64url"),type:"spki",format:"der"
       }),Buffer.from(proof,"base64url"))) return res.status(403).end();
    const first=await request(claim,proof);
    const pair=await Promise.all([first(),first()]);
    const decision=pair.find(x=>x.status===200);
    if(!decision || decision.delivery!==false || decision.revision!==claim.revision ||
       !pair.some(x=>x.status===409 && x.reason==="request")) throw Error("Exact replay");
    const retry=await (await request(claim,proof))();
    if(retry.status!==409 || retry.reason!=="lease") throw Error("Lease replay");
    return res.status(200).json({revision:decision.revision,authorized:decision.authorized,
      delivery:false,exactReplay:"denied",freshNonce:"denied"});
  }catch{return res.status(403).end();}
}
