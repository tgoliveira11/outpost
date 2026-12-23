// Run from apps/server with node --conditions=react-server ops/project-native.mjs.
import {withServer} from '../provenance/local-postgres.mjs'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {authSchema} from '@tgoliveira/secure-auth/drizzle/schema'
import {drizzle} from 'drizzle-orm/node-postgres'
import {SECURE_AUTH_PACKAGE_VERSION} from '@tgoliveira/secure-auth'
const {createSecureAuth}=createRequire(import.meta.url)('@tgoliveira/secure-auth/next')
assert.equal(SECURE_AUTH_PACKAGE_VERSION,'0.16.2')
await withServer(async(pool,q)=>{
  await q("INSERT INTO op.namespaces VALUES('outpost-showcase','fixture','outpost-showcase','production')")
  for(const n of ['034','035','036','037','038','039','040','041','042','043','044','045','046','047','048','049']) await q('BEGIN;'+readFileSync('db/'+n+'.sql','utf8')+'COMMIT;')
  const actor=randomUUID(), sid=randomUUID(), ns='project-a'
  await q(`INSERT INTO public.users(id,email,auth_provider,email_verified_at,password_updated_at)
    VALUES('${actor}','admin@example.invalid','credentials',now()-interval '2 hours',now()-interval '2 hours');
    INSERT INTO public.user_two_factor_settings(user_id,enabled,secret_encrypted,enabled_at)
    VALUES('${actor}',true,'{}',now()-interval '1 hour');
    INSERT INTO public.account_sessions(id,user_id,auth_method,expires_at)
    VALUES('${sid}','${actor}','credentials',now()+interval '1 hour');
    INSERT INTO project_mail.projects(slug,owner_id,environment,key_id,limit_hour)
    VALUES ('${ns}','${actor}','production','v1-'||repeat('a',64),5);`)
  const client=await pool.connect()
  const config={app:{name:'Outpost Server',slug:'outpost-server',baseUrl:'https://server.invalid'},
      auth:{},webauthn:{},admin:{enabled:false},apiKeys:{enabled:true},db:drizzle(client,{schema:authSchema})}
  try {
    await client.query(`BEGIN; SET LOCAL ROLE outpost_control;
      SET LOCAL search_path=pg_catalog,project_mail,pg_temp;
      SET LOCAL outpost.owner_id='${actor}'; SET LOCAL outpost.session_id='${sid}';
      SET LOCAL outpost.rotate_id=''; SET LOCAL outpost.never_expires='true';
      SET LOCAL outpost.project='${ns}';`)
    const {apiKeyService}=await createSecureAuth(config).getServices()
    const issue=()=>apiKeyService.createKey({name:'Project mail',createdBy:actor,scopes:['messages:send'],expiryDays:0})
    const first=await issue()
    assert.equal(first.apiKey.expiresAt,null)
    await client.query("select set_config('outpost.rotate_id',$1,true)",[first.apiKey.id])
    const second=await issue()
    await client.query('COMMIT; BEGIN; SET LOCAL ROLE outpost_verifier')
    for(const entry of [first,second]) assert.equal((await apiKeyService.validateKey(entry.rawKey))?.keyId,entry.apiKey.id)
    await client.query('SET LOCAL ROLE outpost_control')
    const args=[ns,actor,sid,first.apiKey.id]
    const statement='select * from project_mail.manage($1,$2,$3,$4)'
    await client.query('SAVEPOINT scope')
    await assert.rejects(client.query(statement,['project-b',...args.slice(1)]),/Denied/)
    await client.query('ROLLBACK TO scope')
    assert.equal((await client.query(statement,args)).rowCount,2)
    await client.query('COMMIT; BEGIN; SET LOCAL ROLE outpost_verifier')
    assert.ok(!await apiKeyService.validateKey(first.rawKey))
    assert.equal((await apiKeyService.validateKey(second.rawKey))?.keyId,second.apiKey.id)
    await client.query('COMMIT')
    await client.query(`UPDATE project_mail.projects SET limit_hour=1,streams=ARRAY['account'],
       domains=ARRAY['example.invalid'],origins=ARRAY['https://example.invalid'],
       settings='{"domains":["example.invalid"],"defaultFrom":{"email":"me@example.invalid"},"custom":false,"replies":false}';
       INSERT INTO project_mail.pilots(project) VALUES ('project-a')`)
    const pilot='select project_mail.authorize_pilot($1,$2,$3,$4)'
    const params=[ns,actor,sid,'a'.repeat(64)]
    await assert.rejects(client.query(pilot,[ns,actor,randomUUID(),params[3]]),/Denied/)
    await client.query('BEGIN; SET LOCAL ROLE outpost_control')
    await client.query(pilot,params)
    await client.query('COMMIT')
    await assert.rejects(client.query("insert into project_mail.keys values(gen_random_uuid(),'project-a')"),/Pilot in progress/)
    assert.equal((await client.query('select project_mail.pilot_active($1,$2) as live',[actor,sid])).rows[0].live,false)
    await assert.rejects(client.query(pilot,params),/Pilot unavailable/)
    await assert.rejects(client.query("update project_mail.recipients set valid_until=now()+interval '2 hours'"),/Pilot locked/)
    await assert.rejects(client.query("update project_mail.recipients set recipient_mac=repeat('b',64)"),/Pilot locked/)
    const activate='select project_mail.start_canary($1,$2,$3,$4)'
    await assert.rejects(client.query(activate,params))
    await client.query(`UPDATE project_mail.projects SET enabled=false; DELETE FROM project_mail.recipients;
      INSERT INTO project_mail.audit(project,actor,action) SELECT slug,owner_id,'pilot-closed' FROM project_mail.projects`)
    await client.query('SET ROLE outpost_control')
    await assert.rejects(client.query(activate,[ns,actor,randomUUID(),params[3]]))
    await assert.rejects(client.query(activate,[ns,actor,sid,'b'.repeat(64)]))
    const state='select project_mail.canary_state($1,$2,$3) state'
    await assert.rejects(client.query(state,[ns,actor,randomUUID()]))
    const checkState=async expected=>assert.equal((await client.query(state,[ns,actor,sid])).rows[0].state,expected)
    await checkState('ready')
    await client.query(activate,params)
    await checkState('active')
    await assert.rejects(client.query(activate,params))
    const refresh='select project_mail.refresh_canary($1,$2)'
    await assert.rejects(client.query(refresh,[ns,'b'.repeat(64)]))
    await client.query(refresh,[ns,params[3]])
    await client.query('RESET ROLE; SET ROLE op_api')
    await assert.rejects(client.query(refresh,[ns,params[3]]),/permission denied/)
    await client.query('RESET ROLE; SET ROLE outpost_control')
    const release='select project_mail.release_accounts($1,$2,$3)'
    const grant='select project_mail.refresh_source($1,$2,$3)'
    const applicant=[ns,'b'.repeat(64),'account']
    await assert.rejects(client.query(grant,applicant))
    await assert.rejects(client.query(release,[ns,actor,randomUUID()]))
    await client.query(release,[ns,actor,sid])
    await checkState('live')
    await assert.rejects(client.query(release,[ns,actor,sid]))
    await assert.rejects(client.query(grant,[ns,applicant[1],'alert']))
    await client.query(grant,applicant)
    await client.query('select project_mail.stop_canary($1,$2,$3)',[ns,actor,sid])
    await checkState('stopped')
    await assert.rejects(client.query(grant,applicant))
    await assert.rejects(client.query(refresh,[ns,params[3]]))
    await assert.rejects(client.query(activate,params))
    console.log('PASS owner-only activation and restricted refresh')
    console.log('PASS single MFA pilot, denial of invalid sessions, renewal and target changes')
    console.log('PASS published Secure Auth 0.16.2 issuance, rotation, scope, verification and revocation')
  } finally {client.release(true)}
})
