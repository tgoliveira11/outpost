import {Client} from '@modelcontextprotocol/client'
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'

const client=new Client({name:'outpost-g8',version:'0.9.0'})
try {
  await client.connect(new StdioClientTransport({command:process.execPath,
    args:[resolve('agent-mcp/cli.mjs'),'--host-module',resolve('host.mjs')],env:{}}))
  const names=(await client.listTools()).tools.map(t=>t.name).sort()
  assert.deepEqual(names,['outpost_action_status','outpost_request_action'])
  const r=await client.callTool({name:names[1],arguments:{action:'notify',reference:'case-8'}})
  assert.equal(r.structuredContent?.state,'queued')
  const status=await client.callTool({name:names[0],arguments:{id:r.structuredContent.id}})
  assert.deepEqual(status.structuredContent,r.structuredContent)
  assert.deepEqual(JSON.parse(status.content[0].text),status.structuredContent)
  console.log(JSON.stringify({tools:names,request:'queued',status:'queued',textMatches:true}))
} finally { await client.close() }
