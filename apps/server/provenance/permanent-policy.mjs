// Approved G2 exercise only. Protected input through operator.mjs. No transport.
import {createHmac,randomBytes,randomUUID} from 'node:crypto'
import {ensure,operator} from './operator.mjs'
import {reservePolicy,requestPolicy} from '../src/message-policy.ts'
import {sealMessage,serverSealer} from '../src/seal.mjs'

const ns='outpost-g2-policy', sender='server@mail.tgoliveira11.tech'
const revision=Number(process.argv[2])
ensure([4,5,6].includes(revision))
await operator('main',async({db,one,email,step})=>{
  step('public pin')
  serverSealer()
  const id=randomUUID(),correlation=randomUUID()
  const secret=randomBytes(32)
  const mac=()=>createHmac('sha256',randomBytes(32)).update(email).digest('hex')
  const bytes=Buffer.from(JSON.stringify({from:sender,to:email,
    subject:'Outpost Service Vault policy confirmation',
    text:'This message records the G2 policy verification for revision '+revision+'. No delivery is requested.'}))
  const snapshot=await sealMessage(ns,id,bytes)
  bytes.fill(0)
  const scope=()=>db.query("select set_config('op.namespace_id',$1,true)",[ns])
  const event=reason=>db.query("insert into op.audit(namespace_id,id,actor,reason,correlation) values($1,$2,'g2-owner',$3,$4)",
    [ns,randomUUID(),reason,correlation])
  try{
    step('owner and exercise limit')
    await db.query('BEGIN')
    await db.query("select pg_advisory_xact_lock(hashtext('outpost-g2-policy'))")
    ensure((await one("select count(*) n from public.users where email=$1 and status='active' and email_verified_at is not null",[email])).n==='1')
    const count=await one("select count(*) n,count(*) filter(where state<>'expired') active from op.messages where namespace_id=$1",[ns])
    ensure(+count.n===revision-4&&count.active==='0')
    step('isolation')
    await db.query("insert into op.accounts values('resend','tgoliveira11','production') on conflict do nothing")
    await db.query("insert into op.namespaces values($1,'tgoliveira11',$1,'production') on conflict do nothing",[ns])
    await db.query("insert into op.bindings values($1,'resend','tgoliveira11','production') on conflict do nothing",[ns])
    await scope()
    step('encrypted confirmation')
    await db.query('SET LOCAL ROLE op_owner')
    await db.query(`insert into op.messages(namespace_id,id,provider,account,purpose,snapshot,
      recipient_mac,account_mac,policy_revision,sender,lane,state,expires_at,correlation)
      values($1,$2,'resend','tgoliveira11','service-vault-confirmation',$3,$4,$5,$6,$7,
        'policy-only','queued',clock_timestamp()+interval '90 seconds',$8)`,
      [ns,id,snapshot,mac(),mac(),'g2-'+revision,sender,correlation])
    ensure(!await one('select from op.due() where namespace_id=$1',[ns]))
    step('policy claim')
    await reservePolicy(db,id,secret)
    await event('G2 policy reservation')
    await db.query('COMMIT')
  }catch(e){await db.query('ROLLBACK');throw e}

  try{
    step('permanent policy')
    const request=()=>requestPolicy(secret)
    const response=await request()
    console.log('Server HTTP',response.status)
    ensure(response.status===200)
    const result=await response.json()
    ensure(result.revision===revision && result.authorized===(revision===5) && result.delivery===false)
    ensure(result.exactReplay==='denied'&&result.freshNonce==='denied')
    step('ticket replay')
    ensure((await request()).status===403)
    console.log('PASS permanent decision and three replay denials',revision,result.authorized)
  }finally{
    secret.fill(0)
    await db.query('BEGIN')
    await scope()
    await db.query('SET LOCAL ROLE op_owner')
    const closed=await db.query("update op.messages set state='expired',lease_until=null where namespace_id=$1 and id=$2 and lane='policy-only' returning id",[ns,id])
    await event('G2 policy exercise closed')
    await db.query('COMMIT')
    ensure(closed.rowCount===1)
    console.log('PASS closed')
  }
})
