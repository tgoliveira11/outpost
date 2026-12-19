// Disposable local PostgreSQL only. No published ports, shared volumes or remote DSN.
import {execFileSync,spawn} from 'node:child_process'
import {Duplex} from 'node:stream'
import {generateKeyPairSync,randomUUID,randomBytes} from 'node:crypto'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import pg from 'pg'
import {readMigrationFiles} from 'drizzle-orm/migrator'
import {publishWake,receiveWake} from '../src/wake.ts'
import {localWake} from '../src/local-wake.ts'
import {drainQueue} from '../src/queue.ts'
import {accept} from '../src/commands.ts'
import {sealMessage} from '../src/seal.mjs'

assert(!process.env.VERCEL && process.env.NODE_ENV!=='production')
globalThis.fetch=async()=>{throw Error('Network disabled')}
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8'}).trim()
const dir=mkdtempSync(tmpdir()+'/g7-')
const cid=docker('run','--pull=never','--rm','-d','--network=none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_USER=neondb_owner','-e','POSTGRES_DB=outpost_server','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:16-alpine')
const pool=new pg.Pool({user:'neondb_owner',database:'outpost_server',ssl:false,connectionTimeoutMillis:5000,
  stream:()=>{
    const proc=spawn('docker',['exec','-i',cid,'nc','127.0.0.1','5432'])
    const stream=Duplex.from({readable:proc.stdout,writable:proc.stdin})
    stream.ref=stream.unref=stream.setNoDelay=stream.setKeepAlive=()=>stream
    stream.connect=()=>queueMicrotask(()=>stream.emit('connect'))
    return stream
  }})
try {
  for(let i=0;i<60;i++){
    if(docker('exec',cid,'sh','-c','pg_isready -h 127.0.0.1 -U neondb_owner -d outpost_server || true').includes('accepting')) break
    await wait(250)
  }
  const q=(sql,args)=>pool.query(sql,args)
  await q('CREATE DATABASE outpost_showcase')
  await q('REVOKE CONNECT ON DATABASE outpost_showcase FROM PUBLIC')
  for(const m of readMigrationFiles({migrationsFolder:'node_modules/@tgoliveira/secure-auth/migrations'}))
    await q(m.sql.join('\n'))
  for(const file of ['001','013','014','runtime','016','017','018','019','020','021','022','023','024','025','026','027','028','030']){
    const sql=readFileSync('db/'+file+'.sql','utf8')
    try {await q(['001','013','014','runtime'].includes(file)?sql:'BEGIN;\n'+sql+'\nCOMMIT;')}
    catch(e){console.error('Migration',file);throw e}
  }
  console.log('PASS local migrations through 030')
  const identity={namespace:'g7',actor:'g7-worker'}
  const queue=localWake(dir,4)
  const receive=id=>receiveWake(id,pool,pool,[identity])
  process.env.OUTPOST_KEY_CONTEXT='development'
  process.env.OUTPOST_MLKEM_PUBLIC_V1=generateKeyPairSync('ml-kem-768').publicKey.export({type:'spki',format:'der'}).toString('base64')
  await q(`INSERT INTO op.namespaces VALUES('g7','t','app','local');
    INSERT INTO op.accounts VALUES('local','sink','local');
    INSERT INTO op.bindings VALUES('g7','local','sink','local');
    INSERT INTO op.routes VALUES('g7','local','sink','notice','gate','r','standard',true);
    INSERT INTO op.rate_buckets VALUES('admission','["g7"]',100,100,0,100,now());
    INSERT INTO op.suppressions VALUES('g7','gate','blocked','offline');`)
  async function insert(rollback=false){
    const id=randomUUID()
    const snapshot=await sealMessage('g7',id,Buffer.from(JSON.stringify({to:'g7@example.invalid',subject:'G6 closed',text:'G7 queue exercise'})))
    const client=await pool.connect()
    try{
      await client.query("BEGIN; SET LOCAL op.namespace_id='g7'")
      await client.query(`INSERT INTO op.messages(namespace_id,id,provider,account,purpose,snapshot,recipient_mac,account_mac,
        policy_revision,sender,lane,state,expires_at,correlation,destination_domain_mac)
        VALUES('g7',$1,'local','sink','gate',$2,'blocked','account','r','notice','standard','queued',now()+interval '10 minutes',$3,repeat('a',64))`,
        [id,snapshot,randomUUID()])
      await client.query(rollback?'ROLLBACK':'COMMIT')
    }finally{client.release()}
    return id
  }
  const count=async sql=>(await q('SELECT count(*)::int AS n FROM '+sql)).rows[0].n
  await insert(true)
  assert.equal(await count('op.signals'),0)
  await q("INSERT INTO op.quota(namespace_id,bucket,tokens) VALUES('g7','send',10)")
  const secret=randomBytes(32)
  const grant={...identity,permits:()=>true,scopes:['messages:send'],provider:'local',account:'sink',
    policyRevision:'r',sender:'notice',purpose:'gate',lane:'standard'}
  const command={operation:'send',key:randomUUID(),correlation:randomUUID(),
    canonicalRequest:Buffer.from(JSON.stringify({to:'test@example.invalid',subject:'G6 closed',text:'G7'})),
    prepared:{recipientMac:'later',accountMac:'account',domainMac:'a'.repeat(64),expiresAt:new Date(Date.now()+600000)}}
  const admit=()=>accept(pool,{current:'1',get:()=>secret},grant,command)
  const ack=await admit()
  assert.equal(ack.state,'queued')
  const a=ack.messageId
  await q("INSERT INTO op.suppressions VALUES('g7','gate','later','offline')")
  const b=await insert()
  assert.equal(await count('op.signals'),2)
  assert.equal(await receive(randomUUID()),'ignored')
  assert.deepEqual(await Promise.all([publishWake(pool,identity,queue),publishWake(pool,identity,queue)]),['published','published'])
  const ids=[]
  await assert.rejects(queue.consume(async()=>{throw Error('interrupted')}),/interrupted/)
  while(await queue.consume(async id=>ids.push(id))){}
  assert.deepEqual(ids.sort(),[a,b].sort())
  assert.equal(await receive(b),'drained')
  assert.equal(await receive(b),'ignored')
  assert.equal(await receive(a),'ignored')
  assert.equal(await count('op.signals'),0)
  await insert()
  assert.equal(await publishWake(pool,identity,{publish:async()=>{throw Error('offline')}}),'retry')
  assert.equal(await publishWake(pool,identity,queue),'idle')
  await wait(30100)
  assert.equal(await publishWake(pool,identity,queue),'published')
  assert.equal(await queue.consume(receive),true)
  console.log('PASS reclaim after real 30s lease')
  await insert()
  assert.equal(await publishWake(pool,identity,{publish:async()=>{}}),'published')
  const result=await drainQueue(pool,pool,[identity])
  assert.equal(result.suppressed,1)
  const retry=await admit()
  assert.equal(retry.messageId,a)
  assert.equal(retry.deduplicated,true)
  assert.equal((await q("SELECT tokens FROM op.quota WHERE namespace_id='g7'")).rows[0].tokens.toString(),'9')
  console.log('PASS committed receipt and one debit after redelivery')
  assert.equal(await count("op.messages WHERE state='suppressed'"),4)
  assert.equal(await count('op.signals'),0)
  assert.equal(await count('op.attempts'),0)
  console.log('PASS rollback, competing publishers, interrupted consume, forged, reversed and duplicate IDs, outage, loss, fallback and four suppressed rows')
} finally {
  await pool.end()
  docker('rm','-f',cid)
  rmSync(dir,{recursive:true,force:true})
}
