import assert from 'node:assert/strict'
import { sealMessage } from '../src/seal.mjs'
import { randomUUID,generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { withServer } from './local-postgres.mjs'

await withServer(async (_pool, q) => {
  const owner = randomUUID(), sid = randomUUID(), legacy = 'outpost-showcase'
  await q("CREATE ROLE op_showcase_worker NOLOGIN NOINHERIT")
  await q("INSERT INTO op.namespaces VALUES ('outpost-showcase','t','showcase','production')")
  for (const file of ['037','040','041','042','043','044','045','046','047','048','049','050']) {
    await q('BEGIN;\n' + readFileSync('db/' + file + '.sql', 'utf8') + '\nCOMMIT;')
    console.log('PASS migration', file)
  }
  await q(`INSERT INTO public.users(id,email,auth_provider,email_verified_at,password_updated_at)
    VALUES($1,'admin@example.invalid','credentials',now()-interval '2 hours',now()-interval '2 hours')`, [owner])
  await q(`INSERT INTO public.user_two_factor_settings(user_id,enabled,secret_encrypted,enabled_at)
    VALUES($1,true,'{}',now()-interval '1 hour')`, [owner])
  await q(`INSERT INTO public.account_sessions(id,user_id,auth_method,expires_at)
    VALUES($1,$2,'credentials',now()+interval '1 hour')`, [sid,owner])
  await q(`WITH svc AS (INSERT INTO outpost_identity.services VALUES
    (gen_random_uuid(),$1,'t','showcase','production','app',gen_random_uuid(),true,now()+interval '1 day')
    RETURNING service_id,revision) INSERT INTO outpost_control_plane.showcase_authority SELECT $2,* FROM svc`, [legacy,owner])
  const origin = 'https://app.example.invalid'
  const ns = 'sample-app'
  const keyId = 'v1-'+'a'.repeat(64)
  const mac = '2'.repeat(64)
  const host = 'mail.example.invalid'
  const admin = async (slug, rev, action, patch={}, session=sid) => {
    const c=await _pool.connect()
    try {
      await c.query('BEGIN; SET LOCAL ROLE outpost_control')
      const {rows}=await c.query('SELECT project_mail.admin($1,$2,$3,$4,$5,$6) AS p',[slug,owner,session,rev,action,patch])
      await c.query('COMMIT')
      return rows[0].p
    } finally {
      await c.query('ROLLBACK')
      c.release()
    }
  }
  await assert.rejects(admin('mlkem',0,'create',{origin}), /Denied/)
  await assert.rejects(admin(ns,0,'create',{origin},randomUUID()), /Denied/)
  assert.equal((await admin(ns,0,'create',{origin})).state,'draft')
  assert.deepEqual((await q('SELECT project_mail.owned($1) AS slug',[owner])).rows,[{slug:ns}])
  assert.equal((await q("SELECT has_function_privilege('outpost_control','project_mail.release_accounts(text,uuid,uuid)','EXECUTE') AS old")).rows[0].old,false)
  await assert.rejects(admin(ns,0,'bind',{keyId}),/Stale revision/)
  await assert.rejects(admin(ns,1,'domain',{domain:host}),/Domain unavailable/)
  await q('INSERT INTO op.sender_domains VALUES($1,$2,true)',[host,ns])
  await admin(ns,1,'domain',{domain:host})
  await admin(ns,2,'bind',{keyId})
  await assert.rejects(admin(ns,3,'settings',{origin,limit:30,streams:['account','incident']}),/Invalid settings/)
  const sender = domain => ({domains:[domain],defaultFrom:{name:'Outpost',email:'noreply@'+domain},custom:false,replies:false})
  await q('SELECT project_mail.configure($1,$2,$3,3,$4)',[ns,owner,sid,sender(host)])
  await assert.rejects(admin(ns,4,'canary',{mac}),/no rows/)
  async function enroll(slug){
    await q(`WITH key AS (INSERT INTO public.api_keys(name,key_hash,key_prefix,scopes,created_by)
      VALUES('Project mail',gen_random_uuid()::text,'sa_test1',ARRAY['messages:send'],$1) RETURNING id)
      INSERT INTO project_mail.keys SELECT id,$2 FROM key`,[owner,slug])
  }
  await enroll(ns)
  assert.equal((await admin(ns,4,'canary',{mac})).state,'active')
  await q('SELECT project_mail.refresh_canary($1,$2)',[ns,mac])
  await assert.rejects(q('SELECT project_mail.refresh_canary($1,$2)',[ns,'0'.repeat(64)]),/Denied/)
  assert.equal((await admin(ns,5,'release')).state,'live')
  assert.equal((await admin(ns,6,'stop')).state,'stopped')
  assert.equal((await admin(ns,7,'resume')).state,'live')
  await q('INSERT INTO project_mail.event_sources VALUES($1)',[ns])
  const secondary='https://github.com/example'
  await q('UPDATE project_mail.projects SET origins=array_append(origins,$2) WHERE slug=$1',[ns,secondary])
  const changed=await admin(ns,8,'settings',{origin,limit:70,streams:['account','incident']})
  assert.equal(changed.limit,70)
  assert.deepEqual(changed.origins,[origin,secondary])
  const domain='outpost.tgoliveira11.tech', v2=legacy+'-v2'
  await q('INSERT INTO op.sender_domains VALUES($1,$2,true)',[domain,legacy])
  await q('UPDATE op.sender_settings SET settings=$1 WHERE namespace_id=$2',[sender(domain),legacy])
  assert.deepEqual((await admin(v2,0,'create',{origin})).settings,sender(domain))
  await admin(v2,1,'bind',{keyId:'v1-'+'b'.repeat(64)})
  await enroll(v2)
  await admin(v2,2,'canary',{mac})
  await admin(v2,3,'release')
  await q('UPDATE op.sender_settings SET settings=settings WHERE namespace_id=$1',[legacy])
  assert.equal((await q('SELECT namespace_id FROM op.sender_domains WHERE domain=$1',[domain])).rows[0].namespace_id,legacy)
  const blocked=()=>assert.rejects(admin(v2,4,'cutover'),/Reconcile legacy mail first/)
  await q("INSERT INTO op.suppressions VALUES($1,'account','local','test')",[legacy])
  await blocked()
  await q('DELETE FROM op.suppressions WHERE namespace_id=$1',[legacy])
  await q("INSERT INTO op.resend_blocks VALUES($1,'local','test')",[legacy])
  await blocked()
  await q('DELETE FROM op.resend_blocks WHERE namespace_id=$1',[legacy])
  await q(`INSERT INTO op.accounts VALUES('resend','outpost-showcase','production');
    INSERT INTO op.bindings VALUES('outpost-showcase','resend','outpost-showcase','production');
    INSERT INTO op.routes VALUES('outpost-showcase','resend','outpost-showcase','primary','gate','r','standard',true);
    INSERT INTO op.rate_buckets VALUES('admission','["outpost-showcase"]',100,100,0,100,now())`)
  process.env.OUTPOST_KEY_CONTEXT='development'
  process.env.OUTPOST_MLKEM_PUBLIC_V1=generateKeyPairSync('ml-kem-768').publicKey.export({format:'der',type:'spki'}).toString('base64')
  await q("SET op.namespace_id='outpost-showcase'")
  const queue=async()=>{
    const id=randomUUID()
    const envelope=await sealMessage(legacy,id,Buffer.from('synthetic local transfer'))
    return q(`INSERT INTO op.messages(namespace_id,id,provider,account,purpose,snapshot,recipient_mac,account_mac,
      policy_revision,sender,lane,state,expires_at,correlation,destination_domain_mac)
      VALUES('outpost-showcase',$1,'resend','outpost-showcase','gate',$2,'blocked','account','r','primary','standard','queued',
       now()+interval '10 minutes',$3,repeat('a',64))`,[id,envelope,randomUUID()])
  }
  await queue()
  await blocked()
  await q(`INSERT INTO op.rate_buckets VALUES
   ('tenant','["t"]',100,100,0,100,now()),
   ('account','["resend","outpost-showcase"]',100,100,0,100,now()),
   ('domain',jsonb_build_array('resend','outpost-showcase',repeat('a',64)),100,100,0,100,now())`)
  await q("UPDATE op.messages SET state='sending',lease_until=now()+interval '1 minute' WHERE namespace_id=$1",[legacy])
  await blocked()
  await q("UPDATE op.messages SET state='expired' WHERE namespace_id=$1",[legacy])
  assert.equal((await admin(v2,4,'cutover')).cutover,true)
  await assert.rejects(queue(),/Legacy sender disabled/)
  await assert.rejects(q('UPDATE op.sender_settings SET settings=settings WHERE namespace_id=$1',[legacy]),/Legacy sender disabled/)
  await assert.rejects(admin(v2,5,'rollback'),/Invalid action/)
  await admin(v2,5,'stop')
  assert.equal((await admin(v2,6,'rollback')).cutover,false)
  assert.equal((await q('SELECT namespace_id FROM op.sender_domains WHERE domain=$1',[domain])).rows[0].namespace_id,legacy)
  await q('UPDATE op.sender_settings SET settings=settings WHERE namespace_id=$1',[legacy])
  console.log('PASS project lifecycle, owner session, domains, stream controls, canary, transfer and rollback')
})
