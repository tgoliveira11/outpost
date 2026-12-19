import {test} from 'node:test'
import assert from 'node:assert/strict'
import {activationApproved,showcaseActivation,requireApiKeys} from '../src/activation.mjs'
import {productionKeyId} from '../src/seal.mjs'

test('showcase release requires production, project, explicit enable and matching recovery record',()=>{
  const fields={VERCEL_ENV:'production',VERCEL_PROJECT_ID:'prj_0zkKIErG8DPoqUAqwQsy564kKST3',
    OUTPOST_SHOWCASE_MAIL:'enabled',SHOWCASE_RECOVERY_KEY_ID:productionKeyId}
  const before={...process.env}
  try{
    Object.assign(process.env,fields)
    assert.equal(showcaseActivation(productionKeyId),true)
    assert.equal(activationApproved(),false)
    assert.throws(()=>requireApiKeys(true),/unavailable/)
    for(const [key,value] of Object.entries(fields)){
      process.env[key]='other'
      assert.equal(showcaseActivation(productionKeyId),false)
      process.env[key]=value
    }
  }finally{
    for(const key of Object.keys(fields)){
      if(before[key]===undefined) delete process.env[key]
      else process.env[key]=before[key]
    }
  }
})
