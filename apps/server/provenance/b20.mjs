// Caller owns the protected development connection and the rollback transaction.
import {readFileSync} from 'node:fs'
import {ensure} from './operator.mjs'
import {bind} from '../src/transaction.ts'
import {claimBound,finishBound} from '../src/queue.ts'
import {eraseBound,purgeHistoryBound} from '../src/retention.ts'

async function owner(db,namespace){
  await db.query('SET LOCAL ROLE op_owner')
  await db.query("select set_config('op.namespace_id',$1,true)",[namespace])
}

// Replay only a separately authorized decision from an external ledger.
// Never clear a hold or accept a missing row as evidence of erasure.
export async function verifyRestoredErasure({db,one,step},namespace,messageId){
  step('B21 verify closed restoration target')
  await owner(db,namespace)
  const target=[namespace,messageId]
  const closed=await db.query(`update op.messages m set erase_requested=true
    where namespace_id=$1 and id=$2 and hold_owner is null and lease_until is null
      and state in ('failed','expired','suppressed','bounced','complained','delivered')
      and not exists (select from op.attempts a where a.namespace_id=m.namespace_id and a.message_id=m.id)
      and not exists (select from outpost_leases.tickets t where t.ns=m.namespace_id and t.msg=m.id and t.consumed_at is not null)
    returning erased_at is not null as erased`,target)
  ensure(closed.rowCount===1)
  step('B21 apply reviewed erasure twice')
  await bind(db,'retention',{namespace,actor:'op_retention'})
  ensure(await eraseBound(db,1,messageId)===(closed.rows[0].erased?0:1))
  ensure(await eraseBound(db,1,messageId)===0)
  await owner(db,namespace)
  const row=await one(`select snapshot='{"redacted":true}'::jsonb and erased_at is not null as erased
    from op.messages where namespace_id=$1 and id=$2`,target)
  ensure(row?.erased)
}

export async function checkQueueRetention(ctx,namespace,messageId){
  const {db,one,step}=ctx
  step('B20 stage development queue')
  await db.query('SAVEPOINT queue_retention')
  try{
    await db.query('RESET ROLE')
    await db.query('SET CONSTRAINTS ALL IMMEDIATE')
    await db.query('GRANT op_retention,op_worker TO neondb_owner WITH INHERIT FALSE, SET TRUE')
    if(!(await one("select exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='op' and p.proname='erase_batch') as installed")).installed){
      await db.query(readFileSync(new URL('../db/023.sql',import.meta.url),'utf8'))
    }
    step('B21 stage history retention')
    if(!(await one("select exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='op' and p.proname='purge_history') as installed")).installed){
      await db.query(readFileSync(new URL('../db/024.sql',import.meta.url),'utf8'))
    }
    const worker={namespace,actor:'op_worker'}
    step('B20 claim current due message')
    await bind(db,'worker',worker)
    const claim=await claimBound(db,worker)
    ensure(typeof claim==='object')
    claim.ticket.fill(0)
    ensure(claim.id===messageId)
    step('B20 cancel unconsumed reservation')
    await owner(db,namespace)
    const target=[namespace,messageId]
    const canceled=await db.query(`update op.messages m set state='failed',lease_until=null
      where namespace_id=$1 and id=$2 and state='sending'
        and exists (select from outpost_leases.tickets t where t.ns=m.namespace_id and t.msg=m.id
          and t.generation=m.generation and t.fence=m.fence and t.consumed_at is null)
      returning correlation`,target)
    ensure(canceled.rowCount===1)
    await db.query(`insert into op.audit(namespace_id,id,actor,reason,correlation)
      values($1,gen_random_uuid()::text,current_user,'operator_cancelled',$2)`,[namespace,claim.correlation])
    step('B20 reject stale completion')
    await bind(db,'worker',worker)
    ensure(!await finishBound(db,worker,claim,'held'))
    step('B21 check hold under real service owner')
    await owner(db,namespace)
    ensure((await db.query(`update op.messages set hold_owner=created_by_service::uuid,
      review_at=clock_timestamp()+interval '1 day',erase_requested=true
      where namespace_id=$1 and id=$2 and hold_owner is null and created_by_service is not null`,target)).rowCount===1)
    await bind(db,'retention',{namespace,actor:'op_retention'})
    ensure(await eraseBound(db,1,messageId)===0)
    await owner(db,namespace)
    ensure((await db.query(`update op.messages set hold_owner=null,review_at=null
      where namespace_id=$1 and id=$2 and hold_owner=created_by_service::uuid
        and erased_at is null and op.is_pq_envelope(snapshot)`,target)).rowCount===1)
    await verifyRestoredErasure(ctx,namespace,messageId)
    step('B21 preserve current history')
    await bind(db,'retention',{namespace,actor:'op_retention'})
    ensure(Object.values(await purgeHistoryBound(db,1)).every(count=>count===0))
  }finally{
    await db.query('ROLLBACK TO SAVEPOINT queue_retention')
    await db.query('RELEASE SAVEPOINT queue_retention')
  }
}
