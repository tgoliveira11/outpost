// Single approved production exercise. Run only with protected stdin, Node 26.
// No provider, opener, permanent Worker login or time simulation.
import {createHmac,randomBytes,randomUUID} from 'node:crypto'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import pg from 'pg'
import {ensure,operator} from './operator.mjs'
import {sealMessage,serverSealer} from '../src/seal.mjs'
import {transaction} from '../src/transaction.ts'
import {finish,processOne} from '../src/queue.ts'

const ns='outpost-g2-queue',identity={namespace:ns,actor:'op_worker'}
const role='outpost_g2_queue_check'
const purposes=['queue-opt-out','queue-reservation-recovery','queue-decision-recovery']
const sender='server@mail.tgoliveira11.tech'
const worker=(pool,fn)=>transaction(pool,'worker',identity,fn)

async function interrupt(connectionString,phase,expected) {
  const child=fork(new URL('./queue-child.mjs',import.meta.url),[],{
    env:{PATH:process.env.PATH},execArgv:[],stdio:['ignore','ignore','ignore','ipc']
  })
  const exited=once(child,'exit')
  try {
    const reply=once(child,'message',{signal:AbortSignal.timeout(72000)})
    child.send({connectionString,identity,phase})
    const [{lease,error}]=await reply
    if(error)throw Object.assign(Error('Interrupted'),{code:error})
    ensure(lease?.id===expected && lease.namespace===ns)
    child.kill('SIGKILL')
    ensure((await exited)[1]==='SIGKILL')
    return lease
  } finally {
    if(child.exitCode===null && child.signalCode===null)child.kill('SIGKILL')
    await exited
  }
}

await operator('main',async({db,one,email,step})=>{
  step('target')
  serverSealer()
  const u=new URL('postgresql://'+db.host+':'+db.port+'/outpost_server?sslmode=verify-full')
  ensure(u.hostname.endsWith('.neon.tech') && u.port==='5432')
  u.username=role
  u.password=randomBytes(32).toString('hex')
  const key=randomBytes(32)
  const match=domain=>createHmac('sha256',key).update(JSON.stringify([domain,email.toLowerCase()])).digest('hex')
  const recipient=match(ns),account=match('resend/tgoliveira11')
  const optedOut=match(ns)
  key.fill(0)
  const ids=purposes.map(()=>randomUUID())
  let created=false,staged=false,pool
  const rollback=()=>db.query('ROLLBACK')
  try {
    step('short login')
    await db.query('BEGIN')
    ensure((await one("select count(*) n from public.users where email=$1 and status='active' and email_verified_at is not null",[email])).n==='1')
    ensure(!await one('select from op.namespaces where namespace_id=$1',[ns]))
    await db.query("select set_config('outpost.transient_password',$1,true)",[u.password])
    await db.query(`DO $role$ BEGIN
      EXECUTE format('CREATE ROLE outpost_g2_queue_check LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 4 PASSWORD %L VALID UNTIL %L',
        current_setting('outpost.transient_password'),clock_timestamp()+interval '10 minutes');
      END $role$`)
    await db.query('GRANT CONNECT ON DATABASE outpost_server TO outpost_g2_queue_check')
    await db.query('GRANT op_worker TO outpost_g2_queue_check WITH INHERIT FALSE, SET TRUE')
    await db.query('COMMIT')
    created=true
    pool=new pg.Pool({connectionString:u.href,max:2,connectionTimeoutMillis:10000,statement_timeout:12000})
    pool.on('error',()=>{process.exitCode=1})
    step('restricted pool')
    const {rows:[access]}=await pool.query(`select current_user=$1 as expected,
      not has_schema_privilege('op','USAGE') and not has_table_privilege((select c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='users'),'SELECT')
      and not has_database_privilege('outpost_showcase','CONNECT')
      and not has_database_privilege('outpost_vault','CONNECT') as restricted`,[role])
    ensure(access.expected && access.restricted)
    await worker(pool,async c=>{
      const {rows:[r]}=await c.query(`select current_user='op_worker' and session_user=$1
        and op.scope()=$2 and not has_table_privilege((select c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='outpost_leases' and c.relname='tickets'),'SELECT') as ok`,[role,ns])
      ensure(r.ok)
    })
    ensure(await processOne(pool,identity)==='idle')
    console.log('PASS isolated worker login and empty queue')

    step('sealed ordinary confirmations')
    await db.query('BEGIN')
    await db.query("insert into op.namespaces values($1,'tgoliveira11',$1,'production')",[ns])
    await db.query("insert into op.bindings values($1,'resend','tgoliveira11','production')",[ns])
    await db.query("select set_config('op.namespace_id',$1,true)",[ns])
    await db.query('SET LOCAL ROLE op_owner')
    for(const [i,id] of ids.entries()){
      const clear=Buffer.from(JSON.stringify({to:email,from:sender,subject:'Outpost queue verification',
        text:'G2 production verification for '+purposes[i]+'. No delivery is requested.'}))
      const snapshot=await sealMessage(ns,id,clear)
      clear.fill(0)
      const correlation=randomUUID()
      await db.query(`insert into op.messages(namespace_id,id,provider,account,purpose,snapshot,
        recipient_mac,account_mac,policy_revision,sender,lane,state,due_at,expires_at,correlation)
        values($1,$2,'resend','tgoliveira11',$3,$4,$5,$6,'g2-queue',$7,'standard','queued',
          clock_timestamp(),clock_timestamp()+interval '7 minutes',$8)`,
        [ns,id,purposes[i],snapshot,recipient,account,sender,correlation])
      await db.query("insert into op.audit(namespace_id,id,actor,reason,correlation) values($1,$2,'g2-owner','queue confirmation',$3)",[ns,randomUUID(),correlation])
    }
    await db.query('insert into op.suppressions values($1,$2,$3,$4)',[ns,purposes[0],optedOut, 'owner opt-out'])
    await db.query('COMMIT')
    staged=true
    step('suppression')
    await worker(pool,async c=>{
      ensure((await c.query("select id from op.messages where namespace_id=op.scope() for update")).rowCount===3)
      ensure(await processOne(pool,identity)==='idle')
    })
    ensure(await processOne(pool,identity)==='suppressed')
    ensure((await one("select state from op.messages where namespace_id=$1 and id=$2",[ns,ids[0]])).state==='suppressed')
    console.log('PASS competing locks and purpose suppression')
    step('interrupt before decision')
    const before=await interrupt(u.href,'before',ids[1])
    console.log('PASS process stopped after reservation')
    step('interrupt after decision')
    const after=await interrupt(u.href,'after',ids[2])
    console.log('PASS process stopped after real denial')
    step('live leases')
    ensure(await processOne(pool,identity)==='idle')
    const {remaining}=await one(`select ceil(extract(epoch from max(lease_until)-clock_timestamp())*1000)::int remaining
      from op.messages where namespace_id=$1 and state='sending'`,[ns])
    ensure(remaining>0 && remaining<=85000)
    console.log('WAIT real lease expiry')
    await wait(remaining+300)
    step('fenced completion')
    ensure(!await finish(pool,identity,after,'denied'))
    step('recover')
    const decisions=[await processOne(pool,identity),await processOne(pool,identity)]
    ensure(decisions.includes('held') && decisions.includes('requeued'))
    console.log('PASS unused requeued and consumed held')
    step('replacement decision')
    ensure(await processOne(pool,identity)==='denied')
    ensure(!await finish(pool,identity,before,'denied'))
    ensure(await processOne(pool,identity)==='idle')
    const rows=(await db.query(`select m.id,m.state,m.fence,
      (select count(*) from outpost_leases.tickets t where t.ns=m.namespace_id and t.msg=m.id) issued,
      (select count(consumed_at) from outpost_leases.tickets t where t.ns=m.namespace_id and t.msg=m.id) used
      from op.messages m where namespace_id=$1`,[ns])).rows
    ensure(rows.length===3)
    for(const [i,id] of ids.entries()){
      const r=rows.find(m=>m.id===id)
      ensure(r.state===['suppressed','failed','failed'][i] && +r.fence===[0,2,1][i] &&
        +r.issued===[0,2,1][i] && +r.used===[0,1,1][i])
    }
    console.log('PASS stale writes rejected and restricted queue drained')
  }finally{
    await rollback().catch(()=>{})
    if(pool)await pool.end()
    try{
      if(created){
        await db.query('BEGIN')
        await db.query('REVOKE op_worker FROM outpost_g2_queue_check')
        await db.query('REVOKE CONNECT ON DATABASE outpost_server FROM outpost_g2_queue_check')
        await db.query('DROP ROLE outpost_g2_queue_check')
        await db.query('COMMIT')
        console.log('PASS temporary role removed')
      }
    }finally{
      await rollback().catch(()=>{})
      if(staged){
        await db.query('BEGIN')
        await db.query("select set_config('op.namespace_id',$1,true)",[ns])
        await db.query('SET LOCAL ROLE op_owner')
        const closed=await db.query(`update op.messages set expires_at=least(expires_at,clock_timestamp()),
          state=case when state in ('sending','queued') then 'expired' else state end,lease_until=null
          where namespace_id=$1 and id=any($2::text[]) returning correlation`,[ns,ids])
        for(const row of closed.rows)await db.query("insert into op.audit(namespace_id,id,actor,reason,correlation) values($1,$2,'g2-owner','queue exercise closed',$3)",[ns,randomUUID(),row.correlation])
        await db.query('COMMIT')
        ensure(closed.rowCount===3)
        console.log('PASS confirmations closed')
      }
    }
  }
})
