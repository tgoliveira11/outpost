import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes,createHmac,randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {receiveResend} from "../src/resend-events.ts";

const key=randomBytes(32), secret="whsec_"+key.toString("base64");
const receipt=randomUUID(), eventId="msg_abc";
const payload=(type,bounce)=>JSON.stringify({type,created_at:"2026-01-01T01:00:00Z",data:{
  email_id:receipt,bounce,subject:"private",to:["private@example.invalid"],click:{link:"https://example.invalid/private"}
}});
function req(body,time=Math.floor(Date.now()/1000),alter="") {
  const mac=createHmac("sha256",key).update(eventId+"."+time+"."+body).digest("base64");
  return new Request("https://example.invalid",{method:"POST",headers:{
    "content-type":"application/json","svix-id":eventId,"svix-timestamp":String(time),
    "svix-signature":"v1,unrelated v1,"+mac},body:body+alter});
}
test("signed engagement signals retain no private tracking payload",async()=>{
  const facts=[];
  for(const kind of ["opened","clicked","delivery_delayed","delivered","sent","complained","bounced"]){
    assert.equal((await receiveResend(req(payload("email."+kind)),secret,f=>facts.push(f))).status,204);
    assert.deepEqual(facts.at(-1),{eventId,receiptId:receipt,kind,occurredAt:"2026-01-01T01:00:00.000Z"});
  }
  for(const type of ["Permanent","Temporary","Transient"]){
    await receiveResend(req(payload("email.bounced",{type})),secret,f=>facts.push(f));
    assert.equal(facts.at(-1).kind,type==="Permanent"?"hard_bounce":"bounced");
  }
});
test("reject changed bytes, stale or future signature, oversized payload, malformed shape and missing configuration",async()=>{
  let count=0;
  const body=payload("email.opened"), now=Math.floor(Date.now()/1000);
  for(const [r,s,status] of [[req(body,now," "),secret,401],[req(body,now-310),secret,401],[req(body,now+310),secret,401],
    [req(body),undefined,503],[req("x".repeat(262145)),secret,413],[req('{"type":"email.opened"}'),secret,400],
    [req(payload("unrelated")),secret,204]]){
    assert.equal((await receiveResend(r,s,()=>{count++})).status,status);
  }
  assert.equal(count,0);
  assert.equal((await receiveResend(req(body),secret,()=>{throw Error("offline")})).status,503);
});

test("callback before receipt, duplicate, isolation, hard bounce and complaint", {skip:!process.env.PGLITE_MODULE},async()=>{
  const {PGlite}=await import(process.env.PGLITE_MODULE);
  const db=new PGlite();
  try{
    await db.exec(`
      CREATE ROLE neondb_owner; CREATE ROLE op_owner; CREATE ROLE outpost_control;
      CREATE ROLE op_api; CREATE ROLE op_worker; CREATE ROLE op_retention;
      CREATE SCHEMA op AUTHORIZATION op_owner; CREATE SCHEMA outpost_control_plane;
      SET ROLE op_owner;
      CREATE TABLE op.receipts(namespace_id text,account text,provider text,receipt_id text,message_id text);
      CREATE TABLE op.messages(namespace_id text,id text,recipient_mac text,purpose text);
      CREATE TABLE op.project_receipts(namespace_id text,message_id text,receipt_id text UNIQUE);
      CREATE TABLE op.project_messages(namespace_id text,id text,recipient_mac text);
      CREATE TABLE op.suppressions(namespace_id text,purpose text,recipient_mac text,reason text);
      INSERT INTO op.project_messages VALUES ('A','m','mac'),('B','m','mac');
      INSERT INTO op.messages VALUES ('outpost-showcase','m','owner','account');
      RESET ROLE;
    `);
    await db.exec("BEGIN;"+await readFile(new URL("../db/044.sql",import.meta.url),"utf8")+"COMMIT;");
    const send=(id,r,k)=>db.query("select outpost_control_plane.resend_event($1,$2,$3,'2026-01-01')",[id,r,k]);
    await send("early",receipt,"hard_bounce");
    await send("early",receipt,"hard_bounce");
    await assert.rejects(send("early",receipt,"opened"));
    const query=async s=>(await db.query(s)).rows;
    assert.deepEqual(await query("select namespace_id from op.resend_events"),[{namespace_id:null}]);
    await db.query("insert into op.project_receipts values ('A','m',$1)",[receipt]);
    assert.deepEqual(await query("select namespace_id from op.resend_events"),[{namespace_id:"A"}]);
    assert.deepEqual(await query("select op.resend_blocked('A','mac') a,op.resend_blocked('B','mac') b"),[{a:true,b:false}]);
    const showcase=randomUUID();
    await db.query("insert into op.receipts values ('outpost-showcase','outpost-showcase','resend',$1,'m')",[showcase]);
    await send("open",showcase,"opened");
    assert.deepEqual(await query("select reason from op.suppressions"),[]);
    await send("complaint",showcase,"complained");
    await send("complaint",showcase,"complained");
    assert.deepEqual(await query("select reason from op.suppressions"),[{reason:"complained"}]);
  }finally{await db.close()}
});
