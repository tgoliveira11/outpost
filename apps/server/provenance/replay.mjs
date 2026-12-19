// One local process, one in-memory exercise key. Never export signing material.
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {operator,ensure} from './operator.mjs'
import {validateMessage} from './messages.mjs'
import {productionKeyId} from '../src/seal.mjs'

const {publicKey,privateKey}=generateKeyPairSync('ed25519')
const until=Date.now()+1800000
console.log('PIN',publicKey.export({type:'spki',format:'der'}).toString('base64url'),until)
const timer=setTimeout(()=>process.exit(1),1800000)
await operator('development',async ctx=>{
  for(let i=0;i<5;i++){
    console.log('WAITING')
    const line=await ctx.lines.next()
    if(line.done||line.value==='stop')return
    const {revision,authorized}=JSON.parse(line.value)
    ensure(Number.isSafeInteger(revision)&&typeof authorized==='boolean')
    let failure,verified
    await validateMessage(ctx,async m=>{
      try{
        const expires=m.lease_until.getTime()
        const binding=createHash('sha256').update(JSON.stringify(['development',m.namespace_id,m.id,
          'body',m.generation,m.fence,expires,m.digest,m.key_id,productionKeyId,'policy-only'])).digest('hex')
        const claim={purpose:'outpost-g2-policy-only',binding,expires,revision,keyId:productionKeyId}
        const proof=sign(null,Buffer.from(JSON.stringify(claim)),privateKey).toString('base64url')
        const res=await fetch('https://outpost-worker.vercel.app/api/validation',{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({claim,proof}),
          redirect:'error',signal:AbortSignal.timeout(35000)
        })
        console.log('Worker HTTP',res.status)
        ensure(res.ok)
        const result=await res.json()
        ensure(result.revision===revision&&result.authorized===authorized&&result.delivery===false&&
          result.exactReplay==='denied'&&result.freshNonce==='denied'&&Date.now()<Math.min(until,expires))
        verified=true
      }catch(e){failure=e}
    })
    if(failure||!verified){console.log("INCOMPLETE policy probe");process.exitCode=1}
    else console.log("PASS policy",revision,authorized,"exact and fresh nonce replays denied; delivery off")
  }
})
clearTimeout(timer)
