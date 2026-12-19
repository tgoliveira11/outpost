// Disposable local PostgreSQL only. No published ports, shared volumes or remote DSN.
import {execFileSync,spawn} from 'node:child_process'
import {Duplex} from 'node:stream'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import pg from 'pg'
import {readMigrationFiles} from 'drizzle-orm/migrator'
export async function withServer(run) {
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
  await run(pool,q,dir)
} finally {
  await pool.end()
  docker('rm','-f',cid)
  rmSync(dir,{recursive:true,force:true})
}
}
