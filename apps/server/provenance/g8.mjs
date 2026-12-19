import {generateKeyPairSync,randomUUID,randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {withServer} from './local-postgres.mjs'
import {transaction} from '../src/transaction.ts'
import {boundAdmission} from '../src/bound-admission.ts'
import {chargeAgent,requestReview,decideReview,expireReviews} from '../src/review.ts'
import {createMcp} from '../../mcp/index.mjs'

await withServer(async(pool,q)=>{
  await q('BEGIN;\n'+readFileSync('db/034.sql','utf8')+'\nCOMMIT;')
  process.env.OUTPOST_KEY_CONTEXT='development'
  process.env.OUTPOST_MLKEM_PUBLIC_V1=generateKeyPairSync('ml-kem-768').publicKey.export({type:'spki',format:'der'}).toString('base64')
  const ctx={namespace:'g8',actor:'agent',keyId:randomUUID(),occurrence:randomUUID()}
  const secret=randomBytes(32),keys={current:'1',get:()=>secret}
  const grant={...ctx,scopes:['messages:send'],permits:()=>true,provider:'local',account:'sink',policyRevision:'r',sender:'primary',purpose:'gate',lane:'standard'}
  const policy={agentManaged:true,serviceAccountId:ctx.actor,enabled:true,domainVerified:true,provider:'local',
    account:'sink',sender:'primary',purpose:'gate',scopes:grant.scopes,expiresAt:Date.now()+600000,recipientMac:'recipient',templateDigest:null}
  await q(`INSERT INTO op.namespaces VALUES('g8','t','app','local');
    INSERT INTO op.accounts VALUES('local','sink','local');
    INSERT INTO op.bindings VALUES('g8','local','sink','local');
    INSERT INTO op.routes VALUES('g8','local','sink','primary','gate','r','standard',true);
    INSERT INTO op.rate_buckets VALUES('admission','["g8"]',100,100,0,100,now());
    INSERT INTO op.quota(namespace_id,bucket,tokens) VALUES('g8','send',10)`)
  await q("INSERT INTO op.policies VALUES('g8','r',$1)",[policy])
  const auth=async(db,context,input,human)=>{
    const p=(await db.query("SELECT op.current_policy('r') AS p")).rows[0].p
    if(!p?.enabled || context.actor!=='agent' || context.keyId!==ctx.keyId ||
      (human && human.id!=='reviewer') || (input.command.operation==='send' && input.command.prepared.recipientMac!==p.recipientMac)) throw Error('forbidden')
    return grant
  }
  const tx=fn=>transaction(pool,'api',ctx,fn)
  const message={kind:'raw',senderId:'primary',to:'test@example.invalid',subject:'G7 closed',text:'Delivery blocked',expiresAt:new Date(Date.now()+360000).toISOString()}
  const input={sender:'primary',command:{key:ctx.occurrence,correlation:randomUUID(),operation:'send',
    canonicalRequest:Buffer.from(JSON.stringify(message)),prepared:{domainMac:'a'.repeat(64),recipientMac:'recipient',accountMac:'account',expiresAt:new Date(message.expiresAt)}}}
  const submit=()=>tx(db=>requestReview(db,keys,ctx,input,auth))
  const principal={...ctx,serviceAccountId:ctx.actor,tenantId:'t',applicationId:'app',environment:'local',
    audience:'g8',grantRevision:'r',scopes:grant.scopes,expiresAt:policy.expiresAt,enabled:true,active:true,direct:true}
  const rest=()=>tx(db=>boundAdmission(db,principal,keys,'g8').submit(input))
  const server=createMcp({authenticate:()=>principal,execute:async(p,name,args)=>{
    assert.equal(p,principal)
    assert.equal(name,'outpost_send_message')
    assert.deepEqual(args,{message,idempotencyKey:ctx.occurrence})
    return submit()
  }})
  const rpc={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'outpost_send_message',arguments:{message,idempotencyKey:ctx.occurrence},
    _meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'fixture',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}}}}
  const response=await server.local(rpc)
  const pending=response.result.structuredContent
  assert.equal(pending.state,'pending_approval')
  assert.deepEqual(await submit(),pending)
  const row=async()=> (await q('SELECT * FROM op.reviews WHERE occurrence=$1',[ctx.occurrence])).rows[0]
  const before=await row()
  assert(!JSON.stringify(before).includes(message.to))
  assert.equal((await q('SELECT FROM op.messages')).rowCount,0)
  const human={id:'reviewer',decision:'approve',binding:before.binding}
  const decide=(h=human)=>tx(db=>decideReview(db,keys,ctx,pending.requestId,h,auth))
  await assert.rejects(decide({...human,id:'agent'}),/forbidden/)
  await assert.rejects(decide({...human,binding:'changed'}),/forbidden/)
  await assert.rejects(tx(db=>requestReview(db,keys,ctx,{...input,command:{...input.command,canonicalRequest:Buffer.from('changed')}},auth)),/conflict/)
  await q("UPDATE op.policies SET grants=grants || '{\"enabled\":false}'::jsonb")
  await assert.rejects(decide(),/forbidden/)
  await q("UPDATE op.policies SET grants=$1",[policy])
  await q("INSERT INTO op.suppressions VALUES('g8','gate','recipient','blocked')")
  await assert.rejects(decide(),/forbidden/)
  await q('DELETE FROM op.suppressions')
  const race=await Promise.allSettled([decide(),decide(),rest(),rest()])
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1)
  assert(race.slice(2).every(x=>x.status==='rejected'&&x.reason.message==='forbidden'))
  assert.equal((await submit()).deduplicated,true)
  grant.permits=()=>false
  await assert.rejects(submit(),/forbidden/)
  grant.permits=()=>true
  assert.equal((await row()).envelope,null)
  const messages=await q('SELECT snapshot FROM op.messages')
  assert.equal(messages.rowCount,1)
  assert.deepEqual(messages.rows[0].snapshot,before.envelope)
  assert.equal(Number((await q('SELECT tokens FROM op.quota')).rows[0].tokens),9)
  console.log('PASS pending, drift, independent human, revoked actor, suppression, REST denial, race, single debit, unchanged sealed snapshot')
  ctx.occurrence=input.command.key=randomUUID()
  await submit()
  await q("UPDATE op.reviews SET deadline=now() WHERE decision='pending'")
  await tx(db=>expireReviews(db,ctx))
  assert.equal((await row()).decision,'expired')
  assert.equal((await row()).data,null)
  await assert.rejects(submit(),/forbidden/)
  console.log('PASS expiry tombstone')
  await q("DELETE FROM op.agent_budgets")
  await assert.rejects(tx(async db=>{for(let i=0;i<6;i++) await chargeAgent(db,ctx,"write")}),/limited/)
  // Start another budget window without sleeping in the isolated fixture.
  await q("UPDATE op.agent_budgets SET bucket=bucket-interval '1 minute'")
  await q("BEGIN; SET LOCAL op.namespace_id='g8'; UPDATE op.messages SET state='failed'; COMMIT")
  grant.scopes=['messages:replay']
  ctx.occurrence=randomUUID()
  input.command={operation:'replay',key:ctx.occurrence,correlation:randomUUID(),target:before.message_id,clearedGeneration:1}
  const replay=await submit()
  human.binding=(await row()).binding
  const approveReplay=()=>tx(db=>decideReview(db,keys,ctx,replay.requestId,human,auth))
  await q("UPDATE op.messages SET hold_owner=gen_random_uuid(),review_at=now()")
  await assert.rejects(approveReplay(),/forbidden/)
  await q("UPDATE op.messages SET hold_owner=NULL,review_at=NULL")
  assert.equal((await approveReplay()).messageId,before.message_id)
  await assert.rejects(approveReplay(),/forbidden/)
  assert.equal((await q('SELECT generation FROM op.messages')).rows[0].generation,2)
  console.log('PASS budget, hold recheck and single replay generation')
})
