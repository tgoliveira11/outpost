import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {armRecovery,checkRecovery} from "../lib/recovery.ts";

test("durable verification survives producer exit and lost wake",async t=>{
 const dir=mkdtempSync(join(tmpdir(),"outpost-test-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,"local.db");
 let db=new DatabaseSync(path);
 db.exec("create table guards(id text primary key, delay integer)");
 const id=randomUUID();
 const queries=[];
 await armRecovery(parts=>queries.push(parts.join("?")),id,async (key,delay)=>{
   assert.match(queries.at(-1),/pg_advisory_xact_lock/);
   db.prepare("insert into guards values(?,?)").run(key,delay);
   return {messageId:randomUUID()};
 });
 db.close();
 db=new DatabaseSync(path);
 t.after(()=>db.close());
 const row=db.prepare("select * from guards").get();
 assert.equal(row.id,id);
 assert.equal(row.delay,10);
 let state="busy",calls=0;
 const check=shadow=>checkRecovery(row.id,()=>state,async()=>{calls++},shadow);
 await assert.rejects(check(),/pending/);
 state="pending";
 assert.equal(await check(true),"pending");
 assert.equal(calls,0);
 await assert.rejects(check(),/pending/);
 assert.equal(calls,1);
 await checkRecovery(id,()=>state,async()=>{calls++;state="done"});
 await check();
 assert.equal(calls,2);
});
test("failed, deferred or stalled scheduling aborts admission",async()=>{
 for(const publish of [async()=>{throw Error()},async()=>({messageId:null}),()=>new Promise(()=>{})])
   await assert.rejects(armRecovery(()=>{},randomUUID(),publish));
 await assert.rejects(checkRecovery("invalid",()=>assert.fail(),()=>assert.fail()),/Invalid guard/);
});

test("a verification cannot be retargeted or used on another topic",async t=>{
 const {schedule,topic,verifiedId}=await import("../lib/guard-queue.ts");
 const {createHmac}=await import("node:crypto");
 t.after(()=>delete process.env.OUTPOST_RECOVERY_MAC);
 process.env.OUTPOST_RECOVERY_MAC="a".repeat(64);
 const id=randomUUID();
 const proof=createHmac("sha256",Buffer.from(process.env.OUTPOST_RECOVERY_MAC,"hex")).update(topic+"."+id).digest("hex");
 assert.equal(verifiedId({id,proof},topic),id);
 assert.throws(()=>verifiedId({id:randomUUID(),proof},topic));
 assert.throws(()=>verifiedId({id,proof},topic+"2"));
 delete process.env.OUTPOST_RECOVERY_MAC;
 assert.throws(()=>schedule(id,10),/unavailable/);
});
