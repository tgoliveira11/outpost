import assert from "node:assert/strict";
import {test} from "node:test";
import {registerHooks} from "node:module";
import {createHash,generateKeyPairSync,randomBytes,randomUUID} from "node:crypto";
import {MlKem768OpenEncryptor} from "@tgoliveira/outpost/adapters";
import {projectInput,projectSecret,mcpProject,mcpSender,prepareProject,verifyDelivery} from "../lib/project-envelope.ts";
import {verifyAccount,withSource} from "../lib/account-source.ts";

const owner="owner@example.invalid";
const origin="https://outpost.tgoliveira11.tech";
const raw={kind:"raw",to:owner,subject:"Review",text:"Check "+origin+"/docs",expiresAt:new Date(Date.now()+300000).toISOString()};
const parse=patch=>projectInput(mcpProject,"account",{...raw,...patch},"mcp");
process.env.PROJECT_MAIL="enabled";
process.env.SERVER_ADMIN_EMAIL=owner;
process.env.PROJECT_OUTPOST_MCP_MAC=randomBytes(32).toString("base64");

test("MCP header and service identity are mutually required",()=>{
 assert.deepEqual(parse({}),raw);
 for(const client of [null,"MCP","mcp, mcp",""])assert.throws(()=>projectInput(mcpProject,"account",raw,client));
 for(const client of ["mcp","other",""])assert.throws(()=>projectInput("other","account",raw,client));
 assert.throws(()=>projectInput(mcpProject,"alert",raw,"mcp"));
 process.env.PROJECT_MAIL="pilot";
 assert.throws(()=>parse({}));
 process.env.PROJECT_MAIL="enabled";
});

test("MCP permits only owner-bound plain text and the canonical Outpost origin",()=>{
 for(const patch of [{to:"other@example.invalid"},{from:{email:mcpSender}},{replyTo:owner},
   {html:"<b>hello</b>"},{text:" "},{origin},{project:"other"},{tokenDigest:"a".repeat(64)},
   {source:{kind:"notice",ref:"one"}}])assert.throws(()=>parse(patch));
 for(const text of ["https://example.invalid",origin+".invalid",origin+"?next=https://example.invalid",
    "example.invalid","example。invalid","mailto:owner@example.invalid","<a>","//example.invalid","www.exa\u200bmple.invalid"]){
   assert.throws(()=>parse({text}));
   assert.throws(()=>parse({subject:text}));
 }
});

test("MCP sealing pins sender, origin and canary policy, with isolated provider selection",async()=>{
 const {publicKey,privateKey}=generateKeyPairSync("ml-kem-768");
 const der=publicKey.export({type:"spki",format:"der"});
 process.env.PROJECT_OUTPOST_MCP_PUBLIC=der.toString("base64");
 process.env.RESEND_API_KEY="fixture";
 process.env.PROJECT_OUTPOST_MCP_RESEND_KEY="wrong";
 assert.equal(projectSecret(mcpProject,"RESEND_KEY"),"fixture");
 assert.throws(()=>projectSecret("other","RESEND_KEY"));
 assert.throws(()=>projectSecret(mcpProject,"SOURCE_URL"));
 const keyId="v1-"+createHash("sha256").update(der).digest("hex");
 const settings={domains:["mail.tgoliveira11.tech"],defaultFrom:{email:mcpSender},custom:false,replies:false};
 const cfg={slug:mcpProject,key_id:keyId,revision:1,origins:[origin],settings,streams:["account"],full_delivery:false};
 const id=randomUUID(),input=parse({});
 for(const change of [{full_delivery:true},{origins:["https://example.invalid"]},{streams:["account","alert"]},
   ...[{custom:true},{replies:true},{defaultFrom:{email:"other@mail.tgoliveira11.tech"}}].map(s=>({settings:{...settings,...s}}))]){
   await assert.rejects(prepareProject({...cfg,...change},id,"account",input));
 }
 delete process.env.PROJECT_OUTPOST_MCP_PUBLIC;
 await assert.rejects(prepareProject(cfg,id,"account",input));
 process.env.PROJECT_OUTPOST_MCP_PUBLIC=der.toString("base64");
 delete process.env.RESEND_API_KEY;
 const {sealed}=await prepareProject(cfg,id,"account",input);
 const opener=new MlKem768OpenEncryptor([{keyId,privateKey}]);
 const encoded=await opener.open(sealed,{messageId:JSON.stringify([mcpProject,id]),column:"body"});
 const frame=JSON.parse(Buffer.from(encoded,"base64").toString("utf8"));
 assert.equal(verifyDelivery(frame,id).sender.from.email,mcpSender);
 process.env.SERVER_ADMIN_EMAIL="changed@example.invalid";
 assert.throws(()=>verifyDelivery(frame,id));
 process.env.SERVER_ADMIN_EMAIL=owner;
});

test("MCP checks active verified owner under a row lock through dispatch",async t=>{
 const hooks=registerHooks({resolve(specifier,ctx,next){
   if(specifier!=="./secure.ts")return next(specifier,ctx);
   const code=`export let locked=false;
     export let allowed=true;
     export function suspend(){allowed=false}
     export function controlDb(){return {begin:async fn=>{
       try{return await fn(async(parts,...params)=>{
         if(parts[0].includes("set_config('lock_timeout'") && parts[0].includes("idle_in_transaction_session_timeout"))return [];
         const query=parts.join("?");
         if(!query.includes("from public.users")||!query.includes("status='active'")||
            !query.includes("email_verified_at is not null for share")||params[0]!=="owner@example.invalid")throw Error("Wrong check");
         locked=true;
         return allowed?[{}]:[];
       })}finally{locked=false}
     }}}
   `;
   return {url:"data:text/javascript,"+encodeURIComponent(code),shortCircuit:true};
 }});
 t.after(()=>hooks.deregister());
 const control=await import("./secure.ts");
 assert.match(await verifyAccount(mcpProject,"account",owner),/^[0-9a-f]{64}$/);
 const send=()=>withSource(mcpProject,"account",raw,async()=>{assert.ok(control.locked); return "accepted"});
 assert.equal(await send(),"accepted");
 assert.equal(control.locked,false);
 control.suspend();
 await assert.rejects(send(),/forbidden/);
 await assert.rejects(verifyAccount(mcpProject,"account",owner),/forbidden/);
});

test("MCP template escapes text and preserves paragraphs without active markup",async()=>{
 const {renderMcpHtml}=await import("../runtime/mail/render.mjs")
 const html=renderMcpHtml('Report "Q1" & Q2','First\r\n\n<img src=x> & second')
 assert.match(html,/Report &quot;Q1&quot; &amp; Q2/)
 assert.match(html,/First<br><br>&lt;img src=x&gt; &amp; second/)
 assert.match(html,/MCP notification/)
 assert.doesNotMatch(html,/<img|<script|<a /i)
 assert.throws(()=>renderMcpHtml("Report",""))
})
test("MCP rejects blank subjects before sealing",()=>assert.throws(()=>parse({subject:"  "})))
