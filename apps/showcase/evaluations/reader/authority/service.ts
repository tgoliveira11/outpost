import { get, head, put, BlobNotFoundError } from "@vercel/blob";
import postgres from "postgres";
import {createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import {verifyCaller,confirmPending} from "./pending";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const storeId="store_yIZLTpZiffAeiNZF";
let pool:ReturnType<typeof postgres>|undefined;
function receipts(){
 const u=new URL(process.env.PROOF_DATABASE_URL!);
 if(u.protocol!=="postgresql:"||u.username!=="outpost_showcase_attestor"||!u.password||
    u.hostname!=="ep-aged-voice-b6kn1nuq.c-2.sa-east-1.aws.neon.tech" || u.port ||
    u.pathname!=="/outpost_showcase"||u.hash||u.search)throw Error("Invalid authority");
 return pool??=postgres(u.href,{max:2,ssl:"verify-full",connect_timeout:4,idle_timeout:10,prepare:false});
}
export default async function handler(req:any,res:any){
 res.setHeader("Cache-Control","private, no-store");
 const namespace=process.env.READER_CATALOG_NAMESPACE;
 if(!namespace||!uuid.test(namespace)||req.headers.origin||process.env.VERCEL_ENV!=="production"||
    process.env.VERCEL_PROJECT_ID!=="prj_Ak15Gj4Sy3XAE984Amq9jcInMyuZ"||
    process.env.READER_BLOB_STORE_ID!==storeId||process.env.BLOB_READ_WRITE_TOKEN||
    process.env.READER_CATALOG_TOKEN||process.env.DATABASE_URL||process.env.READER_WRITER_URL)
    return res.status(403).end();
 try{await verifyCaller(req.headers["x-showcase-identity"])}catch{return res.status(403).end()}
 const oidcToken=(globalThis as any)[Symbol.for("@vercel/request-context")]?.get?.()?.headers?.["x-vercel-oidc-token"]??process.env.VERCEL_OIDC_TOKEN;
 if(!oidcToken)return res.status(403).end();
 const binding="https://yizltpziffaeinzf.private.blob.vercel-storage.com/reader-catalog/"+namespace+".json";
 const opts={storeId,oidcToken,access:"private" as const,useCache:false,abortSignal:AbortSignal.timeout(4000)};
 if(req.method==="GET"){
  const r=await fetch(binding+"?cache=0",{cache:"no-store",redirect:"error",headers:{authorization:"Bearer "+oidcToken},signal:AbortSignal.timeout(1100)});
  if(!r.ok||r.status!==200||Number(r.headers.get("content-length"))>2097152){
   await r.body?.cancel();
   return res.status([408,502,503,504].includes(r.status)&&!r.headers.has("retry-after")?r.status:409).end();
  }
  const body=await r.text();
  if(!body.startsWith("gz1:")||Buffer.byteLength(body)>2097152)return res.status(409).end();
  return res.status(200).send(body);
 }
 if(req.method!=="POST"||req.headers["content-type"]!=="application/json")return res.status(405).end();
 const {op,generation,tx,payload}=req.body??{};
 if(!uuid.test(generation)||typeof generation!=="string"||typeof tx!=="string"||!(/^[1-9][0-9]{0,18}$/).test(tx))return res.status(400).end();
 const key="reader-catalog/"+namespace+".json";
 const header={schema:1,namespace,generation};
 const pending=JSON.stringify({...header,tx,state:"pending"});
 try{
   const db=receipts();
   const existing=await head(binding,opts).catch(async reason=>{
     if(op!=="invalidate" || !(reason instanceof BlobNotFoundError))throw reason;
     const active=await db`insert into postforge_reader.pending_proof(tx,binding,generation,etag) values(${tx}::xid8,${binding},${generation}::uuid,'authorize:create')`;
     if(active.count!==0)throw Error("Unverified transaction");
     await put(key,JSON.stringify({namespace,state:"pending"}),{...opts,allowOverwrite:false,addRandomSuffix:false});
     return head(binding,opts);
   });
   if(!existing.etag||existing.etag.startsWith("W/")||existing.url!==binding)throw Error("Invalid origin");
   const cas={...opts,allowOverwrite:true,addRandomSuffix:false,ifMatch:existing.etag};
   if(op==="invalidate"){
     const active=await db`insert into postforge_reader.pending_proof(tx,binding,generation,etag) values(${tx}::xid8,${binding},${generation}::uuid,${"authorize:"+existing.etag})`;
     if(active.count!==0)throw Error("Unverified transaction");
     await put(key,pending,cas);
     await confirmPending(namespace,tx,generation,async(receipt:any)=>{
       const inserted=await db`insert into postforge_reader.pending_proof(tx,binding,generation,etag) values(${tx}::xid8,${binding},${generation}::uuid,${receipt.etag})`;
       if(inserted.count!==1)throw Error("Missing proof");
     });
   }else if(op==="promote"&&typeof payload==="string"&&Buffer.byteLength(payload)<1900000){
     const before=await get(binding,opts);
     if(!before?.stream||before.blob.url!==binding||await new Response(before.stream).text()!==pending)throw Error("Superseded");
     const digest=createHash("sha256").update(payload).digest("hex");
     const confirmed=await db`insert into postforge_reader.pending_proof(tx,binding,generation,etag) values(${tx}::xid8,${binding},${generation}::uuid,${"commit:"+digest})`;
     if(confirmed.count!==0)throw Error("Commit unconfirmed");
     const body=JSON.stringify({...header,state:"ready",payload,digest});
     if(Buffer.byteLength(body)>2097152)throw Error("Over budget");
     await put(key,"gz1:"+gzipSync(body).toString("base64"),cas);
   }else return res.status(400).end();
   return res.status(204).end();
 }catch{return res.status(409).end()}
}
