import {armRecovery,checkRecovery} from "../portal/lib/recovery.ts"
// Run from apps/server. The helper creates networkless, disposable PostgreSQL.
import {withServer} from '../provenance/local-postgres.mjs'
import {readFileSync} from 'node:fs'
import {randomUUID,generateKeyPairSync,createHash} from 'node:crypto'
import {sealMessage} from '../src/seal.mjs'
import assert from 'node:assert/strict'

await withServer(async(pool,q)=>{
 const ns='outpost-showcase'
 await q(`INSERT INTO op.namespaces VALUES ('${ns}','t','showcase','production')`)
 for(let n=34;n<=52;n++) await q('BEGIN;\n'+readFileSync('db/0'+n+'.sql','utf8')+'\nCOMMIT;')
 const db=await pool.connect()
 const run=(...args)=>db.query(...args)
 try{
 const legacy='select * from outpost_leases.showcase_claim(null)'
 const project='select project_mail.claim() as lease'
 const stats=async()=>{
  await run('select pg_stat_force_next_flush()')
  return (await run(`select relname,seq_scan,idx_scan,seq_tup_read,n_tup_upd from pg_stat_user_tables
    where schemaname='op' and relname in ('project_messages','messages') order by relname`)).rows
 }
 async function sample(label,l,p){
  const before=await stats()
  await run('set role op_showcase_worker')
  let hits=0
  for(const [size,sql] of [[l,legacy],[p,project]]){
   for(let i=0;i<size;i++){
    const [item]=(await run(sql)).rows
    if(item?.id||item?.lease)hits++
   }
  }
  await run('reset role')
  const after=await stats()
  const delta=after.map((r,i)=>[r.relname,...Object.keys(r).slice(1).map(k=>Number(r[k])-Number(before[i][k]))])
  console.log(label,{legacy:l,project:p,hits,delta})
  return hits
 }
 async function plans(label){
  await run("set op.namespace_id='outpost-showcase'")
  for(const [file,table] of [['036','messages'],['043','project_messages']]){
   const src=readFileSync('db/'+file+'.sql','utf8')
   const query=src.match(/SELECT q\.\* INTO m FROM op\.[^;]+SKIP LOCKED/)[0].replace(' INTO m','').replaceAll('p_id','NULL::text')
   const queries=[...(file==='043'?src.match(/UPDATE op.project_messages SET state=[^;]+;/g).slice(0,3):[]),query]
   for(const sql of queries){
    await run('begin')
    const [row]=(await run('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+sql)).rows
    await run('rollback')
    const plan=row['QUERY PLAN'][0].Plan
    function scans(p){
     if(p['Relation Name']===table)console.log(label,table,p['Node Type'],p['Index Name']??'-','rows',p['Actual Rows'],'filtered',p['Rows Removed by Filter']??0,'hits',p['Shared Hit Blocks'],'reads',p['Shared Read Blocks'])
     for(const child of p.Plans??[])scans(child)
    }
    scans(plan)
   }
  }
 }
 console.log((await run('show server_version')).rows[0])
 await run('analyze')
 assert.equal(await sample('idle',60,180),0)
 assert.equal(await sample('legacy only',60,0),0)
 assert.equal(await sample('one project probe',0,60),0)
 const owner=randomUUID(),id=randomUUID(),mac='a'.repeat(64)
 process.env.OUTPOST_KEY_CONTEXT='development'
 process.env.OUTPOST_MLKEM_PUBLIC_V1=generateKeyPairSync('ml-kem-768').publicKey.export({format:'der',type:'spki'}).toString('base64')
 const seal=await sealMessage('project-a',id,Buffer.from('synthetic'))
 await run(`INSERT INTO public.users(id,email,auth_provider,email_verified_at,password_updated_at)
 VALUES('${owner}','admin@example.invalid','credentials',now(),now());
 INSERT INTO op.namespaces VALUES ('project-a','t','project-a','production');
 INSERT INTO project_mail.projects(slug,owner_id,environment,key_id,limit_hour,enabled,full_delivery,streams,domains,origins,settings)
 VALUES ('project-a','${owner}','production','${seal.keyId}',30,true,true,ARRAY['account'],ARRAY['example.invalid'],ARRAY['https://example.invalid'],'{"domains":["example.invalid"],"defaultFrom":{"email":"admin@example.invalid"}}');
 WITH k AS (INSERT INTO public.api_keys(name,key_hash,key_prefix,scopes,created_by)
 VALUES('Project mail',gen_random_uuid()::text,'sa_test1',ARRAY['messages:send'],'${owner}') RETURNING id)
 INSERT INTO project_mail.keys SELECT id,'project-a' FROM k;
 INSERT INTO project_mail.recipients VALUES('project-a','${mac}','account',now()+interval '16 minutes');
 INSERT INTO op.accounts VALUES ('resend','${ns}','production');
 INSERT INTO op.bindings VALUES ('${ns}','resend','${ns}','production');`)
 const insert=`INSERT INTO op.project_messages(namespace_id,id,credential,occurrence,request_mac,recipient_mac,stream,envelope,revision,expires_at,state)
 SELECT 'project-a',$1,id,$1,'${mac}','${mac}','account',$2,1,now()+interval '14 minutes','queued' FROM project_mail.keys where project='project-a'`
 await run(insert,[id,seal])
 await run(`INSERT INTO op.routes VALUES('${ns}','resend','${ns}','server@mail.tgoliveira11.tech','showcase-identity','v1','standard',true);
 INSERT INTO op.quota(namespace_id,bucket,tokens) VALUES('${ns}','send',1);
 INSERT INTO op.rate_buckets VALUES('admission','["${ns}"]',100,100,0,100,now()),
 ('tenant','["t"]',100,100,0,100,now()),('account','["resend","${ns}"]',100,100,0,100,now()),
 ('domain','["resend","${ns}","${mac}"]',100,100,0,100,now())`)
 const key=randomUUID()
 const snapshot=await sealMessage(ns,key,Buffer.from('synthetic'))
 await run(`BEGIN; SET LOCAL ROLE op_api; SET LOCAL op.namespace_id='${ns}';
 INSERT INTO op.commands VALUES ('${ns}','${key}','send','mac','v1',NULL,'${key}','fixture',now()+interval '1 day');
 INSERT INTO op.messages(namespace_id,id,provider,account,purpose,snapshot,recipient_mac,account_mac,policy_revision,sender,lane,state,expires_at,correlation,destination_domain_mac)
 VALUES ('${ns}','${key}','resend','${ns}','showcase-identity','${JSON.stringify(snapshot)}','r','a','v1','server@mail.tgoliveira11.tech','standard','queued',now()+interval '1 day','fixture','${mac}'); COMMIT;`)
 await run('analyze')
 await plans('tiny')
 assert.equal(await sample('useful',1,1),2)
 await run(`INSERT INTO op.project_messages(namespace_id,id,credential,occurrence,request_mac,recipient_mac,stream,revision,created_at,expires_at,state)
 SELECT 'project-a','history-'||n,id,'history-'||n,'${mac}','${mac}','account',1,now()-interval '1 day',now(),'sent'
 FROM project_mail.keys CROSS JOIN generate_series(1,10000) n WHERE project='project-a'`)
 await run('analyze')
 await run(`BEGIN; SET LOCAL session_replication_role=replica; INSERT INTO op.messages(namespace_id,id,provider,account,purpose,snapshot,recipient_mac,account_mac,policy_revision,sender,lane,state,expires_at,correlation,destination_domain_mac)
 SELECT namespace_id,'history-'||n,provider,account,purpose,snapshot,recipient_mac,account_mac,policy_revision,sender,lane,'sent',expires_at,correlation,destination_domain_mac
 FROM op.messages CROSS JOIN generate_series(1,10000) n WHERE id='${key}'; COMMIT;`)
 await run('analyze')
 await plans('history')
 assert.equal(await sample('history idle',60,180),0)
 assert.equal(await sample('history one probe',0,60),0)
 await run('BEGIN;\n'+readFileSync('db/053.sql','utf8')+'\nCOMMIT;')
 const observer=await pool.connect()
 try{
  const probe='select project_mail.guard_state($1) as result'
  const guard=async(mid)=>(await observer.query(probe,[mid])).rows[0].result
  await observer.query('set role op_showcase_worker')
  await assert.rejects(guard(id),{code:'42501'})
  await observer.query('reset role; set role op_api')
  await assert.rejects(observer.query('select id from op.project_messages'),{code:'42501'})
  await observer.query('begin isolation level repeatable read')
  assert.equal(await guard(id),'busy')
  await observer.query('rollback')
  for(const finish of ['rollback','commit']){
   const mid=randomUUID()
   const envelope=await sealMessage('project-a',mid,Buffer.from('synthetic'))
   await run('begin')
   await run("select pg_advisory_xact_lock(hashtextextended('watch:'||$1,0))",[mid])
   assert.equal(await guard(mid),'busy')
   await run(insert,[mid,envelope])
   assert.equal(await guard(mid),'busy')
   await run(finish)
   assert.equal(await guard(mid),finish==='commit'?'pending':'done')
   if(finish==='commit'){
    for(const state of ['leased','signed','attempted','held','sent','suppressed','expired']){
     await run('update op.project_messages set state=$1 where id=$2',[state,mid])
     assert.equal(await guard(mid),['leased','signed','attempted'].includes(state)?'pending':'done')
    }
   }
  }
  console.log('PASS guard ACL, isolation, concurrent commit and rollback, all states')
 }finally{observer.release(true)}
 // One commit makes every contender visible together. Time only post-commit work.
 await run(`INSERT INTO op.sender_domains VALUES('example.invalid','project-a',true);
 UPDATE project_mail.projects SET limit_hour=400 WHERE slug='project-a'`)
 const credential=(await run("select id from project_mail.keys where project='project-a'")).rows[0].id
 // Paired warm SQL measurements. No HTTP, no external provider or queue.
 const tagged=(parts,...values)=>run(parts.reduce((text,part,i)=>text+(i?'$'+i:'')+part,''),values)
 const byMode=[[],[]]
 const watcher=await pool.connect()
 try{
  await watcher.query('set role op_api')
  const read=async id=>(await watcher.query('select project_mail.guard_state($1) as state',[id])).rows[0].state
  for(let i=0;i<200;i++){
   const guarded=i%2
   const mid=randomUUID()
   const envelope=await sealMessage('project-a',mid,Buffer.from('synthetic'))
   const start=performance.now()
   await run('begin; set local role op_api')
   await run(`select project_mail.enqueue($1,'project-a',1,$2,$2,$3,$3,'account',$4,now()+interval '14 minutes')`,
    [credential,mid,mac,envelope])
   if(guarded)await armRecovery(tagged,mid,async id=>{
    assert.equal(id,mid)
    return {messageId:randomUUID()}
   })
   await run('commit')
   const committed=performance.now()
   let attempt
   const deliver=async()=>{
    await run('set role op_showcase_worker')
    const {lease}=(await run(project)).rows[0]
    assert.equal(lease.id,mid)
    await run('set role outpost_control')
    const digest=createHash('sha256').update(lease.snapshot).digest('hex')
    for(const step of ['sign','reserve','finish']){
     if(step==='finish')attempt=performance.now()
     const {result}=(await run('select project_mail.fence($1,$2,$3,$4,$5) as result',
      [mid,lease.binding,step,digest,step==='finish'?randomUUID():null])).rows[0]
     if(step==='finish')assert.equal(result.accepted,true)
    }
    await run('reset role')
   }
   // Drop the final immediate wake. Only the recovered check can deliver it.
   if(i!==199)await deliver()
   if(guarded)assert.equal(await checkRecovery(mid,read,deliver),'done')
   if(i===199)console.log('PASS lost wake via guard (no timer), ms', (attempt-committed).toFixed(2))
   else byMode[guarded].push([committed-start,attempt-committed,attempt-start])
  }
  for(const rows of byMode){
   console.log('warm n',rows.length,'admission, postcommit, total to simulated attempt ms')
   for(const col of [0,1,2]){
    const sorted=rows.map(row=>row[col]).sort((a,b)=>a-b)
    console.log([50,95,99,100].map(p=>sorted[Math.ceil(p*rows.length/100)-1].toFixed(2)))
   }
  }
 }finally{watcher.release(true)}
 const sessions=[]
 try{
  for(let i=0;i<8;i++)sessions.push(await pool.connect())
  await run('begin; set local role op_api')
  const expected=new Set()
  for(let i=0;i<100;i++){
   const mid=randomUUID()
   expected.add(mid)
   const envelope=await sealMessage('project-a',mid,Buffer.from('synthetic'))
   await run(`select project_mail.enqueue($1,'project-a',1,$2,$2,$3,$3,'account',$4,now()+interval '14 minutes')`,
    [credential,mid,mac,envelope])
  }
  await run('commit')
  const start=performance.now()
  const receipts=new Map(),times=[]
  const results=await Promise.allSettled(sessions.map(async session=>{
   for(;;){
    await session.query('set role op_showcase_worker')
    const {lease}=(await session.query(project)).rows[0]
    if(!lease)return
    times.push(performance.now()-start)
    assert(expected.has(lease.id))
    assert(!receipts.has(lease.id))
    const receipt=randomUUID()
    receipts.set(lease.id,receipt)
    await session.query('set role outpost_control')
    const digest=createHash('sha256').update(lease.snapshot).digest('hex')
    for(const step of ['sign','reserve','finish']){
     const {result}=(await session.query('select project_mail.fence($1,$2,$3,$4,$5) as result',
      [lease.id,lease.binding,step,digest,step==='finish'?receipt:null])).rows[0]
     if(step==='finish')assert.equal(result.accepted,true)
    }
   }
  }))
  for(const result of results)if(result.status==='rejected')throw result.reason
  assert.equal(receipts.size,100)
  const rows=(await run(`select m.id,r.receipt_id from op.project_messages m join op.project_receipts r
    on r.namespace_id=m.namespace_id and r.message_id=m.id where m.state='sent' and m.id=any($1::text[])`,[[...expected]])).rows
  assert.equal(rows.length,100)
  for(const row of rows)assert.equal(receipts.get(row.id),row.receipt_id)
  times.sort((a,b)=>a-b)
  console.log('PASS 100 distinct committed receipts, commit-to-claim ms p50/p95/p99/max',
   [50,95,99,100].map(n=>times[n-1].toFixed(2)))
 }finally{for(const client of sessions)client.release(true)}
 }finally{db.release()}
})
