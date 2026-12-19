import test from "node:test";
import assert from "node:assert/strict";
import examples from "../../docs/discovery/OUTPOST-DISC-001/contracts/examples.json" with {type:"json"};
import { createMcp } from "./index.mjs";

const endpoint = "https://example.invalid/mcp";
const version = "2026-07-28";
const principal = { direct:true, dlq:true, scopes:[
  "messages:send","messages:read","templates:read","templates:preview","messages:replay","metrics:read",
]};
function rpc({name,arguments:args}={},method="tools/call") {
  return {jsonrpc:"2.0",id:1,method,params:{...(name ? {name,arguments:args} : {}),_meta:{
    "io.modelcontextprotocol/protocolVersion":version,
    "io.modelcontextprotocol/clientInfo":{name:"fixture",version:"1"},
    "io.modelcontextprotocol/clientCapabilities":{},
  }}};
}
function post(body, headers={}) {
  return new Request(endpoint,{method:"POST",body:JSON.stringify(body),headers:{
    host:"example.invalid",origin:"https://client.invalid",authorization:"Bearer synthetic",
    "content-type":"application/json",accept:"application/json, text/event-stream",
    "mcp-method":body.method,"mcp-protocol-version":version,
    ...(body.params.name ? {"mcp-name":body.params.name} : {}),...headers,
  }});
}
const options = {endpoint,origins:["https://client.invalid"],authenticate:()=>principal};

test("all eight pinned examples on both transports",async()=>{
  const server = createMcp({...options,execute:(actor,name,args)=>{
    assert.equal(actor,principal);
    const call = examples.calls.find(c=>c.name===name);
    assert.deepEqual(args,call.arguments);
    return call.structuredContent;
  }});
  for (const invoke of [r=>server.local(r),async r=>(await server.fetch(post(r))).json()]) {
    assert.deepEqual((await invoke(rpc({},"tools/list"))).result.tools.map(t=>t.name),
      examples.calls.map(c=>c.name));
    for (const c of examples.calls) {
      const {result} = await invoke(rpc(c));
      assert.deepEqual(result.structuredContent,c.structuredContent);
      assert.deepEqual(JSON.parse(result.content[0].text),c.structuredContent);
      assert.equal(result.isError,false);
    }
  }
});

test("transport, protocol, grants and schema reject before execution",async()=>{
  let actor = principal;
  let count = 0;
  const server = createMcp({...options,authenticate:()=>actor,execute:()=>{ count++; }});
  const body = rpc(examples.calls[0]);
  for (const headers of [{host:"foreign.invalid"},{origin:"null"},{"mcp-method":"tools/list"},
    {"mcp-name":"other"},{"mcp-protocol-version":"legacy"},{authorization:""}])
    assert.ok((await server.fetch(post(body,headers))).status >= 400);
  assert.equal((await server.local(rpc({name:"other"}))).error.code,-32602);
  const injected = structuredClone(body);
  injected.params.arguments.namespace = "foreign";
  assert.equal((await server.local(injected)).result.structuredContent.code,"invalid");
  actor = {...principal,direct:false,dlq:false};
  for (const i of [0,5])
    assert.equal((await server.local(rpc(examples.calls[i]))).result.structuredContent.code,"forbidden");
  actor = { scopes:[] };
  assert.deepEqual((await server.local(rpc({},"tools/list"))).result.tools,[]);
  actor = null;
  assert.equal((await server.fetch(post(body))).status,401);
  await assert.rejects(server.local(body),/Unauthenticated/);
  assert.equal(count,0);
});

test("unexpected provider text never reaches either representation",async()=>{
  for (const execute of [()=>{throw Error("private")},()=>({...examples.duplicate,details:"private"})]) {
    const response = await createMcp({...options,execute}).local(rpc(examples.calls[0]));
    assert.equal(response.result.isError,true);
    assert.doesNotMatch(JSON.stringify(response),/private/);
  }
});

test("local frames handle split input and reauthenticate each call",async()=>{
  const { serveLocal } = await import("./index.mjs");
  let count = 0;
  const server = createMcp({...options,authenticate:()=>++count===1 ? principal : null});
  const line = JSON.stringify(rpc({},"server/discover"))+"\n";
  const replies = [];
  await assert.rejects(serveLocal(server,[line.slice(0,10),line.slice(10)+line],{
    write:line=>replies.push(JSON.parse(line)),
  }),/Unauthenticated/);
  assert.equal(replies.length,1);
  assert.deepEqual(replies[0].result.supportedVersions,[version]);
});
