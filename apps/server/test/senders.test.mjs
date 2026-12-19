import test from "node:test";
import assert from "node:assert/strict";
import {resolveSender,providerHeaders,showcaseCredential} from "../src/senders.ts";
import {readNotice} from "../src/showcase-mail.ts";

const policy={custom:true,replies:true,domains:["mail.example.com"],defaultFrom:{email:"default@mail.example.com"}};
const from={email:"test@mail.example.com",name:"Outpost"};
test("default and custom headers are frozen before dispatch",()=>{
  const custom=resolveSender(policy,{from,replyTo:from.email});
  const fallback=resolveSender(policy,{});
  assert.deepEqual(providerHeaders(custom),{from:"Outpost <test@mail.example.com>",reply_to:from.email});
  assert.equal(providerHeaders(fallback).from,policy.defaultFrom.email);
  assert.notEqual(fallback.from,policy.defaultFrom);
  const notice={kind:"sign-in",from,replyTo:from.email};
  assert.deepEqual(readNotice(Buffer.from(JSON.stringify(notice))),notice);
});
test("deny foreign projects, implicit subdomains, malformed headers and forbidden overrides",()=>{
  for(const email of ["a@example.com","x@a.mail.example.com","x@other.example","x@mail.example.com\r\nBcc:x@test.invalid","a@MAIL.example.com","x@.mail.example.com"]){
    assert.throws(()=>resolveSender(policy,{from:{email}}));
    assert.throws(()=>resolveSender(policy,{replyTo:email}));
  }
  for(const name of ["x\r\nBcc","<spoof>","a,b","a\u202eb", "a".repeat(65)])
    assert.throws(()=>resolveSender(policy,{from:{...from,name}}));
  assert.throws(()=>resolveSender({...policy,custom:false},{from}));
  assert.throws(()=>resolveSender({...policy,replies:false},{replyTo:from.email}));
  assert.throws(()=>resolveSender({...policy,domains:[]},{}));
  assert.throws(()=>resolveSender(undefined,{}));
});

test("REST and MCP accept default and explicit senders for raw and template messages",async()=>{
  const {prepare}=await import("../src/http.ts");
  const {definitions,matches}=await import("../../mcp/schema.mjs");
  const schema=definitions.find(t=>t.name==="outpost_send_message").inputSchema.properties.message;
  const host={senderId:"primary",domainKey:Buffer.alloc(32),maxLifetimeMs:300000,
    destination:()=>({recipientMac:"one",accountMac:"two"})};
  const base={to:"test@example.com",expiresAt:new Date(Date.now()+120000).toISOString()};
  for(const fields of [{kind:"raw",subject:"Test",text:"Test"},
    {kind:"template",template:{id:"welcome",version:1,locale:"en",vars:{}}}]){
    for(const options of [{},{from,replyTo:from.email}]){
      const input={...base,...fields,...options};
      assert.ok(matches(schema,input));
      const result=prepare(Buffer.from(JSON.stringify(input)),host);
      assert.equal(result.prepared.projectSender,true);
      assert.deepEqual(JSON.parse(result.canonicalRequest.toString()),input);
    }
    assert.ok(matches(schema,{...base,...fields,senderId:"primary"}));
    for(const mixed of [{from},{replyTo:from.email}]){
      const input={...base,...fields,...mixed,senderId:"primary"};
      assert.equal(matches(schema,input),false);
      assert.throws(()=>prepare(Buffer.from(JSON.stringify(input)),host));
    }
    for(const bad of [{from:{...from,other:true}},{replyTo:"bad"}])
      assert.throws(()=>prepare(Buffer.from(JSON.stringify({...base,...fields,...bad})),host));
  }
});

test("showcase credentials are selected by exact validated sender domain",()=>{
  assert.equal(showcaseCredential({email:"noreply@outpost.tgoliveira11.tech",name:"Outpost"}),"SHOWCASE_RESEND_KEY");
  assert.equal(showcaseCredential({email:"server@mail.tgoliveira11.tech"}),"RESEND_API_KEY");
  assert.equal(showcaseCredential({email:"outpost@mail.tgoliveira11.tech"}),"RESEND_API_KEY");
  for(const email of ["a@postforge.tgoliveira11.tech","a@sub.outpost.tgoliveira11.tech",
    "a@outpost.tgoliveira11.tech.example.org","a@@mail.tgoliveira11.tech",undefined])
    assert.throws(()=>showcaseCredential({email}));
});
