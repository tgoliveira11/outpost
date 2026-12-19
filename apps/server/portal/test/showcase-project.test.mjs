import test from "node:test";
import assert from "node:assert/strict";
import {showcaseProject,projectInput,checkMarkup} from "../lib/project-envelope.ts";
import {sourceUrl,sourceProof} from "../lib/account-source.ts";

test("project admission renders only reviewed notices for the invited publisher",()=>{
 const token=Buffer.alloc(32).toString("base64url"),tokenDigest="a".repeat(64);
 const parse=(data,stream="account")=>projectInput(showcaseProject,stream,data);
 process.env.PROJECT_MAIL="disabled";
 process.env.SERVER_ADMIN_EMAIL="owner@example.invalid";
 assert.throws(()=>parse({kind:"sign-in"}));
 process.env.PROJECT_MAIL="enabled";
 for(const kind of ["verify","reset","sign-in","password-changed","email-changed","two-factor-disabled"]){
   const link=["verify","reset"].includes(kind);
   const input=parse(link?{kind,token,tokenDigest}:{kind});
   checkMarkup(input.html,["https://outpost.tgoliveira11.tech"]);
   assert.equal(input.to,process.env.SERVER_ADMIN_EMAIL);
   assert.deepEqual(sourceProof("account",input),link?["link",tokenDigest]:["notice",""]);
 }
 for(const payload of [{kind:"sign-in",to:"other@example.invalid"},{kind:"sign-in",from:{}},
   {kind:"reset",token},{kind:"verify",tokenDigest},{kind:"sign-in",token,tokenDigest},
   {kind:"rotation-check"},{kind:"validation"},{kind:"raw",text:"body"}])assert.throws(()=>parse(payload));
 assert.throws(()=>parse({kind:"sign-in"},"incident"));
 process.env.PROJECT_MAIL="pilot";
 assert.throws(()=>parse({kind:"sign-in"}));
});

test("dedicated editorial source is isolated from the other Neon databases",()=>{
 const key="PROJECT_OUTPOST_SHOWCASE_V2_SOURCE_URL";
 const url="postgres://outpost_check_outpost_showcase_v2:fixture@db.neon.tech/outpost_showcase";
 process.env[key]=url;
 assert.equal(sourceUrl(showcaseProject),url);
 process.env[key]=url.replace("/outpost_showcase","/neondb");
 assert.throws(()=>sourceUrl(showcaseProject));
});

test("v2 uses only the original domain-specific Resend credential",async()=>{
 const {projectSecret}=await import("../lib/project-envelope.ts");
 process.env.SHOWCASE_RESEND_KEY="exclusive";
 process.env.PROJECT_APP_A_RESEND_KEY="other";
 assert.equal(projectSecret(showcaseProject,"RESEND_KEY"),"exclusive");
 assert.equal(projectSecret("app-a","RESEND_KEY"),"other");
 delete process.env.SHOWCASE_RESEND_KEY;
 assert.throws(()=>projectSecret(showcaseProject,"RESEND_KEY"));
});

test("v2 canary checks the editorial notice function without requiring legacy allowed()",async t=>{
 const {registerHooks}=await import("node:module");
 const hooks=registerHooks({resolve(specifier,ctx,next){
   if(specifier!=="postgres")return next(specifier,ctx);
   const code=`export default function(){
     return {end:async()=>{},begin: async fn=>fn(async (parts,...params)=>{
       if(parts[0].includes("set_config('lock_timeout'") && parts[0].includes("idle_in_transaction_session_timeout"))return [];
       if(!parts[0].includes("outpost_check.eligible(")||
          JSON.stringify(params)!==JSON.stringify(["outpost-showcase-v2","owner@example.invalid","account","notice",""]))throw Error("Unexpected check");
       return [{allowed:true}];
     })};
   }`;
   return {url:"data:text/javascript,"+encodeURIComponent(code),shortCircuit:true};
 }});
 t.after(()=>hooks.deregister());
 const {verifyAccount}=await import("../lib/account-source.ts?canary");
 process.env.PROJECT_MAIL="enabled";
 process.env.SERVER_ADMIN_EMAIL="owner@example.invalid";
 process.env.PROJECT_OUTPOST_SHOWCASE_V2_SOURCE_URL="postgres://outpost_check_outpost_showcase_v2:fixture@db.neon.tech/outpost_showcase";
 process.env.PROJECT_OUTPOST_SHOWCASE_V2_MAC=Buffer.alloc(32,7).toString("base64");
 assert.match(await verifyAccount(showcaseProject,"account","OWNER@example.invalid"),/^[a-f0-9]{64}$/);
 await assert.rejects(verifyAccount(showcaseProject,"account","other@example.invalid"),/forbidden/);
});
