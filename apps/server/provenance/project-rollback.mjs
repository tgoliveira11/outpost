import {replaceEligibility} from './project-eligibility.mjs'
import assert from 'node:assert/strict'
import {randomUUID,generateKeyPairSync,createHash} from 'node:crypto'
const {sealMessage}=await import('../src/seal.mjs')
const {publicKey}=generateKeyPairSync('ml-kem-768')
const der=publicKey.export({format:'der',type:'spki'})
process.env.OUTPOST_MLKEM_PUBLIC_V1=der.toString('base64')
process.env.OUTPOST_KEY_CONTEXT='development'
const hash=x=>createHash('sha256').update(x).digest('hex')
export async function exercise(db){
 const q=async(sql,...args)=>(await db.query(sql,args)).rows[0]
 const ns='rollback-'+randomUUID(),key=randomUUID(),id=randomUUID(),domain=ns+'.invalid'
 const snapshot=await sealMessage(ns,id,Buffer.from('synthetic encrypted validation'))
 await q("set local role op_owner")
 await q("select set_config('op.namespace_id',$1,true)",ns)
 await q("insert into op.namespaces values($1,'fixture',$1,'production')",ns)
 await q("insert into op.sender_domains values($1,$2,true)",domain,ns)
 await q("reset role")
 const {owner_id:owner}=await q('select owner_id from outpost_control_plane.showcase_authority')
 await q("insert into project_mail.projects(slug,owner_id,environment,key_id,domains,origins,settings,streams,limit_hour,enabled) values($1,$2,'production',$3,array[$4],array['https://example.invalid'],$5,array['account'],2,true)",ns,owner,snapshot.keyId,domain,{domains:[domain],defaultFrom:{email:'test@'+domain}})
 await q("insert into public.api_keys(id,name,key_hash,key_prefix,scopes,created_by,expires_at) values($1,'synthetic rollback', $2,'sa_abcde',array['messages:send'],$3,now()+interval '10 minutes')",key,hash(randomUUID()),owner)
 await q('insert into project_mail.keys values ($1,$2)',key,ns)
 const input={project:ns,stream:'account',revision:1,entries:[{email:'owner@example.invalid',until:Date.now()+3600000}]}
 const secret=Buffer.from(hash(randomUUID()),'hex')
 await replaceEligibility(db,input,secret)
 assert.equal((await q('select count(*) n from project_mail.recipients where project=$1',ns)).n,'1')
 await replaceEligibility(db,{...input,revision:2,entries:[]},secret)
 await assert.rejects(replaceEligibility(db,input,secret),/Stale/)
 assert.equal((await q('select count(*) n from project_mail.recipients where project=$1',ns)).n,'0')
 const cmd=randomUUID()
 await q("insert into project_mail.recipients values ($1,$2,'account',now()+interval '1 day')",ns,hash("recipient"))
 const send=async(n)=>q("select project_mail.enqueue($1,$2,1,$3,$4,$5,$6,'account',$7,now()+interval '5 minutes') as r",key,n,id,cmd,hash('request'),hash('recipient'),snapshot)
 async function denied(fn){
  await q('savepoint negative')
  try{await fn();throw Error('expected denial')}catch(e){if(!['42501','P0001','P0002'].includes(e.code))throw e}
  await q('rollback to negative')
 }
 const access=await q(`select
 has_function_privilege('outpost_mail_worker','project_mail.claim()','EXECUTE') as worker,
 has_function_privilege('outpost_control','project_mail.fence(text,text,text,text,uuid)','EXECUTE') as relay,
 has_function_privilege('outpost_verifier','project_mail.enqueue(uuid,text,int,text,text,text,text,text,jsonb,timestamptz)','EXECUTE') as verifier,
 pg_has_role('outpost_server_app','op_api','SET') as writer`)
 console.log('Role checks',access)
 assert.deepEqual(access,{worker:true,relay:true,verifier:false,writer:true})
 await denied(()=>send('other'))
 assert.equal((await send(ns)).r.state,'queued')
 assert.equal((await send(ns)).r.deduplicated,true)
 await q("reset role")
 await q("savepoint revoke")
 await q("delete from project_mail.recipients where project=$1",ns)
 assert.equal((await q("select project_mail.claim() as r")).r,null)
 await q("rollback to revoke")
 const {r}=await q('select project_mail.claim() as r')
 assert.equal(r.id,id)
 const fence=(step,receipt=null)=>q('select project_mail.fence($1,$2,$3,$4,$5) as r',id,r.binding,step,hash(r.snapshot),receipt)
 await fence('sign');await denied(()=>fence('sign'))
 await fence('reserve');await denied(()=>fence('reserve'))
 const receipt=randomUUID()
 await q("select outpost_control_plane.resend_event($1,$2,'opened',now())",randomUUID(),receipt)
 await fence('finish',receipt);await denied(()=>fence('finish',receipt))
 await q("select outpost_control_plane.resend_event($1,$2,'hard_bounce',now())",randomUUID(),receipt)
 await q('set local role op_owner')
 assert.equal((await q("select count(*) n from op.resend_events where namespace_id=$1",ns)).n,'2')
 assert.equal((await q("select op.resend_blocked($1,$2) as ok",ns,hash('recipient'))).ok,true)
 console.log("PASS isolation, idempotency, claim, replay, callback before receipt, hard bounce")
}
