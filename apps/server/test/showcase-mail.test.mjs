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
