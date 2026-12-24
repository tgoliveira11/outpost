// Disposable offline PostgreSQL only. No customer data or provider calls.
import {withServer} from '../provenance/local-postgres.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {sealMessage} from '../src/seal.mjs'
import {generateKeyPairSync,randomUUID,createHash} from 'node:crypto'
await withServer(async(pool,q)=>{
 const address="user@example.invalid",user=randomUUID(),digest="d".repeat(64),binding=randomUUID()
 const hash=s=>createHash('sha256').update(s).digest('hex')
 const fragment=readFileSync('provenance/event-source.sql','utf8').replace('__ADMIN_DIGESTS__',"'"+hash(address)+"'")
 const sql=readFileSync('provenance/live-source.sql','utf8').replace('-- __EXTRA__',fragment).replaceAll('__PROJECT__','client').replaceAll('__READER__','source_reader')
 await q(`CREATE ROLE source_reader NOLOGIN;CREATE SCHEMA outpost_check; GRANT USAGE ON SCHEMA outpost_check TO source_reader;
 CREATE TABLE alert_email_targets(binding_id uuid,email text);
 CREATE TABLE lp_alert_email_targets(binding_id uuid,email text);
 CREATE TABLE account_waitlist_queue(user_id uuid,queue_status text);
 CREATE TABLE external_provider_incidents(incident_key text,status text,last_notified_at timestamptz);
 CREATE TABLE rpc_notice_authorizations(occurrence_ref text PRIMARY KEY,incident_key text,issued_at timestamptz,expires_at timestamptz,revoked_at timestamptz,detected_at timestamptz NOT NULL DEFAULT now());
 CREATE TABLE vault_records(deleted_at timestamptz,emergency_exit_email text,emergency_exit_email_otp_hash text,emergency_exit_email_otp_attempts int,emergency_exit_email_otp_expires_at timestamptz,emergency_exit_email_otp_nonce text);
 INSERT INTO public.users(id,email,auth_provider,status) VALUES('${user}','${address}','credentials','pending');
 INSERT INTO public.account_tokens(user_id,email,type,token_hash,expires_at) VALUES('${user}','${address}','email_verification','${digest}',now()+interval '1 hour');
 INSERT INTO alert_email_targets VALUES('${binding}','${address}');
 INSERT INTO lp_alert_email_targets VALUES('${binding}','${address}');
 INSERT INTO account_waitlist_queue VALUES('${user}','waiting');
 INSERT INTO external_provider_incidents VALUES('incident','open',now());
 INSERT INTO vault_records VALUES(null,'${address}','opaque',0,now()+interval '1 minute','nonce');
 ${sql}`)
 const c=await pool.connect(),other=await pool.connect()
 try{
 await c.query('SET ROLE source_reader')
 const check=async(channel,kind,ref,expected=true,email=address,project='client')=>assert.equal((await c.query('SELECT outpost_check.eligible($1,$2,$3,$4,$5) ok',[project,email,channel,kind,ref])).rows[0].ok,expected)
 await assert.rejects(c.query('select email from public.users'),/permission denied/)
 await check('account','notice','',false)
 await check('account','link',digest)
 await check('account','link',digest,false,address,'other')
 await check('account','link','0'.repeat(64),false)
 await other.query("update account_tokens set consumed_at=now();update users set status='active',email_verified_at=now()")
 await check('account','link',digest,false)
 await check('account','notice','')
 await check('waitlist','waitlist_pending',user)
 await check('waitlist','waitlist_admin_notice',user)
 await check('waitlist','waitlist_admin_notice',user,false,'other@example.invalid')
 await other.query("update account_waitlist_queue set queue_status='approved'")
 await check('waitlist','waitlist_pending',user,false)
 await check('waitlist','waitlist_approval',user)
 await check('incident','external_provider_limit',hash('incident'))
 await check('emergency','vault_emergency_exit_verification',hash('nonce'))
 await other.query("update vault_records set deleted_at=now();update external_provider_incidents set status='closed';set lock_timeout='150ms'")
 await check('incident','external_provider_limit',hash('incident'),false)
 await check('emergency','vault_emergency_exit_verification',hash('nonce'),false)
 // billing_required exists in Blob but not the legacy mirror.
 const ref=hash('liqsense/rpc/v2:billing_required-1')
 const rpc=(expected=true,email=address,key=ref)=>check('incident','rpc_incident_v2',key,expected,email)
 await check('incident','external_provider_limit',hash('billing_required'),false)
 await rpc(false)
 await other.query("insert into rpc_notice_authorizations(occurrence_ref,incident_key,issued_at,expires_at,revoked_at) values($1,'billing_required',now(),now()+interval '24 hours',null)",[ref])
 await rpc(false,'other@example.invalid')
 await rpc(false,address,digest)
 await assert.rejects(c.query('select * from rpc_notice_authorizations'),/permission denied/)
 const ns='outpost-showcase'
 await q(`INSERT INTO op.namespaces VALUES ('${ns}','t','showcase','production')`)
 for(let n=34;n<=52;n++) await q('BEGIN;\n'+readFileSync('db/0'+n+'.sql','utf8')+'\nCOMMIT;')
 const owner=randomUUID(),id=randomUUID(),mac='a'.repeat(64)
 process.env.OUTPOST_KEY_CONTEXT='development'
 process.env.OUTPOST_MLKEM_PUBLIC_V1=generateKeyPairSync('ml-kem-768').publicKey.export({format:'der',type:'spki'}).toString('base64')
 const seal=await sealMessage('project-a',id,Buffer.from('synthetic'))
 await q(`INSERT INTO public.users(id,email,auth_provider,email_verified_at,password_updated_at)
 VALUES('${owner}','admin@example.invalid','credentials',now(),now());
 INSERT INTO op.namespaces VALUES ('project-a','t','project-a','production');
 INSERT INTO project_mail.projects(slug,owner_id,environment,key_id,limit_hour,enabled,full_delivery,streams,domains,origins,settings)
 VALUES ('project-a','${owner}','production','${seal.keyId}',30,true,true,ARRAY['incident'],ARRAY['example.invalid'],ARRAY['https://example.invalid'],'{"domains":["example.invalid"],"defaultFrom":{"email":"admin@example.invalid"}}');
 WITH k AS (INSERT INTO public.api_keys(name,key_hash,key_prefix,scopes,created_by)
 VALUES('Project mail',gen_random_uuid()::text,'sa_test1',ARRAY['messages:send'],'${owner}') RETURNING id)
 INSERT INTO project_mail.keys SELECT id,'project-a' FROM k;
 INSERT INTO project_mail.recipients VALUES('project-a','${mac}','incident',now()+interval '16 minutes');
 INSERT INTO op.accounts VALUES ('resend','${ns}','production');
 INSERT INTO op.bindings VALUES ('${ns}','resend','${ns}','production');`)

 await q("INSERT INTO op.sender_domains VALUES('example.invalid','project-a',true)")
 const admit=async()=>{
   const mid=randomUUID()
   const envelope=await sealMessage('project-a',mid,Buffer.from('synthetic'))
   return (await q(`select project_mail.enqueue(id,'project-a',1,$1,$2,$3,$3,'incident',$4,now()+interval '10 minutes') receipt
     from project_mail.keys where project='project-a'`,[mid,hash(ref+address),mac,envelope])).rows[0].receipt
 }
 // Discard the original response, then race two identical retries.
 await admit()
 const retries=await Promise.all([admit(),admit()])
 assert.ok(retries.every(r=>r.deduplicated===true && r.messageId===retries[0].messageId))
 const pending=(await q("select id from op.project_messages where stream='incident'")).rows
 assert.deepEqual(pending,[{id:retries[0].messageId}])
 const claim=async()=> (await q('select project_mail.claim() as lease')).rows[0].lease
 const lease=await claim()
 assert.equal(lease.id,pending[0].id)
 assert.equal(await claim(),null)
 const fence=async(step,receipt=null)=> (await q('select project_mail.fence($1,$2,$3,$4,$5) as ticket',
   [lease.id,lease.binding,step,hash(lease.snapshot),receipt])).rows[0].ticket
 await fence('sign')
 await c.query('begin')
 await rpc()
 await fence('reserve')
 await assert.rejects(fence('reserve'),/Invalid lease/)
 const simulatedReceipt=randomUUID()
 assert.equal((await fence('finish',simulatedReceipt)).accepted,true)
 assert.equal(await claim(),null)
 assert.equal((await q('select count(*)::int n from op.project_receipts')).rows[0].n,1)
 console.log('PASS RPC lost admission receipt, parallel retries, single simulated acceptance and no second claim')
 await assert.rejects(other.query('update rpc_notice_authorizations set revoked_at=now()'),e=>e.code==='55P03')
 await c.query('commit')
 await other.query('update rpc_notice_authorizations set revoked_at=now()')
 await rpc(false)
 await other.query("insert into rpc_notice_authorizations(occurrence_ref,incident_key,issued_at,expires_at,revoked_at) values($1,'billing_required',now(),now()+interval '1 hour',null)",[digest])
 await rpc(true,address,digest)
 await rpc(false)
 await other.query("update rpc_notice_authorizations set expires_at=now()+interval '10 seconds'")
 await rpc(false,address,digest)
 for(const [kind,table] of [['lending','alert_email_targets'],['lp','lp_alert_email_targets']]){
 await c.query('begin')
 await check('alert',kind,binding)
 await check('alert',kind,binding,false,'other@example.invalid')
 await assert.rejects(other.query('delete from '+table),e=>e.code==='55P03')
 await c.query('commit')
 await other.query('delete from '+table)
 await check('alert',kind,binding,false)
 }
 console.log('PASS cancellation, isolation, live challenge and concurrent disconnect')
 }finally{c.release(true);other.release(true)}
})
