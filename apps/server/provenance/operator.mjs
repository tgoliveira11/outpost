// Manual operator processes only. No connection strings or account data in argv or output.
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {createInterface} from 'node:readline'
import pg from 'pg'
import {drizzle} from 'drizzle-orm/node-postgres'
import {authSchema} from '@tgoliveira/secure-auth/drizzle/schema'
import {activationApproved,packageVersion} from '../src/secure-auth.ts'
const {createSecureAuth}=createRequire(import.meta.url)('@tgoliveira/secure-auth/next')
export const origin='https://outpost-server.vercel.app'
export const ensure=v=>{if(!v)throw Error('check failed')}
export async function operator(target,action){
  const pins={
    development:'c861c99861c55165757d235b3f8b6ec869faa32c13220f8245046464d47bf13d',
    main:'cf0968e62c8d131d348a45f7a5446e3a673fda50b4968855949ccf8a2e69652e'
  }
  console.log('READY')
  const input=createInterface({input:process.stdin,terminal:false})
  let db,stage='input'
  try{
    const lines=input[Symbol.asyncIterator]()
    const {url,email}=JSON.parse((await lines.next()).value)
    const u=new URL(url)
    ensure(u.hostname.endsWith('.neon.tech') && u.pathname==='/outpost_server' &&
      u.search==='?sslmode=verify-full' && u.username==='neondb_owner' && u.protocol==='postgresql:')
    ensure(!activationApproved() && packageVersion()==='0.16.3')
    stage='connection'
    db=new pg.Client({connectionString:url,connectionTimeoutMillis:10000,statement_timeout:12000})
    db.on('error',()=>{process.exitCode=1})
    await db.connect()
    const one=async(q,args)=>(await db.query(q,args)).rows[0]
    const row=await one(`select current_setting('neon.project_id')||'/'||current_setting('neon.branch_id') as ref,
      current_database() as db,current_user as actor`)
    ensure(row.db==='outpost_server'&&row.actor===u.username&&
      createHash('sha256').update(row.ref).digest('hex')===pins[target])
    const {apiKeyService:keys}=await createSecureAuth({
      app:{name:'Outpost Server',slug:'outpost-server',baseUrl:origin},
      auth:{},webauthn:{},admin:{enabled:false},apiKeys:{enabled:true},
      db:drizzle(db,{schema:authSchema})
    }).getServices()
    ensure(keys.isEnabled()&&typeof email==='string'&&email.includes('@'))
    await action({db,one,keys,email,lines,step:s=>{stage=s}})
  }catch(e){
    console.error('Failed',stage,/^[0-9A-Z]{5}$/.test(e.code)?e.code:'check')
    process.exitCode=1
  }finally{
    input.close()
    process.stdin.pause()
    if(db)await db.end().catch(()=>{})
  }
}
