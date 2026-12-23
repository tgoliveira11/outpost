// Operator-only replacement for the single expired pre-provider exercise.
// Require an independent negative check of the Broker ledger first.
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {drizzle} from 'drizzle-orm/node-postgres'
import {authSchema} from '@tgoliveira/secure-auth/drizzle/schema'
import {packageVersion} from '../src/secure-auth.ts'
const {createSecureAuth}=createRequire(import.meta.url)('@tgoliveira/secure-auth/next')
const check=x=>{if(!x)throw Error('Reconciliation required')}
export async function temporary(db){
  check(!process.env.VERCEL && db.ssl?.rejectUnauthorized && packageVersion()==='0.16.3')
  const q=async(s,a)=>(await db.query(s,a)).rows
  const [target]=await q("select current_setting('neon.project_id')||'/'||current_setting('neon.branch_id') as ref,current_database() as db,current_user as actor")
  check(target.actor==='neondb_owner' && target.db==='outpost_server' &&
    createHash('sha256').update(target.ref).digest('hex')==='cf0968e62c8d131d348a45f7a5446e3a673fda50b4968855949ccf8a2e69652e')
  const {apiKeyService}=await createSecureAuth({
    app:{name:'Outpost Server',slug:'outpost-server',baseUrl:'https://outpost-server.vercel.app'},
    auth:{},webauthn:{},admin:{enabled:false},apiKeys:{enabled:true},db:drizzle(db,{schema:authSchema})
  }).getServices()
  await q('BEGIN')
  try{
    const [s]=await q(`select service_id,revision from outpost_identity.services
      where namespace_id='outpost-showcase' and audience='outpost-showcase-mail'
      and enabled and environment='production' for update`)
    const rows=await q(`select m.id,m.correlation from op.messages m join outpost_leases.showcase l on l.msg=m.id
      join op.commands c on c.message_id=m.id and c.namespace_id=m.namespace_id
      where m.namespace_id='outpost-showcase' and m.state='sending' and l.manual
      and m.lease_until<now() and l.deadline<now() and l.reserved_at is null and l.closed_at is null
      and c.idempotency_key='showcase_validation_v1' and not exists(select from op.attempts a where a.message_id=m.id)
      and not exists(select from outpost_leases.showcase where manual and (reserved_at is not null or closed_at is not null))
      for update of m,l,c`)
    check(s && rows.length===1)
    const {id,correlation}=rows[0]
    await q("SET LOCAL ROLE op_owner")
    await q("SELECT set_config('op.namespace_id','outpost-showcase',true)")
    await q("update op.messages set state='expired',lease_until=null where namespace_id='outpost-showcase' and id=$1",[id])
    await q("update outpost_leases.showcase set closed_at=clock_timestamp() where msg=$1",[id])
    await q("update op.commands set idempotency_key='showcase_validation_v1_expired' where namespace_id='outpost-showcase' and message_id=$1 and idempotency_key='showcase_validation_v1'",[id])
    await q("insert into op.audit(namespace_id,id,actor,reason,correlation) values('outpost-showcase',gen_random_uuid()::text,'operator','showcase_validation_v1 expired before opening',$1)",[correlation])
    await q("update op.quota set tokens=tokens+1 where namespace_id='outpost-showcase' and bucket='send'")
    await q("RESET ROLE")
    const scopes=['messages:send']
    const {rawKey,apiKey}=await apiKeyService.createKey({name:'Showcase operator validation',scopes,expiryDays:3/1440})
    check((await apiKeyService.validateKey(rawKey))?.keyId===apiKey.id)
    await q("insert into outpost_identity.bindings values($1,$2,$3,$4,clock_timestamp()+interval '3 minutes',null)",[apiKey.id,s.service_id,s.revision,scopes])
    check((await db.query('COMMIT')).command==='COMMIT')
    return {rawKey,keyId:apiKey.id}
  }catch(e){await q('ROLLBACK');throw e}
}
