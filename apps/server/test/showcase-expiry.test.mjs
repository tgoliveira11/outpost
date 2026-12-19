import {test} from "node:test"
import assert from "node:assert/strict"
import {boundAdmission} from "../src/bound-admission.ts"

test("only the pinned showcase principal can select its permanent mail policy",async()=>{
  const sender="server@mail.tgoliveira11.tech"
  const scopes=["messages:send"]
  const principal={active:true,enabled:true,permanentShowcase:true,keyId:"key",
    serviceAccountId:"publisher",applicationId:"outpost-showcase",namespace:"outpost-showcase",
    environment:"production",tenantId:"tgoliveira11",audience:"outpost-showcase-mail",
    scopes,grantRevision:"specific",expiresAt:Date.now()+30000}
  const policy={enabled:true,domainVerified:true,serviceAccountId:"publisher",sender,
    provider:"resend",purpose:"showcase-identity",account:"outpost-showcase",scopes,
    neverExpires:true,expiresAt:null,recipientMac:"mac",templateDigest:null}
  const attempt=(changes={},fields={})=>{
    const db={async query(q){
      if(q.includes("op.current_policy")) return {rows:[{policy:{...policy,...fields}}]}
      if(q.includes("INSERT INTO op.commands")) throw Error("reached reservation")
      return {rows:[]}
    }}
    const p={...principal,...changes}
    return boundAdmission(db,p,{current:"v1",get:()=>Buffer.alloc(32)},p.audience)
      .submit({sender,command:{operation:"send",key:"validation",correlation:"check",
        canonicalRequest:Buffer.from("{}"),prepared:{recipientMac:"mac"}}})
  }
  await assert.rejects(attempt(),/reached reservation/)
  for(const patch of [{permanentShowcase:false},{environment:"development"},{namespace:"other"},
    {applicationId:"other"},{tenantId:"other"},{audience:"outpost-mcp"},{expiresAt:0}])
    await assert.rejects(attempt(patch),/forbidden|unauthorized/)
  for(const patch of [{expiresAt:0},{neverExpires:false},{purpose:"other"},{account:"other"},
    {recipientMac:"different"},{enabled:false},{scopes:[...scopes,"messages:read"]}])
    await assert.rejects(attempt({},patch),/forbidden/)
})
