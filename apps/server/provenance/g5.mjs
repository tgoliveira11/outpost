// Development operator. Only a reviewed disposable child with no active issuers.
import pg from 'pg'
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {generateKeyPairSync,createHash,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {notice} from '../templates/notice.mjs'
import {validateManifest,manifestDigest,renderIsolated} from '../src/renderer.ts'
import {sealMessage,messageContext} from '../src/seal.mjs'
import {MlKem768OpenEncryptor} from '@tgoliveira/outpost/adapters'
import {activationApproved} from '../src/activation.mjs'

const hashes=['8ed14bb45cadb3dc93257afff5cd3dcfe7876a94','4166ed2998696c214d407cf4b8ce8477d06b450e']
const variants=hashes.map(commit=>{
  const source=JSON.parse(execFileSync('git',['show',commit+':apps/server/templates/gate-closed.json']))
  return ['en','pt-BR'].map(locale=>{
    const data=notice(source,commit,locale)
    return validateManifest({...data,digest:manifestDigest(data)})
  })
})
const [first,second]=variants
const variables={gate:'G4',next:'G5'}
const name=first[0].id
const input=createInterface({input:process.stdin,terminal:false})
let phase='input',ns
const clients=[]
console.log('READY')
try{
  const {url,email}=JSON.parse((await input[Symbol.asyncIterator]().next()).value)
  input.close()
  process.stdin.pause()
  const u=new URL(url)
  assert(!activationApproved()&&!process.env.VERCEL&&process.env.NODE_ENV!=='production')
  assert(u.protocol==='postgresql:'&&u.hostname.endsWith('.neon.tech')&&u.username==='neondb_owner'&&
    u.pathname==='/outpost_server'&&u.search==='?sslmode=verify-full'&&typeof email==='string'&&email.includes('@'))
  phase='pin'
  for(let i=0;i<2;i++){
    const c=new pg.Client({connectionString:url,connectionTimeoutMillis:10000,statement_timeout:12000})
    clients.push(c)
    await c.connect()
    const {ref}=(await c.query("select current_setting('neon.project_id')||'/'||current_setting('neon.branch_id') ref")).rows[0]
    assert.equal(createHash('sha256').update(ref).digest('hex'),'20b66e5c07a8b34c237ea3527c442a7dd28a18d98d02b92aa272cfee55a891f0')
  }
  const [db,other]=clients
  const one=async(q,args)=>(await db.query(q,args)).rows[0]
  const scopes=await db.query('select distinct namespace_id,tenant_id,application_id,environment from outpost_identity.services')
  assert.equal(scopes.rowCount,1)
  const {namespace_id,tenant_id,application_id,environment}=scopes.rows[0]
  ns=namespace_id
  assert.equal(environment,'development')
  assert(!await one('select 1 from outpost_identity.services where enabled'))
  const owner=async c=>{
    await c.query('SET LOCAL ROLE op_owner')
    await c.query("select set_config('op.namespace_id',$1,true),set_config('op.actor',session_user,true)",[ns])
  }
  const tx=async(c,work)=>{
    await c.query('BEGIN')
    try{
      await owner(c)
      const value=await work()
      assert.equal((await c.query('COMMIT')).command,'COMMIT')
      return value
    }catch(e){await c.query('ROLLBACK');throw e}
  }
  if(!(await one("select exists(select from pg_roles where rolname='op_template_ci') installed")).installed){
    await db.query('BEGIN')
    for(const n of ['022','023','024','025','026','027','028']){
      phase='migration '+n
      await db.query(readFileSync(new URL('../db/'+n+'.sql',import.meta.url),'utf8'))
    }
    await owner(db)
    await db.query('insert into op.namespaces values($1,$2,$3,$4)',[ns,tenant_id,application_id,environment])
    assert.equal((await db.query('COMMIT')).command,'COMMIT')
  }
  phase='registry'
  const store=(c,m)=>tx(c,async()=> (await c.query(
    'select op.store_variant($1,$2,$3,false) inserted',[m,['en','pt-BR'],'git:'+m.commit])).rows[0].inserted)
  const promote=(v,expected)=>tx(db,async()=> (await one('select op.lock_release($1,$2,$3,true) revision',[name,v,expected])).revision)
  const resolve=m=>tx(db,async()=> (await one('select op.read_variant($1,$2,$3,$4,true) artifact',[name,m.version,m.locale,m.digest])).artifact)
  const restrict=(v,state)=>tx(db,()=>db.query('select op.restrict_release($1,$2,$3)',[name,v,state]))
  const pair=await Promise.all([store(db,first[0]),store(other,first[0])])
  console.log('OBSERVED inserted',pair.filter(Boolean).length)
  assert.equal(pair.filter(Boolean).length,1)
  phase='incomplete'
  await assert.rejects(promote(1,null),{code:'PZ409'})
  await store(db,first[1])
  phase='first lock'
  const a=await promote(1,null)
  for(const m of second)await store(db,m)
  phase='second lock'
  const b=await promote(2,a)
  await assert.rejects(promote(1,a),{code:'PZ409'})
  phase='rollback'
  const previous=await promote(1,b)
  assert.deepEqual(await resolve(first[0]),first[0])
  await promote(2,previous)
  console.log('PASS publication race, incomplete locale, stale lock and rollback')
  phase='seal'
  const {publicKey,privateKey}=generateKeyPairSync('ml-kem-768')
  process.env.OUTPOST_KEY_CONTEXT='development'
  process.env.OUTPOST_MLKEM_PUBLIC_V1=publicKey.export({type:'spki',format:'der'}).toString('base64')
  await db.query('create temporary table gate_snapshots(id uuid primary key, envelope jsonb not null)')
  const ids=[]
  for(const m of second){
    const resolved=await resolve(m)
    assert.deepEqual(resolved,m)
    const rendered=await renderIsolated(resolved,variables)
    assert(rendered.subject.includes('G4')&&rendered.text.includes('G5')&&rendered.html.includes('<strong>G4</strong>'))
    await assert.rejects(renderIsolated(resolved,{gate:'G4'}),/unprocessable/)
    const id=randomUUID()
    const data=Buffer.from(JSON.stringify({to:email,...rendered,template:{id:name,version:m.version,locale:m.locale,digest:m.digest}}))
    const envelope=await sealMessage(ns,id,data)
    await db.query('insert into gate_snapshots values($1,$2)',[id,envelope])
    ids.push({id,data})
  }
  phase='lifecycle'
  await restrict(2,'deprecated')
  assert.deepEqual(await resolve(second[0]),second[0])
  await restrict(2,'quarantined')
  assert.equal(await resolve(second[0]),null)
  phase='readback'
  for(const {id,data} of ids){
    const {envelope}=await one('select envelope from gate_snapshots where id=$1',[id])
    assert(!JSON.stringify(envelope).includes(email))
    const opener=new MlKem768OpenEncryptor([{keyId:envelope.keyId,privateKey}])
    assert(Buffer.from(await opener.open(envelope,messageContext(ns,id)),'base64').equals(data))
    data.fill(0)
  }
  console.log('PASS two locales, missing variable refusal, deprecation, quarantine and sealed byte readback')
}catch(e){
  console.error('Failed',phase,/^[A-Z0-9]{5}$/.test(e.code)?e.code:'check',e.position??'')
  process.exitCode=1
}finally{
  input.close()
  process.stdin.pause()
  await Promise.allSettled(clients.map(c=>c.end()))
}
