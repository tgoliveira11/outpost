// Operator library. Requires a dedicated connected TLS pg.Client, never a pool.
// The caller must confirm sender verification, recovery, passkey authorization
// and suppression reconciliation before invocation. Never print the return value.
import {createHash,createHmac} from 'node:crypto'
import {createRequire} from 'node:module'
import {drizzle} from 'drizzle-orm/node-postgres'
import {authSchema} from '@tgoliveira/secure-auth/drizzle/schema'
import {packageVersion} from '../src/secure-auth.ts'
const {createSecureAuth}=createRequire(import.meta.url)('@tgoliveira/secure-auth/next')
const main='cf0968e62c8d131d348a45f7a5446e3a673fda50b4968855949ccf8a2e69652e'
const ns='outpost-showcase',audience='outpost-showcase-mail',scopes=['messages:send']
const ensure=value=>{if(!value) throw Error('Showcase setup denied')}

export async function provisionShowcase(db,{admin,recipientKey}){
  ensure(!process.env.VERCEL && packageVersion()==='0.16.2' && db.ssl && db.ssl.rejectUnauthorized!==false)
  ensure(typeof admin==='string' && /^[^@\s,;<>]+@[^@\s,;<>]+$/.test(admin) && admin===admin.toLowerCase())
  const bytes=Buffer.isBuffer(recipientKey)?recipientKey:Buffer.from(recipientKey,'base64')
  ensure(bytes.length===32)
  const recipientMac=createHmac('sha256',bytes).update('recipient\0'+admin).digest('hex')
  const one=async(q,args)=>(await db.query(q,args)).rows[0]
  await db.query('BEGIN')
  try{
    const row=await one(`SELECT current_setting('neon.project_id')||'/'||current_setting('neon.branch_id') AS ref,
      current_database()='outpost_server' AND current_user='neondb_owner' AND
      to_regprocedure('op.recover_policy()') IS NOT NULL AS trusted`)
    ensure(row.trusted&&createHash('sha256').update(row.ref).digest('hex')===main)
    const {apiKeyService}=await createSecureAuth({
      app:{name:'Outpost Server',slug:'outpost-server',baseUrl:'https://outpost-server.vercel.app'},
      auth:{},webauthn:{},admin:{enabled:false},apiKeys:{enabled:true},db:drizzle(db,{schema:authSchema})
    }).getServices()
    const expiresAt=new Date(Date.now()+29*86400000)
    const {rawKey,apiKey}=await apiKeyService.createKey({name:'Showcase identity mail',scopes,expiryDays:30})
    ensure((await apiKeyService.validateKey(rawKey))?.keyId===apiKey.id)
    ensure(/^sa_[\w-]{32}$/.test(rawKey))
    const {service_id:serviceId,revision}=await one(
      "insert into outpost_identity.services values(gen_random_uuid(),$1,'tgoliveira11',$1,'production',$2,gen_random_uuid(),true,$3) returning service_id,revision",
      [ns,audience,expiresAt])
    await db.query('insert into outpost_identity.bindings values($1,$2,$3,$4,$5,null)',[apiKey.id,serviceId,revision,scopes,expiresAt])
    ensure((await one('select service_id from outpost_identity.resolve($1,$2,$3)',[apiKey.id,audience,scopes]))?.service_id===serviceId)
    // Accounts have forced RLS and no tenant policy. Only the deployment owner provisions them.
    await db.query("insert into op.accounts values('resend',$1,'production')",[ns])
    await db.query('SET LOCAL ROLE op_owner')
    await db.query("select set_config('op.namespace_id',$1,true)",[ns])
    await db.query("insert into op.namespaces values($1,'tgoliveira11',$1,'production')",[ns])
    await db.query("insert into op.bindings values($1,'resend',$1,'production')",[ns])
    await db.query("insert into op.quota(namespace_id,bucket,tokens) values($1,'send',1)",[ns])
    await db.query('insert into op.policies values($1,$2,$3)',[ns,revision,{
      enabled:true,serviceAccountId:serviceId,scopes,domainVerified:true,provider:'resend',account:ns,
      sender:'server@mail.tgoliveira11.tech',purpose:'showcase-identity',recipientMac,
      expiresAt:expiresAt.getTime(),templateDigest:null,messageIds:[],operator:false
    }])
    ensure((await db.query('COMMIT')).command==='COMMIT')
    return {serviceId,keyId:apiKey.id,rawKey}
  }catch(e){
    await db.query('ROLLBACK').catch(()=>{})
    throw Error('Showcase setup failed. Reconcile before retry.',{cause:e})
  }
}
