import assert from 'node:assert/strict'
import {sealMessage} from '../src/seal.mjs'
import {transaction} from '../src/transaction.ts'
import {decideReview} from '../src/review.ts'
import {generateKeyPairSync,randomUUID,randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {authSchema} from '@tgoliveira/secure-auth/drizzle/schema'
import {mcpKeyTransaction} from '../src/mcp-keys.ts'
import {machineMcp} from '../../mcp/server.mjs'
import {withServer} from './local-postgres.mjs'

await withServer(async(pool,q)=>{
  for(const file of ['034','035']) await q('BEGIN;\n'+readFileSync('db/'+file+'.sql','utf8')+'\nCOMMIT;')
  const owner={id:randomUUID(),sessionId:randomUUID(),mfaEnabled:true}
  const endpoint='https://server.invalid/mcp'
  const config={app:{name:'Outpost Server',slug:'outpost-server',baseUrl:'https://server.invalid'},
    auth:{},webauthn:{},admin:{enabled:false},apiKeys:{enabled:true},db:drizzle(pool,{schema:authSchema})}
  await q(`INSERT INTO public.users(id,email,auth_provider,email_verified_at,password_updated_at)
    VALUES($1,'admin@example.invalid','credentials',now()-interval '2 hours',now()-interval '2 hours')`,[owner.id])
  await q(`INSERT INTO public.user_two_factor_settings(user_id,enabled,secret_encrypted,enabled_at)
    VALUES($1,true,'{}',now()-interval '1 hour')`,[owner.id])
  await q(`INSERT INTO public.account_sessions(id,user_id,auth_method,expires_at)
    VALUES($1,$2,'credentials',now()+interval '1 hour')`,[owner.sessionId,owner.id])
  await q(`INSERT INTO op.namespaces VALUES('one','t','app-one','local'),('two','t','app-two','local')`)
  await q(`INSERT INTO outpost_control_plane.operator_grants(actor,namespace_id,tenant_id,application_id,environment,expires_at,can_manage_mcp)
    SELECT $1,namespace_id,tenant_id,application_id,environment,now()+interval '45 days',true FROM op.namespaces`,[owner.id])
  async function admin(input,actor=owner){
    const client=await pool.connect()
    try{
      await client.query('BEGIN; SET LOCAL ROLE outpost_control')
      const result=await mcpKeyTransaction(drizzle(client,{schema:authSchema}),config,actor,input)
      assert.equal((await client.query('COMMIT')).command,'COMMIT')
      return result
    }catch(e){
      await client.query('ROLLBACK')
      throw Error('Admin '+input.action+' failed '+(e.cause?.code??e.code??e.name)+' '+(e.cause?.routine??''))
    }finally{client.release()}
  }
  const list={action:'list'}
  await assert.rejects(admin(list,{...owner,mfaEnabled:false}))
  const {projects}=await admin(list)
  assert.equal(projects.length,2)
  const create=(grantId,label,scopes=['metrics:read','messages:read'])=>admin({action:'create',grantId,label,scopes})
  await assert.rejects(create(randomUUID(),'unknown'))
  const a=await create(projects.find(p=>p.namespace==='one').grantId,'first')
  const b=await create(projects.find(p=>p.namespace==='two').grantId,'second')
  const current=await admin(list)
  assert.equal(current.clients.length,2)
  assert(!current.secret && !!a.secret && !!b.secret && a.secret!==b.secret)
  console.log('PASS published Secure Auth issue, operator scope and one-time display')
  process.env.OUTPOST_KEY_CONTEXT='development'
  process.env.OUTPOST_MLKEM_PUBLIC_V1=generateKeyPairSync('ml-kem-768').publicKey.export({type:'spki',format:'der'}).toString('base64')
  const id=randomUUID()
  const envelope=await sealMessage('two',id,Buffer.from('synthetic local metric'))
  await q(`INSERT INTO op.accounts VALUES('local','sink','local');
    INSERT INTO op.bindings VALUES('two','local','sink','local');
    INSERT INTO op.routes VALUES('two','local','sink','primary','gate','r','standard',true);
    INSERT INTO op.rate_buckets VALUES('admission','["two"]',100,100,0,100,now())`)
  const writer=await pool.connect()
  try{
    await writer.query("BEGIN; SET LOCAL op.namespace_id='two'")
    await writer.query("SELECT set_config('op.actor',service_id::text,true) FROM outpost_identity.services WHERE namespace_id='two'")
    await writer.query(`INSERT INTO op.messages(namespace_id,id,provider,account,purpose,snapshot,recipient_mac,account_mac,
      policy_revision,sender,lane,state,expires_at,correlation,destination_domain_mac)
      VALUES('two',$1,'local','sink','gate',$2,'blocked','account','r','primary','standard','queued',now()+interval '10 minutes',$3,repeat('a',64))`,
      [id,envelope,randomUUID()])
    await writer.query('COMMIT')
  }finally{writer.release()}
  const signing=randomBytes(32), occurrence=randomUUID(), domainKey=randomBytes(32)
  const keys={current:'1',get:()=>signing}
  let sender
  const authorize=async(db,ctx,input,human)=>{
    if(ctx.keyId!==sender.keyId || ctx.actor!==sender.serviceAccountId || ctx.namespace!=='two' ||
       input.command.prepared.recipientMac!=='allowed' || (human && human.id!==owner.id)) throw Error('forbidden')
    await db.query("SET LOCAL ROLE op_identity")
    const check=await db.query("SELECT 1 FROM outpost_identity.resolve($1,'outpost-mcp',$2) r WHERE outpost_identity.mcp_bound($1,r.service_id)",[ctx.keyId,sender.scopes])
    if(check.rowCount!==1) throw Error('forbidden')
    return {...ctx,sender:'primary',account:'sink',provider:'local',purpose:'gate',lane:'standard',
      policyRevision:sender.grantRevision,permits:()=>true,scopes:sender.scopes}
  }
  const viewer=[]
  const server=machineMcp({endpoint,config,pool,limit:async()=>true,resources:async(db,p)=>{
    viewer.push(p.namespace)
    assert.equal(p.applicationId,'app-'+p.namespace)
    if(p.scopes.includes('messages:send')){
      sender=p
      return {direct:true,keys,sender:'primary',senderId:'primary',maxLifetimeMs:600000,domainKey,
        destination:to=>({recipientMac:to==='notice@example.invalid'?'allowed':'blocked',accountMac:'sink'}),
        occurrence:async()=>({id:occurrence}),authorize}
    }
    return {}
  }})
  const version='2026-07-28'
  const call=async(key,name='outpost_get_metrics',args={})=>{
    const body={jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args,_meta:{
      'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientInfo':{name:'g8',version:'1'},
      'io.modelcontextprotocol/clientCapabilities':{}}}}
    return server(new Request(endpoint,{method:'POST',body:JSON.stringify(body),headers:{host:'server.invalid',
      authorization:'Bearer '+key,'content-type':'application/json',accept:'application/json, text/event-stream',
      'mcp-method':body.method,'mcp-name':name,'mcp-protocol-version':version}}),'loopback')
  }
  for(const r of [a,b]){
    const res=await call(r.secret)
    assert.equal(res.status,200)
    const value=(await res.json()).result.structuredContent
    assert.equal(value.queued,r===a?0:1)
  }
  assert.deepEqual(viewer,['one','two'])
  assert.equal((await (await call(a.secret,'outpost_get_metrics',{namespace:'two'})).json()).result.isError,true)
  assert.equal((await (await call(a.secret,'outpost_send_message')).json()).result.isError,true)
  const status=async key=>(await (await call(key,'outpost_get_message_status',{messageId:id})).json()).result.structuredContent
  assert.equal((await status(a.secret)).code,'not_found')
  assert.equal((await status(b.secret)).state,'queued')
  const sibling=await create(projects.find(p=>p.namespace==='two').grantId,'sibling')
  assert.equal((await status(sibling.secret)).code,'not_found')
  console.log('PASS creator-only status across projects and sibling clients')
  await admin({action:'revoke',id:current.clients.find(c=>c.label==='first').id})
  assert.equal((await call(a.secret)).status,401)
  assert.equal((await call(b.secret)).status,200)
  const writerKey=await create(projects.find(p=>p.namespace==='two').grantId,'writer',['messages:send'])
  await q("INSERT INTO op.quota(namespace_id,bucket,tokens) VALUES('two','send',10)")
  const send=await call(writerKey.secret,'outpost_send_message',{idempotencyKey:occurrence,message:{
    to:'notice@example.invalid',kind:'raw',senderId:'primary',expiresAt:new Date(Date.now()+300000).toISOString(),subject:'G8',text:'Review'}})
  const pending=(await send.json()).result.structuredContent
  assert.equal(pending.state,'pending_approval')
  const ctx={namespace:'two',actor:sender.serviceAccountId,keyId:sender.keyId,occurrence}
  const review=(await q("SELECT binding FROM op.reviews WHERE request_id=$1",[pending.requestId])).rows[0]
  await q("INSERT INTO op.routes SELECT namespace_id,provider,account,sender,purpose,$1,lane,enabled FROM op.routes WHERE revision=$2",[sender.grantRevision,"r"])
  const approved=await transaction(pool,'api',ctx,db=>decideReview(db,keys,ctx,pending.requestId,
    {binding:review.binding,id:owner.id,decision:'approve'},authorize))
  const live=async()=> (await q("SELECT outpost_identity.live_review($1,$2,$3,$4,'send') AS ok",
    [ctx.keyId,ctx.actor,ctx.namespace,sender.grantRevision])).rows[0].ok
  assert.equal(await live(),true)
  await admin({action:'revoke',id:ctx.keyId})
  assert.equal(await live(),false)
  await assert.rejects(transaction(pool,'worker',{namespace:'two',actor:'worker'},db=>db.query(
    "UPDATE op.messages SET state='sending' WHERE id=$1",[approved.messageId])),
    e=>e.code==='PZ503' && e.message==='Review authority unavailable')
  console.log('PASS issued writer, reviewed enqueue and revoked key blocked before reservation')
  await q("UPDATE outpost_control_plane.operator_grants SET can_manage_mcp=false WHERE namespace_id='two'")
  assert.equal((await call(b.secret)).status,401)
  console.log('PASS grant withdrawal')
  console.log('PASS two namespace bindings, project selector refusal, denied send, revocation and independent surviving key')
})
