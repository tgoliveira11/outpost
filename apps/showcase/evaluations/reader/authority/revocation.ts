import {put,get,del} from "@vercel/blob";
import {verifyCaller} from "./pending";
const key="reader-catalog/NAMESPACE_UUID.json";
const storeId="store_yIZLTpZiffAeiNZF";
const url="https://yizltpziffaeinzf.private.blob.vercel-storage.com/"+key;
const marker=JSON.stringify({namespace:"NAMESPACE_UUID",state:"pending"});
const isReceiver=process.env.VERCEL_PROJECT_ID==="prj_Ak15Gj4Sy3XAE984Amq9jcInMyuZ";
const changed=JSON.stringify({namespace:"NAMESPACE_UUID",state:"synthetic-write"});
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
   if(req.body.op==="init"){
     const created=await put(key,marker,{...opts,allowOverwrite:false});
     if(!created.etag||created.etag.startsWith("W/")||await read()!==marker)return res.status(409).end();
     return res.json({etag:created.etag});
   }
   if(req.body.op==="clean"){
     const value=await read();
     if(value!==marker&&value!==changed)return res.status(409).end();
     await del(url,opts);
     return res.json({changed:value===changed,absent:await read()===null});
   }
   return res.status(403).end();
 }
 if(process.env.VERCEL_PROJECT_ID!=="prj_tMNNoYzaHsU6KUBDwAZMftrRrHFm" ||
    process.env.READER_BLOB_STORE_ID || req.headers.origin!=="https://"+process.env.VERCEL_URL)return res.status(403).end();
 await verifyCaller(oidcToken);
 const {iat,deployment_id}=JSON.parse(Buffer.from(oidcToken.split(".")[1],"base64url").toString());
 if(!Number.isSafeInteger(iat)||iat*1000<=1798321607252||deployment_id!==process.env.VERCEL_DEPLOYMENT_ID)return res.status(403).end();
 const proxy=async(op:string)=>fetch("ATTESTOR_URL/api/check",{method:"POST",redirect:"error",cache:"no-store",
   headers:{"Content-Type":"application/json","x-vercel-trusted-oidc-idp-token":oidcToken,"x-showcase-identity":oidcToken},
   body:JSON.stringify({op}),signal:AbortSignal.timeout(10000)});
 const out:any={region:process.env.VERCEL_REGION,iat,at:Date.now()};
 const init=await proxy("init");
 out.init=init.status;
 if(!init.ok)return res.json(out);
 try{
   const {etag}=await init.json();
   const response=await fetch(url+"?cache=0",{headers:{authorization:"Bearer "+oidcToken,"x-vercel-blob-store-id":storeId},cache:"no-store",redirect:"error"});
   out.direct=response.status;
   out.match=(await response.text())===marker;
   try{out.sdk=(await read())===marker?"accessible":"missing"}catch(e){out.sdk=e.constructor.name}
   try{const r=await put(key,changed,{...opts,allowOverwrite:true,ifMatch:etag});out.cas=r.etag!==etag?"written":"unchanged"}catch(e){out.cas=e.constructor.name}
 }finally{
   const cleanup=await proxy("clean");
   out.cleanup=cleanup.ok?await cleanup.json():cleanup.status;
 }
 res.json(out);
}
