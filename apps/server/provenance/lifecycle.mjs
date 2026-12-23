// Development-only operator exercise. Accept one protected JSON line on stdin.
// Never print connection errors, token material, bindings or identifiers.
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import pg from 'pg'
import {drizzle} from 'drizzle-orm/node-postgres'
import {authSchema} from '@tgoliveira/secure-auth/drizzle/schema'
import {activationApproved,packageVersion} from '../src/secure-auth.ts'
const {createSecureAuth}=createRequire(import.meta.url)('@tgoliveira/secure-auth/next')
const origin='https://outpost-server.vercel.app'
const scope=['metrics:read']
const ensure=value=>{if(!value)throw Error('check failed')}
let stage='target'
const clients=[], issued=[], times=[]
const one=async(c,q,args)=>(await c.query(q,args)).rows[0]
async function exercise({url,development,project}){
  ensure(!activationApproved() && packageVersion()==='0.16.1')
  const u=new URL(url)
  ensure(u.hostname.endsWith('.neon.tech') && u.pathname==='/outpost_server' &&
    u.search==='?sslmode=verify-full' && u.username==='neondb_owner')
  for(let i=0;i<2;i++){
    const c=new pg.Client({connectionString:url,connectionTimeoutMillis:10000,statement_timeout:7000})
    c.on('error',()=>{process.exitCode=1})
    clients.push(c)
    await c.connect()
    const t=await one(c,`select current_setting('neon.branch_id') as branch,
      current_setting('neon.project_id') as project, current_database() as db`)
    const target=createHash('sha256').update(t.project+'/'+t.branch).digest('hex')
    // Only the reviewed development compute may issue operator credentials.
    ensure(target==='c861c99861c55165757d235b3f8b6ec869faa32c13220f8245046464d47bf13d')
    ensure(t.branch===development && t.project===project && t.db==='outpost_server')
  }
  const [issuer,reader]=clients
  const service=async c=>(await createSecureAuth({
    app:{name:'Outpost Server',slug:'outpost-server',baseUrl:origin},
    auth:{},webauthn:{},admin:{enabled:false},apiKeys:{enabled:true},
    db:drizzle(c,{schema:authSchema})
  }).getServices()).apiKeyService
  const keys=await service(issuer), verifier=await service(reader)
  ensure(keys.isEnabled() && verifier.isEnabled())
  const verify=async(k,active)=>{
    const start=performance.now()
    const result=await verifier.validateKey(k.rawKey)
    const ms=Math.round(performance.now()-start)
    if(active){
      ensure(result?.keyId===k.apiKey.id && result.scopes.join()===scope.join())
      times.push(ms)
    }else ensure(result===null)
  }
  const resolve=async(k,aud=origin,scopes=scope)=>one(reader,
    'select service_id from outpost_identity.resolve($1,$2,$3)',[k.apiKey.id,aud,scopes])
  // Automated operator revocation has no human admin ID. No fabricated user
  // or invocation of the published human-only revokeKey method.
  async function retire(c,id){
    await c.query('update public.api_keys set revoked_at=clock_timestamp() where id=$1 and revoked_at is null',[id])
    await c.query('update outpost_identity.bindings set revoked_at=clock_timestamp() where key_id=$1 and revoked_at is null',[id])
  }
  let account
  try{
    stage='service'
    account=await one(issuer,`insert into outpost_identity.services
      values(gen_random_uuid(),'outpost-server','tgoliveira11','outpost-server','development',$1,
        gen_random_uuid(),true,clock_timestamp()+interval '5 minutes') returning service_id,revision`,[origin])
    async function issue(seconds){
      const key=await keys.createKey({name:'Outpost Server development readiness',scopes:scope,expiryDays:seconds===12?30/86400:5/1440})
      issued.push(key.apiKey.id)
      await verify(key,true)
      ensure(!await resolve(key))
      await issuer.query(`insert into outpost_identity.bindings(key_id,service_id,revision,scopes,expires_at)
        values($1,$2,$3,$4,clock_timestamp()+make_interval(secs=>$5))`,
        [key.apiKey.id,account.service_id,account.revision,scope,seconds])
      ensure((await resolve(key))?.service_id===account.service_id)
      ensure((await one(issuer,'select last_used_at is not null as used from public.api_keys where id=$1',[key.apiKey.id])).used)
      return key
    }
    stage='issue'
    const first=await issue(120)
    stage='binding'
    ensure(!await resolve(first,'https://outpost.tgoliveira11.tech'))
    ensure(!await resolve(first,origin,['messages:send']))
    stage='rotate'
    const next=await issue(12)
    await verify(first,true)
    stage='concurrent revocation'
    const {pid}=await one(issuer,'select pg_backend_pid() as pid')
    await reader.query('BEGIN')
    ensure(await resolve(first))
    const revoke=issuer.query('update public.api_keys set revoked_at=clock_timestamp() where id=$1 and revoked_at is null',[first.apiKey.id]).then(r=>r.rowCount,()=>0)
    try{
      let blocked=false
      for(let i=0;i<10&&!blocked;i++){
        blocked=(await one(reader,'select pg_backend_pid()=any(pg_blocking_pids($1)) as blocked',[pid])).blocked
      }
      stage='observe lock'
      ensure(blocked)
    }finally{await reader.query('COMMIT')}
    stage='commit revocation'
    ensure(await revoke===1)
    await verify(first,false)
    ensure(!await resolve(first))
    await verify(next,true)
    ensure(await resolve(next))
    stage='expiry'
    const {ms}=await one(issuer,'select extract(epoch from expires_at-clock_timestamp())*1000 as ms from outpost_identity.bindings where key_id=$1',[next.apiKey.id])
    ensure(+ms>0 && +ms<=12000)
    await delay(Math.ceil(+ms)+30)
    ensure(!await resolve(next))
    await verify(next,true)
    stage='credential expiry'
    const remaining=next.apiKey.expiresAt.getTime()-Date.now()
    ensure(remaining>0 && remaining<30000)
    await delay(remaining+100)
    await verify(next,false)
    stage='final revocation'
    await retire(issuer,next.apiKey.id)
    await verify(next,false)
  }finally{
    await reader.query('ROLLBACK').catch(()=>{})
    for(const id of issued)await retire(issuer,id)
    if(account)await issuer.query('update outpost_identity.services set enabled=false where service_id=$1',[account.service_id])
  }
  stage='cleanup'
  const row=await one(issuer,`select count(*) as retired from public.api_keys k join outpost_identity.bindings b on k.id=b.key_id
    join outpost_identity.services s on s.service_id=b.service_id
    where k.id=any($1::uuid[]) and k.revoked_at is not null and b.revoked_at is not null and not s.enabled`,[issued])
  ensure(+row.retired===2)
  console.log('PASS issuance, touch, binding, scope and audience mismatch, overlap, lock, revocation, binding and credential expiry, retirement')
  console.log('Observed valid verification times in ms',times.join(','))
}
console.log('READY')
const lines=createInterface({input:process.stdin,terminal:false})
try{
  const {value}=await lines[Symbol.asyncIterator]().next()
  lines.close()
  process.stdin.pause()
  await exercise(JSON.parse(value))
}catch(e){
  console.error('Failed',stage,/^[0-9A-Z]{5}$/.test(e.code)?e.code:'check')
  process.exitCode=1
}finally{
  await Promise.allSettled(clients.map(c=>c.end()))
}
