import {put,del,get} from "@vercel/blob";
export default async function handler(req,res){
 res.setHeader("Cache-Control","private, no-store");
 if(req.method!=="POST" || req.headers.origin!=="https://"+process.env.VERCEL_URL ||
 process.env.VERCEL_PROJECT_ID!=="prj_tMNNoYzaHsU6KUBDwAZMftrRrHFm" || process.env.VERCEL_ENV!=="production" ||
 process.env.READER_CATALOG_READS!=="false" || Date.now()>DEADLINE_MS)return res.status(403).end();
 const namespace="NAMESPACE_UUID",generation="GEN_UUID",tx="123456";
 const oidcToken=(globalThis as any)[Symbol.for("@vercel/request-context")]?.get?.()?.headers?.["x-vercel-oidc-token"] ?? process.env.VERCEL_OIDC_TOKEN;
 const storeId=process.env.READER_BLOB_STORE_ID;
 if(!oidcToken || storeId!=="store_yIZLTpZiffAeiNZF" || process.env.BLOB_READ_WRITE_TOKEN)return res.status(403).end();
 const opts={storeId,oidcToken,access:"private" as const,addRandomSuffix:false};
 const call=async(valid=true)=>(await fetch("ATTESTOR_URL/api/check",{method:"POST",redirect:"error",
   headers:{"Content-Type":"application/json","x-vercel-trusted-oidc-idp-token":oidcToken,"x-showcase-identity":valid?oidcToken:"invalid"},
   body:JSON.stringify({tx,generation}),signal:AbortSignal.timeout(9000)})).status;
 const key="reader-catalog/"+namespace+".json";
 let url;
 const report:number[]=[];
 try{
   const first=await put(key,JSON.stringify({state:"ready",cover:"https://media.example.invalid/cover"}),opts);
   url=first.url;
   report.push(await call(false),await call());
   const pending=await put(key,JSON.stringify({schema:1,namespace,generation,tx,state:"pending"}),{...opts,allowOverwrite:true,ifMatch:first.etag});
   report.push(await call());
   await put(key,JSON.stringify({state:"withdrawn",cover:null}),{...opts,allowOverwrite:true,ifMatch:pending.etag});
   report.push(await call());
 }catch{report.push(-1)}
 finally{if(url){await del(url,opts);report.push(await get(url,{...opts,useCache:false})===null?0:-2)}}
 res.json(report);
}
