// Run from apps/server with node --conditions=react-server ops/showcase-native.mjs.
import {withServer} from '../provenance/local-postgres.mjs'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {authSchema} from '@tgoliveira/secure-auth/drizzle/schema'
import {drizzle} from 'drizzle-orm/node-postgres'
import {SECURE_AUTH_PACKAGE_VERSION} from '@tgoliveira/secure-auth'
const {createSecureAuth}=createRequire(import.meta.url)('@tgoliveira/secure-auth/next')
assert.equal(SECURE_AUTH_PACKAGE_VERSION,'0.16.3')
const ns='outpost-showcase'
await withServer(async(pool,q)=>{
  for(const n of ['034','035','036','037','038','039']) await q('BEGIN;'+readFileSync('db/'+n+'.sql','utf8')+'COMMIT;')
  const actor=randomUUID(), sid=randomUUID(), svc=randomUUID(), rev=randomUUID()
  const admin='outpost_control_plane'
  await q(`INSERT INTO public.users(id,email,auth_provider,email_verified_at,password_updated_at)
    VALUES('${actor}','admin@example.invalid','credentials',now()-interval '2 hours',now()-interval '2 hours');
    INSERT INTO public.user_two_factor_settings(user_id,enabled,secret_encrypted,enabled_at)
    VALUES('${actor}',true,'{}',now()-interval '1 hour');
    INSERT INTO public.account_sessions(id,user_id,auth_method,expires_at)
    VALUES('${sid}','${actor}','credentials',now()+interval '1 hour');
    INSERT INTO outpost_identity.services VALUES ('${svc}','${ns}','tgoliveira11','${ns}','production','outpost-showcase-mail','${rev}',true,now()+interval '2 days');
    INSERT INTO ${admin}.showcase_authority VALUES ('${actor}','${svc}','${rev}');
    INSERT INTO op.namespaces VALUES('${ns}','tgoliveira11','${ns}','production');
    INSERT INTO op.policies VALUES('${ns}','${rev}','${JSON.stringify({
      enabled:true,serviceAccountId:svc,scopes:['messages:send'],domainVerified:true,provider:'resend',account:ns,
      sender:'server@mail.tgoliveira11.tech',purpose:'showcase-identity',recipientMac:'a'.repeat(64),
      expiresAt:Date.now()+172800000,templateDigest:null,messageIds:[],operator:false
    })}');`)
  const client=await pool.connect()
  const config={app:{name:'Outpost Server',slug:'outpost-server',baseUrl:'https://server.invalid'},
      auth:{},webauthn:{},admin:{enabled:false},apiKeys:{enabled:true},db:drizzle(client,{schema:authSchema})}
  try {
    await client.query(`BEGIN; SET LOCAL ROLE outpost_control;
      SET LOCAL search_path=pg_catalog,outpost_control_plane,pg_temp;
      SET LOCAL outpost.owner_id='${actor}'; SET LOCAL outpost.session_id='${sid}';
      SET LOCAL outpost.rotate_id=''; SET LOCAL outpost.never_expires='true';
      SET LOCAL outpost.showcase_service_id='${svc}';`)
    const {apiKeyService}=await createSecureAuth(config).getServices()
    const {apiKey,rawKey}=await apiKeyService.createKey({name:'Showcase identity mail',
      createdBy:actor,scopes:['messages:send'],expiryDays:0})
    assert.equal(apiKey.expiresAt,null)
    await client.query('COMMIT')
    await client.query('BEGIN; SET LOCAL ROLE outpost_verifier')
    const verified=await apiKeyService.validateKey(rawKey)
    assert.equal(verified?.keyId,apiKey.id)
    assert.equal(verified.expiresAt,null)
    await client.query('SET LOCAL ROLE op_identity')
    const {rows:[row]}=await client.query("SELECT * FROM outpost_identity.resolve_showcase($1,'outpost-showcase-mail',ARRAY['messages:send'])",[apiKey.id])
    assert.equal(row.permanent,true)
    assert.equal(row.until_at,null)
    await client.query('COMMIT')
    console.log('PASS published Secure Auth 0.16.3 expiryDays zero via control view, verifier and scoped resolver')
  } finally {client.release(true)}
})
