import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const {createMcp}=await import(pathToFileURL(process.argv[2]+'/apps/mcp/index.mjs'))
const endpoint='https://host.invalid/mcp'
const server=createMcp({endpoint,authenticate:()=>({scopes:['metrics:read'],nonBrowser:true}),
  execute:async()=>({health:'ready',correlationId:crypto.randomUUID()})})
const client=new Client({name:'outpost-g8',version:'0.9.0'},{versionNegotiation:{mode:{pin:'2026-07-28'}}})
try {
  const transport=new StreamableHTTPClientTransport(new URL(endpoint),{fetch:async(url,options)=>{
    const request=new Request(url,options)
    assert.equal(request.url,endpoint)
    request.headers.set('host','host.invalid')
    request.headers.set('authorization','Bearer synthetic')
    return server.fetch(request)
  }})
  await client.connect(transport)
  const names=(await client.listTools()).tools.map(t=>t.name).sort()
  assert.deepEqual(names,['outpost_get_health','outpost_get_metrics'])
  const reply=await client.callTool({name:"outpost_get_health",arguments:{}})
  assert.equal(reply.structuredContent.health,"ready")
  console.log('PASS SDK HTTP transport',names)
} finally { await client.close() }
