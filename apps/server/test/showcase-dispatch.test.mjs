import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,generateKeyPairSync,createHash} from 'node:crypto'
import {MlKem768OpenEncryptor,MlKem768SealEncryptor} from '@tgoliveira/outpost/adapters'
import {messageContext} from '../src/seal.mjs'
import {dispatchShowcase} from '../src/showcase-dispatch.mjs'

const digest = s => createHash('sha256').update(s).digest('hex')
async function setup(kind='validation',to='owner@example.invalid') {
  const pair=generateKeyPairSync('ml-kem-768')
  const keyId='v1-'+digest(pair.publicKey.export({type:'spki',format:'der'}))
  const namespace='outpost-showcase',id=randomUUID(),context=messageContext(namespace,id)
  const raw=Buffer.from(JSON.stringify({format:'showcase-mail-v1',to,kind}))
  const snapshot=JSON.stringify(await new MlKem768SealEncryptor(pair.publicKey,keyId).seal(raw.toString('base64'),context))
  const lease={id,namespace,keyId,snapshot,snapshotDigest:digest(snapshot),binding:digest(id),expires:Date.now()+60000,revision:7}
  const events=[]
  let used=false
  const host={keyId,admin:'owner@example.invalid',sender:'sender@example.invalid',recoveryVerified:()=>true,
    async openOnce(row) {
      if(used) throw Error('replay')
      used=true
      const result=await new MlKem768OpenEncryptor([{keyId,privateKey:pair.privateKey}])
        .open(JSON.parse(row.snapshot),messageContext(row.namespace,row.id))
      return {...row,authorized:true,delivery:true,payload:Buffer.from(result,'base64')}
    },
    async reserveAttempt(row,permit){events.push(permit.manual?'manual':'account');return true},
    async send(mail,options){events.push([mail.to,options.idempotencyKey]);return {id:randomUUID()}},
    async recordAcceptance(){events.push('accepted');return true},
    async hold(){events.push('held')}}
  return {lease,host,events}
}
test('one sealed manual confirmation reaches a local spy once',async()=>{
  const {lease,host,events}=await setup()
  assert.equal(await dispatchShowcase(lease,host),'accepted')
  await assert.rejects(dispatchShowcase(lease,host))
  assert.deepEqual(events,['manual',[[host.admin],'outpost-showcase/'+lease.id],'accepted'])
})
test('unrecovered, expired, substituted and revoked requests cannot send',async()=>{
  for(const patch of [{namespace:'other'},{snapshot:'{}'},{expires:0},{revision:0}]){
    const {lease,host,events}=await setup()
    await assert.rejects(dispatchShowcase({...lease,...patch},host))
    assert.deepEqual(events,[])
  }
  for(const patch of [{recoveryVerified:()=>false},{openOnce:async()=>({authorized:false})},{reserveAttempt:async()=>false}]){
    const {lease,host,events}=await setup()
    await assert.rejects(dispatchShowcase(lease,{...host,...patch}))
    assert.deepEqual(events,[])
  }
  const {lease,host,events}=await setup('sign-in','other@example.invalid')
  await assert.rejects(dispatchShowcase(lease,host))
  assert.deepEqual(events,[])
})
test('ambiguous provider outcome stays held',async()=>{
  const {lease,host,events}=await setup('sign-in')
  host.send=async()=>{throw Error('timeout')}
  assert.equal(await dispatchShowcase(lease,host),'held')
  assert.deepEqual(events,['account','held'])
})
test('rejected opening still clears plaintext and malformed provider ids stay held',async()=>{
  const {lease,host,events}=await setup()
  const payload=Buffer.from('sensitive')
  await assert.rejects(dispatchShowcase(lease,{...host,openOnce:async()=>({authorized:false,payload})}))
  assert.ok(payload.every(byte=>byte===0))
  host.send=async()=>({id:'-'.repeat(36)})
  assert.equal(await dispatchShowcase(lease,host),'held')
  assert.deepEqual(events,['manual','held'])
})
