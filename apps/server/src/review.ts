import {createHmac,randomUUID} from "node:crypto";
import {bind,type Connection} from "./transaction.ts";
import {commitReviewed,fingerprint,snapshot,type Command,type Grant,type Keys} from "./commands.ts";
import {canonical} from "./renderer.ts";

// Private host port. Locks must live on db until the enclosing transaction commits.
export type Context = {namespace:string; actor:string; keyId:string; occurrence:string};
type Human = {id:string; decision:"approve"|"deny"; binding:string};
type Input = {command:Command; sender:string};
export type Authority = (db:Connection, ctx:Context, input:Input, human?:Human)=>Promise<Grant>;
const deny=():never=>{throw Error("forbidden")};

async function audit(db:Connection,actor:string,reason:string,correlation:string) {
  await db.query("INSERT INTO op.audit(namespace_id,id,actor,reason,correlation) VALUES(op.scope(),gen_random_uuid(),$1,$2,$3)",
    [actor,reason,correlation]);
}

export async function chargeAgent(db:Connection,ctx:Context,kind:"read"|"write") {
  await bind(db,"api",ctx);
  for(const dimension of ["all","actor:"+ctx.actor]){
    const result=await db.query(`INSERT INTO op.agent_budgets AS b VALUES(op.scope(),$1,date_trunc('minute',clock_timestamp()),1)
      ON CONFLICT(namespace_id,dimension) DO UPDATE SET bucket=excluded.bucket,
      used=CASE WHEN b.bucket<excluded.bucket THEN 1 ELSE b.used+1 END
      WHERE b.bucket<excluded.bucket OR b.used<$2`,[kind+":"+dimension,kind==="write"?5:30]);
    if(result.rowCount!==1) throw Error("limited");
  }
}

function stamp(keys:Keys,version:string,fields:unknown[]) {
  const key=keys.get(version);
  if(!key || key.length<32) throw Error("unavailable");
  return createHmac("sha256",key).update(JSON.stringify(["review-v1",...fields])).digest("hex");
}
function route(g:Grant) {
  return [g.namespace,g.actor,g.provider,g.account,g.sender,g.purpose,g.policyRevision,g.lane];
}
async function authorize(db:Connection,auth:Authority,ctx:Context,input:Input,human?:Human){
  const g=await auth(db,ctx,input,human);
  if(!g || g.actor!==ctx.actor || g.namespace!==ctx.namespace || g.sender!==input.sender ||
    !g.scopes.includes("messages:"+input.command.operation)) return deny();
  await bind(db,"api",ctx);
  return g;
}

export async function requestReview(db:Connection,keys:Keys,ctx:Context,input:Input,auth:Authority){
  const c=input.command;
  if(!ctx.actor || !ctx.keyId || !/^[A-Za-z0-9_-]{8,128}$/.test(ctx.occurrence) ||
      ctx.occurrence!==c.key) return deny();
  const g=await authorize(db,auth,ctx,input);
  await chargeAgent(db,ctx,"write");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended(jsonb_build_array(op.scope(),$1::text)::text,0))",[ctx.occurrence]);
  const old=(await db.query(`SELECT *,deadline>clock_timestamp() AS live FROM op.reviews
    WHERE namespace_id=op.scope() AND occurrence=$1 FOR UPDATE`,[ctx.occurrence])).rows[0];
  const v=old?String(old.key_version):keys.current;
  const digest=fingerprint(keys,v,ctx.namespace,c).toString("hex");
  const metadata=c.operation==="send" ? {
    sender:g.sender,recipientMac:c.prepared.recipientMac,accountMac:c.prepared.accountMac,
    domainMac:c.prepared.domainMac,expiresAt:c.prepared.expiresAt.toISOString(),
    dueAt:c.prepared.dueAt?.toISOString(),templateDigest:c.prepared.templateDigest
  } : {sender:g.sender,target:c.target,generation:c.clearedGeneration};
  const data=JSON.parse(JSON.stringify(metadata));
  const intent=stamp(keys,v,[route(g),ctx.keyId,c.key,digest,canonical(data)]);
  if(old){
    if(old.key_id!==ctx.keyId || old.revision!==g.policyRevision) return deny();
    if(old.fingerprint!==intent) throw Error("conflict");
    if(old.decision==="approved") {
      if(!g.permits(String(old.message_id))) return deny();
      return {messageId:old.message_id,correlationId:old.correlation,deduplicated:true};
    }
    if(old.decision!=="pending" || !old.live) return deny();
    return {state:"pending_approval",requestId:old.request_id,correlationId:old.correlation};
  }
  const messageId=c.operation==="send"?randomUUID():c.target;
  let envelope,expiry;
  if(c.operation==="send"){
    envelope=await snapshot(db,ctx.namespace,messageId,c.prepared,c.canonicalRequest,g.policyRevision);
    expiry=c.prepared.expiresAt;
  }else{
    if(!g.permits(c.target)) return deny();
    const row=(await db.query(`SELECT snapshot,expires_at FROM op.messages WHERE namespace_id=op.scope()
      AND id=$1 AND state='failed' AND generation=$2 AND sender=$3 AND purpose=$4
      AND provider=$5 AND account=$6 AND erased_at IS NULL AND NOT erase_requested AND hold_owner IS NULL FOR SHARE`,
      [c.target,c.clearedGeneration,g.sender,g.purpose,g.provider,g.account])).rows[0];
    if(!row) return deny();
    envelope=row.snapshot; expiry=row.expires_at;
  }
  const requestId=randomUUID();
  const binding=stamp(keys,v,[intent,requestId,messageId,c.correlation,JSON.stringify(Object.entries(envelope as object).sort())]);
  const inserted=await db.query(`INSERT INTO op.reviews(namespace_id,request_id,occurrence,actor,key_id,revision,
    operation,command_key,correlation,message_id,fingerprint,key_version,binding,data,envelope,deadline)
    SELECT op.scope(),$1,$2,$3,$4,$5,$6,$2,$7,$8,$9,$10,$11,$12,$13,least($14::timestamptz,clock_timestamp()+interval '10 minutes')
    WHERE $14::timestamptz>clock_timestamp()`,[requestId,c.key,ctx.actor,ctx.keyId,g.policyRevision,c.operation,
      c.correlation,messageId,intent,v,binding,{...data,digest},envelope,expiry]);
  if(!inserted.rowCount) return deny();
  await audit(db,ctx.actor,"review requested",c.correlation);
  return {state:"pending_approval",requestId,correlationId:c.correlation};
}

// Human-only trusted UI. Never expose this operation as an agent tool.
export async function decideReview(db:Connection,keys:Keys,ctx:Context,id:string,human:Human,auth:Authority){
  if(!human.id || human.id===ctx.actor || !["approve","deny"].includes(human.decision)) return deny();
  await bind(db,"api",ctx);
  const row=(await db.query(`SELECT * FROM op.reviews WHERE namespace_id=op.scope() AND request_id=$1
    AND occurrence=$2 AND decision='pending' AND deadline>clock_timestamp() FOR UPDATE`,[id,ctx.occurrence])).rows[0];
  if(!row || row.binding!==human.binding || row.key_id!==ctx.keyId) return deny();
  const {digest,...data}=row.data as Record<string,string>;
  const base={key:ctx.occurrence,correlation:String(row.correlation)};
  const command:Command=row.operation==="send"?{...base,operation:"send",canonicalRequest:Buffer.alloc(0),
    prepared:{recipientMac:data.recipientMac!,accountMac:data.accountMac!,domainMac:data.domainMac,
      templateDigest:data.templateDigest,expiresAt:new Date(data.expiresAt!),dueAt:data.dueAt?new Date(data.dueAt):undefined}}
    :{...base,operation:"replay",target:data.target!,clearedGeneration:Number(data.generation)};
  const g=await authorize(db,auth,ctx,{command,sender:data.sender!},human);
  const v=String(row.key_version);
  const intent=stamp(keys,v,[route(g),ctx.keyId,command.key,digest,canonical(data)]);
  if(!digest || intent!==row.fingerprint || row.revision!==g.policyRevision ||
      stamp(keys,v,[intent,id,row.message_id,base.correlation,JSON.stringify(Object.entries(row.envelope as object).sort())])!==human.binding)
    return deny();
  if(command.operation==="replay" && human.decision==="approve"){
    const current=await db.query(`SELECT FROM op.messages WHERE namespace_id=op.scope() AND id=$1
      AND generation=$2 AND snapshot=$3::jsonb AND state='failed' AND expires_at>clock_timestamp()
      AND hold_owner IS NULL AND NOT erase_requested AND erased_at IS NULL AND lease_until IS NULL FOR UPDATE`,
      [command.target,command.clearedGeneration,row.envelope]);
    if(current.rowCount!==1 || !g.permits(command.target)) return deny();
  }
  const result=human.decision==="approve"?await commitReviewed(db,keys,g,command,{
    id:String(row.message_id),version:v,digest:Buffer.from(digest,"hex"),envelope:row.envelope as object
  }):undefined;
  const consumed=await db.query(`UPDATE op.reviews SET decision=$2,data=NULL,envelope=NULL
    WHERE namespace_id=op.scope() AND request_id=$1 AND decision='pending' AND deadline>clock_timestamp()`,
    [id,result?"approved":"denied"]);
  if(consumed.rowCount!==1) return deny();
  await audit(db,human.id,result?"review approved":"review denied",base.correlation);
  return result;
}

export async function expireReviews(db:Connection,ctx:Context){
  await bind(db,"api",ctx);
  return db.query(`WITH expired AS (SELECT request_id FROM op.reviews WHERE namespace_id=op.scope()
    AND decision='pending' AND deadline<=clock_timestamp() ORDER BY deadline LIMIT 100 FOR UPDATE SKIP LOCKED)
    UPDATE op.reviews SET decision='expired',data=NULL,envelope=NULL FROM expired
    WHERE namespace_id=op.scope() AND op.reviews.request_id=expired.request_id`);
}
