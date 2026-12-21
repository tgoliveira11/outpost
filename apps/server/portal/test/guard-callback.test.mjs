import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHmac} from "node:crypto";
import {registerHooks} from "node:module";

test("SDK only acknowledges terminal work and shadow observations",async t=>{
 Object.assign(process.env,{
  VERCEL_REGION:"iad1",VERCEL_DEPLOYMENT_ID:"dpl_synthetic",
  DATABASE_URL:"postgres://outpost_server_app:test@test.neon.tech/outpost_server",
  OUTPOST_RECOVERY_MAC:"b".repeat(64),OUTPOST_RECOVERY:"guarded"
 });
 const calls=[];
 let outgoing,reference;
 t.mock.method(globalThis,"fetch",async (_url,init)=>{
   calls.push(init.method);
   if(init.method==="POST" && reference){
     const payload=JSON.stringify(reference);
     const part=["--test","Content-Type: application/json","Vqs-Message-Id: queue-id",
       "Vqs-Delivery-Count: 2","Vqs-Timestamp: "+new Date().toISOString(),
       "Vqs-Receipt-Handle: synthetic","",payload,"--test--",""].join("\r\n");
     return new Response(part,{headers:{"content-type":"multipart/mixed; boundary=test"}});
   }
   if(init.method==="POST"){
     outgoing=await new Response(init.body).json();
     return Response.json({messageId:"receipt"});
   }
   return Response.json({visibilityDeadline:new Date(Date.now()+10000).toISOString()});
 });
 let state="busy";
 let reads=0;
 globalThis.guardRead=()=>{reads++;return [{state}]};
 globalThis.guardWake=async()=>{calls.push("wake")};
 const hook=registerHooks({resolve(id,ctx,next){
   if(["@/lib/guard-queue","@/lib/recovery"].includes(id))
     return {url:new URL("../"+id.slice(2)+".ts",import.meta.url).href,shortCircuit:true};
   const code=id==="@vercel/oidc"?"export const getVercelOidcToken=async()=>'synthetic'":id==="postgres"?"export default ()=>({begin:cb=>cb(globalThis.guardRead)})":
     id==="@/lib/wake-worker"?"export const wakeWorker=globalThis.guardWake":null;
   return code?{url:"data:text/javascript,"+encodeURIComponent(code),shortCircuit:true}:next(id,ctx);
 }});
 t.after(()=>{hook.deregister();delete globalThis.guardRead;delete globalThis.guardWake});
 const {POST}=await import("../app/api/recovery/route.ts");
 const {topic,schedule}=await import("../lib/guard-queue.ts");
 const id=randomUUID();
 const proof=createHmac("sha256",Buffer.from(process.env.OUTPOST_RECOVERY_MAC,"hex")).update(topic+"."+id).digest("hex");
 assert.equal((await schedule(id,10)).messageId,"receipt");
 assert.deepEqual(outgoing,{id,proof});
 async function invoke(key=id){
  calls.length=0;
  const body=JSON.stringify({id:key,proof});
  return (await POST(new Request("https://example.invalid/api/recovery",{method:"POST",body,headers:{
   "content-length":String(body.length),"content-type":"application/json",
   "ce-type":"com.vercel.queue.v2beta","ce-vqsqueuename":topic,"ce-vqsreceipthandle":"synthetic",
   "ce-vqsconsumergroup":"test","ce-vqsmessageid":randomUUID(),"ce-vqsdeliverycount":"1"
  }}))).status;
 }
 assert.equal(await invoke(randomUUID()),403);
 assert.deepEqual(calls,[]);
 await invoke();
 assert.deepEqual(calls,["PATCH"]);
 state="pending";
 await invoke();
 assert.deepEqual(calls,["wake","PATCH"]);
 state="done";
 await invoke();
 assert.deepEqual(calls,["DELETE"]);
 async function retry(headers={},body=undefined){
  calls.length=0;
  await POST(new Request("https://example.invalid/api/recovery",{method:"POST",body,headers:{
   "ce-type":"com.vercel.queue.v2beta","ce-vqsqueuename":topic,
   "ce-vqsconsumergroup":"app_Sapi_Srecovery_Sroute_Dts","ce-vqsmessageid":"queue-id",...headers
  }}));
  return [...calls];
 }
 reference={id,proof};
 assert.deepEqual(await retry({"ce-vqsqueuename":"other"}),[]);
 assert.deepEqual(await retry({"ce-vqsmessageid":"../other"}),[]);
 assert.deepEqual(await retry({"ce-vqsconsumergroup":""}),[]);
 assert.deepEqual(await retry({},"unexpected"),[]);
 assert.deepEqual(await retry(),["POST","DELETE"]);
 state="pending";
 assert.deepEqual(await retry({"content-length":"0"}),["POST","wake","PATCH"]);
 const beforeInvalid=reads;
 reference={id:randomUUID(),proof};
 assert.deepEqual(await retry(),["POST","PATCH"]);
 assert.equal(reads,beforeInvalid);
 process.env.OUTPOST_RECOVERY="shadow";
 await invoke();
 assert.deepEqual(calls,["DELETE"]);
});
