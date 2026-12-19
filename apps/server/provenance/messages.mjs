// Development only. No provider client or worker, no COMMIT path.
import {createHmac,generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto'
import {MlKem768OpenEncryptor} from '@tgoliveira/outpost/adapters'
import {boundAdmission} from '../src/bound-admission.ts'
import {messageContext} from '../src/seal.mjs'
import {ensure,operator,origin} from './operator.mjs'

await operator('development',async({db,one,keys,email,step})=>{
  const ns='outpost-server',tenant='tgoliveira11',provider='resend',account='tgoliveira11'
  const sender='server@mail.tgoliveira11.tech',purpose='server-authorization'
  const expiresAt=new Date(Date.now()+300000)
  const {publicKey,privateKey}=generateKeyPairSync('ml-kem-768')
  process.env.OUTPOST_KEY_CONTEXT="development";
  process.env.OUTPOST_MLKEM_PUBLIC_V1=publicKey.export({type:'spki',format:'der'}).toString('base64')
  const mac=()=>createHmac('sha256',randomBytes(32)).update(email).digest('hex')
  const recipientMac=mac(),accountMac=mac(),fingerprintKey=randomBytes(32)
  const ring={current:'development',get:version=>version==='development'?fingerprintKey:undefined}
  const canonicalRequest=Buffer.from(JSON.stringify({to:email,from:sender,
    subject:'Outpost Server authorization confirmation',
    text:'This G2 authorization check is restricted to the development database. No delivery is scheduled.'}))
  const command={operation:'send',key:randomUUID(),correlation:randomUUID(),canonicalRequest,
    prepared:{recipientMac,accountMac,expiresAt}}
  const intent={command,sender}
  const deny=async(action,expected='forbidden')=>{
    try{await action()}catch(e){if(e.message===expected)return;throw e}
    throw Error('unexpected permission')
  }
  const reset=()=>db.query('RESET ROLE')
  step('development privileges')
  await db.query('BEGIN')
  try{
    // Only the dedicated owner can stage real account metadata under forced RLS.
    // SET memberships and all authority rows disappear in the same rollback.
    await db.query('GRANT op_api,op_identity TO neondb_owner WITH INHERIT FALSE, SET TRUE')
    await db.query('SET LOCAL ROLE op_owner')
    await db.query('GRANT USAGE ON SCHEMA op TO neondb_owner')
    await db.query('GRANT SELECT,INSERT ON op.accounts TO neondb_owner')
    await db.query("select set_config('op.namespace_id',$1,true)",[ns])
    step('namespace')
    await db.query("insert into op.namespaces values($1,$2,$1,'development')",[ns,tenant])
    await reset()
    await db.query("insert into op.accounts values($1,$2,'development')",[provider,account])
    await db.query('SET LOCAL ROLE op_owner')
    await db.query("insert into op.bindings values($1,$2,$3,'development')",[ns,provider,account])
    await db.query("insert into op.quota(namespace_id,bucket,tokens) values($1,'send',1)",[ns])
    await reset()
    async function authorize(scope,messageIds=[]){
      const scopes=[scope]
      const credential=await keys.createKey({name:'Outpost development '+scope,scopes,expiryDays:5/1440})
      const {service_id:id,revision}=await one(`insert into outpost_identity.services values(
        gen_random_uuid(),$1,$2,$1,'development',$3,gen_random_uuid(),true,$4) returning service_id,revision`,
        [ns,tenant,origin,expiresAt])
      await db.query('insert into outpost_identity.bindings values($1,$2,$3,$4,$5,null)',
        [credential.apiKey.id,id,revision,scopes,expiresAt])
      await db.query('SET LOCAL ROLE op_owner')
      await db.query('insert into op.policies values($1,$2,$3)',[ns,revision,{
        serviceAccountId:id,enabled:true,domainVerified:true,scopes,provider,account,purpose,sender,
        expiresAt:expiresAt.getTime(),recipientMac,templateDigest:null,messageIds}])
      await reset()
      const key=await keys.validateKey(credential.rawKey)
      ensure(key?.keyId===credential.apiKey.id)
      await db.query('SET LOCAL ROLE op_identity')
      const b=await one('select * from outpost_identity.resolve($1,$2,$3)',[key.keyId,origin,key.scopes])
      ensure(b.service_id===id && b.revision===revision)
      return boundAdmission(db,{keyId:key.keyId,serviceAccountId:b.service_id,tenantId:b.tenant_id,
        applicationId:b.application_id,environment:b.environment,namespace:b.namespace_id,grantRevision:b.revision,
        audience:origin,expiresAt:b.until_at.getTime(),active:true,enabled:true,scopes:key.scopes},ring,origin)
    }
    step('grant')
    const send=await authorize('messages:send')
    step('sender')
    await deny(()=>send.submit({...intent,sender:'outpost@mail.tgoliveira11.tech'}))
    step('tenant')
    await db.query('SET LOCAL ROLE op_owner')
    await db.query("update op.namespaces set tenant_id=current_user where namespace_id=$1",[ns])
    await deny(()=>send.submit(intent))
    await db.query('SET LOCAL ROLE op_owner')
    await db.query("update op.namespaces set tenant_id=$2 where namespace_id=$1",[ns,tenant])
    step('submit')
    const original=await send.submit(intent)
    ensure(original.state==='queued')
    step('duplicate')
    const duplicate=await send.submit(intent)
    ensure(duplicate.deduplicated===true && duplicate.messageId===original.messageId &&
      duplicate.correlationId===original.correlationId && !('state' in duplicate))
    await deny(()=>send.status(sender,original.messageId))
    await deny(()=>send.submit({sender,command:{operation:'replay',key:randomUUID(),
      correlation:randomUUID(),target:original.messageId,clearedGeneration:1},reason:'incident'}))
    step('scope separation')
    await reset()
    const admin=await authorize('admin:manage')
    await deny(()=>admin.submit(intent))
    await reset()
    const reader=await authorize('messages:read')
    await deny(()=>reader.status(sender,original.messageId),'not_found')
    await deny(()=>reader.submit(intent))
    step('resource authorization')
    await reset()
    const otherSender=await authorize('messages:send')
    await deny(()=>otherSender.submit(intent),'not_found')
    await reset()
    const assigned=await authorize('messages:read',[original.messageId])
    const status=await assigned.status(sender,original.messageId)
    ensure(status.messageId===original.messageId && status.state==='queued')
    step('persistence')
    const row=await one('select snapshot from op.messages where id=$1',[original.messageId])
    const opener=new MlKem768OpenEncryptor([{keyId:row.snapshot.keyId,privateKey}])
    const recovered=await opener.open(row.snapshot,messageContext(ns,original.messageId))
    ensure(Buffer.from(recovered,'base64').equals(canonicalRequest))
    await db.query('SET CONSTRAINTS ALL IMMEDIATE')
    await db.query('SET LOCAL ROLE op_owner')
    const counts=await one(`select (select count(*) from op.messages where namespace_id=$1) m,
      (select count(*) from op.commands) c,(select count(*) from op.audit) a,
      (select tokens from op.quota where bucket='send') q`,[ns])
    ensure(counts.m==='1'&&counts.c==='1'&&counts.a==='1'&&counts.q==='0')
  }finally{
    await db.query('ROLLBACK')
    canonicalRequest.fill(0)
    fingerprintKey.fill(0)
  }
  step('rollback')
  await db.query('BEGIN')
  try{
    const roles=await one("select pg_has_role('op_api','SET') or pg_has_role('op_identity','SET') extra")
    ensure(!roles.extra)
    await db.query('SET LOCAL ROLE op_owner')
    await db.query("select set_config('op.namespace_id',$1,true)",[ns])
    ensure(!await one('select 1 from op.messages where namespace_id=$1',[ns]))
    ensure(!await one('select 1 from op.commands where namespace_id=$1',[ns]))
    ensure(!await one('select 1 from op.namespaces where namespace_id=$1',[ns]))
  }finally{await db.query('ROLLBACK')}
  console.log('PASS real authorization, mismatch denials, duplicate, scoped read and replay denials, ML-KEM round trip and rollback')
})
