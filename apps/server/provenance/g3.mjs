// Operator-only disposable branch. Pin the reviewed child before running.
// Never put the database URL, email or credentials in argv or files.
import pg from 'pg'
import {readFileSync} from 'node:fs'
import {createHash,createHmac,randomBytes,randomUUID,generateKeyPairSync} from 'node:crypto'
import {claimNext} from '../src/queue.ts'
import {createServer,request} from 'node:https'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {createRequire} from 'node:module'
import {drizzle} from 'drizzle-orm/node-postgres'
import {authSchema} from '@tgoliveira/secure-auth/drizzle/schema'
import {MlKem768SealEncryptor,MlKem768OpenEncryptor} from '@tgoliveira/outpost/adapters'
import {activationApproved,packageVersion} from '../src/secure-auth.ts'
import {messageHttp} from '../src/http.ts'
import {messageResponse} from '../src/message-responses.ts'
import {boundAdmission} from '../src/bound-admission.ts'
import {stage,relayOne} from '../../relay/relay.mjs'
import {checkQueueRetention,verifyRestoredErasure} from './b20.mjs'
import {ensure,origin} from './operator.mjs'
const {createSecureAuth}=createRequire(import.meta.url)('@tgoliveira/secure-auth/next')
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8')
const hash=s=>createHash('sha256').update(s).digest('hex')
const pins=['995a1944a86ce5171991fe322ea8c8e3201801d6a9759648c7c48f0da410f3e9','beb1b5978714bdef545e7a279a164eb167cbc234b6a1e0e074fbe116027b9ed5']
const input=createInterface({input:process.stdin,terminal:false})
let phase='input',pool,db,server
const step=s=>{phase=s}
const one=async(q,args)=>(await db.query(q,args)).rows[0]
const ctx={get db(){return db},one,step}
const ns='outpost-server',tenant='tgoliveira11',provider='resend',account=tenant
const sender='server@mail.tgoliveira11.tech',purpose='server-authorization'
async function owner(){
  await db.query('SET LOCAL ROLE op_owner')
  await db.query("select set_config('op.namespace_id',$1,true)",[ns])
}
async function tx(fn){
  await db.query('BEGIN')
  try { await fn(); ensure((await db.query('COMMIT')).command==='COMMIT') }
  catch(e){await db.query('ROLLBACK');throw e}
}
console.log('READY')
try{
  const {url,email,mode}=JSON.parse((await input[Symbol.asyncIterator]().next()).value)
  input.close()
  process.stdin.pause()
  const u=new URL(url)
  ensure(!activationApproved()&&packageVersion()==='0.15.0'&&!process.env.VERCEL&&process.env.NODE_ENV!=='production')
  ensure(u.protocol==='postgresql:'&&u.hostname.endsWith('.neon.tech')&&u.username==='neondb_owner'&&
    u.pathname==='/outpost_server'&&u.search==='?sslmode=verify-full')
  step('branch')
  pool=new pg.Pool({connectionString:url,max:10,connectionTimeoutMillis:30000,statement_timeout:20000})
  pool.on('error',()=>{process.exitCode=1})
  db=await pool.connect()
  const {ref}=await one("select current_setting('neon.project_id')||'/'||current_setting('neon.branch_id') ref")
  const index=pins.indexOf(hash(ref))
  ensure(index>=0)
  if(['run','race','relay'].includes(mode)&&index===0) await run(email,mode==='race',mode==='relay')
  else if(mode==='queue'&&index===0) await queue()
  else if(mode==='erase'){
    await tx(async()=>{
      await db.query('GRANT op_retention TO neondb_owner WITH INHERIT FALSE, SET TRUE')
      await owner()
      const rows=(await db.query("select id from op.messages where namespace_id=$1 and state='failed' and op.is_pq_envelope(snapshot)",[ns])).rows
      ensure(rows.length===1)
      await verifyRestoredErasure(ctx,ns,rows[0].id)
    })
    console.log('PASS B21 erasure replay and redaction')
  }else if(mode==='review'){
    await tx(async()=>{
      step('retention revision')
      await owner()
      // Refresh only the reviewed functions on disposable copies already running the first draft.
      for(const file of ['023','024']){
        for(const chunk of read('../db/'+file+'.sql').split('--> statement-breakpoint')){
          if(/CREATE FUNCTION op\.(unresolved|guard_lifetime|erase_batch|purge_history)\(/.test(chunk))
            await db.query(chunk.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'))
          else if(/ON FUNCTION op\.unresolved/.test(chunk))await db.query(chunk)
        }
      }
      step('restricted retention revision')
      await db.query('SET LOCAL ROLE op_retention')
      ensure((await one('select op.erase_batch(5) n')).n===0)
      await db.query('select * from op.purge_history(5)')
      await owner()
      ensure((await one("select count(*)=1 ok from op.messages where namespace_id=$1 and erased_at is not null",[ns])).ok)
    })
    console.log('PASS revised retention policy and history')
  }else if(mode==='finalize'&&index===0){
    step('close isolated data')
    await tx(async()=>{
      await owner()
      const rows=(await db.query("select id from op.messages where namespace_id=$1 and state in ('suppressed','failed') and op.is_pq_envelope(snapshot)",[ns])).rows
      ensure(rows.length===2)
      for(const row of rows)await verifyRestoredErasure(ctx,ns,row.id)
      await owner()
      const result=await one(`select count(*) n,count(erased_at) erased,count(*) filter(where snapshot='{"redacted":true}'::jsonb) markers from op.messages where namespace_id=$1`,[ns])
      ensure(result.n==='3'&&result.erased==='3'&&result.markers==='3')
      await db.query('RESET ROLE')
      ensure((await one("select count(*)=2 and bool_and(snapshot is null and state='accepted') ok from outpost_relay.events where namespace=$1",[ns])).ok)
      await db.query("update public.api_keys set revoked_at=clock_timestamp() where revoked_at is null and name like 'Outpost G3 messages:%' and id in (select key_id from outpost_identity.bindings b join outpost_identity.services s using(service_id) where s.namespace_id=$1 and s.environment='development')",[ns])
    })
    console.log('PASS three redacted messages, two cleared relay snapshots and temporary key retirement')
  }else if(mode==='scan'){
    step('plaintext check')
    await tx(async()=>{
      await owner()
      for(const table of ['messages','commands','audit','attempts','events']){
        const row=await one('select count(*) as n, count(*) filter(where strpos(to_jsonb(t)::text,$1)>0 or strpos(to_jsonb(t)::text,$2)>0 or strpos(to_jsonb(t)::text,$3)>0) as matches from op.'+table+' t where namespace_id=$4',[email,'Outpost Server G3 confirmation','This G3 confirmation is restricted',ns])
        ensure(row.matches==='0')
      }
      const totals=await one("select count(*) n,count(erased_at) erased,count(*) filter(where state='suppressed') suppressed from op.messages where namespace_id=$1",[ns])
      ensure(totals.erased===totals.n)
      console.log('PASS B21 scoped search',JSON.stringify(totals))
    })
  }else throw Error()
}catch(e){
  console.error('Failed',phase,/^[A-Z0-9]{5}$/.test(e.code)?e.code:'check')
  process.exitCode=1
}finally{
  input.close()
  process.stdin.pause()
  server?.close()
  server?.closeAllConnections()
  db?.release(true)
  await pool?.end()
}

async function queue(){
  await tx(async()=>{
    await owner()
    const rows=(await db.query("select id from op.messages where namespace_id=$1 and state='queued'",[ns])).rows
    ensure(rows.length===1)
    await checkQueueRetention(ctx,ns,rows[0].id)
    step('close validation')
    await owner()
    ensure((await db.query("update op.messages set state='failed' where namespace_id=$1 and id=$2 and state='queued' and lease_until is null",[ns,rows[0].id])).rowCount===1)
    await db.query("insert into op.audit(namespace_id,id,actor,reason,correlation) select namespace_id,gen_random_uuid()::text,current_user,'operator_cancelled',correlation from op.messages where namespace_id=$1 and id=$2",[ns,rows[0].id])
  })
  console.log('PASS B20 claim, canceled reservation, stale fence, hold, erasure, history and closure')
}

async function run(email,race,final){
  const {createClient}=await import(process.env.G3_INSTALLED_SDK)
  const {apiKeyService:keys}=await createSecureAuth({app:{name:'Outpost Server',slug:ns,baseUrl:origin},
    auth:{},webauthn:{},admin:{enabled:false},apiKeys:{enabled:true},db:drizzle(pool,{schema:authSchema})}).getServices()
  ensure(keys.isEnabled())
  const {publicKey}=generateKeyPairSync('ml-kem-768')
  process.env.OUTPOST_KEY_CONTEXT='development'
  process.env.OUTPOST_MLKEM_PUBLIC_V1=publicKey.export({type:'spki',format:'der'}).toString('base64')
  const relay=generateKeyPairSync('ml-kem-768'),keyId=randomUUID()
  const sealer=new MlKem768SealEncryptor(relay.publicKey,keyId)
  const opener=new MlKem768OpenEncryptor([{keyId,privateKey:relay.privateKey}])
  const secret=randomBytes(32),ring={current:'development',get:v=>v==='development'?secret:undefined}
  const mac=(scope,value)=>createHmac('sha256',secret).update(scope+'\0'+value).digest('hex')
  const destination=to=>({recipientMac:mac('recipient',to),accountMac:mac('account',to)})
  const {recipientMac}=destination(email)
  const expiresAt=new Date(Date.now()+600000),occurrence=randomUUID(),replayKey=randomUUID()
  const raw={kind:'raw',senderId:ns,to:email,expiresAt:expiresAt.toISOString(),
    subject:'Outpost Server G3 confirmation',text:'This G3 confirmation is restricted to the isolated branch. Delivery is disabled.'}
  const event={namespace:ns,occurrence,render:()=>raw,sealer,macKey:randomBytes(32)}
  if(race||final)await tx(async()=>{
    step('next occurrence')
    await db.query('GRANT op_worker TO neondb_owner WITH INHERIT FALSE, SET TRUE')
    await owner()
    ensure((await one("select count(*)=$2 and bool_and(erased_at is not null or state='suppressed') ok from op.messages where namespace_id=$1",[ns,final?2:1])).ok)
    ensure((await db.query("update op.quota set tokens=1 where namespace_id=$1 and bucket='send' and tokens=0",[ns])).rowCount===1)
  })
  else await tx(async()=>{
    step('migrations')
    for(const n of ['022','023','024']) await db.query(read('../db/'+n+'.sql'))
    await db.query(read('../../relay/001.sql'))
    step('grants')
    await db.query('GRANT op_api,op_identity TO neondb_owner WITH INHERIT FALSE, SET TRUE')
    await owner()
    await db.query('GRANT USAGE ON SCHEMA op TO neondb_owner')
    await db.query('GRANT SELECT,INSERT ON op.accounts TO neondb_owner')
    await db.query("insert into op.namespaces values($1,$2,$1,'development')",[ns,tenant])
    await db.query('RESET ROLE')
    await db.query("insert into op.accounts values($1,$2,'development')",[provider,account])
    await owner()
    await db.query("insert into op.bindings values($1,$2,$3,'development')",[ns,provider,account])
    await db.query("insert into op.quota(namespace_id,bucket,tokens) values($1,'send',2)",[ns])
    await db.query("insert into op.suppressions values($1,$2,$3,'operator')",[ns,purpose,recipientMac])
  })
  async function issue(scope,messageIds=[],approval){
    const scopes=[scope]
    const key=await keys.createKey({name:'Outpost G3 '+scope,scopes,expiryDays:10/1440})
    await tx(async()=>{
      const {service_id:id,revision}=await one("insert into outpost_identity.services values(gen_random_uuid(),$1,$2,$1,'development',$3,gen_random_uuid(),true,$4) returning service_id,revision",[ns,tenant,origin,expiresAt])
      await db.query('insert into outpost_identity.bindings values($1,$2,$3,$4,$5,null)',[key.apiKey.id,id,revision,scopes,expiresAt])
      await owner()
      await db.query('insert into op.policies values($1,$2,$3)',[ns,revision,{serviceAccountId:id,enabled:true,domainVerified:true,scopes,provider,account,purpose,sender,
        expiresAt:expiresAt.getTime(),recipientMac,templateDigest:null,messageIds,operator:!!approval,replayApproval:approval}])
    })
    return key.rawKey
  }
  step('issuer')
  const token=await issue('messages:send')
  let interrupt=false,lose=false,attempts=[],counts=0
  async function invoke(t,fn){
    const key=await keys.validateKey(t.token)
    if(!key)throw Error('unauthorized')
    const conn=await pool.connect()
    try{
      await conn.query('BEGIN')
      await conn.query('SET LOCAL ROLE op_identity')
      const b=(await conn.query('select * from outpost_identity.resolve($1,$2,$3)',[key.keyId,origin,key.scopes])).rows[0]
      if(!b)throw Error('unauthorized')
      const port=boundAdmission(conn,{keyId:key.keyId,serviceAccountId:b.service_id,tenantId:b.tenant_id,
        applicationId:b.application_id,environment:b.environment,namespace:b.namespace_id,grantRevision:b.revision,
        audience:origin,expiresAt:b.until_at.getTime(),active:true,enabled:true,scopes:key.scopes},ring,origin)
      const value=await fn(port)
      if(interrupt){interrupt=false;await conn.query('ROLLBACK');throw Error('unavailable')}
      ensure((await conn.query('COMMIT')).command==='COMMIT')
      return value
    }catch(e){
      await conn.query('ROLLBACK')
      if(e.code)console.log('OBSERVED db',/^[A-Z0-9]{5}$/.test(e.code)?e.code:'error')
      throw e
    }finally{conn.release()}
  }
  const host={sender,senderId:ns,maxLifetimeMs:900000,destination,
    limitSource:async source=>source==='127.0.0.1'&&++counts<=100,
    admission:{
      statusResponse:(t,s,id,c)=>messageResponse({kind:'status',read:()=>invoke(t,p=>p.status(s,id))},c),
      submitResponse:(t,i)=>messageResponse({kind:'write',commit:()=>invoke(t,p=>{
        if(i.command.operation==='send')attempts.push(hash(i.command.canonicalRequest))
        return p.submit(i)
      })},i.command.correlation)
    }}
  const tls={key:readFileSync(process.env.G3_TLS_KEY),cert:readFileSync(process.env.NODE_EXTRA_CA_CERTS)}
  const listen=async()=>{
    const s=createServer(tls,async(req,res)=>{
      const r=await messageHttp(req,host)
      if(lose&&r.status===202){lose=false;res.destroy();return}
      res.writeHead(r.status,Object.fromEntries(r.headers))
      res.end(Buffer.from(await r.arrayBuffer()))
    })
    s.listen(0,'127.0.0.1')
    await once(s,'listening')
    return s
  }
  server=await listen()
  const root=s=>'https://127.0.0.1:'+s.address().port
  const client=credential=>createClient({origin:root(server),credential:()=>credential})
  const post=async(s=server,body=JSON.stringify(raw),auth=token,headers={})=>{
    const res=await fetch(root(s)+'/v1/messages',{method:'POST',headers:{
      'Content-Type':'application/json','Idempotency-Key':occurrence,...(auth?{Authorization:'Bearer '+auth}:{}),...headers},body})
    const r=await res.json()
    if(res.status!==200)console.log('OBSERVED status',res.status)
    ensure(res.headers.get('cache-control')==='no-store'&&!JSON.stringify(r).includes(email))
    return {status:res.status,...r}
  }
  if(final){
    step('G3 retirement rollback')
    const prior=await one(`select s.service_id from outpost_identity.services s join outpost_identity.bindings b using(service_id)
      join public.api_keys k on b.key_id=k.id where s.enabled and s.namespace_id=$1 and s.environment='development'
      and k.name='Outpost G3 messages:read' order by k.created_at desc limit 1`,[ns])
    ensure(prior?.service_id)
    raw.subject='Outpost Server G3 confirmation'
    raw.text='This G3 confirmation is restricted to the isolated branch. The authorized development reader has been retired.'
    const retire=async()=>{
      ensure((await db.query("update outpost_identity.services set enabled=false where service_id=$1 and enabled",[prior.service_id])).rowCount===1)
      ensure(await stage(db,event)==='staged')
    }
    await db.query('BEGIN')
    await retire()
    await db.query('ROLLBACK')
    ensure((await one('select enabled from outpost_identity.services where service_id=$1',[prior.service_id])).enabled)
    ensure(!await one('select 1 from outpost_relay.events where occurrence=$1',[occurrence]))
    await tx(retire)
    ensure(!(await one('select enabled from outpost_identity.services where service_id=$1',[prior.service_id])).enabled)
    step('sealed host event')
    ensure((await one("select snapshot->>'alg' as alg from outpost_relay.events where occurrence=$1",[occurrence])).alg===sealer.alg)
    step('SDK wire identity')
    const wire=[]
    const installed=createClient({origin:root(server),credential:()=>token,fetch:(url,opts)=>{
      wire.push(hash(opts.body))
      return fetch(url,opts)
    }})
    lose=true
    ensure(await relayOne({db,namespace:ns,opener,client:installed})==='accepted')
    ensure(!lose&&wire.length>=2&&new Set(wire).size===1)
    const entry=await one("select * from outpost_relay.events where occurrence=$1",[occurrence])
    ensure(entry.state==='accepted'&&entry.snapshot===null)
    await tx(async()=>{
      await owner()
      ensure((await one("select count(*)=1 and bool_and(op.is_pq_envelope(snapshot)) ok from op.messages where namespace_id=$1 and state='queued' and id=$2",[ns,entry.message_id])).ok)
      ensure((await one("select tokens from op.quota where namespace_id=$1 and bucket='send'",[ns])).tokens==0)
    })
    console.log('PASS B19 atomic service retirement rollback, commit, encrypted relay, identical SDK wire bytes and one debit')
    return
  }
  if(race){
    step('duplicate wire headers')
    const status=await new Promise((resolve,reject)=>{
      const req=request(root(server)+'/v1/messages',{method:'POST',headers:{
        'Content-Type':'application/json','Idempotency-Key':[occurrence,occurrence],
        Authorization:'Bearer '+token}},res=>{res.resume();resolve(res.statusCode)})
      req.on('error',reject)
      req.end(JSON.stringify(raw))
    })
    ensure(status===400)
    step('race first commit')
    const replica=await listen()
    let first
    try{
      const results=await Promise.all(Array.from({length:50},(_,i)=>post(i%2?server:replica)))
      first=results.find(r=>r.status===202)
      ensure(first?.state==='queued'&&results.filter(r=>r.status===200&&r.deduplicated&&!('state' in r)).length===49)
      ensure(results.every(r=>r.messageId===first.messageId&&r.correlationId===first.correlationId))
    }finally{replica.close();replica.closeAllConnections()}
    console.log('PASS B17 duplicate wire headers, 50 simultaneous requests, 1 accepted, 49 duplicate')
    step('verify suppression target')
    await tx(async()=>{
      await owner()
      ensure((await one("select count(*)=1 and bool_and(op.is_pq_envelope(snapshot)) ok from op.messages where namespace_id=$1 and state='queued'",[ns])).ok)
      ensure((await one("select tokens from op.quota where namespace_id=$1 and bucket='send'",[ns])).tokens==0)
      await db.query("insert into op.suppressions values($1,$2,$3,'operator')",[ns,purpose,recipientMac])
    })
    step('late suppression')
    ensure(await claimNext(pool,{namespace:ns,actor:'op_worker'})==='suppressed')
    ensure((await post()).deduplicated===true)
    const readToken=await issue('messages:read',[first.messageId])
    ensure((await client(readToken).getMessage(first.messageId)).state==='suppressed')
    console.log('PASS B20 suppression before claim and state-free receipt')
    step('cancel in transit')
    const controller=new AbortController()
    server.once('request',()=>controller.abort())
    try{await client(readToken).getMessage(first.messageId,{signal:controller.signal});throw Error()}
    catch(e){ensure(e.code==='cancelled'&&!e.outcomeUnknown)}
    console.log('PASS B18 installed client canceled in flight')
    return
  }
  step('negative inputs')
  ensure((await post(server,undefined,null)).status===401)
  ensure((await post(server,JSON.stringify(raw).slice(0,-1))).status===400)
  ensure((await post(server,JSON.stringify(raw).replace('{','{"kind":"raw",'))).status===400)
  ensure((await post(server,JSON.stringify({...raw,expiresAt:new Date().toISOString()}))).status===422)
  ensure((await post(server,undefined,token,{'Idempotency-Key':occurrence+','+occurrence})).status===400)
  ensure((await post(server,JSON.stringify({...raw,provider}))).status===400)
  ensure((await post(server,JSON.stringify(raw).repeat(Math.ceil(100000/JSON.stringify(raw).length)))).status===413)
  step('suppression')
  ensure((await post()).status===403)
  await tx(async()=>{
    await owner()
    ensure((await db.query('delete from op.suppressions where namespace_id=$1 and purpose=$2 and recipient_mac=$3',[ns,purpose,recipientMac])).rowCount===1)
  })
  step('relay rollback')
  await db.query('BEGIN')
  ensure(await stage(db,event)==='staged')
  await db.query('ROLLBACK')
  ensure(!await one('select 1 from outpost_relay.events where occurrence=$1',[occurrence]))
  await tx(async()=>ensure(await stage(db,event)==='staged'))
  step('precommit rollback')
  interrupt=true
  ensure((await post()).status===503)
  await tx(async()=>{await owner();ensure(!await one('select 1 from op.commands where namespace_id=$1',[ns]))})
  step('lost receipt')
  lose=true
  attempts=[]
  const outcome=await relayOne({db,namespace:ns,opener,client:client(token)})
  console.log('OBSERVED relay',outcome,attempts.length)
  ensure(outcome==='accepted'&&!lose&&attempts.length>=2&&new Set(attempts).size===1)
  const receipt=await one("select * from outpost_relay.events where occurrence=$1",[occurrence])
  ensure(receipt.snapshot===null)
  const id=receipt.message_id
  console.log('PASS B19 rollback, dropped 202 and identical retry')
  step('concurrent retries')
  const replica=await listen()
  try{
    const responses=await Promise.all(Array.from({length:50},(_,i)=>post(i%2?server:replica)))
    ensure(responses.every(r=>r.status===200&&r.messageId===id&&r.correlationId===receipt.correlation_id&&r.deduplicated===true&&!('state' in r)))
  }finally{replica.close();replica.closeAllConnections()}
  await tx(async()=>{
    await owner()
    ensure((await one("select count(*)=1 and bool_and(op.is_pq_envelope(snapshot)) ok from op.messages where namespace_id=$1",[ns])).ok)
    ensure((await one("select tokens from op.quota where namespace_id=$1 and bucket='send'",[ns])).tokens==1)
  })
  console.log('PASS B17 50 retries, one encrypted message and one debit')
  step('changed body')
  ensure((await post(server,JSON.stringify({...raw,subject:raw.subject+' (retry)'}))).status===409)
  step('scopes')
  const reader=await issue('messages:read',[id])
  ensure((await client(reader).getMessage(id)).state==='queued')
  ensure((await post(server,undefined,reader)).status===403)
  const denied=async(fn,code)=>{
    try{await fn()}catch(e){ensure(e.code===code);return}
    throw Error()
  }
  await denied(()=>client(token).getMessage(id),'forbidden')
  await denied(()=>client(reader).getMessage(occurrence),'not_found')
  await denied(()=>client(token).requestReplay(id,{idempotencyKey:replayKey}),'forbidden')
  step('operator replay')
  const responder=await issue('messages:replay',[id],{target:id,key:replayKey,generation:1,reason:'operator_retry'})
  await tx(async()=>{
    await owner()
    ensure((await db.query("update op.messages set state='failed' where namespace_id=$1 and id=$2 and state='queued'",[ns,id])).rowCount===1)
    await db.query("insert into op.audit(namespace_id,id,actor,reason,correlation) select namespace_id,gen_random_uuid()::text,current_user,'operator_cancelled',correlation from op.messages where namespace_id=$1 and id=$2",[ns,id])
  })
  const retry=()=>client(responder).requestReplay(id,{idempotencyKey:replayKey})
  ensure((await retry()).state==='queued')
  ensure((await retry()).deduplicated===true)
  console.log('PASS B17/B18 installed SDK status, scope denials, replay and duplicate')
}
