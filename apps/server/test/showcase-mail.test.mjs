import test from "node:test"
import assert from "node:assert/strict"
import {readNotice,requireShowcaseBinding,showcaseMail} from "../src/showcase-mail.ts"

const read = value => readNotice(Buffer.from(JSON.stringify(value)))
const token = Buffer.alloc(32,5).toString("base64url")
test("showcase allows only canonical notices with fixed action kinds",()=>{
  for(const kind of ["verify","reset"]) assert.deepEqual(read({kind,token}),{kind,token})
  for(const kind of ["sign-in","password-changed","two-factor-disabled","email-changed"])
    assert.deepEqual(read({kind}),{kind})
  for(const bad of [null,[],{}, {kind:"verify"}, {kind:"validation"}, {kind:"sign-in",token},
    {kind:"sign-in",to:"another@example.invalid"}, {kind:"reset",token,url:"https://example.invalid"},
    {kind:"verify",token:token.slice(0,-1)+"B"}, {kind:"verify",token:"A".repeat(42)},
    {kind:"verify",token:"A".repeat(256)}]) assert.throws(()=>read(bad),/invalid/)
  assert.throws(()=>readNotice(Buffer.from('{"kind":"reset","kind":"sign-in"}')),/invalid/)
})

test("showcase requires the dedicated project, service, audience and scope",()=>{
  const host = {tenantId:"a",applicationId:"b",environment:"test",namespace:"outpost-showcase",serviceAccountId:"c"}
  const p={...host,audience:"outpost-showcase-mail",scopes:["messages:send"]}
  requireShowcaseBinding(p,host)
  for(const k of [...Object.keys(host),"audience"])
    assert.throws(()=>requireShowcaseBinding({...p,[k]:"other"},host),/forbidden/)
  for(const scopes of [[],["messages:read"],["messages:send","admin:manage"]])
    assert.throws(()=>requireShowcaseBinding({...p,scopes},host),/forbidden/)
  assert.throws(()=>requireShowcaseBinding({...p,namespace:"other"},{...host,namespace:"other"}),/forbidden/)
})

test("showcase disabled before initialization",async()=>{
  await assert.rejects(showcaseMail({enabled:()=>false}),/unavailable/)
})

test("rotation check requires a live permit, the exact permanent key and one command id",async()=>{
  const {requireRotationPermit}=await import("../src/showcase-mail.ts")
  const {randomUUID,createHash}=await import("node:crypto")
  const p={keyId:randomUUID(),permanentShowcase:true}, key=randomUUID()
  const permit=p.keyId+":"+createHash("sha256").update(key).digest("hex")+":"
  const before=process.env.SHOWCASE_ROTATION_CHECK
  try {
    delete process.env.SHOWCASE_ROTATION_CHECK
    assert.throws(()=>requireRotationPermit(p,key))
    process.env.SHOWCASE_ROTATION_CHECK=permit+(Date.now()+60000)
    requireRotationPermit(p,key)
    assert.throws(()=>requireRotationPermit({...p,keyId:randomUUID()},key))
    assert.throws(()=>requireRotationPermit({...p,permanentShowcase:false},key))
    assert.throws(()=>requireRotationPermit(p,randomUUID()))
    assert.throws(()=>read({kind:"rotation-check",to:"other@example.invalid"}))
    process.env.SHOWCASE_ROTATION_CHECK=permit+(Date.now()-1)
    assert.throws(()=>requireRotationPermit(p,key))
  } finally {
    if(before===undefined) delete process.env.SHOWCASE_ROTATION_CHECK
    else process.env.SHOWCASE_ROTATION_CHECK=before
  }
})
