// Development lifecycle observation only. No provider, load generator or COMMIT path.
import {readFileSync} from 'node:fs'
import {storeUsage} from '../src/usage-store.ts'
import {performance, monitorEventLoopDelay} from 'node:perf_hooks'
import {ensure,operator,origin} from './operator.mjs'
import {createUsageWindow} from '../src/usage.ts'

await operator('development',async ({db,one,keys,step})=>{
  const usage=createUsageWindow(), readings=[], ids=[], samples=[]
  const loop=monitorEventLoopDelay({resolution:10})
  const scope=['metrics:read']
  const counts=()=>one(`select (select count(*) from public.api_keys) as keys,
    (select count(*) from outpost_identity.services) as services,
    (select count(*) from outpost_identity.bindings) as bindings`)
  const before=await counts()
  await db.query('BEGIN')
  try {
    step('B15 telemetry migration')
    await db.query(readFileSync(new URL('../db/022.sql',import.meta.url),'utf8'))
    await db.query('GRANT op_identity TO neondb_owner WITH INHERIT FALSE, SET TRUE')
    step('B15 development authority')
    const account=await one(`insert into outpost_identity.services
      values(gen_random_uuid(),'outpost-server','tgoliveira11','outpost-server','development',$1,
      gen_random_uuid(),true,clock_timestamp()+interval '5 minutes') returning service_id,revision`,[origin])
    async function issue() {
      const key=await keys.createKey({name:'Outpost Server development usage',scopes:scope,expiryDays:5/1440})
      ids.push(key.apiKey.id)
      await db.query(`insert into outpost_identity.bindings(key_id,service_id,revision,scopes,expires_at)
        values($1,$2,$3,$4,clock_timestamp()+interval '5 minutes')`,
        [key.apiKey.id,account.service_id,account.revision,scope])
      return key
    }
    async function retire(id) {
      for(const [table,column] of [['public.api_keys','id'],['outpost_identity.bindings','key_id']]){
        const result=await db.query('update '+table+' set revoked_at=clock_timestamp() where '+column+'=$1 and revoked_at is null',[id])
        ensure(result.rowCount===1)
      }
    }
    async function check(key,expected) {
      const id=key.apiKey.id
      const touch=()=>one('select ctid::text as tuple,last_used_at from public.api_keys where id=$1',[id])
      const prior=await touch()
      const cpu=process.cpuUsage(), started=performance.now()
      const verified=await keys.validateKey(key.rawKey)
      const ms=performance.now()-started
      const elapsed=process.cpuUsage(cpu)
      const current=await touch()
      const changed=prior.tuple!==current.tuple
      const bound=await one('select *,clock_timestamp() as observed_at from outpost_identity.resolve($1,$2,$3)',[id,origin,scope])
      if(expected){
        ensure(verified?.keyId===id && verified.scopes.join()===scope.join())
        ensure(bound?.service_id===account.service_id && bound.revision===account.revision)
        ensure(changed && current.last_used_at instanceof Date)
        const stamp=bound.observed_at.getTime()
        samples.push({id,stamp})
        usage.record(id,stamp)
      }else{
        ensure(!verified && !bound && !changed)
      }
      readings.push({accepted:expected,tupleChanged:changed,wallMs:Math.round(ms),cpuMs:Math.round((elapsed.user+elapsed.system)/1000)})
    }
    loop.enable()
    step('B15 first credential')
    const original=await issue()
    await check(original,true)
    step('B15 replacement overlap')
    const replacement=await issue()
    await check(replacement,true)
    await check(original,true)
    step('B15 retire original')
    await retire(original.apiKey.id)
    await check(original,false)
    await check(replacement,true)
    step('B15 retire replacement')
    await retire(replacement.apiKey.id)
    await check(replacement,false)
    step('B15 usage merge')
    // Reconcile actual observed timestamps in reverse order to check monotonicity.
    for(const {id,stamp} of samples.toReversed()) usage.record(id,stamp)
    const batch=usage.drain(true)
    ensure(usage.size===0 && usage.drain(true).length===0)
    const groups=Map.groupBy(samples,s=>s.id+':'+Math.floor(s.stamp/60000))
    ensure(groups.size===batch.length)
    for(const b of batch){
      const observed=groups.get(b.keyId+':'+b.minuteMs/60000)
      ensure(observed && Math.max(...observed.map(s=>s.stamp))===b.lastUsedAtMs)
    }
    step('B15 restricted write and late arrivals')
    await storeUsage(db,batch)
    await storeUsage(db,batch)
    for(const {id,stamp} of samples.toReversed()){
      await storeUsage(db,[{keyId:id,lastUsedAtMs:stamp}])
    }
    ensure(!(await one("select has_table_privilege('outpost_identity.usage_minutes','SELECT,INSERT,UPDATE,DELETE') as direct")).direct)
    await db.query('RESET ROLE')
    const {rows}=await db.query('select * from outpost_identity.usage_minutes')
    ensure(rows.length===batch.length && batch.every(b=>rows.some(r=>r.key_id===b.keyId &&
      r.minute_at.getTime()===b.minuteMs && r.last_used_at.getTime()===b.lastUsedAtMs)))
  }finally{
    loop.disable()
    await db.query('ROLLBACK')
  }
  step('B15 rollback')
  ensure(!await one('select 1 from public.api_keys where id=any($1::uuid[])',[ids]))
  ensure((await one("select to_regclass('outpost_identity.usage_minutes') is null and not pg_has_role('op_identity','SET') as clean")).clean)
  const after=await counts()
  ensure(JSON.stringify(before)===JSON.stringify(after))
  console.log('PASS B15 lifecycle', JSON.stringify({before,after,readings,
    validSamples:samples.length,minuteBuckets:new Set(samples.map(s=>s.id+':'+Math.floor(s.stamp/60000))).size,
    loopMaxMs:Math.round(loop.max/1e6)}))
})
