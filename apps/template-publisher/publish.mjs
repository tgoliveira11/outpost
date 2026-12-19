import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,lstatSync,readdirSync} from 'node:fs'
import {canonical,validateManifest} from '../server/src/renderer.ts'

function check(ok) {
  if (!ok) throw Error('Publication refused')
}
function read(name,limit) {
  const path='bundle/'+name
  const stat=lstatSync(path)
  check(stat.isFile() && stat.nlink===1 && stat.size<=limit)
  const bytes=readFileSync(path)
  const value=JSON.parse(bytes)
  check(bytes.equals(Buffer.from(canonical(value))))
  return value
}

async function request(url,options) {
  const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)})
  check(response.status===200 || response.status===201)
  return response.json()
}

async function main() {
  const env=process.env
  check(lstatSync('bundle').isDirectory())
  const lock=read('lock.json',6000)
  const bytes=Buffer.from(canonical(lock))
  const hash=createHash('sha256').update(bytes).digest('hex')
  check(hash===env.LOCK_HASH && lock.commit===env.GITHUB_SHA && lock.compiler==='0.7.0')
  const locales=Object.keys(lock.locales)
  check(locales.length>0 && locales.length<=32 && readdirSync('bundle').length===locales.length+1)
  const manifests=locales.map(locale=>{
    const digest=lock.locales[locale]
    check(/^[a-f0-9]{64}$/.test(digest))
    const m=validateManifest(read(digest+'.json',131072))
    check(m.locale===locale && m.digest===digest && ['id','version','commit','compiler'].every(k=>m[k]===lock[k]))
    return m
  })
  if(process.argv[2]==='verify') return
  check(process.argv[2]==='publish' && env.GITHUB_EVENT_NAME==='push' && env.GITHUB_REF_PROTECTED==='true')
  check(env.OUTPOST_PUBLISH_KEY && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN)
  const url=new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL)
  check(url.protocol==='https:' && url.hostname.endsWith('.actions.githubusercontent.com'))
  url.searchParams.set('audience','outpost:templates:'+hash)
  const {value}=await request(url,{headers:{Authorization:'Bearer '+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}})
  check(typeof value==='string' && value.length>0)
  for(const manifest of manifests) {
    const correlationId=randomUUID()
    const options={method:'PUT',body:canonical(manifest),headers:{
      Authorization:'Bearer '+env.OUTPOST_PUBLISH_KEY,'Content-Type':'application/json',
      'X-Correlation-Id':correlationId,'X-Outpost-Provenance':value,'X-Outpost-Lock':bytes.toString('base64url')
    }}
    const put=()=>request('https://outpost-server.vercel.app/v1/templates',options)
    const receipt=await put().catch(error=>{
      if(error instanceof TypeError || error.name==='TimeoutError') return put()
      throw error
    })
    check(receipt.correlationId===correlationId && ['id','version','locale','digest'].every(k=>receipt[k]===manifest[k]))
  }
  check(env.GITHUB_OUTPUT)
  const {appendFileSync}=await import('node:fs')
  appendFileSync(env.GITHUB_OUTPUT,'verified_lock='+hash+'\n')
}

main().catch(()=>{
  console.error('Template verification or publication failed. Keep the previous deployment lock.')
  process.exitCode=1
})
