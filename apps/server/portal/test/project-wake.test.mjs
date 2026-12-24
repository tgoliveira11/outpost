import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

test("only fresh committed admissions request a wake",async t=>{
 const stubs={
  "@/lib/guard-queue":"export const schedule=async()=>globalThis.guard()",

  "@/lib/revision-hint":"export const prepareHint=async()=>globalThis.calls.push(1)",
  "@/lib/service-vault":"export const decisionRevision=async()=>1",
  "next/server":"export const after=()=>globalThis.schedule()",
  "@/lib/wake-worker":"export const warmWorker=()=>globalThis.calls.push(1),wakeWorker=()=>{}",
  "@/lib/secure":"export const secureAuth={},controlDb=()=>()=>{}",
  "@/lib/account-source":"export const withSource=()=>globalThis.source(),verifyAccount=()=>false",
  "@/lib/pilot":"export const pilotMode=()=>false,projectMode=()=>true,verifyPilot=()=>{}",
  "@/lib/projects":"export const hosted=()=>true",
  "@/lib/project-envelope":"export const projectInput=()=>({}),prepareProject=()=>({}),showcaseProject='demo'",
  "@tgoliveira/secure-auth/next":"export const createSecureAuth=()=>({getServices:()=>({apiKeyService:{validateKey:()=>({scopes:['messages:send']})}})})",
  "@tgoliveira/secure-auth/drizzle/schema":"export const authSchema={}",
  "drizzle-orm/postgres-js":"export const drizzle=()=>({})",
  postgres:"export default ()=>globalThis.testSql"
 };
 const hook=registerHooks({resolve(id,ctx,next){
  if(id==="@/lib/recovery")return {url:new URL("../lib/recovery.ts",import.meta.url).href,shortCircuit:true};
  if(Object.hasOwn(stubs,id))return {url:"data:text/javascript,"+encodeURIComponent(stubs[id]),shortCircuit:true};
  return next(id,ctx);
 }});
 t.after(()=>{hook.deregister();delete globalThis.schedule;delete globalThis.testSql});
 process.env.SECURE_AUTH_DATABASE_URL="postgres://outpost_verifier:test@test.neon.tech/outpost_server";
 process.env.DATABASE_URL="postgres://outpost_server_app:test@test.neon.tech/outpost_server";
 const {POST}=await import("../app/api/v1/messages/route.ts");
 const events=[];
 globalThis.calls=[];
 globalThis.source=()=>{
   if(mode==="blocked")throw Error("forbidden");
   if(mode==="offline")throw Error("offline");
 };
 t.after(()=>{delete globalThis.calls;delete globalThis.source});
 let mode;
 const sql=globalThis.testSql=()=>[{policy:{full_delivery:true},receipt:{deduplicated:mode==="duplicate"}}];
 sql.json=x=>x;
 sql.begin=async cb=>{
   const result=await cb(sql);
   if(mode==="rollback")throw Error();
   events.push("commit");
   return result;
 };
 globalThis.schedule=()=>{events.push("wake");if(mode==="unavailable")throw Error()};
 globalThis.guard=()=>{events.push("arm");return {messageId:mode==="failure"?null:"ack"}};
 t.after(()=>{delete globalThis.guard;delete process.env.OUTPOST_LEGACY_QUEUE;delete process.env.OUTPOST_RECOVERY});
 for(const [scenario,status,expected,config] of [
 ["blocked",403,[],"guarded"],["offline",503,[],"guarded"],
 ["retired",503,[],"off"],
 ["retired",202,["arm","commit","wake"],"guarded"],
 ["fresh",202,["arm","commit","wake"],"guarded"],
 ["failure",503,["arm"],"guarded"],
 ["failure",202,["commit","wake"],"shadow"],
 ["rollback",503,["arm"],"guarded"],
 ["duplicate",200,["commit"],"guarded"],
 ["rollback",503,[]],["duplicate",200,["commit"]],["fresh",202,["commit","wake"]],["unavailable",202,["commit","wake"]]]){
  process.env.OUTPOST_RECOVERY=config??"";
  process.env.OUTPOST_LEGACY_QUEUE=scenario==="retired"?"disabled-and-drained":"";
  globalThis.calls.length=0;mode=scenario;events.length=0;
  const res=await POST(new Request("https://outpost-server.vercel.app/api/v1/messages",{method:"POST",body:"{}",headers:{
   "x-outpost-stream":"incident","content-length":"2","content-type":"application/json","x-forwarded-proto":"https","idempotency-key":"event123",authorization:"Bearer sa_"+"x".repeat(32)
  }}));
  assert.equal(res.status,status);
  assert.equal(globalThis.calls.length,["blocked","offline","duplicate"].includes(mode)?0:2);
  assert.deepEqual(events,expected);
 }
});
