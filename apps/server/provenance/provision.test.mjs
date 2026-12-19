import {test} from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,createHash,scryptSync,randomBytes} from 'node:crypto'
import {prepare,verify,publish,unlock} from './provision.mjs'
import {projectKeyId} from '../portal/lib/provision.ts'

function owner(){
  const {publicKey,privateKey}=generateKeyPairSync('ml-kem-768')
  return {privateKey,keyId:createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex')}
}

test('offline recovery binds both owners, namespace and key material',async()=>{
  const keys=[owner(),owner()]
  const packet=await prepare('example-app',keys)
  assert.equal(await verify('example-app',keys,packet),packet.payload.id)
  await assert.rejects(verify('other-app',keys,packet))
  await assert.rejects(verify('example-app',[keys[0],owner()],packet))
  await assert.rejects(verify('example-app',keys.toReversed(),packet))
  await assert.rejects(prepare('example-app',[keys[0],keys[0]]))
  for(const slug of ['mlkem','showcase','outpost-showcase','../foo','a_b']) {
    await assert.rejects(prepare(slug,keys))
    assert.throws(()=>projectKeyId(slug))
  }
  packet.payload.text+=' '
  await assert.rejects(verify('example-app',keys,packet))
})

test('simulated CLI only gives the private key to Broker, pins Server last and refuses overwrites', async()=>{
  const keys=[owner(),owner()]
  const slug='outpost-showcase-v2'
  const packet=await prepare(slug,keys)
  const calls=[]
  const cli=(project,args,input)=>{
    if(args[0]==='ls')return JSON.stringify({envs:['SERVICE_MLKEM_PRIVATE_V1','OUTPOST_MLKEM_PUBLIC_V1',
      ...calls.map(c=>c.name)].map(key=>({key}))})
    assert.deepEqual(args.slice(2),['--environment','production','--yes','--sensitive'])
    calls.push({project,name:args[1],value:input.toString()})
  }
  await verify(slug,keys,packet,data=>{
    publish(data,cli)
    assert.throws(()=>publish(data,cli))
    assert.equal(calls.length,5)
    assert.equal(calls[0].value===data.encoded,true)
    assert.equal(calls[0].project,calls[1].project)
    assert.notEqual(calls[0].project,calls[2].project)
    assert.equal(calls.slice(2).every(c=>c.project===calls[2].project && c.value!==data.encoded),true)
    const env=calls.slice(2)
    const original=env.map(c=>process.env[c.name])
    try {
      for(const {name,value} of env){
        delete process.env[name]
        assert.throws(()=>projectKeyId(slug))
        process.env[name]=value
      }
      assert.equal(projectKeyId(slug),data.id)
      for(const {name,value} of env){
        process.env[name]=value+'!'
        assert.throws(()=>projectKeyId(slug))
        process.env[name]=value
      }
    } finally {
      env.forEach(({name},i)=>{
        if(original[i]===undefined)delete process.env[name]
        else process.env[name]=original[i]
      })
    }
  })
})

test('freshly unlocked recovery credentials can restore a saved bundle',async()=>{
  const passwords=[randomBytes(32),randomBytes(32)]
  const records=passwords.map(password=>{
    const {publicKey,privateKey}=generateKeyPairSync('ml-kem-768')
    const salt=randomBytes(32)
    const passphrase=scryptSync(password,salt,32,{N:131072,r:8,p:1,maxmem:256*1024*1024})
    const encrypted=privateKey.export({type:'pkcs8',format:'der',cipher:'aes-256-cbc',passphrase})
    const spki=publicKey.export({type:'spki',format:'der'})
    return {id:createHash('sha256').update(spki).digest('hex'),spki:spki.toString('base64'),
      salt:salt.toString('base64'),encrypted:encrypted.toString('base64')}
  })
  const keys=()=>records.map((record,index)=>unlock(record,passwords[index]))
  const archive=JSON.stringify(await prepare('example-app',keys()))
  await verify('example-app',keys(),JSON.parse(archive))
  assert.throws(()=>unlock(records[0],passwords[1]))
})
