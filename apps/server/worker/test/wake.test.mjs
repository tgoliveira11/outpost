import {test, mock, beforeEach} from "node:test";
import assert from "node:assert/strict";

const cronSecret="a".repeat(64);
Object.assign(process.env,{
  VERCEL_ENV:"production",OUTPOST_SHOWCASE_MAIL:"enabled",PROJECT_MAIL:"enabled",
  CRON_SECRET:cronSecret,SHOWCASE_WORKER_DATABASE_URL:"postgres://outpost_mail_worker:unused@test.neon.tech/outpost_server"
});
const queue=[],relays=[],queries=[];
let rejectProof,verified;
beforeEach(()=>{
  queue.length=relays.length=queries.length=verified=0;
  rejectProof=false;
});

// Simulate an atomic dequeue. SQL locking needs a separate multi-session test.
mock.module("postgres",{exports:{default:()=>Object.assign(async parts=>{
  const query=parts.join("?");
  queries.push(query);
  if(query==="select 1")return [];
  if(query.includes("showcase_claim"))return [];
  assert.match(query,/project_mail\.claim\(\)/);
  return [{lease:queue.shift()??null}];
},{end:async()=>{}})}});
mock.module("../lib/vault.mjs",{exports:{
  warmVault:async()=>{},
  verifyWake:async()=>{verified++;if(rejectProof)throw Error("Invalid proof")},
  openForRelay:async(...args)=>{relays.push(args)}
}});
const {default:handler}=await import("../api/showcase.js");
async function invoke(cron=false,hint,warm=false){
  const req={method:cron?"GET":"POST",url:"/api/showcase",
    headers:cron?{authorization:"Bearer "+cronSecret}:{
      authorization:"Bearer "+["x","y","z"].map(c=>c.repeat(96)).join("."),
      "content-type":"application/json"
    },body:cron?undefined:{expires:Date.now()+15000,hint,warm}};
  let status;
  await handler(req,{setHeader(){},status(code){status=code;return this},end(){}});
  return status;
}

test("a verified wake takes only one project lease",async()=>{
  const first={id:"first"},second={id:"second"};
  queue.push(first,second);
  assert.equal(await invoke(false,"test-hint"),204);
  assert.equal(verified,1);
  assert.equal(queries.length,1);
  assert.deepEqual(relays,[[first,true,"test-hint"]]);
  assert.deepEqual(queue,[second]);
});

test("a rejected proof cannot claim work",async()=>{
  rejectProof=true;
  assert.equal(await invoke(),403);
  assert.equal(verified,1);
  assert.deepEqual(queries,[]);
  assert.deepEqual(relays,[]);
});

test("a late wake with no eligible work is harmless",async()=>{
  assert.equal(await invoke(),204);
  assert.equal(queries.length,1);
  assert.deepEqual(relays,[]);
});

test("concurrent cron and wake relay a shared lease once",async()=>{
  const lease={id:"shared"};
  queue.push(lease);
  assert.deepEqual(await Promise.all([invoke(true),invoke()]),[204,204]);
  assert.equal(verified,1);
  assert.ok(queries.some(q=>q.includes("showcase_claim")));
  assert.equal(relays.length,1);
  assert.deepEqual(relays[0].slice(0,2),[lease,true]);
});

test("a warm request cannot take a lease", async()=>{
  queue.push({id:"untouched"});
  assert.equal(await invoke(false,undefined,true),204);
  assert.deepEqual(queries,["select 1"]);
  assert.equal(relays.length,0);
  assert.equal(queue.length,1);
});

test("empty legacy, compact and drained ticks retain immediate wake",async t=>{
 t.after(()=>{delete process.env.OUTPOST_CRON_MODE;delete process.env.OUTPOST_LEGACY_QUEUE});
 for(const [mode,legacy,calls] of [["","",4],["compact","",2],["compact","disabled-and-drained",1]]){
   process.env.OUTPOST_CRON_MODE=mode;
   process.env.OUTPOST_LEGACY_QUEUE=legacy;
   queries.length=0;
   assert.equal(await invoke(true),204);
   assert.equal(queries.length,calls);
   queue.push({id:"new"});
   assert.equal(await invoke(),204);
   assert.equal(queue.length,0);
 }
 queue.push(...Array.from({length:13},(_,id)=>({id})));
 assert.equal(await invoke(true),204);
 assert.equal(queue.length,1);
 assert.equal(new Set(relays.slice(-12).map(([r])=>r.id)).size,12);
});

test("guarded pilot skips SQL for 60 ticks, preserves wakes and restores recovery",async t=>{
 const env=process.env;
 t.after(()=>{delete env.OUTPOST_CRON_MODE;delete env.OUTPOST_LEGACY_QUEUE;delete env.OUTPOST_GUARDS_VERIFIED_AT;delete env.OUTPOST_GUARDS_VERIFIED_UNTIL});
 t.mock.timers.enable({apis:["Date"],now:Date.now()});
 env.OUTPOST_CRON_MODE="guarded";
 env.OUTPOST_GUARDS_VERIFIED_AT=new Date().toISOString();
 env.OUTPOST_GUARDS_VERIFIED_UNTIL=new Date(Date.now()+3600000).toISOString();
 await invoke(true);
 assert.equal(queries.length,4);
 env.OUTPOST_LEGACY_QUEUE="disabled-and-drained";
 queries.length=0;
 for(let tick=0;tick<60;tick++){
   assert.equal(await invoke(true),204);
   t.mock.timers.tick(60000);
 }
 assert.equal(queries.length,0);
 queue.push({id:"reset"});
 assert.equal(await invoke(),204);
 assert.equal(relays.length,1);
 queue.push({id:"pending"});
 assert.equal(await invoke(true),204);
 assert.equal(relays.length,2);
 assert.equal(queue.length,0);
});
