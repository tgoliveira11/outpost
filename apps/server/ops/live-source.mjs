// Disposable offline PostgreSQL only. No customer data or provider calls.
import {withServer} from '../provenance/local-postgres.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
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
