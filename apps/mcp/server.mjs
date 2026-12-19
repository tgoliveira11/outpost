import {randomUUID} from 'node:crypto'
import {createMcp} from './index.mjs'
import {chargeAgent,requestReview} from '../server/src/review.ts'
import {prepare} from '../server/src/http.ts'
import {resolveTemplate} from '../server/src/registry.ts'
import {renderIsolated} from '../server/src/renderer.ts'
import {machineAuthority} from '../server/src/mcp-auth.ts'

const deny=()=>{throw Error('forbidden')}
const same=(pin,t)=>pin.id===t.id && pin.version===t.version && pin.locale===t.locale
const failure=status=>new Response(null,{status,headers:status===401?{'WWW-Authenticate':'Bearer realm="outpost-mcp"'}:{}})

// One HTTP request, one authorization transaction. No untrusted project selector.
// A trusted host supplies verified TLS source information and application resource policy.
export function machineMcp({endpoint,config,pool,limit,resources}) {
  const verify=machineAuthority(config,pool,limit)
  return async function handle(request,source){
    if(request.url!==endpoint) return failure(404)
    if(request.headers.has('origin') || request.headers.has('cookie')) return failure(403)
    if(request.method!=='POST') return failure(405)
    const bearer=request.headers.get('authorization')??''
    // Buffer before locking identity rows. The upstream TLS host enforces request deadlines.
    const chunks=[]
    let size=0
    if(!request.body) return failure(400)
    for await(const bytes of request.body){
      size+=bytes.length
      if(size>102400) return failure(413)
      chunks.push(bytes)
    }
    const copy=new Request(endpoint,{method:'POST',headers:request.headers,body:Buffer.concat(chunks)})
    try {
      return await verify(bearer,source,async(db,p)=>{
        const ctx={namespace:p.namespace,actor:p.serviceAccountId,keyId:p.keyId}
        const host=await resources(db,p)
        const principal={scopes:p.scopes,direct:host?.direct===true,dlq:host?.dlq===true,nonBrowser:true}
        let failed=false
        const adapter=createMcp({endpoint,authenticate:()=>principal,execute:async(_,name,args)=>{
          const correlationId=randomUUID()
          try{
            if(name==='outpost_send_message'||name==='outpost_request_replay'){
              const occurrence=await host.occurrence(db,p,args)
              if(!occurrence || occurrence.id!==args.idempotencyKey) deny()
              const base={key:occurrence.id,correlation:correlationId}
              const command=name==='outpost_send_message'?
                {...base,operation:'send',...prepare(Buffer.from(JSON.stringify(args.message)),host)}:
                {...base,operation:'replay',target:args.messageId,clearedGeneration:occurrence.generation}
              if(command.prepared?.registered) command.prepared.templateDigest=occurrence.templateDigest
              return await requestReview(db,host.keys,{...ctx,occurrence:occurrence.id},
                {command,sender:host.sender},host.authorize)
            }
            await chargeAgent(db,ctx,'read')
            if(name==='outpost_get_health') return {correlationId,health:'ready'}
            if(name==='outpost_get_metrics'){
              const {rows:[r]}=await db.query(`SELECT count(*) FILTER(WHERE state='queued')::int AS queued,
                count(*) FILTER(WHERE state='failed')::int AS failed,statement_timestamp() AS observed
                FROM op.messages WHERE namespace_id=op.scope()`)
              return {correlationId,queued:r.queued,failed:r.failed,asOf:r.observed.toISOString()}
            }
            if(name==='outpost_get_message_status'){
              // Machine status is strictly creator-only even within a shared project.
              const {rows:[owned]}=await db.query(`SELECT state FROM op.messages WHERE namespace_id=op.scope()
                AND created_by_service=$1 AND id=$2`,[p.serviceAccountId,args.messageId])
              if(!owned) throw Error('not_found')
              return {correlationId,messageId:args.messageId,state:owned.state}
            }
            const pins=host?.templates??[]
            if(name==='outpost_list_templates'){
              const list=pins.map(({id,version,locale})=>({id,version,locale}))
                .sort((a,b)=>a.id.localeCompare(b.id)||a.version-b.version||a.locale.localeCompare(b.locale))
              return {correlationId,templates:list.slice(0,50),truncated:list.length>50}
            }
            const pin=pins.find(item=>same(item,args.template??args))
            if(!pin) deny()
            const manifest=await resolveTemplate(db,pin)
            if(name==='outpost_get_template_schema') return {correlationId,...args,variables:manifest.variables}
            if(name!=='outpost_preview_message'||!await host.synthetic(db,p,args.template)) deny()
            const rendered=await renderIsolated(manifest,args.template.vars)
            return {correlationId,valid:true,bytes:Object.values(rendered).reduce((n,v)=>n+Buffer.byteLength(v),0)}
          }catch(e){
            failed=true
            return {correlationId,code:['limited','conflict','not_found','invalid','unprocessable','forbidden'].includes(e.message)?e.message:'unavailable',retryable:false}
          }
        }})
        const response=await adapter.fetch(copy)
        if(failed || (response.ok && (await response.clone().json()).result?.isError)) throw response
        return response
      })
    }catch(e){
      if(e instanceof Response) return e
      return failure(e.message==='unauthorized'?401:e.message==='limited'?429:503)
    }
  }
}
