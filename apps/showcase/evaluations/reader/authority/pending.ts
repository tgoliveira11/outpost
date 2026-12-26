import { createRemoteJWKSet, jwtVerify } from "jose";
import { get, head } from "@vercel/blob";
const issuer="https://oidc.vercel.com/tgoliveira11";
const keys=createRemoteJWKSet(new URL(issuer+"/.well-known/jwks"),{timeoutDuration:3500});
export async function verifyCaller(token:string) {
  const {payload:p}=await jwtVerify(token,keys,{issuer,algorithms:["RS256"],
    subject:"owner:tgoliveira11:project:outpost-showcase:environment:production",
    audience:"https://vercel.com/tgoliveira11",requiredClaims:["iat","exp","deployment_id"]});
  if (p.owner_id!=="team_cYOYC1tM91CEhDC1x56dgL1y" || p.environment!=="production" ||
      p.project_id!=="prj_tMNNoYzaHsU6KUBDwAZMftrRrHFm" || p.custom_environment_id ||
      !p.iat || p.iat>Date.now()/1000+5 || !p.exp || p.exp-p.iat>7200) throw Error("Identity");
}
export async function confirmPending(namespace:string,tx:string,generation:string,grant:(receipt:object)=>Promise<void>){
  const storeId=process.env.READER_BLOB_STORE_ID;
  if(storeId!=="store_yIZLTpZiffAeiNZF" || process.env.VERCEL_ENV!=="production" ||
     process.env.VERCEL_PROJECT_ID!=="prj_Ak15Gj4Sy3XAE984Amq9jcInMyuZ" ||
     process.env.BLOB_READ_WRITE_TOKEN || process.env.READER_CATALOG_TOKEN) throw Error("Binding");
  const binding="https://"+storeId.slice(6).toLowerCase()+".private.blob.vercel-storage.com/reader-catalog/"+namespace+".json";
  const oidcToken=(globalThis as any)[Symbol.for("@vercel/request-context")]?.get?.()?.headers?.["x-vercel-oidc-token"] ?? process.env.VERCEL_OIDC_TOKEN;
  if(!oidcToken) throw Error("Identity");
  const options={storeId,oidcToken,abortSignal:AbortSignal.timeout(4000)};
  const first=await head(binding,options);
  if(first.url!==binding || !first.etag || first.etag.startsWith("W/") || first.size>1024)throw Error("Metadata");
  const result=await get(binding,{...options,access:"private",useCache:false});
  if(!result?.stream || result.blob.url!==binding || result.blob.size>1024)throw Error("Origin");
  const expected=JSON.stringify({schema:1,namespace,generation,tx,state:"pending"});
  if(await new Response(result.stream).text()!==expected)throw Error("Marker");
  const last=await head(binding,options);
  if(last.url!==binding || last.etag!==first.etag)throw Error("Changed");
  await grant({tx,binding,generation,etag:last.etag});
}
