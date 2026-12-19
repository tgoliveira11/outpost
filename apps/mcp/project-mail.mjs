#!/usr/bin/env node
import {McpServer} from "@modelcontextprotocol/server"
import {serveStdio} from "@modelcontextprotocol/server/stdio"
import {z} from "zod"

const endpoint="https://outpost-server.vercel.app/api/v1/messages"
const text=z.string().min(1).max(32768).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+$/)
const input=z.object({
  idempotencyKey:z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  message:z.object({
    kind:z.literal("raw"),to:z.string().email().max(254),
    subject:z.string().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/),
    text,expiresAt:z.string().datetime()
  }).strict()
}).strict()
const reject=()=>{throw Error("Delivery unavailable")}
export function createDelivery({key,recipient},transport=fetch){
  if(typeof key!=="string"||!/^sa_[\w-]{32}$/.test(key)||!z.string().email().safeParse(recipient).success)reject()
  return async function send(args){
    const {idempotencyKey,message}=input.parse(args)
    const remaining=Date.parse(message.expiresAt)-Date.now()
    if(message.to!==recipient||remaining<=0||remaining>900000||Buffer.byteLength(message.text)>32768)reject()
    const response=await transport(endpoint,{
      method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000),
      headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","X-Outpost-Client":"mcp","Idempotency-Key":idempotencyKey},
      body:JSON.stringify(message)
    })
    if(![200,202].includes(response.status)){await response.body?.cancel();reject()}
    const result=await response.json()
    if(!z.string().uuid().safeParse(result.messageId).success)reject()
    if(response.status===202&&result.state==="queued")return {messageId:result.messageId,state:"queued"}
    if(response.status===200&&result.deduplicated===true)return {messageId:result.messageId,deduplicated:true}
    reject()
  }
}
export function projectServer(send){
  const server=new McpServer({name:"outpost-project-mail",version:"1.0.0"})
  server.registerTool("outpost_send_message",{
    title:"Queue a transactional email",
    description:"Submit one explicitly approved plain-text message to the configured recipient. Use the same business occurrence key for retries. A queue receipt does not prove delivery.",
    inputSchema:input
  },async args=>{
    try{
      const receipt=await send(args)
      return {content:[{type:"text",text:JSON.stringify(receipt)}],structuredContent:receipt}
    }catch{return {isError:true,content:[{type:"text",text:"No confirmed receipt. Check the ledger before retrying."}]}}
  })
  return server
}
if(import.meta.main){
  const send=createDelivery({key:process.env.OUTPOST_MCP_KEY,recipient:process.env.OUTPOST_MCP_RECIPIENT})
  delete process.env.OUTPOST_MCP_KEY
  const handle=serveStdio(()=>projectServer(send))
  await new Promise(resolve=>{process.stdin.once("end",resolve);process.stdin.once("close",resolve)})
  await handle.close()
}
