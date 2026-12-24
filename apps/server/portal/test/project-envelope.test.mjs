import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,randomBytes,randomUUID} from "node:crypto";
import {MlKem768OpenEncryptor} from "@tgoliveira/outpost/adapters";
import {projectInput,message,prepareProject,verifyDelivery,checkMarkup} from "../lib/project-envelope.ts";

test("header and scope stay authenticated through ML-KEM sealing and release",async()=>{
 const {publicKey,privateKey}=generateKeyPairSync("ml-kem-768");
 const der=publicKey.export({type:"spki",format:"der"});
 const keyId="v1-"+createHash("sha256").update(der).digest("hex");
 const cfg={slug:"project-a",key_id:keyId,revision:1,origins:["https://example.invalid"],
 settings:{domains:["mail.example.invalid"],defaultFrom:{email:"help@mail.example.invalid",name:"Test"},custom:true,replies:false},streams:["account"]};
 process.env.PROJECT_PROJECT_A_PUBLIC=der.toString("base64");
 process.env.PROJECT_PROJECT_A_MAC=randomBytes(32).toString("base64");
 const id=randomUUID();
 const mail=message.parse({kind:"raw",to:"tester@example.invalid",subject:"Verify",html:'<a href="https://example.invalid/verify">Go</a>',
 text:"Confirm",expiresAt:new Date(Date.now()+300000).toISOString()});
 const {sealed,recipient,fingerprint}=await prepareProject(cfg,id,"account",mail);
 const profile="https://profiles.example.invalid/owner";
 const scoped={...cfg,origins:[...cfg.origins,profile]};
 await prepareProject(scoped,randomUUID(),"account",{...mail,text:"Profile: "+profile});
 for(const suffix of ["?redirect=1","#other","/other"]){
   await assert.rejects(prepareProject(scoped,randomUUID(),"account",{...mail,text:"Profile: "+profile+suffix}));
 }
 const again=await prepareProject(cfg,randomUUID(),"account",{...mail,expiresAt:new Date(Date.now()+120000).toISOString()});
 assert.equal(again.fingerprint,fingerprint);
 assert.ok(!JSON.stringify(sealed).includes(mail.to));
 const opener=new MlKem768OpenEncryptor([{keyId,privateKey}]);
 const open=ns=>opener.open(sealed,{messageId:JSON.stringify([ns,id]),column:"body"});
 await assert.rejects(open("project-b"));
 const raw=JSON.parse(Buffer.from(await open(cfg.slug),"base64").toString("utf8"));
 assert.equal(verifyDelivery(raw,id).recipient,recipient);
 for(const [stream,evidence] of [["incident",{source:{kind:"rpc_incident_v2",ref:"a".repeat(64)}}],["account",{tokenDigest:"c".repeat(64)}],["alert",{source:{kind:"lp",ref:randomUUID()}}]]){
   const signed=await prepareProject({...cfg,full_delivery:true,streams:[stream]},id,stream,projectInput(cfg.slug,stream,{...mail,...evidence}));
   const bytes=await opener.open(signed.sealed,{messageId:JSON.stringify([cfg.slug,id]),column:"body"});
   const frame=JSON.parse(Buffer.from(bytes,"base64").toString());
   const verified=verifyDelivery(frame,id);
   assert.equal(verified.live,true);
   assert.deepEqual(verified.mail,{to:mail.to,subject:mail.subject,html:mail.html,text:mail.text,...evidence});
   assert.throws(()=>verifyDelivery({...frame,live:undefined},id));
   assert.throws(()=>verifyDelivery({...frame,mail:{...frame.mail,tokenDigest:"a".repeat(64)}},id));
 }
 for(const overrides of [{stream:"emergency"},{recipient:"1".repeat(64)},{namespace:"project-b"},{mail:{...raw.mail,to:"other@example.invalid"}},{expiry:Date.now()+50000}]){
  assert.throws(()=>verifyDelivery({...raw,...overrides},id));
 }
 await assert.rejects(prepareProject(cfg,id,"alert",mail));
 await assert.rejects(prepareProject(cfg,id,"account",{...mail,from:{email:"a@other.invalid"}}));
});
test("reject active content and unapproved destinations",()=>{
 for(const html of ['<a href="javascript:alert(1)">go</a>','<img src="https://other.invalid/a">','<p onclick="x()">x</p>','<p style="background:url(https://other.invalid)">x</p>','<script>bad</script>'])
  assert.throws(()=>checkMarkup(html,["https://example.invalid"]));
});
test("accept fixed email metadata and reject redirects",()=>{
 checkMarkup('<html lang="en"><head><meta charset="utf-8"></head></html>',[]);
 checkMarkup('<meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />',[]);
 for(const html of ['<meta http-equiv="refresh" content="0;url=https://other.invalid"/>','<meta http-equiv="Content-Type" content="other"/>','<body data-local-marker="true">x</body>'])assert.throws(()=>checkMarkup(html,[]));
});

test("profile exceptions only authorize the exact HTTPS anchor",()=>{
 const url="https://profiles.example.invalid/owner";
 checkMarkup('<a href="'+url+'">Profile</a>',[url]);
 for(const suffix of ["/other","?redirect=1","#other","/../owner"]){
   assert.throws(()=>checkMarkup('<a href="'+url+suffix+'">Profile</a>',[url]));
 }
 assert.throws(()=>checkMarkup('<img src="'+url+'">',[url]));
 assert.throws(()=>checkMarkup('<a href="'+url+'">Profile</a>',[]));
});
