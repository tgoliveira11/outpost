// Run from apps/server after building the portal. Pin a real previous revision.
// No credentials, remote listeners or mutation endpoints are required.
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {mkdtempSync,symlinkSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {once} from 'node:events'
import {setTimeout as pause} from 'node:timers/promises'

const root=resolve('../..'), previous='0cc390255a5ce70d8847a5e2d603517d8e6b648f'
const staging=mkdtempSync(join(tmpdir(),'outpost-rollback-'))
const env={PATH:process.env.PATH,HOME:staging,NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'production'}
const port=Number(process.env.REHEARSAL_PORT||43171)
assert(Number.isInteger(port)&&port>1024&&port<65536)
const next=resolve('portal/node_modules/next/dist/bin/next')
const run=(cmd,args,cwd,input)=>execFileSync(cmd,args,{cwd,env,input,maxBuffer:16*1024*1024})
async function observe(dir,candidate){
  assert(!['.env','.env.local','.env.production','.env.production.local'].some(name=>existsSync(join(dir,name))))
  const child=spawn(process.execPath,[next,'start','-H','127.0.0.1','-p',String(port)],{cwd:dir,env,stdio:['ignore','pipe','inherit']})
  const done=once(child,'exit')
  let ready=false
  child.stdout.on('data',chunk=>{if(/Ready in/i.test(String(chunk)))ready=true})
  try{
    for(let i=0;i<100&&!ready&&child.exitCode===null;i++)await pause(100)
    assert(ready&&child.exitCode===null,'Local portal did not start')
    const get=path=>fetch('http://127.0.0.1:'+port+path,{redirect:'error',signal:AbortSignal.timeout(5000)})
    const login=await get('/login')
    assert.equal(login.status,200)
    assert.match(await login.text(),/Sign in/)
    const health=await get('/api/health')
    assert.equal(health.status,503)
    assert.equal((await health.json()).messaging,'disabled')
    assert.equal((await get('/v1/messages')).status,404)
    assert.equal((await get('/api/control/disable')).status,candidate?405:404)
    console.log('PASS',candidate?'candidate':'previous','login 200, unconfigured health 503, messaging disabled, routes checked')
  }finally{
    child.kill('SIGTERM')
    const force=setTimeout(()=>child.kill('SIGKILL'),5000)
    await done
    clearTimeout(force)
  }
}
try{
  const archive=run('git',['archive',previous,'apps/server'],root)
  run('tar',['-xf','-'],staging,archive)
  const prior=join(staging,'apps/server/portal')
  const active=resolve('portal')
  const {readFileSync}=await import('node:fs')
  assert(readFileSync(join(prior,'package-lock.json')).equals(readFileSync(join(active,'package-lock.json'))))
  symlinkSync(join(active,'node_modules'),join(prior,'node_modules'),'dir')
  run(process.execPath,['prepare.mjs'],prior)
  run(process.execPath,[next,'build','--webpack'],prior)
  await observe(prior,false)
  await observe(active,true)
  await observe(prior,false)
}finally{rmSync(staging,{recursive:true,force:true})}
