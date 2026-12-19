import assert from "node:assert/strict"
import test from "node:test"
import {randomUUID} from "node:crypto"
import {createDelivery,projectServer} from "./project-mail.mjs"
const config={key:"sa_"+"a".repeat(32),recipient:"owner@example.invalid"}
const args={idempotencyKey:"notice_01",message:{kind:"raw",to:config.recipient,subject:"Notice",text:"Account notification",expiresAt:new Date(Date.now()+120000).toISOString()}}
test("project mail pins the endpoint and exposes only queue receipts",async()=>{
  const messageId=randomUUID()
  let count=0
  const send=createDelivery(config,async(url,req)=>{
    assert.equal(url,"https://outpost-server.vercel.app/api/v1/messages")
    assert.equal(req.redirect,"error")
    assert.equal(req.headers.Authorization,"Bearer "+config.key)
    assert.equal(req.headers["X-Outpost-Client"],"mcp")
    assert.equal(req.headers["Idempotency-Key"],args.idempotencyKey)
    assert.deepEqual(JSON.parse(req.body),args.message)
    return ++count===1?Response.json({messageId,state:"queued",extra:"private"},{status:202}):Response.json({messageId,deduplicated:true})
  })
  assert.ok(projectServer(send))
  assert.deepEqual(await send(args),{messageId,state:"queued"})
  assert.deepEqual(await send(args),{messageId,deduplicated:true})
})
test("no tool-supplied identity, sender, destination override or expired message",async()=>{
  let calls=0
  const send=createDelivery(config,async()=>{calls++})
  for(const patch of [{to:"other@example.invalid"},{from:{email:config.recipient}},{project:"other"},{expiresAt:new Date(0).toISOString()},{html:"<p>other</p>"}])
    await assert.rejects(send({...args,message:{...args.message,...patch}}))
  assert.equal(calls,0)
  await assert.rejects(createDelivery(config,async()=>new Response(null,{status:401}))(args))
})
