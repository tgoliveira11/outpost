export function endpoint(){
 const origin=process.env.READER_ATTESTOR_ORIGIN;
 if(!origin || !/^https:\/\/outpost-showcase-attestor-[a-z0-9]+-tgoliveira11\.vercel\.app$/.test(origin) ||
   process.env.VERCEL_PROJECT_ID!=="prj_tMNNoYzaHsU6KUBDwAZMftrRrHFm" ||
   process.env.VERCEL_ENV!=="production" || process.env.READER_CATALOG_TOKEN ||
   process.env.READER_BLOB_STORE_ID || process.env.PROOF_DATABASE_URL)throw Error("Invalid attestor");
 return origin+"/api/catalog";
}
export function identity(){
 endpoint();
 const context=(globalThis as any)[Symbol.for("@vercel/request-context")];
 const token=context?.get?.()?.headers?.["x-vercel-oidc-token"]??process.env.VERCEL_OIDC_TOKEN;
 if(typeof token!=="string"||!token)throw Error("Missing workload identity");
 return token;
}
export function headers(token:string){
 return {"x-vercel-trusted-oidc-idp-token":token,"x-showcase-identity":token};
}
export async function control(op:"invalidate"|"promote",tx:string,generation:string,payload?:string){
 const response=await fetch(endpoint(),{method:"POST",redirect:"error",cache:"no-store",
  headers:{...headers(identity()),"content-type":"application/json"},
  body:JSON.stringify({op,tx,generation,payload}),signal:AbortSignal.timeout(9500)});
 if(response.status!==204)throw Error("Catalog transaction declined");
}
