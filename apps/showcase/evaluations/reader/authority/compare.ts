import {put,get,del} from "@vercel/blob";
import {verifyCaller} from "./pending";
const key="reader-catalog/NAMESPACE_UUID.json";
const storeId="store_yIZLTpZiffAeiNZF";
const url="https://yizltpziffaeinzf.private.blob.vercel-storage.com/"+key;
const marker=JSON.stringify({namespace:"NAMESPACE_UUID",state:"pending"});
const isReceiver=process.env.VERCEL_PROJECT_ID==="prj_Ak15Gj4Sy3XAE984Amq9jcInMyuZ";
const started=performance.now();
export default async function handler(req,res){
 res.setHeader("Cache-Control","private, no-store");
 if(req.method!=="POST"|| Date.now()>DEADLINE_MS || process.env.VERCEL_ENV!=="production" ||
    process.env.BLOB_READ_WRITE_TOKEN || process.env.READER_CATALOG_TOKEN)return res.status(403).end();
 const oidcToken=(globalThis as any)[Symbol.for("@vercel/request-context")]?.get?.()?.headers?.["x-vercel-oidc-token"]??process.env.VERCEL_OIDC_TOKEN;
 if(!oidcToken)return res.status(403).end();
 const opts={storeId,oidcToken,access:"private" as const,useCache:false,addRandomSuffix:false};
 const read=async()=>{const r=await get(url,opts);return r?.stream?await new Response(r.stream).text():null};
 if(isReceiver){
   try{await verifyCaller(req.headers["x-showcase-identity"])}catch{return res.status(403).end()}
   if(process.env.READER_BLOB_STORE_ID!==storeId)return res.status(403).end();
   if(req.body.op==="init")await put(key,marker,opts);
   if(req.body.op==="clean"){
     if(await read()!==marker)return res.status(409).end();
     await del(url,opts);
     return res.status(await read()===null?204:500).end();
   }
   if(await read()!==marker)return res.status(409).end();
   return res.status(200).send(marker)
 }
 if(process.env.VERCEL_PROJECT_ID!=="prj_tMNNoYzaHsU6KUBDwAZMftrRrHFm" ||
    req.headers.origin!=="https://"+process.env.VERCEL_URL)return res.status(403).end();
 const proxy=async(op:string)=>fetch("ATTESTOR_URL/api/check",{method:"POST",redirect:"error",cache:"no-store",
   headers:{"Content-Type":"application/json","x-vercel-trusted-oidc-idp-token":oidcToken,"x-showcase-identity":oidcToken},
   body:JSON.stringify({op}),signal:AbortSignal.timeout(5000)});
 const out:any={region:process.env.VERCEL_REGION,age:Math.round(performance.now()-started)};
 try{
 if(req.body.op==="after"){
   const response=await fetch(url+"?cache=0",{headers:{authorization:"Bearer "+oidcToken,"x-vercel-blob-store-id":storeId},cache:"no-store",redirect:"error"});
   out.direct=response.status;await response.body?.cancel();
   try{out.sdk=(await read())===marker?"accessible":"missing"}catch(e){out.sdk=e.constructor.name}
   try{await put(key,marker,{...opts,allowOverwrite:true,ifMatch:"never-a-valid-etag"});out.cas="unexpected"}catch(e){out.cas=e.constructor.name}
   out.proxy=(await proxy("read")).status;
   out.cleanup=(await proxy("clean")).status;
 }else if(req.body.op==="measure"){
   out.init=(await proxy("init")).status;
   if(out.init!==200)return res.json(out);
   const direct=[],via=[];
   for(let i=0;i<30;i++){
    const start=performance.now();
    if(await read()!==marker)throw Error("read");
    const mid=performance.now();
    if(await (await proxy("read")).text()!==marker)throw Error("proxy");
    direct.push(Math.round(mid-start));via.push(Math.round(performance.now()-mid));
   }
   const stats=(a:number[])=>{const cold=a.shift();a.sort((x,y)=>x-y);return [cold,...[.5,.95,.99].map(p=>a[Math.ceil(a.length*p)-1])]};
   out.direct=stats(direct);out.proxy=stats(via);
 }
 }catch(e){out.err=e.constructor.name}
 res.json(out)
}
