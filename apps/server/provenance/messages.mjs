// Development only. No provider client or COMMIT path. Optional signed policy probe.
import {createHmac,generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto'
import {MlKem768OpenEncryptor} from '@tgoliveira/outpost/adapters'
import {boundAdmission} from '../src/bound-admission.ts'
import {messageContext} from '../src/seal.mjs'
import {ensure,operator,origin} from './operator.mjs'

export async function validateMessage({db,one,keys,email,step},probe){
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
    await db.query(probe ? 'GRANT op_api,op_identity,op_worker TO neondb_owner WITH INHERIT FALSE, SET TRUE' :
      'GRANT op_api,op_identity TO neondb_owner WITH INHERIT FALSE, SET TRUE')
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
    async function authorize(scope,messageIds=[],{operator=false,short=false,environment="development"}={}){
      const scopes=[scope]
      const credential=await keys.createKey({name:'Outpost development '+scope,scopes,expiryDays:5/1440})
      const {service_id:id,revision}=await one(`insert into outpost_identity.services values(
        gen_random_uuid(),$1,$2,$1,$5,$3,gen_random_uuid(),true,$4) returning service_id,revision`,
        [ns,tenant,origin,expiresAt,environment])
      await db.query('insert into outpost_identity.bindings values($1,$2,$3,$4,$5,null)',
        [credential.apiKey.id,id,revision,scopes,expiresAt])
      await db.query('SET LOCAL ROLE op_owner')
      await db.query('insert into op.policies values($1,$2,$3)',[ns,revision,{
        serviceAccountId:id,enabled:true,domainVerified:true,scopes,provider,account,purpose,sender,
        expiresAt:expiresAt.getTime(),recipientMac,templateDigest:null,messageIds,operator}])
      await reset()
      const key=await keys.validateKey(credential.rawKey)
      ensure(key?.keyId===credential.apiKey.id)
      if(short)await db.query(`update outpost_identity.bindings
        set expires_at=clock_timestamp()+interval '3 seconds' where key_id=$1`,[key.keyId])
      await db.query('SET LOCAL ROLE op_identity')
      const b=await one('select * from outpost_identity.resolve($1,$2,$3)',[key.keyId,origin,key.scopes])
      ensure(b.service_id===id && b.revision===revision)
      const admission=boundAdmission(db,{keyId:key.keyId,serviceAccountId:b.service_id,tenantId:b.tenant_id,
        applicationId:b.application_id,environment:b.environment,namespace:b.namespace_id,grantRevision:b.revision,
        audience:origin,expiresAt:b.until_at.getTime(),active:true,enabled:true,scopes:key.scopes},ring,origin)
      if(short){
        const resolve=(audience,requested)=>one('select * from outpost_identity.resolve($1,$2,$3)',
          [key.keyId,audience,requested])
        ensure(!await resolve('https://outpost-worker.vercel.app',key.scopes))
        ensure(!await resolve(origin,['messages:replay']))
        await db.query("select pg_sleep(greatest(extract(epoch from $1::timestamptz-clock_timestamp()),0)+0.2)",[b.until_at])
        ensure(!await resolve(origin,key.scopes))
        await reset()
        ensure((await keys.validateKey(credential.rawKey))?.keyId===key.keyId)
      }
      return {...admission,actor:id}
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
    if(probe){
      step('lease')
      await db.query('SET LOCAL ROLE op_worker')
      await db.query("select set_config('op.namespace_id',$1,true)",[ns])
      const lease=await one(`update op.messages m set state='sending', fence=fence+1,
        lease_until=least(expires_at,date_trunc('milliseconds',clock_timestamp())+interval '90 seconds')
        where namespace_id=$1 and id=$2 and state='queued' and due_at<=clock_timestamp()
        and expires_at>clock_timestamp() and not op.blocked(provider,account,account_mac)
        and not exists(select from op.suppressions s where (s.namespace_id,s.purpose,s.recipient_mac)=
          (m.namespace_id,m.purpose,m.recipient_mac))
        returning m.id,m.namespace_id,m.generation,m.fence,m.lease_until,
          m.snapshot->>'keyId' as key_id,encode(sha256(convert_to(m.snapshot::text,'UTF8')),'hex') as digest`,
        [ns,original.messageId])
      ensure(lease && lease.key_id && lease.digest && lease.lease_until.getTime()>Date.now())
      step('signed policy')
      await probe(lease)
      step('lease recheck')
      ensure(await one(`select 1 from op.messages m where namespace_id=$1 and id=$2 and fence=$3
        and state='sending' and lease_until>clock_timestamp() and not op.blocked(provider,account,account_mac)
        and not exists(select from op.suppressions s where (s.namespace_id,s.purpose,s.recipient_mac)=
          (m.namespace_id,m.purpose,m.recipient_mac))`,[ns,original.messageId,lease.fence]))
    }else{
      const row=await one('select snapshot from op.messages where id=$1',[original.messageId])
      const opener=new MlKem768OpenEncryptor([{keyId:row.snapshot.keyId,privateKey}])
      const recovered=await opener.open(row.snapshot,messageContext(ns,original.messageId))
      ensure(Buffer.from(recovered,'base64').equals(canonicalRequest))
    }
    await db.query('SET CONSTRAINTS ALL IMMEDIATE')
    await db.query('SET LOCAL ROLE op_owner')
    const counts=await one(`select (select count(*) from op.messages where namespace_id=$1) m,
      (select count(*) from op.commands) c,(select count(*) from op.audit) a,
      (select tokens from op.quota where bucket='send') q`,[ns])
    ensure(counts.m==='1'&&counts.c==='1'&&counts.a==='1'&&counts.q==='0')
    if(!probe){
      step('binding expiry and audience')
      await reset()
      const expired=await authorize('messages:send',[],{short:true})
      await deny(()=>expired.submit(intent),'unauthorized')
      step('operator cancellation')
      await db.query('SET LOCAL ROLE op_owner')
      const target=[ns,original.messageId]
      // Cancel this uncommitted development confirmation. Never assert a transport failure.
      const cancelled=await one(`update op.messages set state='failed' where namespace_id=$1 and id=$2
        and state='queued' and generation=1 and fence=0 and lease_until is null
        and not exists(select from op.attempts where namespace_id=$1 and message_id=$2)
        returning generation,created_by_service,sha256(convert_to(snapshot::text,'UTF8')) as digest`,target)
      ensure(cancelled?.created_by_service===send.actor)
      await db.query(`insert into op.audit(namespace_id,id,actor,reason,correlation)
        values($1,gen_random_uuid(),current_user,'operator_cancelled',$2)`,[ns,original.correlationId])
      await db.query("update op.quota set tokens=1 where namespace_id=$1 and bucket='send' and tokens=0",[ns])
      const replay={sender,reason:'incident',command:{operation:'replay',key:randomUUID(),
        correlation:randomUUID(),target:original.messageId,clearedGeneration:cancelled.generation}}
      step('operator and assignment denials')
      await deny(()=>admin.status(sender,original.messageId))
      await deny(()=>admin.submit(replay))
      await deny(()=>assigned.submit(replay))
      await reset()
      for(const scope of ['suppressions:read','suppressions:write','templates:read',
        'templates:preview','templates:publish','metrics:read']){
        step('message isolation '+scope)
        const isolated=await authorize(scope,[original.messageId],{operator:true})
        await deny(()=>isolated.submit(intent))
        await deny(()=>isolated.status(sender,original.messageId))
        await deny(()=>isolated.submit(replay))
        await reset()
      }
      for(const scope of ['messages:send','messages:read','messages:replay']){
        step('wrong environment '+scope)
        // A production label in the pinned development transaction cannot address development data.
        const foreign=await authorize(scope,[original.messageId],{operator:true,environment:'production'})
        if(scope==='messages:read')await deny(()=>foreign.status(sender,original.messageId))
        else await deny(()=>foreign.submit(scope==='messages:send'?intent:replay))
        await reset()
      }
      step('operator assignment')
      const nonOperator=await authorize('messages:replay',[original.messageId])
      await deny(()=>nonOperator.submit(replay))
      await reset()
      const unassigned=await authorize('messages:replay',[],{operator:true})
      await deny(()=>unassigned.submit(replay),'not_found')
      await reset()
      const responder=await authorize('messages:replay',[original.messageId],{operator:true})
      await deny(()=>responder.submit(intent))
      await deny(()=>responder.status(sender,original.messageId))
      await deny(()=>responder.submit({...replay,reason:undefined}))
      step('incident replay')
      const accepted=await responder.submit(replay)
      ensure(accepted.state==='queued' && accepted.messageId===original.messageId &&
        accepted.correlationId===replay.command.correlation)
      const repeated=await responder.submit(replay)
      ensure(repeated.deduplicated===true && repeated.messageId===original.messageId &&
        repeated.correlationId===accepted.correlationId && !('state' in repeated))
      await deny(()=>unassigned.submit(replay),'not_found')
      step('incident audit and effects')
      await db.query('SET LOCAL ROLE op_owner')
      const result=await one(`select generation,created_by_service,sha256(convert_to(snapshot::text,'UTF8')) as digest
        from op.messages where namespace_id=$1 and id=$2 and state='queued' and fence=0 and lease_until is null
        and not exists(select from op.attempts where namespace_id=$1 and message_id=$2)
        and (select count(*) from op.commands where namespace_id=$1 and message_id=$2)=2
        and (select count(*) from op.audit where namespace_id=$1)=4
        and (select count(distinct reason) from op.audit where namespace_id=$1 and actor=$3
          and correlation=$4 and reason in ('replay','replay:incident'))=2
        and (select tokens from op.quota where namespace_id=$1 and bucket='send')=0`,
        [...target,responder.actor,accepted.correlationId])
      ensure(result?.generation===2 && result.created_by_service===send.actor && result.digest.equals(cancelled.digest))
    }
  }finally{
    await db.query('ROLLBACK')
    canonicalRequest.fill(0)
    fingerprintKey.fill(0)
  }
  step('rollback')
  await db.query('BEGIN')
  try{
    const roles=await one("select pg_has_role('op_api','SET') or pg_has_role('op_identity','SET') or pg_has_role('op_worker','SET') extra")
    ensure(!roles.extra)
    await db.query('SET LOCAL ROLE op_owner')
    await db.query("select set_config('op.namespace_id',$1,true)",[ns])
    ensure(!await one('select 1 from op.messages where namespace_id=$1',[ns]))
    ensure(!await one('select 1 from op.commands where namespace_id=$1',[ns]))
    ensure(!await one('select 1 from op.namespaces where namespace_id=$1',[ns]))
  }finally{await db.query('ROLLBACK')}
  console.log(probe?'PASS scoped lease and rollback':
    'PASS real authorization, mismatch denials, duplicate, scoped read, binding expiry, operator replay, deduplication and audit, ML-KEM round trip and rollback')
}
if(import.meta.main)await operator('development',validateMessage)
