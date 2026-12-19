import assert from "node:assert/strict";
import {test} from "node:test";
import {registerHooks} from "node:module";
import {randomBytes,randomUUID} from "node:crypto";
import {pixelPrefix,pixelDigest} from "../lib/open-pixel.ts";
import {render} from "../runtime/mail/render.mjs";

test("relay adds one showcase pixel only after registration and never bypasses the fence",async t=>{
 const stubs={
  "@/lib/secure":"export const controlDb=()=>globalThis.mockRelay",
  "@/lib/account-source":"export const withSource=(_,__,___,send)=>send(),verifyAccount=()=>false",
  "@/lib/pilot":"export const pilotMode=()=>false",
  "@/lib/service-vault":"export const confirmShowcase=()=>true",
  "@/lib/project-envelope":'export const projectSecret=()=>"test",verifyDelivery=v=>v,showcaseProject="outpost-showcase-v2",mcpProject="outpost-mcp"',
  "@/lib/showcase-worker":"export const workerRequest=r=>r.json(),hash=()=>null,success=()=>new Response(),deny=()=>new Response(null,{status:403})"
 };
 const hooks=registerHooks({resolve(id,ctx,next){
  if(id==="@/lib/open-pixel")return {url:new URL("../lib/open-pixel.ts",import.meta.url).href,shortCircuit:true};
  if(Object.hasOwn(stubs,id))return {url:"data:text/javascript,"+encodeURIComponent(stubs[id]),shortCircuit:true};
  return next(id,ctx);
 }});
 const original=globalThis.fetch;
 t.after(()=>{hooks.deregister();globalThis.fetch=original;delete globalThis.mockRelay});
 process.env.PROJECT_OUTPOST_SHOWCASE_V2_MAC=randomBytes(32).toString("base64");
 const {POST}=await import("../app/api/project-relay/route.ts");
 const mail={...render({kind:"sign-in"}),to:"owner@example.invalid"};
 for(const mode of ["record","unavailable","invalid","other"]){
  const frame={namespace:mode==="other"?"another-app":"outpost-showcase-v2",stream:"account",id:randomUUID(),live:true,mail,
    recipient:"mac",expiry:Date.now()+60000,sender:{from:{email:"sender@example.invalid"}}};
  let committed=false,digest,body;
  const tx=async parts=>parts[0]==="select 1"?[]:[{ticket:{namespace:frame.namespace,recipientMac:mode==="invalid"?"wrong":"mac",stream:"account",expiry:frame.expiry}}];
  tx.savepoint=fn=>fn(async (parts,id,binding,value)=>{
    if(mode==="unavailable")throw Error("tracking unavailable");
    digest=value;
  });
  globalThis.mockRelay=Object.assign(async()=>[{result:{accepted:true}}],{begin:async fn=>{await fn(tx);committed=true}});
  globalThis.fetch=async (_,req)=>{assert.ok(committed);body=JSON.parse(req.body);return Response.json({id:randomUUID()})};
  const response=await POST(new Request("https://example.invalid",{method:"POST",body:JSON.stringify({
    id:frame.id,binding:"a".repeat(64),revision:1,payload:Buffer.from(JSON.stringify(frame)).toString("base64")
  })}));
  if(mode==="invalid"){assert.equal(response.status,403);assert.equal(body,undefined);continue}
  assert.equal(response.status,200);
  assert.equal(body.text,mail.text);
  if(mode==="record"){
    assert.equal(pixelDigest(body.html.split(pixelPrefix)[1].split('"')[0]),digest);
    assert.equal(body.html.replace(/<img [^>]+>/,""),mail.html);
  }else{assert.equal(body.html,mail.html);assert.equal(digest,undefined)}
 }
});
